import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, sha256 } from '../tools/hosting/nico-release-003.mjs';
import { verifyRr006StageOneRecords } from '../tools/production/verify-rr006-stage1-records.mjs';

const project = 'sales-management-cc116';
const base = `projects/${project}/locations/asia-northeast1`;
const target = `${base}/functions/getPartnerPublishedTabs`;
const service = `${base}/services/getpartnerpublishedtabs`;
const revision = 'getpartnerpublishedtabs-00002-rox';
const buildId = '679bb2b3-141c-489d-be3e-ee2426d6c952';
const build = `projects/904932511564/locations/asia-northeast1/builds/${buildId}`;
const operation = `${base}/operations/operation-1796920702113-6624a342395c7-49c6d64d-7ff24a32`;
const digest = 'sha256:b363ce3b344aad0d8681a6aea5a78a3f8ea8dde70524e1081c6b27d1ca99790a';
const docker = `sales--management--cc116__asia--northeast1__get_partner_published_tabs@${digest}`;
const image = `asia-northeast1-docker.pkg.dev/${project}/gcf-artifacts/${docker}`;
const priorGeneration = '1795911418955262';
const generation = '1796920703136014';
const flag = 'NICO_PARTNER_TAB_PUBLICATION_ENABLED';
const time = suffix => `2026-12-10T16:${suffix}Z`;

function fixture() {
  const pin = {bucket:'gcf-v2-sources-904932511564-asia-northeast1',object:'getPartnerPublishedTabs/function-source.zip',generation};
  const buildConfig = {build, source:{storageSource:{...pin}},sourceProvenance:{resolvedStorageSource:{...pin}}};
  const fn = {name:target,state:'ACTIVE',buildConfig,updateTime:time('39:18.261833308'),
    serviceConfig:{service,revision,environmentVariables:{[flag]:'enabled',OTHER:'held'}}};
  const prior = structuredClone(fn);
  prior.buildConfig.source.storageSource.generation = priorGeneration;
  prior.buildConfig.sourceProvenance.resolvedStorageSource.generation = priorGeneration;
  delete prior.buildConfig.build;
  delete prior.updateTime;
  delete prior.serviceConfig.revision;
  delete prior.serviceConfig.environmentVariables[flag];
  const others = Array.from({length:23}, (_, index) => ({name:`${base}/functions/fixture${index}`}));
  const rules = {name:`projects/${project}/releases/cloud.firestore`,
    rulesetName:`projects/${project}/rulesets/fixture`,updateTime:time('37:12')};
  const records = {
    inventory:{functions:[fn,...others]},
    operation:{name:operation,done:true,metadata:{verb:'update',target,
      createTime:time('38:23.179906662'),endTime:time('39:18.114482056')},response:{...structuredClone(fn),updateTime:time('38:23.182312042')}},
    build:{id:buildId,name:build,projectId:project,status:'SUCCESS',
      steps:[{entrypoint:'/cnb/lifecycle/creator',args:[image.split('@')[0] + ':version_1']}],
      createTime:time('38:23.479807742'),startTime:time('38:24.795667857'),finishTime:time('39:02.724957')},
    registry:{name:`${base}/repositories/gcf-artifacts/dockerImages/${docker}`,uri:image,uploadTime:time('38:50.372767')},
    revision:{name:`${service}/revisions/${revision}`,containers:[{image}],createTime:time('39:11.427242')},
    service:{name:service,latestReadyRevision:`${service}/revisions/${revision}`,trafficStatuses:[{revision,percent:100}]},
    rules,
    hosting:{releases:[{name:'sites/nico-factory/releases/123',version:{name:'sites/nico-factory/versions/5bcb1cbd823f82c3'}}]},
  };
  const log = (insertId, textPayload) => ({insertId,textPayload,logName:`projects/${project}/logs/cloudbuild`,
    resource:{type:'build',labels:{project_id:project,build_id:buildId}},timestamp:time('38:49')});
  const logs = [
    log('fixture-129', `source=gs://${pin.bucket}/${pin.object}#${generation}`),
    log('fixture-157', `digest=${digest}`),
  ];
  const calls = [];
  const counts = {};
  const setup = {records,logs,calls,counts,fail:{}};
  const logEvidence = Buffer.from(JSON.stringify(logs));
  setup.args = {
    accessToken:'isolated-fixture',
    baseline:{protectedConfigSha256:fingerprint(prior),
      inventory:Object.fromEntries([prior,...others].map(row => [row.name,fingerprint(row)])),
      ruleset:rules.rulesetName,rulesUpdateTime:rules.updateTime},
    logEvidence,
    logPins:{sha256:sha256(logEvidence),sourceId:logs[0].insertId,imageId:logs[1].insertId,
      sourceLineSha256:sha256(logs[0].textPayload),imageLineSha256:sha256(logs[1].textPayload)},
    fetchImpl:async (url, options) => {
      calls.push({url,options});
      const {hostname,pathname} = new URL(url);
      const key = {
        'cloudfunctions.googleapis.com':pathname.includes('/operations/')?'operation':'inventory',
        'cloudbuild.googleapis.com':'build','artifactregistry.googleapis.com':'registry',
        'run.googleapis.com':pathname.includes('/revisions/')?'revision':'service',
        'firebaserules.googleapis.com':'rules','firebasehosting.googleapis.com':'hosting',
      }[hostname];
      assert.ok(key, url);
      counts[key] = (counts[key] ?? 0) + 1;
      const value = counts[key] > 1 ? setup.later?.[key] ?? records[key] : records[key];
      return {status:200,json:async()=>structuredClone(value),...setup.fail[key]};
    },
  };
  return setup;
}

function repackLogs(f) {
  f.args.logEvidence = Buffer.from(JSON.stringify(f.logs));
  f.args.logPins.sha256 = sha256(f.args.logEvidence);
}

test('correlates official evidence through fixed GET requests and produces no release authorization', async () => {
  const f = fixture();
  const before = structuredClone(f.records);
  const result = await verifyRr006StageOneRecords(f.args);
  assert.equal(result.state,'EVIDENCE_MATCHED');
  assert.equal(result.releaseAuthorized,false);
  assert.equal(result.stage,1);
  assert.equal(result.image,image);
  assert.equal(result.currentGeneration,generation);
  assert.equal(result.previousGeneration,priorGeneration);
  assert.equal(f.calls.length,12);
  assert.ok(f.calls.every(({url,options}) => url.startsWith('https://') && options.method === 'GET' &&
    options.redirect === 'error' && options.signal instanceof AbortSignal && options.body === undefined));
  assert.deepEqual(f.records,before);
  assert.deepEqual(f.counts,{inventory:2,service:2,rules:2,hosting:2,operation:1,build:1,registry:1,revision:1});
});

for (const [name, mutate, expected] of [
  ['incomplete baseline', f=>delete f.args.baseline.inventory[target], /BASELINE_REQUIRED/],
  ['other operation', f=>f.records.operation.name += '-other', /OPERATION_MISMATCH/],
  ['operation failed', f=>f.records.operation.error = {code:13}, /OPERATION_MISMATCH/],
  ['operation in flight', f=>f.records.operation.done = false, /OPERATION_MISMATCH/],
  ['operation points to another revision', f=>f.records.operation.response.serviceConfig.revision = 'other', /OPERATION_MISMATCH/],
  ['wrong operation source generation', f=>f.records.operation.response.buildConfig.source.storageSource.generation = priorGeneration, /OPERATION_MISMATCH/],
  ['response timestamp changed by one nanosecond', f=>f.records.operation.response.updateTime = time('38:23.182312043'), /OPERATION_TIME_PIN_MISMATCH/],
  ['live timestamp changed by one nanosecond', f=>f.records.inventory.functions[0].updateTime = time('39:18.261833309'), /OPERATION_TIME_PIN_MISMATCH/],
  ['operation start changed', f=>f.records.operation.metadata.createTime = time('38:23.179906661'), /OPERATION_TIME_PIN_MISMATCH/],
  ['operation end changed', f=>f.records.operation.metadata.endTime = time('39:18.114482057'), /OPERATION_TIME_PIN_MISMATCH/],
  ['matching timestamps are not sufficient', f=>f.records.operation.response.updateTime = f.records.inventory.functions[0].updateTime, /OPERATION_TIME_PIN_MISMATCH/],
  ['another build', f=>f.records.build.id = 'different', /BUILD_MISMATCH/],
  ['Buildpacks exported to another repository', f=>f.records.build.steps[0].args[0] += '/other', /BUILD_MISMATCH/],
  ['contradictory build source', f=>f.records.build.source = {storageSource:{generation:priorGeneration}}, /BUILD_SOURCE_CONFLICT/],
  ['another artifact digest', f=>f.records.registry.uri += 'f', /REGISTRY_MISMATCH/],
  ['another image on the revision', f=>f.records.revision.containers[0].image += 'f', /REVISION_MISMATCH/],
  ['sidecar added', f=>f.records.revision.containers.push({image}), /REVISION_MISMATCH/],
  ['invalid timing window', f=>f.records.registry.uploadTime = time('40:00'), /TIME_ORDER/],
  ['nanosecond before window', f=>f.records.registry.uploadTime = time('38:24.795667856'), /TIME_ORDER/],
  ['partial traffic', f=>f.records.service.trafficStatuses[0].percent = 99, /TRAFFIC_UNVERIFIED/],
  ['traffic split', f=>f.records.service.trafficStatuses.push({revision:'other',percent:1}), /TRAFFIC_UNVERIFIED/],
  ['reconciling service', f=>f.records.service.reconciling = true, /TRAFFIC_UNVERIFIED/],
  ['changed flag', f=>f.records.inventory.functions[0].serviceConfig.environmentVariables[flag] = 'disabled', /TARGET_MISMATCH/],
  ['non-flag settings changed', f=>f.records.inventory.functions[0].serviceConfig.environmentVariables.OTHER = 'changed', /PROTECTED_CONFIG_CHANGED/],
  ['different function modified', f=>f.records.inventory.functions[1].state = 'ACTIVE', /INVENTORY_CHANGED/],
  ['functions list truncated', f=>f.records.inventory.nextPageToken = 'next', /INVENTORY_CHANGED/],
  ['duplicate inventory row', f=>f.records.inventory.functions[2] = f.records.inventory.functions[1], /INVENTORY_CHANGED/],
  ['rules switched', f=>f.records.rules.rulesetName += '-other', /RULES_CHANGED/],
  ['hosting switched', f=>f.records.hosting.releases[0].version.name += '-other', /HOSTING_CHANGED/],
  ['hosting changed during evidence window', f=>f.later = {hosting:{releases:[{...f.records.hosting.releases[0],name:'sites/nico-factory/releases/124'}]}}, /LIVE_STATE_CHANGED/],
  ['log evidence unavailable', f=>f.args.logEvidence = undefined, /LOG_HASH_MISMATCH/],
  ['log evidence changed', f=>f.args.logEvidence = Buffer.from('[]'), /LOG_HASH_MISMATCH/],
  ['pinned log entry missing', f=>{f.logs.pop();repackLogs(f);}, /LOG_COUNT/],
  ['pinned log entry duplicated', f=>{f.logs[1] = f.logs[0];repackLogs(f);}, /LOG_IDS/],
  ['log from another project', f=>{f.logs[0].resource.labels.project_id = 'other';repackLogs(f);}, /LOG_ENTRY_MISMATCH/],
  ['source log omits the pinned object', f=>{
    f.logs[0].textPayload = `source=other.zip#${generation}`;
    f.args.logPins.sourceLineSha256 = sha256(f.logs[0].textPayload);
    repackLogs(f);
  }, /LOG_ENTRY_MISMATCH/],
  ['log line contradicted', f=>{f.logs[0].textPayload += ' different';repackLogs(f);}, /LOG_ENTRY_MISMATCH/],
  ['log outside time window', f=>{f.logs[0].timestamp = time('38:01');repackLogs(f);}, /LOG_TIME/],
  ['Google refuses request without retry', f=>f.fail.build = {status:403}, /GET_FAILED build/],
  ['redirected transport result', f=>f.fail.registry = {redirected:true}, /GET_FAILED registry/],
  ['invalid JSON without leaking response internals', f=>f.fail.operation = {json:async()=>{throw Error('response internals');}}, /^Error: RR006_STAGE1_GET_FAILED operation$/],
]) {
  test(`rejects ${name}`, async () => {
    const f = fixture();
    mutate(f);
    await assert.rejects(verifyRr006StageOneRecords(f.args), expected);
    assert.ok(Object.values(f.counts).every(count => count <= 2));
    assert.ok(['operation','build','registry','revision'].every(key => (f.counts[key] ?? 0) <= 1));
  });
}
