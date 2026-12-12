import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, sha256 } from '../tools/hosting/nico-release-003.mjs';
import { verifyFlagSourceGenerationRecovery } from '../tools/production/verify-flag-source-generation-recovery.mjs';

function fixture() {
  const name = 'getPartnerPublishedTabs';
  const target = 'projects/sales-management-cc116/locations/asia-northeast1/functions/' + name;
  const pins = ['1795911418955262','1796920703136014'].map(generation => ({bucket:'gcf-v2-sources-904932511564-asia-northeast1',object:`${name}/function-source.zip`,generation}));
  const [before,after] = pins;
  const zip = Buffer.from('fixture archive');
  const repository = 'asia-northeast1-docker.pkg.dev/sales-management-cc116/gcf-artifacts/getpartnerpublishedtabs';
  const digest = 'sha256:'+'a'.repeat(64);
  const build = {name:'projects/904932511564/locations/asia-northeast1/builds/679bb2b3-141c-489d-be3e-ee2426d6c952',status:'SUCCESS',sourceProvenance:{resolvedStorageSource:{...after}},results:{images:[{name:repository+':built',digest}]}};
  const protectedConfig = {name:target,state:'ACTIVE',buildConfig:{source:{storageSource:{...before}},sourceProvenance:{resolvedStorageSource:{...before}}},serviceConfig:{environmentVariables:{KEEP:'preserved'},ingressSettings:'ALLOW_INTERNAL_ONLY'}};
  const released = structuredClone(protectedConfig);
  released.buildConfig.source.storageSource = {...after};
  released.buildConfig.sourceProvenance.resolvedStorageSource = {...after};
  released.buildConfig.build = build.name;
  released.serviceConfig.revision = 'new-revision';
  released.serviceConfig.environmentVariables.NICO_PARTNER_TAB_PUBLICATION_ENABLED = 'enabled';
  const requests = [];
  const args = {step:{name:target,kind:'flags',forward:{flags:{NICO_PARTNER_TAB_PUBLICATION_ENABLED:'enabled'}}},pending:{name,direction:'apply',priorSource:before,configSha256:fingerprint(protectedConfig),prior:{revision:'old-revision',build:'old-build'}},released,proof:{revision:'new-revision',build:build.name,image:repository+'@'+digest,trafficPercent:100},archiveSha256:sha256(zip)};
  const setup = {args,build,after,before,zip,requests,replaceZip:false,publicBucket:false};
  args.request = async (method,address,body,bytes) => {
    assert.equal(method,'GET');
    assert.equal(body,undefined);
    requests.push(address);
    const url = new URL(address);
    if(url.hostname==='cloudbuild.googleapis.com')return build;
    if(!url.pathname.includes('/o/'))return {projectNumber:'904932511564',iamConfiguration:{publicAccessPrevention:setup.publicBucket?'inherited':'enforced',uniformBucketLevelAccess:{enabled:true}}};
    const generation = url.searchParams.get('generation');
    assert.ok(pins.some(pin=>pin.generation===generation));
    if(bytes)return setup.replaceZip&&generation===after.generation?Buffer.alloc(zip.length):zip;
    return {...after,generation,name:after.object,size:String(zip.length)};
  };
  return setup;
}

test('proves only the two generation fields changed and checks both ZIPs without mutating the record', async () => {
  const {args,before,after,requests} = fixture();
  const release = structuredClone(args.released);
  const result = await verifyFlagSourceGenerationRecovery(args);
  assert.equal(result.previousGeneration,before.generation);
  assert.equal(result.currentGeneration,after.generation);
  assert.equal(requests.filter(url=>url.includes('alt=media')).length,2);
  assert.deepEqual(args.released,release);
});

for (const [name,mutate,reason] of [
  ['changed ingress',x=>x.args.released.serviceConfig.ingressSettings='ALLOW_ALL', /PROTECTED_CONFIG_CHANGED/],
  ['wrong flag',x=>x.args.released.serviceConfig.environmentVariables.NICO_PARTNER_TAB_PUBLICATION_ENABLED='disabled', /FLAGS_MISMATCH/],
  ['changed object',x=>x.args.released.buildConfig.sourceProvenance.resolvedStorageSource.object='different.zip', /GENERATION_MISMATCH/],
  ['inconsistent source generation',x=>x.args.released.buildConfig.source.storageSource.generation=x.before.generation, /GENERATION_MISMATCH/],
  ['combined update',x=>x.args.step.kind='combined', /SCOPE_MISMATCH/],
  ['rollback',x=>x.args.pending.direction='rollback', /SCOPE_MISMATCH/],
  ['changed ZIP',x=>x.replaceZip=true, /ARCHIVE_MISMATCH/],
  ['public bucket',x=>x.publicBucket=true, /BUCKET_UNVERIFIED/],
  ['missing build provenance as observed in production',x=>{x.build.sourceProvenance={};x.build.results={};}, /BUILD_PROVENANCE_MISSING/],
  ['build points to a different source generation',x=>x.build.sourceProvenance.resolvedStorageSource.generation=x.before.generation, /BUILD_PROVENANCE_MISSING/],
  ['same digest in an unrelated image repository',x=>x.build.results.images[0].name='other/image:latest', /BUILD_PROVENANCE_MISSING/],
  ['partial traffic',x=>x.args.proof.trafficPercent=50, /RUNTIME_MISMATCH/],
]) test(`rejects ${name}`,async()=>{const state=fixture();mutate(state);await assert.rejects(verifyFlagSourceGenerationRecovery(state.args),reason);});
