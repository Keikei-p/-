import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {candidateRulesBlob, checkBusiness, checkRulesWindow, executeStep, liveRuleset, lock, patchFor, reconcileStep, rulesPlanHash, stagesFor} from '../tools/production/nico-release-003-functions.mjs';
import {fingerprint, origin, readCandidate, sha256} from '../tools/hosting/nico-release-003.mjs';

const testBytes = Buffer.from('synthetic stage bytes');
const originalBytes = Buffer.from('synthetic rollback bytes');
const sourcePackages = Object.fromEntries(lock.packages.map(({name,generation})=>[name,{bucket:lock.bucket,object:`test/${name}`,generation}]));
const first = lock.targets[0];
// In the isolated fixture only, use pins for synthetic objects, never real packages.
lock.packages.find(item=>item.name===first.archive).sha256 = sha256(testBytes);
first.rollbackSha256 = sha256(originalBytes);
const stages = stagesFor(sourcePackages);
const firstIndex = 4;
const firstStep = stages[firstIndex];
const imageDigest = 'sha256:'+ 'a'.repeat(64);
const root = `projects/${lock.project}/locations/${lock.region}`;
const appliedRuleset = `projects/${lock.project}/rulesets/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`;
const rulesSource = readCandidate('firestore.rules').toString();
const legacyRules = execFileSync('git',['-C',fileURLToPath(new URL('../',import.meta.url)),
  'show','23f0f2d52be3590afe3dc0433fa037a51501be99:firestore.rules'],{encoding:'utf8'});
const keys = ['tabPolicyRead','ownerTabRead','ownerTabAuthorization','optionalReportsDailyHistoryGoals','jointRankingProductPersonTeam'];
const goodChecks = (...names)=>Object.fromEntries(names.map(name=>[name,'PASS']));

function fixture(fault) {
  let active = lock.functionNames.map(name=>({name,state:'ACTIVE',environment:'GEN_2',serviceConfig:{
    revision:name === firstStep.name ? first.revision : 'existing-00001',
    environmentVariables:{PRESERVE_THIS:'always'}, service:`${root}/services/test-ranking`},
  buildConfig:{runtime:'nodejs22',source:{storageSource:first.source},sourceProvenance:{resolvedStorageSource:first.source},build:`${root}/builds/old`}}));
  const before = Object.fromEntries(active.map(record=>[record.name,fingerprint(record)]));
  const legacyFlags = Object.fromEntries(stages.map(step=>[step.name,
    Object.fromEntries(Object.keys(step.forward.flags).map(key=>[key,null])),
  ]));
  const plan = {schema:'rules-first-combined-v1',project:lock.project,candidate:lock.candidate,before,sourcePackages,legacyFlags,stages};
  const planHash = fingerprint(plan);
  const journal = {planHash,inventory:before,rules:{state:'RULES_VERIFIED',rulesPlanHash,functionsPlanSha256:planHash,appliedRuleset,proofSha256:'b'.repeat(64)},checkpointAt:new Date(Date.now()-1000).toISOString(),
    done:stages.slice(0,firstIndex).map(step=>({name:step.name.split('/').at(-1),proof:{revision:'existing-00001'}}))};
  const business = (stage,revision,inventory)=>({candidate:lock.candidate,planHash,stage,revision,
    inventorySha256:fingerprint(inventory),mode:'authenticated-production',observedAt:new Date().toISOString(),
    evidenceSha256:'d'.repeat(64),actorVerified:true,checks:goodChecks('existingLogin','selfRead','partnerCountRead','financeBoundary',keys[stage-1])});
  const saves = [];
  const patches = [];
  const approval = {candidate:lock.candidate,functionsPlanSha256:planHash,approvedForFunctionSources:true,approvedForFunctionFlags:true,
    approvedForCombinedUpdates:true,rulesCutover:{phase:'rules-verified',approvedForRules:true,exclusiveWindow:true,baselineRuleset:liveRuleset,rulesPlanHash,candidateRulesBlob,appliedRuleset,
      compatibility:{...goodChecks('officialRegularSave','officialRegularCorrection','officialPartnerCountRoute','existingLogin','oldPwa','physicalDevices','backupRestore','independentReview'),officialOrigin:origin,noNewPublicAccess:true,mode:'authenticated-production',evidenceSha256:'b'.repeat(64)},
      authenticatedPostCutover:{...goodChecks('ownerAccess','partnerDenial','independentUid','originalsPreserved','existingRevenueGoalGet','activeSecondary'),
        mode:'authenticated-production',evidenceSha256:'b'.repeat(64),observedAt:new Date().toISOString()}},
    recurringCostAdded:false,costJpy:{incurred:20,remainingWithRollback:200,approvedCeiling:500,usdJpy:160,taxRate:0.1,taxEvidenceSha256:'b'.repeat(64),
      stages:Array.from({length:9},(_,index)=>({stage:index+1,forward:10,rollback:10,forwardFreeMinutes:60,rollbackFreeMinutes:60})),
      freeTier:{pool:'e2-standard-2-default',confirmedAvailable:1080,exclusiveBudgetWindow:true,evidenceSha256:'d'.repeat(64)},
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
        return {...fn,updateTime:'new',serviceConfig:{...fn.serviceConfig,revision:`test-ranking-0000${patches.length+1}`,
          environmentVariables:body.serviceConfig.environmentVariables},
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
    if (url.hostname === 'firebaserules.googleapis.com') {
      if (url.pathname.includes('/rulesets/')) return fault==='rules' ?
        {name:liveRuleset,source:{files:[{name:'firestore.rules',content:legacyRules}]}} :
        {name:appliedRuleset,source:{files:[{name:'firestore.rules',content:fault==='wrongRulesBlob'?'unexpected':rulesSource}]}};
      return {rulesetName:fault==='rules'?liveRuleset:appliedRuleset,updateTime:'2025-12-03T00:00:00Z'};
    }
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
  function run(direction='apply',manual=`CONFIRM_NICO_${direction==='apply'?'FUNCTION_STAGE':'FUNCTION_ROLLBACK'} ${firstIndex+1} ${first.name} ${planHash}`) {
    return executeStep({...options,direction,manual,approval,previousBusiness:business(firstIndex,'existing-00001',before)});
  }
  return {run,journal,patches,saves,planHash,setFault:value=>{fault=value;},reconcile:()=>reconcileStep(options),
    next:receipt=>executeStep({...options, direction:'apply',manual:`CONFIRM_NICO_FUNCTION_STAGE ${firstIndex+2} ${stages[firstIndex+1].name.split('/').at(-1)} ${planHash}`,
      approval,previousBusiness:receipt}),approval,business,
    rulesWindow:()=>checkRulesWindow({...options,approval})};
}

test('six combined updates follow three flag-only callables and preserve the dependency order', () => {
  assert.equal(stages.filter(step=>step.kind==='combined').length,6);
  const flags = stages.filter(step=>step.kind==='flags');
  assert.equal(flags.length,3);
  assert.deepEqual(flags.slice(0,3).map(step=>step.name.split('/').at(-1)),
    ['getPartnerPublishedTabs','getOwnerPartnerTabPublication','setOwnerPartnerTabPublication']);
  assert.equal(stages[3].forward.flags.NICO_PARTNER_OPTIONAL_TAB_DATA_VERIFIED,'enabled');
  assert.equal(stages.at(-1).forward.flags.HUB_OWNER_COUNT_CORRECTION_V3_ENABLED,'enabled');
  assert.throws(() => stagesFor({...sourcePackages,[first.archive]:{...sourcePackages[first.archive],generation:'0'}}),/INVALID_FIXED/);
});

test('one combined PATCH and rollback covers exact source generation and intended flags', async () => {
  const f = fixture();
  const output = await f.run();
  assert.equal(output.trafficPercent,100);
  assert.equal(output.image,'repo/app@'+imageDigest);
  assert.equal(f.journal.done.length,firstIndex+1);
  assert.equal(f.patches[0].url.searchParams.get('updateMask'),'buildConfig.source,serviceConfig.environmentVariables');
  assert.deepEqual(f.patches[0].body.serviceConfig.environmentVariables,{PRESERVE_THIS:'always',...firstStep.forward.flags});
  await f.run('rollback');
  assert.equal(f.journal.done.length,firstIndex);
  assert.deepEqual(f.patches[1].body.buildConfig.source.storageSource,first.source);
  assert.deepEqual(f.patches[1].body.serviceConfig.environmentVariables,{PRESERVE_THIS:'always'});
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
  assert.equal(f.saves.at(-1).done.length,firstIndex+1);
  assert.equal(f.saves.at(-1).pending,undefined);
});

test('terminal error plus exact prior Cloud state clears the wait marker without retrying', async () => {
  const f = fixture('failedBeforeChange');
  await assert.rejects(f.run(),/FUNCTION_OPERATION_FAILED/);
  assert.equal((await f.reconcile()).state,'PREVIOUS');
  assert.equal(f.journal.done.length,firstIndex);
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
  assert.equal(f.saves.at(-1).done.length,firstIndex);
});

test('the next deployment rejects missing, synthetic or wrong-revision business results', async () => {
  const f = fixture();
  const step = await f.run();
  const receipt = f.business(firstIndex+1,step.revision,f.journal.inventory);
  assert.doesNotThrow(()=>checkBusiness(receipt,{planHash:f.planHash,stage:firstIndex+1,revision:step.revision,
    inventorySha256:step.inventorySha256,checkpointAt:step.checkpointAt}));
  for (const changed of [undefined,{...receipt,mode:'emulator'},{...receipt,revision:'wrong'},{...receipt,checks:{financeBoundary:'PASS'}}]) {
    await assert.rejects(f.next(changed),/BUSINESS_EVIDENCE_REQUIRED/);
    assert.equal(f.patches.length,1);
  }
  f.setFault('privacy');
  await assert.rejects(f.next(receipt),/PRIVATE_STORAGE_UNVERIFIED/);
  assert.equal(f.patches.length,1);
});

test('an incomplete or unsupported credit budget and an old or wrong Rules release block the patch', async () => {
  const a = fixture();
  a.approval.costJpy.stages.pop();
  await assert.rejects(a.run(),/FULL_COMBINED_STAGE_COST_REVIEW_REQUIRED/);
  const b = fixture('rules');
  await assert.rejects(b.run(),/LIVE_EXPECTED_RULES_NOT_VERIFIED/);
  const c = fixture('wrongRulesBlob');
  await assert.rejects(c.run(),/LIVE_RULES_BLOB_MISMATCH/);
  const d = fixture();
  d.approval.costJpy.freeTier.confirmedAvailable=1079;
  await assert.rejects(d.run(),/ACCOUNT_FREE_MINUTES_NOT_VERIFIED/);
  const e = fixture();
  e.approval.costJpy.approvedCeiling=501;
  await assert.rejects(e.run(),/COST_EVIDENCE_MISMATCH/);
  assert.equal(a.patches.length+b.patches.length+c.patches.length+d.patches.length+e.patches.length,0);
});

test('pre-Rules window validates compatibility without writing and rejects a partial prior rollout', async () => {
  const f = fixture('rules');
  f.approval.rulesCutover.phase='compatibility-verified';
  await assert.rejects(f.rulesWindow(),/RULES_WINDOW_INDEPENDENT_COMPATIBILITY_EVIDENCE_REQUIRED/);
  f.journal.done=[];
  const result = await f.rulesWindow();
  assert.equal(result.state,'READY_FOR_REVIEWED_MANUAL_RULES_SWITCH');
  assert.equal(result.writes,0);
  f.approval.rulesCutover.compatibility.officialRegularSave='UNVERIFIED';
  await assert.rejects(f.rulesWindow(),/RULES_WINDOW_INDEPENDENT_COMPATIBILITY_EVIDENCE_REQUIRED/);
  assert.equal(f.patches.length,0);
});

test('a nonexistent goal or eligible secondary requires an explicit independent absence decision', async () => {
  const f = fixture();
  const proof = f.approval.rulesCutover;
  proof.authenticatedPostCutover.existingRevenueGoalGet='NO_EXISTING_DOCUMENT';
  proof.authenticatedPostCutover.activeSecondary='NO_ELIGIBLE_ACCOUNT';
  await assert.rejects(f.run(),/VERIFIED_RULES_CUTOVER_AND_AUTHENTICATED_EVIDENCE_REQUIRED/);
  const disposition = {accepted:true,evidenceSha256:'e'.repeat(64)};
  proof.independentAbsenceDecision = {existingRevenueGoalGet:disposition,activeSecondary:disposition};
  assert.equal((await f.run()).state,'APPLIED');
});

test('no function activation without the exact independently verified Rules journal', async () => {
  for (const mutate of [j=>{delete j.rules},j=>{j.rules.state='AUTHENTICATED_PROOF_PENDING'},j=>{j.rules.proofSha256='0'.repeat(64)}]) {
    const f=fixture();mutate(f.journal);
    await assert.rejects(f.run(),/RULES_OPERATOR_VERIFIED_CHECKPOINT_REQUIRED/);
    assert.equal(f.patches.length,0);
  }
});
