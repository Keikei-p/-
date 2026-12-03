import assert from 'node:assert/strict';
import test from 'node:test';
import {executeStep, lock, patchFor, stagesFor} from '../tools/production/nico-release-003-functions.mjs';
import {fingerprint, sha256} from '../tools/hosting/nico-release-003.mjs';

const testBytes = Buffer.from('synthetic stage bytes');
const originalBytes = Buffer.from('synthetic rollback bytes');
const sourcePackages = Object.fromEntries(lock.packages.map(({name,generation})=>[name,{bucket:lock.bucket,object:`test/${name}`,generation}]));
const first = lock.targets[0];
// In the isolated fixture only, use pins for synthetic objects, never real packages.
lock.packages.find(item=>item.name===first.archive).sha256 = sha256(testBytes);
first.rollbackSha256 = sha256(originalBytes);
const stages = stagesFor(sourcePackages);
const firstStep = stages[0];
const imageDigest = 'sha256:'+ 'a'.repeat(64);
const root = `projects/${lock.project}/locations/${lock.region}`;

function fixture(fault) {
  let active = lock.functionNames.map(name=>({name,state:'ACTIVE',environment:'GEN_2',serviceConfig:{
    revision:name === firstStep.name ? first.revision : 'existing-00001',
    environmentVariables:{PRESERVE_THIS:'always'}, service:`${root}/services/test-ranking`},
  buildConfig:{runtime:'nodejs22',source:{storageSource:first.source},sourceProvenance:{resolvedStorageSource:first.source},build:`${root}/builds/old`}}));
  const before = Object.fromEntries(active.map(record=>[record.name,fingerprint(record)]));
  const legacyFlags = Object.fromEntries(stages.filter(step=>step.kind==='flags').map(step=>[step.name,
    Object.fromEntries(Object.keys(step.forward.flags).map(key=>[key,null])),
  ]));
  const plan = {project:lock.project,candidate:lock.candidate,before,sourcePackages,legacyFlags,stages};
  const planHash = fingerprint(plan);
  const journal = {planHash,inventory:before,done:[]};
  const saves = [];
  const patches = [];
  const approval = {candidate:lock.candidate,functionsPlanSha256:planHash,approvedForFunctionSources:true,approvedForFunctionFlags:true,
    recurringCostAdded:false,costJpy:{incurred:20,remainingWithRollback:120,approvedCeiling:200},
    evidence:Object.fromEntries(['finance','fixedArchives','oldClients','backupRestore','independentReview','costReview']
      .map(key=>[key,'isolated synthetic evidence']))};
  const request = async (method,address,body,bytes) => {
    const url = new URL(address);
    if (method === 'PATCH') {
      assert.equal(saves.at(-1).pending.name,first.name);
      patches.push({url,body});
      const previous = active.find(fn=>fn.name === firstStep.name);
      const targetSource = body.buildConfig.source.storageSource;
      active = active.map(fn=>{
        if (fn.name !== firstStep.name) return fault === 'other' ? {...fn,state:'OFFLINE'} : fn;
        return {...fn,updateTime:'new',serviceConfig:{...fn.serviceConfig,revision:`test-ranking-0000${patches.length+1}`},
          buildConfig:{...fn.buildConfig,source:body.buildConfig.source,sourceProvenance:{resolvedStorageSource:targetSource},
            build:`${root}/builds/${patches.length+1}abc`}};
      });
      assert.equal(previous.serviceConfig.environmentVariables.PRESERVE_THIS,'always');
      return {name:`${root}/operations/test-${patches.length}`};
    }
    assert.equal(method,'GET');
    if (url.href.includes('/locations/-/functions')) return {functions:structuredClone(active)};
    if (url.pathname.includes('/operations/')) return {done:true};
    if (url.hostname === 'storage.googleapis.com') {
      if (!url.pathname.includes('/o/')) return {projectNumber:lock.number,iamConfiguration:{
        publicAccessPrevention:fault==='privacy'?'inherited':'enforced',uniformBucketLevelAccess:{enabled:true}}};
      const generation = url.searchParams.get('generation');
      const buffer = generation === first.source.generation ? originalBytes : testBytes;
      if (bytes) return fault === 'corrupt' ? Buffer.from('wrong ZIP') : buffer;
      return {bucket:lock.bucket,size:buffer.length,generation,name:decodeURIComponent(url.pathname.split('/o/')[1])};
    }
    const current = active.find(fn=>fn.name === firstStep.name);
    const revision = current.serviceConfig.revision;
    if (url.hostname === 'cloudbuild.googleapis.com') {
      return {status:'SUCCESS',sourceProvenance:{resolvedStorageSource:current.buildConfig.sourceProvenance.resolvedStorageSource},
        results:{images:[{digest:imageDigest}]}};
    }
    if (url.pathname.includes('/revisions/')) return {containers:[{image:'repo/app@'+imageDigest}]};
    if (url.hostname === 'run.googleapis.com') return {latestReadyRevision:`${root}/services/test-ranking/revisions/${revision}`,
      trafficStatuses:[{percent:fault==='traffic'?90:100,revision}]};
    throw Error(`unexpected ${address}`);
  };
  function run(direction='apply',manual=`CONFIRM_NICO_${direction==='apply'?'FUNCTION_STAGE':'FUNCTION_ROLLBACK'} 1 ${first.name} ${planHash}`) {
    return executeStep({request,bundle:{plan,planHash},journal,direction,manual,approval,save:item=>saves.push(structuredClone(item))});
  }
  return {run,journal,patches,saves};
}

test('six source-only stages precede separately scoped flags, including three existing callables', () => {
  assert.equal(stages.filter(step=>step.kind==='source').length,6);
  const flags = stages.filter(step=>step.kind==='flags');
  assert.equal(flags.length,9);
  assert.deepEqual(flags.slice(0,3).map(step=>step.name.split('/').at(-1)),
    ['getPartnerPublishedTabs','getOwnerPartnerTabPublication','setOwnerPartnerTabPublication']);
  assert.equal(flags[3].forward.flags.NICO_PARTNER_OPTIONAL_TAB_DATA_VERIFIED,'enabled');
  assert.equal(flags.at(-1).forward.flags.HUB_OWNER_COUNT_CORRECTION_V3_ENABLED,'enabled');
  assert.throws(() => stagesFor({...sourcePackages,[first.archive]:{...sourcePackages[first.archive],generation:'0'}}),/INVALID_FIXED/);
});

test('source-only PATCH, recorded revision/image/traffic, and reverse using the exact old generation', async () => {
  const f = fixture();
  const output = await f.run();
  assert.equal(output.trafficPercent,100);
  assert.equal(output.image,'repo/app@'+imageDigest);
  assert.equal(f.journal.done.length,1);
  assert.equal(f.patches[0].url.searchParams.get('updateMask'),'buildConfig.source');
  assert.deepEqual(Object.keys(f.patches[0].body),['name','buildConfig']);
  await f.run('rollback');
  assert.equal(f.journal.done.length,0);
  assert.deepEqual(f.patches[1].body.buildConfig.source.storageSource,first.source);
});

test('flags have only the reviewed environment keys and preserve all other values', () => {
  const step = stages.find(item=>item.kind==='flags');
  const fn = {name:step.name,state:'ACTIVE',environment:'GEN_2',serviceConfig:{environmentVariables:{KEEP:'stays'}}};
  const change = patchFor(step,fn,step.forward);
  assert.equal(change.updateMask,'serviceConfig.environmentVariables');
  assert.deepEqual(change.body.serviceConfig.environmentVariables,{KEEP:'stays',NICO_PARTNER_TAB_PUBLICATION_ENABLED:'enabled'});
  const undone = patchFor(step,{...fn,serviceConfig:{environmentVariables:change.body.serviceConfig.environmentVariables}},
    {flags:{NICO_PARTNER_TAB_PUBLICATION_ENABLED:null}});
  assert.deepEqual(undone.body.serviceConfig.environmentVariables,{KEEP:'stays'});
  assert.throws(() => patchFor(step,fn,{flags:{UNREVIEWED:'enabled'}}),/FLAG_SCOPE_CHANGED/);
});

for (const [fault, pattern] of [['privacy',/PRIVATE_STORAGE_UNVERIFIED/],['corrupt',/FIXED_STORAGE_ZIP_SHA256/],
  ['traffic',/FUNCTION_TRAFFIC_UNVERIFIED/],['other',/NON_TARGET_FUNCTION_OR_SETTINGS_CHANGED/]]) {
  test(`${fault} stops and any uncertain submitted stage blocks retries`, async () => {
    const f = fixture(fault);
    await assert.rejects(f.run(),pattern);
    if (fault === 'privacy' || fault === 'corrupt') {
      assert.equal(f.patches.length,0);
      assert.equal(f.journal.pending,undefined);
    } else {
      assert.equal(f.patches.length,1);
      assert.ok(f.journal.pending.operation);
      await assert.rejects(f.run(),/PENDING_FUNCTION_PLAN/);
    }
  });
}

test('wrong manual step fails before the first cloud request', async () => {
  const f = fixture();
  await assert.rejects(f.run('apply','CONFIRM_NICO_FUNCTION_STAGE'),/MANUAL_CONFIRMATION_REQUIRED/);
  assert.equal(f.saves.length,0);
});
