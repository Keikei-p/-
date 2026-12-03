import assert from 'node:assert/strict';
import test from 'node:test';
import {checkBusiness, executeStep, liveRuleset, lock, patchFor, reconcileStep, stagesFor} from '../tools/production/nico-release-003-functions.mjs';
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
    liveRuleset,preRulesFinance:{reviewed:true,noNewPartnerMoneyPath:true,existingRevenueGoalGetDenied:true,
      independentUidDenied:true,activeSecondaryDenied:true,evidenceSha256:'b'.repeat(64)},
    recurringCostAdded:false,costJpy:{incurred:20,remainingWithRollback:2000,approvedCeiling:2100,usdJpy:160,
      stages:Array.from({length:15},(_,index)=>({stage:index+1,forward:60,rollback:60})),
      otherForward:5,otherRollback:5,asOf:new Date().toISOString(),billingEvidenceSha256:'c'.repeat(64),fxEvidenceSha256:'e'.repeat(64)},
    evidence:Object.fromEntries(['finance','fixedArchives','oldClients','backupRestore','independentReview','costReview']
      .map(key=>[key,'isolated synthetic evidence']))};
  const request = async (method,address,body,bytes) => {
    const url = new URL(address);
    if (method === 'PATCH') {
      assert.equal(saves.at(-1).pending.name,first.name);
      patches.push({url,body});
      const previous = active.find(fn=>fn.name === firstStep.name);
      const targetSource = body.buildConfig.source.storageSource;
      if (fault === 'failedBeforeChange') return {name:`${root}/operations/test-${patches.length}`};
      active = active.map(fn=>{
        if (fn.name !== firstStep.name) return fault === 'other' ? {...fn,state:'OFFLINE'} : fn;
        return {...fn,updateTime:'new',serviceConfig:{...fn.serviceConfig,revision:`test-ranking-0000${patches.length+1}`},
          buildConfig:{...fn.buildConfig,source:body.buildConfig.source,sourceProvenance:{resolvedStorageSource:targetSource},
            build:`${root}/builds/${patches.length+1}abc`}};
      });
      assert.equal(previous.serviceConfig.environmentVariables.PRESERVE_THIS,'always');
      if (fault === 'lost' || fault === 'ambiguous') throw Error('response lost');
      return {name:`${root}/operations/test-${patches.length}`};
    }
    assert.equal(method,'GET');
    if (url.href.includes('/locations/-/functions')) return {functions:structuredClone(active)};
    const operation = {name:`${root}/operations/test-${patches.length}`,done:true,
      metadata:{target:firstStep.name,verb:'update',createTime:new Date().toISOString()},
      ...(fault === 'failedBeforeChange' ? {error:{code:13}} : {})};
    if (url.pathname.includes('/operations/')) return operation;
    if (url.pathname.endsWith('/operations')) return {operations:fault === 'ambiguous' ?
      [operation,{...operation,name:`${root}/operations/other`}]:[operation]};
    if (url.hostname === 'firebaserules.googleapis.com') return {rulesetName:fault==='rules'?'other':liveRuleset};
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
      trafficStatuses:[{percent:fault==='traffic'&&patches.length?90:100,revision}]};
    throw Error(`unexpected ${address}`);
  };
  const options = {request,bundle:{plan,planHash},journal,save:item=>saves.push(structuredClone(item))};
  function run(direction='apply',manual=`CONFIRM_NICO_${direction==='apply'?'FUNCTION_STAGE':'FUNCTION_ROLLBACK'} 1 ${first.name} ${planHash}`) {
    return executeStep({...options,direction,manual,approval});
  }
  return {run,journal,patches,saves,planHash,setFault:value=>{fault=value;},reconcile:()=>reconcileStep(options),
    next:receipt=>executeStep({...options, direction:'apply',manual:`CONFIRM_NICO_FUNCTION_STAGE 2 ${lock.targets[1].name} ${planHash}`,
      approval,previousBusiness:receipt}),approval};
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

test('a lost PATCH response is reconciled by a unique Cloud operation and the actual new checkpoint, without another PATCH', async () => {
  const f = fixture('lost');
  await assert.rejects(f.run(),/response lost/);
  const result = await f.reconcile();
  assert.equal(result.state,'APPLIED');
  assert.equal(f.patches.length,1);
  assert.equal(f.saves.at(-1).done.length,1);
  assert.equal(f.saves.at(-1).pending,undefined);
});

test('terminal error plus exact prior Cloud state clears the wait marker without retrying', async () => {
  const f = fixture('failedBeforeChange');
  await assert.rejects(f.run(),/FUNCTION_OPERATION_FAILED/);
  assert.equal((await f.reconcile()).state,'PREVIOUS');
  assert.equal(f.journal.done.length,0);
  assert.equal(f.patches.length,1);
});

test('ambiguous operation or drift leaves the pending checkpoint untouched', async () => {
  for (const fault of ['ambiguous','other']) {
    const f = fixture(fault);
    await assert.rejects(f.run());
    const pending = structuredClone(f.journal.pending);
    const saved = f.saves.length;
    assert.equal((await f.reconcile()).state,'UNKNOWN');
    assert.deepEqual(f.journal.pending,pending);
    assert.equal(f.saves.length,saved);
    assert.equal(f.patches.length,1);
  }
});

test('a delayed runtime proof can recover the applied stage using only GET', async () => {
  const f = fixture('traffic');
  await assert.rejects(f.run(),/FUNCTION_TRAFFIC_UNVERIFIED/);
  f.setFault(undefined);
  assert.equal((await f.reconcile()).state,'APPLIED');
  assert.equal(f.patches.length,1);
});

test('a lost rollback response reconciles the reverted source and leaves no applied stage', async () => {
  const f = fixture();
  await f.run();
  f.setFault('lost');
  await assert.rejects(f.run('rollback'),/response lost/);
  assert.equal((await f.reconcile()).direction,'rollback');
  assert.deepEqual(f.patches[1].body.buildConfig.source.storageSource,first.source);
  assert.equal(f.patches.length,2);
  assert.equal(f.saves.at(-1).done.length,0);
});

test('the next deployment rejects missing, synthetic or wrong-revision business results', async () => {
  const f = fixture();
  const step = await f.run();
  const receipt = {candidate:lock.candidate,planHash:f.planHash,stage:1,revision:step.revision,
    inventorySha256:step.inventorySha256,mode:'authenticated-production',observedAt:new Date().toISOString(),
    evidenceSha256:'d'.repeat(64),actorVerified:true,
    checks:{existingLogin:'PASS',selfRead:'PASS',partnerCountRead:'PASS',financeBoundary:'PASS',rankingDeniedWhileDisabled:'PASS'}};
  assert.doesNotThrow(()=>checkBusiness(receipt,{planHash:f.planHash,stage:1,revision:step.revision,
    inventorySha256:step.inventorySha256,checkpointAt:step.checkpointAt}));
  for (const changed of [undefined,{...receipt,mode:'emulator'},{...receipt,revision:'wrong'},{...receipt,checks:{financeBoundary:'PASS'}}]) {
    await assert.rejects(f.next(changed),/BUSINESS_EVIDENCE_REQUIRED/);
    assert.equal(f.patches.length,1);
  }
  f.setFault('privacy');
  await assert.rejects(f.next(receipt),/PRIVATE_STORAGE_UNVERIFIED/);
  assert.equal(f.patches.length,1);
});

test('an incomplete rollback budget or an unexpected live Rules release blocks the first patch', async () => {
  const a = fixture();
  a.approval.costJpy.stages.pop();
  await assert.rejects(a.run(),/FULL_15_STAGE_COST_REVIEW_REQUIRED/);
  const b = fixture('rules');
  await assert.rejects(b.run(),/LIVE_RULES_CHANGED_REVIEW_REQUIRED/);
  assert.equal(a.patches.length+b.patches.length,0);
});
