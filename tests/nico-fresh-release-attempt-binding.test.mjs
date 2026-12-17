import {technicalRecoveryFixture} from './fixtures/rr006-technical-recovery.mjs';
import {recoveryPolicyFixedMain,recoveryPolicyStages} from '../tools/production/rr006-recovery-policy.mjs';

// Synthetic Owner/Muse objects below exercise authorization rejection. They are
// never written to GitHub/Drive and are not approvals for production.
async function commonRecoveryCase(stage=2,unsigned=true){
 const f=technicalRecoveryFixture({stage,unsigned}),{bundle,journal:initial}=successorFixture();
 const step=bundle.plan.stages[stage-1],target=f.records.inventory.functions[0];
 Object.assign(target.serviceConfig.environmentVariables,step.forward.flags);
 Object.assign(f.records.operation.response.serviceConfig.environmentVariables,step.forward.flags);
 const preserved=structuredClone(target);
 delete preserved.updateTime;delete preserved.serviceConfig.revision;delete preserved.buildConfig.build;
 for(const key of Object.keys(step.forward.flags))delete preserved.serviceConfig.environmentVariables[key];
 preserved.buildConfig.source.storageSource.generation=f.dossier.archives.before.source.generation;
 preserved.buildConfig.sourceProvenance.resolvedStorageSource.generation=f.dossier.archives.before.source.generation;
 const journal={...structuredClone(initial),done:f.journal.done,inventory:f.journal.inventory,rules:f.journal.rules,
  attemptedStages:Array.from({length:stage},(_,i)=>({direction:'apply',stage:i+1})),individualWriterExposed:stage>=10,
  pending:{...f.journal.pending,configSha256:fingerprint(preserved)}};
 const store=isolatedJournalStore();let writes=0,conflict=false;
 const request=(method,address,...args)=>{
  if(address.includes(encodeURIComponent(freshReleaseJournalObject))||address.includes('upload/storage/')){
   if(method==='POST'){writes++;if(conflict)throw Error('HTTP_412');}
   return store(method,address,...args);
  }
  return f.request(method,address,...args);
 };
 const coordinator=freshReleaseCoordinator(request,bundle,initial),initialized=await coordinator.initialize();
 const claim=await coordinator.claim('functions-apply',initialized.generation);
 // Seed only the in-memory cloud double with an interrupted operator's state.
 // Normal checkpoint history restrictions remain exercised by existing tests.
 await store('POST','https://storage.googleapis.com/upload/storage/v1/b/'+lock.bucket+'/o?name='+
  encodeURIComponent(freshReleaseJournalObject)+'&ifGenerationMatch='+claim.generation,
  {...claim.state,journal,claim:{...claim.state.claim,checkpointCount:1}});
 const held=await coordinator.read();
 const actual=held.state.journal;
 Object.assign(f.dossier,{planHash:bundle.planHash,binding:actual.attemptBindingSha256,
  generation:held.generation,claimId:claim.state.claim.id,journalSha256:fingerprint(actual)});
 const auth=successorAuthorization(bundle,initial),codeRevision='c'.repeat(40);
 auth.reviewedPr.merge_commit_sha=recoveryPolicyFixedMain;
 auth.approval.rulesCutover.reviewedMainSha=recoveryPolicyFixedMain;
 const design={schema:'nico-rr006-common-recovery-design-review-v1',reviewer:'Muse',independentOfImplementation:true,
  result:'PASS',blockingFindings:[],reviewedAt:new Date().toISOString(),
  scope:{fixedMain:recoveryPolicyFixedMain,codeRevision,planHash:bundle.planHash,binding:actual.attemptBindingSha256,stages:recoveryPolicyStages},
  checks:Object.fromEntries(['fixedMainCompatibility','oneCas','noRedeploy','authorization','stageScope','cost','originalProtection'].map(k=>[k,'PASS']))};
 const designAuditBytes=Buffer.from(JSON.stringify(design)),designReviewSha256=sha256(designAuditBytes);
 auth.approval.recoveryCompatibility={schema:'nico-rr006-recovery-compatibility-v1',fixedMain:recoveryPolicyFixedMain,
  codeRevision,designReviewSha256,recoveryPr:851,stages:recoveryPolicyStages};
 const dossierSha256=fingerprint(f.dossier),stageRecovery={schema:'nico-rr006-stage-recovery-authorization-v1',
  fixedMain:recoveryPolicyFixedMain,codeRevision,designReviewSha256,recoveryPr:851,dossierSha256,
  costPlanSha256:fingerprint(auth.approval.costJpy)};
 const evidence={dossier:f.dossier,designAuditBytes,releaseApproval:auth.approval,costReviewBytes:auth.reportBytes,
  billingBytes:auth.billingBytes,reviewedPr:auth.reviewedPr,ownerCommentId:'12345',...f.evidence};
 if(unsigned){
  const audit=JSON.parse(evidence.auditBytes);audit.dossierSha256=dossierSha256;
  evidence.auditBytes=Buffer.from(JSON.stringify(audit));
  Object.assign(stageRecovery,{explicitRiskAccepted:true,residualRisk:f.approval.residualRisk,
   independentReviewSha256:sha256(evidence.auditBytes)});
 }
 const approval={attemptBindingSha256:actual.attemptBindingSha256,generation:held.generation,claimId:claim.state.claim.id,
  operation:'functions-apply',journalSha256:fingerprint(actual),previousOperatorStopped:true,independentReview:'PASS',
  evidenceSha256:dossierSha256,reviewedAt:new Date().toISOString(),stageRecovery};
 const args={generation:held.generation,claimId:claim.state.claim.id,
  manual:`CONFIRM_NICO_RR006_HANDOFF ${actual.attemptBindingSha256} ${held.generation} ${claim.state.claim.id}`,
  readVerifiedApproval:async()=>approval,stageEvidence:evidence};
 return {coordinator,args,approval,evidence,held,f,bundle,writes:()=>writes,conflict:()=>{conflict=true;}};
}

for(const stage of [2,3,10,11])for(const unsigned of [false,true])test('common stage '+stage+' / '+(unsigned?'unsigned':'structured')+' uses one CAS and refuses replay',async()=>{
 const f=await commonRecoveryCase(stage,unsigned),before=f.writes();
 const result=await f.coordinator.handoff(f.args);
 assert.equal(f.writes()-before,1);assert.equal(result.state.phase,'idle');assert.equal(result.state.claim,null);
 assert.equal(result.state.journal.done.length,stage);assert.equal(result.state.journal.pending,undefined);
 assert.equal(result.state.journal.sourceLineage.at(-1).ownerCommentId,'12345');
 assert.equal(result.state.journal.sourceLineage.at(-1).dossierSha256,f.approval.stageRecovery.dossierSha256);
 await assert.rejects(f.coordinator.handoff(f.args),/CLAIM_MISMATCH/);
 assert.equal(f.writes()-before,1);
});

for(const [name,mutate] of [
 ['missing design bytes',f=>delete f.evidence.designAuditBytes],
 ['wrong Owner source',f=>delete f.evidence.ownerCommentId],
 ['different approved code',f=>f.approval.stageRecovery.codeRevision='0'.repeat(40)],
 ['missing compatibility policy',f=>delete f.evidence.releaseApproval.recoveryCompatibility],
 ['unaccepted risk',f=>f.approval.stageRecovery.explicitRiskAccepted=false],
 ['stale generation',f=>f.args.generation='999'],
 ['wrong claim',f=>f.args.claimId='other'],
 ['operator still active',f=>f.approval.previousOperatorStopped=false],
 ['expired cost evidence',f=>f.evidence.releaseApproval.costJpy.asOf='2020-01-01T00:00:00Z'],
 ['raw audit tampered',f=>f.evidence.auditBytes=Buffer.from('tampered')],
 ['non-target drift',f=>f.f.records.inventory.functions[1].state='FAILED'],
])test('common recovery preserves pending and issues no CAS for '+name,async()=>{
 const f=await commonRecoveryCase(),before=f.writes();mutate(f);
 await assert.rejects(f.coordinator.handoff(f.args));
 assert.equal(f.writes(),before);assert.deepEqual(await f.coordinator.read(),f.held);
});

test('common recovery CAS conflict leaves the pending claim and never retries',async()=>{
 const f=await commonRecoveryCase(),before=f.writes();f.conflict();
 await assert.rejects(f.coordinator.handoff(f.args),/HTTP_412/);
 assert.equal(f.writes()-before,1);assert.deepEqual(await f.coordinator.read(),f.held);
});
import assert from 'node:assert/strict';
import test from 'node:test';
import {bindFreshAttempt,candidateRulesBlob,checkRulesWindow,executeStep,freshReleaseCoordinator,dispatchHostingOnce,validateHostingDispatchClaim,hostingDispatchEvidenceGeneration,freshReleaseJournalObject,freshReleaseSave,inspectFreshFunctionsBaseline,lock,rulesPlanHash,naturalRulesWindow,stagesFor,validateFreshApproval,reviewCompatibleSuccessor,compatibleSuccessorCostEnvelope,compatibleStagesFor,compatibleRecoveryStages,prepareCompatibleFunctionsPlan,patchFor,reconcileStep,compatibleSourcePins,bindCompatibleAttempt,functionTransport,runCompatibleOperation,verifyCompatibleFinalInventory,readCompatibleHostingEvidence} from '../tools/production/nico-release-003-functions.mjs';
import {applyRules,rollbackRules,reconcileInterruptedRules} from '../tools/production/nico-release-003-rules.mjs';
import {fingerprint,reconcileInterruptedHosting,rollbackHosting,sha256,readCandidate,runCompatibleHosting,lock as hostingLock} from '../tools/hosting/nico-release-003.mjs';

function fixture(){
 const sourcePackages=Object.fromEntries(lock.packages.map(p=>[p.name,{bucket:lock.bucket,object:'fixture/'+p.name+'.zip',generation:p.generation}]));
 const plan={schema:'rules-first-combined-v1',project:lock.project,candidate:lock.candidate,sourcePackages,before:{fixture:'baseline'},stages:stagesFor(sourcePackages)};
 const bundle={plan,planHash:fingerprint(plan)};
 const journal={planHash:bundle.planHash,done:[],inventory:structuredClone(plan.before)};
 const identity={attempt:'rr006-20261210',nonce:'12345678-1234-4123-8123-123456789abc',createdAt:'2026-12-01T00:00:00Z'};
 return {bundle,journal,identity};
}
test('fresh attempt binds exact plans and baseline without altering source journal',()=>{
 const {bundle,journal,identity}=fixture();
 const copy=structuredClone(journal);
 const bound=bindFreshAttempt(bundle,journal,identity);
 assert.deepEqual(journal,copy);
 assert.equal(bound.attemptBinding.functionsPlanSha256,bundle.planHash);
 assert.equal(bound.attemptBinding.baselineInventorySha256,fingerprint(bundle.plan.before));
 assert.equal(bound.attemptBindingSha256,fingerprint(bound.attemptBinding));
 assert.notEqual(bindFreshAttempt(bundle,journal,{...identity,nonce:'22345678-1234-4123-8123-123456789abc'}).attemptBindingSha256,bound.attemptBindingSha256);
});
test('old, started, rolled-back, pending or modified journals cannot be rebound',()=>{
 const {bundle,journal,identity}=fixture();
 for(const bad of [{...journal,rules:{state:'ROLLED_BACK'}},{...journal,pending:{}},{...journal,inventory:{}},{...journal,attemptBinding:{}},{...journal,done:[{name:'getPartnerPublishedTabs'}]}]){
  assert.throws(()=>bindFreshAttempt(bundle,bad,identity));
 }
 assert.throws(()=>bindFreshAttempt(bundle,journal,{...identity,attempt:'rr005-retry-20261205'}));
 assert.throws(()=>bindFreshAttempt(bundle,journal,{...identity,nonce:'invalid'}));
});
test('binding never authorizes release and tampering stops before network',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 let calls=0;
 const request=async()=>{calls++;throw Error('unexpected network');};
 await assert.rejects(checkRulesWindow({request,bundle,journal:bound,approval:{}}),/FRESH_ATTEMPT_REVIEW_NOT_CONNECTED/);
 await assert.rejects(executeStep({request,bundle,journal:bound,direction:'apply',manual:'CONFIRM_NICO_FUNCTION_STAGE 1 getPartnerPublishedTabs '+bundle.planHash,approval:{}}),/FRESH_ATTEMPT_REVIEW_NOT_CONNECTED/);
 const tampered=structuredClone(bound);tampered.attemptBinding.nonce='22345678-1234-4123-8123-123456789abc';
 await assert.rejects(checkRulesWindow({request,bundle,journal:tampered}),/FRESH_ATTEMPT_BINDING_MISMATCH/);
 assert.equal(calls,0);
});

test('read-only baseline checks all live Functions and rejects inventory drift',async()=>{
 const {bundle,journal,identity}=fixture();
 const functions=lock.functionNames.map(name=>({name, state:'ACTIVE'}));
 bundle.plan.before=Object.fromEntries(functions.map(fn=>[fn.name,fingerprint(fn)]));
 bundle.planHash=fingerprint(bundle.plan);
 journal.planHash=bundle.planHash;
 journal.inventory=structuredClone(bundle.plan.before);
 const bound=bindFreshAttempt(bundle,journal,identity);
 const before=structuredClone(bound);
 const request=async(method,url)=>{
  assert.equal(method,'GET');
  assert.equal(url,`https://cloudfunctions.googleapis.com/v2/projects/${lock.project}/locations/-/functions?pageSize=100`);
  return {functions};
 };
 const result=await inspectFreshFunctionsBaseline({request,bundle,journal:bound});
 assert.equal(result.functionsCount,24);
 assert.equal(result.liveInventorySha256,fingerprint(bundle.plan.before));
 assert.deepEqual(bound,before);
 functions[0].state='FAILED';
 await assert.rejects(inspectFreshFunctionsBaseline({request,bundle,journal:bound}),/FUNCTION_BASELINE_CHANGED/);
});

test('read-only baseline rejects a missing binding or pending operation before network',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const request=async()=>assert.fail('unexpected request');
 for(const invalid of [journal,{...bound,pending:null},{...bound,rules:null}]){
  await assert.rejects(inspectFreshFunctionsBaseline({request,bundle,journal:invalid}),/FRESH_UNSTARTED_ATTEMPT_REQUIRED/);
 }
});

function approvalFixture(){
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const {hostingPlanSha256,rulesPlanHash}=bound.attemptBinding;
 const attemptBindingSha256=bound.attemptBindingSha256;
 const billingBytes=Buffer.from('illustrative billing evidence');
 const reviewedAt=new Date().toISOString();
 const reference='1'.repeat(64);
 const reviewedHead='2'.repeat(40);
 const costJpy={mode:'paid-no-free-minutes',approvedCeiling:1700,incurred:198,
  remainingWithRollback:1502,otherForward:175,otherRollback:175,usdJpy:160.9,taxRate:0.1,
  asOf:reviewedAt,billingEvidenceSha256:sha256(billingBytes),fxEvidenceSha256:reference,taxEvidenceSha256:reference,
  stages:bundle.plan.stages.map((_,i)=>({stage:i+1,forward:64,rollback:64,forwardFreeMinutes:0,rollbackFreeMinutes:0}))};
 const checks=Object.fromEntries(['deploymentExclusivity','singleWorkingJournal','mixedVersionCompatibility',
  'businessWritePreservation','configurationOnlyRollback','costEvidence'].map(key=>[key,'PASS']));
 const report={schema:'nico-rr006-independent-review-v1',reviewId:'PREP-019',reviewer:'Muse',
  independentOfImplementation:true,result:'PASS',blockingFindings:[],repository:'Keikei-p/-',project:lock.project,pr:849,
  reviewedHead,attemptBindingSha256,candidate:lock.candidate,candidateRulesBlob,functionsPlanSha256:bundle.planHash,
  rulesPlanHash,hostingPlanSha256,costPlanSha256:fingerprint(costJpy),reviewedAt,checks};
 const reportBytes=Buffer.from(JSON.stringify(report));
 const approval={candidate:lock.candidate,functionsPlanSha256:bundle.planHash,hostingPlanSha256,costJpy,
  approvedForFunctionSources:true,approvedForFunctionFlags:true,approvedForCombinedUpdates:true,approvedForHosting:true,
  recurringCostAdded:false,rulesCutover:{rulesPlanHash,candidateRulesBlob,approvedForRules:true},
  releaseReadiness:{attempt:identity.attempt,diagnosticCommentId:'1234',freshAttemptReview:{
   pr:849,reviewedHead,attemptBindingSha256,reportSha256:sha256(reportBytes),ownerAccepted:true}},
  evidence:Object.fromEntries(['finance','fixedArchives','oldClients','backupRestore','independentReview','costReview']
   .map(key=>[key,'fixture']))};
 const repo={full_name:'Keikei-p/-'};
 return {bundle,journal:bound,approval,reportBytes,billingBytes,
  reviewedPr:{number:849,base:{ref:'main',repo},head:{sha:reviewedHead,repo}}};
}

test('fresh approval validates exact rr006 plan, billing bytes and audit without authorizing deployment',async()=>{
 const args=approvalFixture();
 assert.doesNotThrow(()=>validateFreshApproval(args));
 await assert.rejects(checkRulesWindow({...args,request:async()=>assert.fail('unexpected request')}),
  /FRESH_ATTEMPT_REVIEW_NOT_CONNECTED/);
});

test('fresh approval refuses a different attempt, modified evidence, or a one-yen overrun',()=>{
 let a=approvalFixture();
 a.approval.releaseReadiness.attempt='rr005-retry-20261205';
 assert.throws(()=>validateFreshApproval(a),/FRESH_ATTEMPT_APPROVAL_MISMATCH/);
 a=approvalFixture();
 a.reviewedPr.head.sha='3'.repeat(40);
 assert.throws(()=>validateFreshApproval(a),/FRESH_ATTEMPT_REVIEWED_HEAD_CHANGED/);
 a=approvalFixture();
 assert.throws(()=>validateFreshApproval({...a,reportBytes:Buffer.from('{}')}),/FRESH_REVIEW_HASH_MISMATCH/);
 assert.throws(()=>validateFreshApproval({...a,billingBytes:Buffer.from('other quote')}),/FRESH_BILLING_EVIDENCE_HASH_MISMATCH/);
 a.approval.costJpy.incurred++;
 assert.throws(()=>validateFreshApproval(a),/FUNCTION_APPROVAL_OR_COST_EVIDENCE_MISMATCH/);
});

test('legacy capped release still rejects expired invoice evidence',()=>{
 const args=approvalFixture();
 args.approval.costJpy.asOf='2020-01-01T00:00:00Z';
 const report=JSON.parse(args.reportBytes);
 report.costPlanSha256=fingerprint(args.approval.costJpy);
 args.reportBytes=Buffer.from(JSON.stringify(report));
 args.approval.releaseReadiness.freshAttemptReview.reportSha256=sha256(args.reportBytes);
 assert.throws(()=>validateFreshApproval(args),/FULL_COMBINED_STAGE_COST_REVIEW_REQUIRED/);
});

function isolatedJournalStore(){
 let generation=0;
 const versions=new Map();
 return async(method,address,body)=>{
  const url=new URL(address);
  assert.equal(url.origin,'https://storage.googleapis.com');
  if(method==='POST'){
   assert.equal(url.searchParams.get('name'),freshReleaseJournalObject);
   if(url.searchParams.get('ifGenerationMatch')!==String(generation))throw Error('HTTP_412');
   versions.set(String(++generation),structuredClone(body));
  }else{
   assert.equal(method,'GET');
   assert.ok(generation>0);
   if(url.searchParams.get('alt')==='media')return structuredClone(versions.get(url.searchParams.get('generation')));
  }
  return {bucket:lock.bucket,name:freshReleaseJournalObject,generation:String(generation)};
 };
}

test('shared journal grants one concurrent claim across Rules and Hosting and rejects a reset',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const request=isolatedJournalStore();
 const first=freshReleaseCoordinator(request,bundle,bound);
 const second=freshReleaseCoordinator(request,bundle,bound);
 const {generation}=await first.initialize();
 const results=await Promise.allSettled([first.claim('rules-apply',generation),second.claim('hosting-apply',generation)]);
 assert.equal(results.filter(item=>item.status==='fulfilled').length,1);
 assert.match(results.find(item=>item.status==='rejected').reason.message,/HTTP_412|RELEASE_JOURNAL_STALE/);
 await assert.rejects(second.initialize(),/HTTP_412/);
 const current=await second.read();
 await assert.rejects(second.claim('functions-apply',current.generation),/RELEASE_OPERATION_IN_PROGRESS/);
});

test('shared journal persists pending work and refuses stale or premature release',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const request=isolatedJournalStore();
 const first=freshReleaseCoordinator(request,bundle,bound);
 const {generation}=await first.initialize();
 const claim=await first.claim('rules-apply',generation);
 const claimId=claim.state.claim.id;
 const pending={...bound,rules:{state:'PATCH_PENDING'}};
 const saved=await first.checkpoint({generation:claim.generation,claimId,journal:pending});
 const restarted=freshReleaseCoordinator(request,bundle,bound);
 assert.deepEqual((await restarted.read()).state.journal,pending);
 await assert.rejects(restarted.checkpoint({generation:claim.generation,claimId,journal:pending}),
  /RELEASE_JOURNAL_CLAIM_MISMATCH/);
 await assert.rejects(restarted.checkpoint({generation:saved.generation,claimId:'different',journal:pending}),
  /RELEASE_JOURNAL_CLAIM_MISMATCH/);
 await assert.rejects(restarted.checkpoint({generation:saved.generation,claimId,journal:pending,finish:true}),
  /RELEASE_OPERATION_RECONCILIATION_REQUIRED/);
 const reconciled={...pending,rules:{state:'AUTHENTICATED_PROOF_PENDING'}};
 const idle=await restarted.checkpoint({generation:saved.generation,claimId,journal:reconciled,finish:true});
 const verification=await restarted.claim('rules-verify',idle.generation);
 assert.equal(verification.state.claim.operation,'rules-verify');
 assert.deepEqual(verification.state.journal,reconciled);
});

test('rr006 release and rollback runner entry points refuse an unclaimed journal',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const noRequest=async()=>assert.fail('unexpected cloud call');
 await assert.rejects(applyRules({bundle,journal:bound,request:noRequest,manual:'CONFIRM_NICO_RULES_APPLY '+rulesPlanHash}),
  /FRESH_RELEASE_OPERATION_CLAIM_REQUIRED/);
 await assert.rejects(rollbackRules({bundle,journal:bound,request:noRequest,manual:'CONFIRM_NICO_RULES_ROLLBACK '+rulesPlanHash}),
  /FRESH_RELEASE_OPERATION_CLAIM_REQUIRED/);
 const first=bundle.plan.stages[0].name.split('/').at(-1);
 await assert.rejects(executeStep({bundle,journal:{...bound,done:[{name:first}]},
  request:noRequest,direction:'rollback',manual:`CONFIRM_NICO_FUNCTION_ROLLBACK 1 ${first} ${bundle.planHash}`}),
  /FRESH_RELEASE_OPERATION_CLAIM_REQUIRED/);
 const expectedCurrent='sites/nico-factory/versions/0123456789abcdef';
 const expectedPlanHash=bound.attemptBinding.hostingPlanSha256;
 const request=async(method,url)=>{
  assert.equal(method,'GET');
  return url.endsWith('/releases?pageSize=1')?
   {releases:[{name:'sites/nico-factory/releases/123',version:{name:expectedCurrent}}]}:
   {name:expectedCurrent,labels:{nico_release_plan:expectedPlanHash.slice(0,63),nico_release_attempt:identity.attempt}};
 };
 await assert.rejects(rollbackHosting({request,expectedCurrent,expectedPlanHash,manual:'CONFIRM_NICO_HOSTING_ROLLBACK'}),
  /FRESH_RELEASE_OPERATION_CLAIM_REQUIRED/);
});

test('rr006 release holds the shared claim if a mutation has an unknown result',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const request=isolatedJournalStore();
 const coordinator=freshReleaseCoordinator(request,bundle,bound);
 const initial=await coordinator.initialize();
 await assert.rejects(coordinator.run('hosting-apply',initial.generation,async({journal,scope})=>{
  assert.throws(()=>freshReleaseSave('rules-apply',journal,scope),/FRESH_RELEASE_OPERATION_CLAIM_REQUIRED/);
  assert.throws(()=>freshReleaseSave('hosting-apply',structuredClone(journal),scope),/FRESH_RELEASE_OPERATION_CLAIM_REQUIRED/);
  journal.hosting={pending:'PUBLISHING'};
  await freshReleaseSave('hosting-apply',journal,scope)(journal);
  throw Error('UNKNOWN_PUBLISH_RESPONSE');
 }),/UNKNOWN_PUBLISH_RESPONSE/);
 const observed=await coordinator.read();
 assert.equal(observed.state.journal.hosting.pending,'PUBLISHING');
 await assert.rejects(coordinator.claim('functions-apply',observed.generation),
  /RELEASE_OPERATION_IN_PROGRESS_OR_CLOSED/);
});

test('interrupted operator handoff keeps unknown work locked and resumes only after verified Hosting state',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const request=isolatedJournalStore();
 const workerA=freshReleaseCoordinator(request,bundle,bound);
 const workerB=freshReleaseCoordinator(request,bundle,bound);
 const initial=await workerA.initialize();
 const version='sites/nico-factory/versions/0123456789abcdef';
 const baseline='sites/nico-factory/versions/5bcb1cbd823f82c3';
 const planHash=bound.attemptBinding.hostingPlanSha256;
 await assert.rejects(workerA.run('hosting-apply',initial.generation,async({journal,save})=>{
  journal.hosting={pending:'PUBLISHING',version,rollback:baseline,planHash};
  await save(journal);
  throw Error('STOPPED_DURING_REQUEST');
 }),/STOPPED_DURING_REQUEST/);
 const stopped=await workerB.read();
 const {generation}=stopped;
 const {claim,journal:pending}=stopped.state;
 await assert.rejects(workerB.claim('hosting-apply',generation),/RELEASE_OPERATION_IN_PROGRESS_OR_CLOSED/);
 const manual=`CONFIRM_NICO_RR006_HANDOFF ${bound.attemptBindingSha256} ${generation} ${claim.id}`;
 const approval={
  attemptBindingSha256:bound.attemptBindingSha256,generation,claimId:claim.id,operation:claim.operation,
  journalSha256:fingerprint(pending),previousOperatorStopped:true,independentReview:'PASS',
  evidenceSha256:'1'.repeat(64),reviewedAt:new Date().toISOString()
 };
 let live=baseline;
 const getOnly=async(method,url)=>{
  assert.equal(method,'GET');
  if(url.endsWith('/releases?pageSize=1'))return {releases:[{name:'sites/nico-factory/releases/123',version:{name:live}}]};
  assert.ok(url.endsWith(version));
  return {name:version,status:'FINALIZED',labels:{nico_release_plan:planHash.slice(0,63),nico_release_attempt:identity.attempt}};
 };
 const reconcile=({operation,journal})=>reconcileInterruptedHosting({request:getOnly,operation,journal});
 const args={generation,claimId:claim.id,manual,readVerifiedApproval:async()=>approval,reconcile};
 await assert.rejects(workerB.handoff({...args,readVerifiedApproval:async()=>({...approval,previousOperatorStopped:false})}),
  /RELEASE_HANDOFF_APPROVAL_MISMATCH/);
 await assert.rejects(workerB.handoff(args),/RELEASE_OPERATION_RECONCILIATION_REQUIRED/);
 assert.deepEqual(await workerB.read(),stopped);
 live=version;
 const recovered=await workerB.handoff(args);
 assert.equal(recovered.state.phase,'idle');
 assert.equal(recovered.state.journal.hosting.released,version);
 assert.equal(recovered.state.journal.hosting.publicVerificationPending,true);
 await assert.rejects(workerA.checkpoint({generation,claimId:claim.id,journal:pending}),
  /RELEASE_JOURNAL_CLAIM_MISMATCH/);
 await assert.rejects(workerB.handoff(args),/RELEASE_JOURNAL_CLAIM_MISMATCH/);
 const rollback=await workerB.claim('hosting-rollback',recovered.generation);
 assert.equal(rollback.state.claim.operation,'hosting-rollback');
 assert.equal(rollback.state.journal.hosting.released,version);
});

test('rr006 refuses incompatible workspace rollback after the individual writer was exposed',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const noNetwork=async()=>assert.fail('unexpected cloud request');
 for(const [stage,marker] of [[7,true],[8,false],[9,false]]){
  const done=bundle.plan.stages.slice(0,stage).map(item=>({name:item.name.split('/').at(-1)}));
  const active={...bound,done,individualWriterExposed:marker};
  await assert.rejects(executeStep({bundle,journal:active,request:noNetwork,direction:'rollback',
   manual:`CONFIRM_NICO_FUNCTION_ROLLBACK ${stage} ${done.at(-1).name} ${bundle.planHash}`}),
   /RR006_COMPATIBLE_WORKSPACE_RECOVERY_REQUIRED/);
 }
 const coordinator=freshReleaseCoordinator(isolatedJournalStore(),bundle,bound);
 const initial=await coordinator.initialize();
 const active=await coordinator.claim('functions-apply',initial.generation);
 const claimId=active.state.claim.id;
 const saved=await coordinator.checkpoint({generation:active.generation,claimId,
  journal:{...bound,individualWriterExposed:true}});
 await assert.rejects(coordinator.checkpoint({generation:saved.generation,claimId,journal:bound}),
  /RR006_INDIVIDUAL_WRITER_EXPOSURE_MUST_BE_PRESERVED/);
});

test('compatible successor review rejects unverified archive bytes and keeps the old execution gates closed',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const before=structuredClone(bound);
 const manifest={sourceHead:'9f54af5cf751431895eb88428a85c908a22bc71a',mode:'offline-compatible-source-only',
  releaseAuthorized:false,packages:[
   {name:'functions-hub-owner-correction',zipSha256:'91e65a11081c1c8b70c37d76638f87c6a8be013c488d514c090ed4ee6117eab9',size:39687},
   {name:'functions-partner-workspace',zipSha256:'7fb16e32eff44b330116d4b5b61c3c4f4992706ad42320916414458d853b602a',size:43626}]};
 assert.throws(()=>reviewCompatibleSuccessor(bundle,bound,manifest,()=>Buffer.alloc(39687)),/COMPATIBLE_ARCHIVE_BYTES_MISMATCH/);
 assert.throws(()=>reviewCompatibleSuccessor(bundle,{...bound,pending:{}},manifest,()=>assert.fail('unexpected archive read')),/FRESH_UNSTARTED_ATTEMPT_REQUIRED/);
 assert.throws(()=>reviewCompatibleSuccessor(bundle,bound,{...manifest,releaseAuthorized:true},()=>assert.fail('unexpected archive read')),/COMPATIBLE_SOURCE_MANIFEST_REQUIRED/);
 assert.deepEqual(bound,before);
 await assert.rejects(executeStep({request:async()=>assert.fail('network'),bundle,journal:bound,direction:'apply',
  manual:'CONFIRM_NICO_FUNCTION_STAGE 1 getPartnerPublishedTabs '+bundle.planHash,approval:{}}),/FRESH_ATTEMPT_REVIEW_NOT_CONNECTED/);
});

test('compatible successor review costs reserve the worst distinct recovery path without authorizing a release',()=>{
 const args={forward:Array(11).fill(64),rollback:Array(11).fill(64),
   otherForward:175,otherRollback:175,incurred:198};
 const cost=compatibleSuccessorCostEnvelope(args);
 assert.equal(cost.beforeExposure,1502);
 assert.equal(cost.afterExposure,1182);
 assert.equal(cost.reserve,1502);
 assert.equal(cost.total,1700);
 assert.equal(cost.withinCeiling,true);
 assert.equal(cost.releaseAuthorized,false);
 assert.equal(compatibleSuccessorCostEnvelope({...args,incurred:199}).withinCeiling,false);
 const expensive=compatibleSuccessorCostEnvelope({...args,forward:Array(11).fill(68),rollback:Array(11).fill(68)});
 assert.equal(expensive.withinCeiling,false);
 const after=compatibleSuccessorCostEnvelope({...args,rollback:[...Array(9).fill(64),400,400]});
 assert.equal(after.reserve,1854);
 assert.equal(after.withinCeiling,false);
 assert.throws(()=>compatibleSuccessorCostEnvelope({...args,ceiling:1701}),/COMPATIBLE_COST_ENVELOPE_INVALID/);
 assert.throws(()=>compatibleSuccessorCostEnvelope({...args,rollback:Array(9).fill(64)}),/COMPATIBLE_COST_ENVELOPE_INVALID/);
});

test('compatible successor review builds exact eleven-stage PATCH inputs and limits recovery after exposure',async()=>{
 const {bundle,journal,identity}=fixture();
 bundle.plan.legacyFlags=Object.fromEntries(bundle.plan.stages.map(step=>[step.name,
   Object.fromEntries(Object.keys(step.forward.flags).map(key=>[key,null]))]));
 bundle.planHash=fingerprint(bundle.plan);journal.planHash=bundle.planHash;
 const bound=bindFreshAttempt(bundle,journal,identity);
 const old=structuredClone(bundle);
 const sources=structuredClone(compatibleSourcePins);
 assert.equal(sources['functions-hub-owner-correction'].generation,'1796875489454641');
 assert.equal(sources['functions-partner-workspace'].generation,'1796875497598759');
 const steps=compatibleStagesFor(bundle,bound,sources);
 const flag='NICO_PARTNER_INDIVIDUAL_COUNT_MUTATION_ENABLED';
 assert.equal(steps.length,11);
 assert.deepEqual(bundle,old);
 assert.deepEqual(steps.slice(0,5).map(step=>step.forward),bundle.plan.stages.slice(0,5).map(step=>step.forward));
 for(const step of steps.slice(5,9)){
  assert.equal(step.forward.flags[flag],'disabled');
  assert.equal(step.reverse.flags[flag],null);
  const target=lock.targets.find(x=>step.name.endsWith('/'+x.name));
  assert.deepEqual(step.forward.source,sources[target.archive]);
  assert.deepEqual(step.reverse.source,target.source);
  assert.equal(step.reverse.sha256,target.rollbackSha256);
 }
 for(const step of steps.slice(9)){
  const fn={name:step.name,state:'ACTIVE',environment:'GEN_2',serviceConfig:{environmentVariables:{KEEP:'yes',[flag]:'disabled'}}};
  const forward=patchFor(step,fn,step.forward);
  assert.equal(forward.updateMask,'serviceConfig.environmentVariables');
  assert.deepEqual(forward.body.serviceConfig.environmentVariables,{KEEP:'yes',[flag]:'enabled'});
  assert.deepEqual(patchFor(step,fn,step.reverse).body.serviceConfig.environmentVariables,{KEEP:'yes',[flag]:'disabled'});
  assert.equal(step.reverse.source,undefined);
 }
 const progress=n=>({done:steps.slice(0,n).map(step=>({name:step.name.split('/').at(-1)})),individualWriterExposed:n>9});
 assert.equal(compatibleRecoveryStages(steps,progress(9)).length,9);
 assert.deepEqual(compatibleRecoveryStages(steps,progress(11)).map(step=>step.name.split('/').at(-1)),['correctHubPartnerCounts','submitPartnerWorkspaceCounts']);
 assert.deepEqual(compatibleRecoveryStages(steps,progress(10)).map(step=>step.name.split('/').at(-1)),['submitPartnerWorkspaceCounts']);
 assert.equal(compatibleRecoveryStages(steps,{...progress(9),individualWriterExposed:true}).length,0);
 assert.throws(()=>compatibleRecoveryStages(steps,{...progress(11),individualWriterExposed:false}),/EXPOSURE_MARKER_REQUIRED/);
 assert.throws(()=>compatibleRecoveryStages(steps,{...progress(10),pending:{}}),/CHECKPOINT_REQUIRED/);
 assert.throws(()=>compatibleStagesFor(bundle,bound,{...sources,'functions-partner-workspace':{...sources['functions-partner-workspace'],object:'unreviewed.zip'}}),/SOURCE_GENERATION_REQUIRED/);
 assert.throws(()=>compatibleStagesFor(bundle,bound,{...sources,'functions-partner-workspace':{...sources['functions-partner-workspace'],generation:'1796875497598760'}}),/SOURCE_GENERATION_REQUIRED/);
 let reads=0;
 await assert.rejects(prepareCompatibleFunctionsPlan(async(method)=>{assert.equal(method,'GET');reads++;return {functions:[]}},bundle,bound,sources),/FUNCTION_INVENTORY_CHANGED/);
 assert.equal(reads,1);
});

test('compatible successor review reconciles a completed function update through the exact claimed journal object',async()=>{
 const {bundle,journal,identity}=fixture();
 const stage=bundle.plan.stages[0],name=stage.name.split('/').at(-1);
 const root='projects/'+lock.project+'/locations/'+lock.region;
 const image='repo/test@sha256:'+'a'.repeat(64);
 const build=root+'/builds/abcd';
 const source={bucket:lock.bucket,object:'fixture/source.zip',generation:'100'};
 const service=root+'/services/fixture';
 const functions=lock.functionNames.map(n=>({name:n,state:'ACTIVE',environment:'GEN_2',
   serviceConfig:{service,revision:'fixture-00001',environmentVariables:{KEEP:'yes'}},
   buildConfig:{runtime:'nodejs22',build,source:{storageSource:source},sourceProvenance:{resolvedStorageSource:source}}}));
 const baseline=Object.fromEntries(functions.map(fn=>[fn.name,fingerprint(fn)]));
 bundle.plan.before=baseline;bundle.planHash=fingerprint(bundle.plan);
 journal.planHash=bundle.planHash;journal.inventory=baseline;
 const bound=bindFreshAttempt(bundle,journal,identity);
 const target=functions.find(fn=>fn.name===stage.name);
 const preserved=structuredClone(target);
 delete preserved.serviceConfig.revision;
 delete preserved.buildConfig.build;
 const pending={direction:'apply',index:0,name,startedAt:new Date().toISOString(),
  prior:{revision:'fixture-00001',image,build,trafficPercent:100},
  priorSource:source,configSha256:fingerprint(preserved)};
 const coordinator=freshReleaseCoordinator(isolatedJournalStore(),bundle,bound);
 const initialized=await coordinator.initialize();
 // Create a settled synthetic claim carrying pending work to exercise the
 // reconcile runner without any network or production credentials.
 const claimed=await coordinator.claim('functions-reconcile',initialized.generation);
 const saved=await coordinator.checkpoint({generation:claimed.generation,claimId:claimed.state.claim.id,
  journal:{...bound,pending}});
 assert.ok(saved.state.journal.pending);
 const nextFunctions=structuredClone(functions);
 const updated=nextFunctions.find(fn=>fn.name===stage.name);
 updated.updateTime=new Date().toISOString();
 updated.serviceConfig.revision='fixture-00002';
 Object.assign(updated.serviceConfig.environmentVariables,stage.forward.flags);
 const operation={name:root+'/operations/fixture',done:true,
  metadata:{target:stage.name,verb:'update',createTime:pending.startedAt}};
 let reads=0;
 const cloud=async(method,address)=>{
  assert.equal(method,'GET');reads++;
  const u=new URL(address);
  if(u.pathname.endsWith('/operations'))return {operations:[operation]};
  if(u.pathname.includes('/locations/-/functions'))return {functions:nextFunctions};
  if(u.pathname.includes('/revisions/'))return {containers:[{image}]};
  if(u.hostname==='run.googleapis.com')return {latestReadyRevision:service+'/revisions/fixture-00002',
   trafficStatuses:[{revision:'fixture-00002',percent:100}]};
  assert.fail('unexpected endpoint');
 };
 // A new coordinator cannot claim an unresolved operation. The existing
 // reconcile function must never be run with an invented or detached scope.
 await assert.rejects(coordinator.run('functions-reconcile',saved.generation,()=>assert.fail('second claim')),/RELEASE_OPERATION_IN_PROGRESS_OR_CLOSED/);
 await assert.rejects(reconcileStep({request:cloud,bundle,journal:saved.state.journal,save:()=>assert.fail('unclaimed')}),/FRESH_RELEASE_OPERATION_CLAIM_REQUIRED/);
 assert.equal(reads,0);
 // Exercise the original reference contract through the legacy local
 // reconciliation route: this same function is used by the shared claim.
 const local={...journal,pending:structuredClone(pending)};
 const records=[];
 const result=await reconcileStep({request:cloud,bundle,journal:local,save:value=>{
  assert.equal(value,local);
  records.push(structuredClone(value));
 }});
 assert.equal(result.state,'APPLIED');
 assert.equal(records.length,1);
 assert.equal(local.pending,undefined);
 assert.equal(local.done[0].proof.revision,'fixture-00002');
 assert.equal((await coordinator.read()).state.journal.pending.name,name);
});

test('compatible successor review hands off a completed Functions operation using GET and one exclusive checkpoint',async()=>{
 const {bundle,journal,identity}=fixture();
 const stage=bundle.plan.stages[0],name=stage.name.split('/').at(-1);
 const root='projects/'+lock.project+'/locations/'+lock.region;
 const image='repo/test@sha256:'+'a'.repeat(64);
 const build=root+'/builds/abcd';
 const source={bucket:lock.bucket,object:'fixture/source.zip',generation:'100'};
 const service=root+'/services/fixture';
 const functions=lock.functionNames.map(n=>({name:n,state:'ACTIVE',environment:'GEN_2',
   serviceConfig:{service,revision:'fixture-00001',environmentVariables:{KEEP:'yes'}},
   buildConfig:{runtime:'nodejs22',build,source:{storageSource:source},sourceProvenance:{resolvedStorageSource:source}}}));
 const baseline=Object.fromEntries(functions.map(fn=>[fn.name,fingerprint(fn)]));
 bundle.plan.before=baseline;bundle.planHash=fingerprint(bundle.plan);
 journal.planHash=bundle.planHash;journal.inventory=baseline;
 const bound=bindFreshAttempt(bundle,journal,identity);
 const target=functions.find(fn=>fn.name===stage.name);
 const preserved=structuredClone(target);
 delete preserved.serviceConfig.revision;
 delete preserved.buildConfig.build;
 const pending={direction:'apply',index:0,name,startedAt:new Date().toISOString(),
  prior:{revision:'fixture-00001',image,build,trafficPercent:100},
  priorSource:source,configSha256:fingerprint(preserved)};
 const store=isolatedJournalStore();
 let observer;
 const coordinator=freshReleaseCoordinator((method,url,body,bytes)=>url.startsWith('https://storage.googleapis.com/')?store(method,url,body,bytes):observer(method,url,body,bytes),bundle,bound);
 const initialized=await coordinator.initialize();
 // Create a settled synthetic claim carrying pending work to exercise the
 // reconcile runner without any network or production credentials.
 const claimed=await coordinator.claim('functions-apply',initialized.generation);
 const saved=await coordinator.checkpoint({generation:claimed.generation,claimId:claimed.state.claim.id,
  journal:{...bound,pending}});
 assert.ok(saved.state.journal.pending);
 const nextFunctions=structuredClone(functions);
 const updated=nextFunctions.find(fn=>fn.name===stage.name);
 updated.updateTime=new Date().toISOString();
 updated.serviceConfig.revision='fixture-00002';
 Object.assign(updated.serviceConfig.environmentVariables,stage.forward.flags);
 const operation={name:root+'/operations/fixture',done:true,
  metadata:{target:stage.name,verb:'update',createTime:pending.startedAt}};
 let reads=0;
 const cloud=async(method,address)=>{
  assert.equal(method,'GET');reads++;
  const u=new URL(address);
  if(u.pathname.endsWith('/operations'))return {operations:[operation]};
  if(u.pathname.includes('/locations/-/functions'))return {functions:nextFunctions};
  if(u.pathname.includes('/revisions/'))return {containers:[{image}]};
  if(u.hostname==='run.googleapis.com')return {latestReadyRevision:service+'/revisions/fixture-00002',
   trafficStatuses:[{revision:'fixture-00002',percent:100}]};
  assert.fail('unexpected endpoint');
 };

 observer=cloud;
 const claimId=saved.state.claim.id,generation=saved.generation;
 const manual=`CONFIRM_NICO_RR006_HANDOFF ${bound.attemptBindingSha256} ${generation} ${claimId}`;
 const approval={attemptBindingSha256:bound.attemptBindingSha256,generation,claimId,operation:'functions-apply',
  journalSha256:fingerprint(saved.state.journal),previousOperatorStopped:true,independentReview:'PASS',
  evidenceSha256:'1'.repeat(64),reviewedAt:new Date().toISOString()};
 const args={generation,claimId,manual,readVerifiedApproval:async()=>approval,reconcile:()=>assert.fail('caller verdict must not be used')};
 await assert.rejects(coordinator.handoff({...args,readVerifiedApproval:async()=>({...approval,previousOperatorStopped:false})}),/HANDOFF_APPROVAL_MISMATCH/);
 assert.equal(reads,0);
 observer=async(method,address)=>{
   const u=new URL(address);
   if(u.pathname.endsWith('/operations'))return {operations:[operation,{...operation,name:root+'/operations/other'}]};
   return cloud(method,address);
 };
 await assert.rejects(coordinator.handoff(args),/RECONCILIATION_REQUIRED/);
 assert.deepEqual(await coordinator.read(),saved);
 observer=cloud;
 const recovered=await coordinator.handoff(args);
 assert.equal(recovered.state.phase,'idle');
 assert.equal(recovered.state.journal.pending,undefined);
 assert.equal(recovered.state.journal.done[0].proof.revision,'fixture-00002');
 assert.equal(recovered.state.journal.lastResolution.state,'APPLIED');
 await assert.rejects(coordinator.handoff(args),/CLAIM_MISMATCH/);
 assert.equal((await coordinator.read()).generation,recovered.generation);
});

function successorFixture(){
 const {bundle,journal,identity}=fixture();
 bundle.plan.legacyFlags=Object.fromEntries(bundle.plan.stages.map(step=>[step.name,
  Object.fromEntries(Object.keys(step.forward.flags).map(key=>[key,null]))]));
 bundle.planHash=fingerprint(bundle.plan);journal.planHash=bundle.planHash;
 const bound=bindFreshAttempt(bundle,journal,identity);
 const plan={schema:'nico-compatible-functions-plan-v1',project:lock.project,candidate:lock.candidate,
  sourceHead:'9f54af5cf751431895eb88428a85c908a22bc71a',
  predecessorFunctionsPlanSha256:bundle.planHash,predecessorAttemptBindingSha256:bound.attemptBindingSha256,
  before:structuredClone(bundle.plan.before),sourcePackages:{...bundle.plan.sourcePackages,...compatibleSourcePins},
  stages:compatibleStagesFor(bundle,bound,compatibleSourcePins),executionAuthorized:false};
 const prepared={plan,planHash:fingerprint(plan),writes:0};
 const result=bindCompatibleAttempt(bundle,bound,prepared,{nonce:'32345678-1234-4123-8123-123456789abc',createdAt:identity.createdAt});
 return {...result,predecessor:bundle,bound,prepared};
}

test('compatible successor review binds the eleven-stage plan, verifies independent recovery approval and refuses unclaimed writes',async()=>{
 const a=successorFixture();
 const {bundle,journal}=a;
 assert.equal(bundle.plan.stages.length,11);
 assert.notEqual(journal.attemptBindingSha256,a.bound.attemptBindingSha256);
 assert.deepEqual(journal.attemptedStages,[]);
 assert.equal(journal.individualWriterExposed,false);
 assert.throws(()=>bindCompatibleAttempt(a.predecessor,a.bound,{...a.prepared,planHash:'0'.repeat(64)},
  {nonce:'32345678-1234-4123-8123-123456789abc',createdAt:a.bound.attemptBinding.createdAt}),/COMPATIBLE_PLAN_CHANGED/);
 const args=successorAuthorization(bundle,journal);
 const {approval}=args;
 assert.doesNotThrow(()=>validateFreshApproval(args));
 assert.throws(()=>validateFreshApproval({...args,reviewedPr:{...args.reviewedPr,merged:false}}),/COMPATIBLE_REVIEW_AND_MERGE_REQUIRED/);
 assert.throws(()=>validateFreshApproval({...args,approval:{...approval,costJpy:{...approval.costJpy,incurred:199}}}),/FUNCTION_APPROVAL_OR_COST_EVIDENCE_MISMATCH/);
 const request=async()=>assert.fail('unexpected network');
 const manual='CONFIRM_NICO_FUNCTION_STAGE 1 getPartnerPublishedTabs '+bundle.planHash;
 await assert.rejects(executeStep({request,bundle,journal,approval,authorization:args,direction:'apply',manual}),/CLAIM_REQUIRED/);
 const coordinator=freshReleaseCoordinator(isolatedJournalStore(),bundle,journal);
 const initial=await coordinator.initialize();
 await assert.rejects(coordinator.run('functions-apply',initial.generation,({journal,scope})=>
  executeStep({request,bundle,journal,approval,authorization:args,direction:'apply',manual,scope})),/RULES_OPERATOR_VERIFIED_CHECKPOINT_REQUIRED/);
 const after=await coordinator.read();
 assert.equal(after.state.phase,'running');
 assert.deepEqual(after.state.journal.attemptedStages,[]);
});

function successorAuthorization(bundle,journal){
 const auth=approvalFixture();
 const approval=auth.approval;
 approval.functionsPlanSha256=bundle.planHash;
 approval.approvedForCompatibleRecovery=true;
 approval.costJpy.recoveryMode='compatible-retained-after-exposure';
 approval.costJpy.stages=Array.from({length:11},(_,i)=>({stage:i+1,forward:64,rollback:64,forwardFreeMinutes:0,rollbackFreeMinutes:0}));
 approval.releaseReadiness.freshAttemptReview.attemptBindingSha256=journal.attemptBindingSha256;
 auth.reviewedPr.merged=true;auth.reviewedPr.merge_commit_sha='4'.repeat(40);
 approval.rulesCutover.reviewedMainSha=auth.reviewedPr.merge_commit_sha;
 const report=JSON.parse(auth.reportBytes);
 Object.assign(report,{functionsPlanSha256:bundle.planHash,attemptBindingSha256:journal.attemptBindingSha256,
  costPlanSha256:fingerprint(approval.costJpy),compatibleSourceHead:bundle.plan.sourceHead,
  predecessorAttemptBindingSha256:bundle.plan.predecessorAttemptBindingSha256});
 for(const key of ['compatibleArchiveGenerations','postExposureRecovery','noDoubleCounting','cachedNewPwaRecovery','singleAttemptBudget'])report.checks[key]='PASS';
 const reportBytes=Buffer.from(JSON.stringify(report));
 approval.releaseReadiness.freshAttemptReview.reportSha256=sha256(reportBytes);
 return {bundle,journal,approval,reviewedPr:auth.reviewedPr,billingBytes:auth.billingBytes,reportBytes};

}

test('compatible successor review executes stages ten and eleven and reverses only mutation flags in isolated runtime',async()=>{
 const {bundle,journal}=successorFixture();
 const args=successorAuthorization(bundle,journal);
 const approval=args.approval,flag='NICO_PARTNER_INDIVIDUAL_COUNT_MUTATION_ENABLED';
 const root='projects/'+lock.project+'/locations/'+lock.region;
 const appliedRuleset='projects/'+lock.project+'/rulesets/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
 const ruleUpdate='2026-12-01T00:00:00Z';
 const now=()=>new Date().toISOString();
 const good=keys=>Object.fromEntries(keys.map(k=>[k,'PASS']));
 Object.assign(approval.rulesCutover,{phase:'rules-verified',approvedForRules:true,preservationMode:naturalRulesWindow,
   baselineRuleset:'projects/'+lock.project+'/rulesets/dc07784a-18e7-494f-86a8-7326e2988c9e',
   appliedRuleset,compatibility:{mode:'authenticated-production',officialOrigin:'https://nico-factory.web.app',
    noNewPublicAccess:true,evidenceSha256:'b'.repeat(64),...good(['officialRegularSave','officialRegularCorrection',
    'officialPartnerCountRoute','existingLogin','oldPwa','physicalDevices','backupRestore','independentReview'])},
   authenticatedPostCutover:{mode:'authenticated-production',observedAt:now(),evidenceSha256:'c'.repeat(64),
    ...good(['ownerAccess','partnerDenial','independentUid','originalsPreserved','existingRevenueGoalGet','activeSecondary'])}});
 assert.throws(()=>validateFreshApproval(args),/FRESH_ATTEMPT_REVIEW_INVALID/);
 const report=JSON.parse(args.reportBytes);
 report.rulesPreservationMode=naturalRulesWindow;
 args.reportBytes=Buffer.from(JSON.stringify(report));
 approval.releaseReadiness.freshAttemptReview.reportSha256=sha256(args.reportBytes);
 const preservation={appliedRuleset,appliedUpdateTime:ruleUpdate,originalsSha256:'e'.repeat(64),
   beforeReadTime:'2026-11-30T23:59:59.000Z',afterReadTime:'2026-12-01T00:00:01.000Z',
   functionsPlanSha256:bundle.planHash,attemptBindingSha256:journal.attemptBindingSha256};
 approval.rulesCutover.authenticatedPostCutover.preservationSha256=fingerprint(preservation);
 const source={bucket:lock.bucket,object:'fixture/original.zip',generation:'100'};
 const build=root+'/builds/abcd';
 const image='repo/test@sha256:'+'a'.repeat(64);
 let records=lock.functionNames.map(name=>{
   const step=bundle.plan.stages.slice(0,9).find(x=>x.name===name);
   const src=step?.forward.source??source;
   return {name,state:'ACTIVE',environment:'GEN_2',serviceConfig:{
     service:root+'/services/'+name.split('/').at(-1).toLowerCase(),revision:'fixture-00001',
     environmentVariables:{KEEP:'yes',...step?.forward.flags}},
     buildConfig:{runtime:'nodejs22',build,source:{storageSource:src},sourceProvenance:{resolvedStorageSource:src}}};
 });
 const hashes=()=>Object.fromEntries(records.map(fn=>[fn.name,fingerprint(fn)]));
 const proof=fn=>({revision:fn.serviceConfig.revision,image,build,trafficPercent:100});
 const store=isolatedJournalStore(),patches=[];
 let coordinator;
 const request=async(method,address,body,bytes)=>{
   const u=new URL(address);
   if(u.hostname==='storage.googleapis.com')return store(method,address,body,bytes);
   if(method==='PATCH'){
     assert.equal(u.hostname,'cloudfunctions.googleapis.com');
     assert.equal(u.searchParams.get('updateMask'),'serviceConfig.environmentVariables');
     assert.equal(body.buildConfig,undefined);
     const state=(await coordinator.read()).state;
     assert.equal(state.journal.individualWriterExposed,true);
     assert.equal(state.journal.pending.name,body.name.split('/').at(-1));
     assert.equal(state.journal.attemptedStages.at(-1).stage,state.journal.pending.index+1);
     assert.equal(body.serviceConfig.environmentVariables.KEEP,'yes');
     const prior=records.find(fn=>fn.name===body.name);
     prior.serviceConfig.environmentVariables=structuredClone(body.serviceConfig.environmentVariables);
     prior.serviceConfig.revision='fixture-0000'+(patches.length+2);
     prior.updateTime=now();
     patches.push(structuredClone(body));
     return {name:root+'/operations/fixture'+patches.length};
   }
   assert.equal(method,'GET');
   if(u.hostname==='firebaserules.googleapis.com'){
     if(u.pathname.includes('/rulesets/'))return {name:appliedRuleset,source:{files:[{name:'firestore.rules',content:readCandidate('firestore.rules').toString()}]}};
     return {rulesetName:appliedRuleset,updateTime:ruleUpdate};
   }
   if(u.pathname.includes('/locations/-/functions'))return {functions:structuredClone(records)};
   if(u.pathname.includes('/operations/'))return {done:true};
   if(u.hostname==='run.googleapis.com'){
     const fn=records.find(x=>u.pathname.includes('/'+x.serviceConfig.service));
     assert.ok(fn);
     if(u.pathname.includes('/revisions/'))return {containers:[{image}]};
     return {latestReadyRevision:fn.serviceConfig.service+'/revisions/'+fn.serviceConfig.revision,
       trafficStatuses:[{percent:100,revision:fn.serviceConfig.revision}]};
   }
   assert.fail('unexpected '+address);
 };
 coordinator=freshReleaseCoordinator(request,bundle,journal);
 const init=await coordinator.initialize();
 // Establish a synthetic stage-9 verified checkpoint; no deployment here.
 let state=init;
 for(let i=0;i<9;i++){
   const claim=await coordinator.claim('functions-apply',state.generation);
   const step=bundle.plan.stages[i];
   const next=structuredClone(claim.state.journal);
   next.done.push({name:step.name.split('/').at(-1),proof:proof(records.find(fn=>fn.name===step.name))});
   next.attemptedStages.push({direction:'apply',stage:i+1});
   next.inventory=hashes();next.checkpointAt=now();
   next.rules={state:'RULES_VERIFIED',rulesPlanHash,functionsPlanSha256:bundle.planHash,appliedRuleset,
     appliedUpdateTime:ruleUpdate,preservationMode:naturalRulesWindow,preservation,
     proofSha256:approval.rulesCutover.authenticatedPostCutover.evidenceSha256};
   state=await coordinator.checkpoint({generation:claim.generation,claimId:claim.state.claim.id,journal:next,finish:true});
 }
 const receipt=(j,stage)=>({candidate:lock.candidate,planHash:bundle.planHash,stage,
   revision:j.done.at(-1).proof.revision,inventorySha256:fingerprint(j.inventory),
   mode:'authenticated-production',actorVerified:true,evidenceSha256:'d'.repeat(64),observedAt:now(),
   checks:good(['existingLogin','selfRead','partnerCountRead','financeBoundary',
     'correctionReaggregation','legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility',
     'compatibleReadersAndRankings','individualSaveReadback','individualCorrectionReaggregation'])});
 const run=async(direction)=>{
   const initial=await coordinator.read(),j=initial.state.journal;
   const n=j.done.length+Number(direction==='apply');
   const name=bundle.plan.stages[n-1].name.split('/').at(-1);
   return coordinator.run('functions-'+direction,initial.generation,({journal,scope})=>
     executeStep({request,bundle,journal,scope,direction,approval,authorization:args,
       previousBusiness:receipt(j,j.done.length),
       manual:'CONFIRM_NICO_'+(direction==='apply'?'FUNCTION_STAGE':'FUNCTION_ROLLBACK')+' '+n+' '+name+' '+bundle.planHash}));
 };
 assert.equal((await run('apply')).stage,10);
 assert.equal((await run('apply')).stage,11);
 const finished=await coordinator.read();
 approval.finalFunctionsInventorySha256=fingerprint(finished.state.journal.inventory);
 approval.finalBusiness=receipt(finished.state.journal,11);
 assert.equal((await verifyCompatibleFinalInventory({request,bundle,journal:finished.state.journal,approval,authorization:args})).completed,11);
 const bad=structuredClone(finished.state.journal);
 bad.done.pop();
 await assert.rejects(verifyCompatibleFinalInventory({request,bundle,journal:bad,approval,authorization:args}),/FINAL_CHECKPOINT_REQUIRED/);
 const wrongPreservation=structuredClone(finished.state.journal);
 wrongPreservation.rules.preservation.originalsSha256='f'.repeat(64);
 await assert.rejects(verifyCompatibleFinalInventory({request,bundle,journal:wrongPreservation,approval,authorization:args}),/VERIFIED_RULES_CUTOVER/);
 assert.equal(patches.length,2);
 assert.equal(patches[0].serviceConfig.environmentVariables[flag],'enabled');
 assert.equal(patches[1].serviceConfig.environmentVariables[flag],'enabled');
 assert.equal((await run('rollback')).stage,11);
 assert.equal((await run('rollback')).stage,10);
 assert.equal(patches.length,4);
 assert.equal(patches[2].serviceConfig.environmentVariables[flag],'disabled');
 assert.equal(patches[3].serviceConfig.environmentVariables[flag],'disabled');
 const final=(await coordinator.read()).state.journal;
 assert.equal(final.done.length,9);
 assert.equal(final.individualWriterExposed,true);
 assert.equal(final.attemptedStages.length,13);
 for(const step of bundle.plan.stages.slice(5,9)){
   const fn=records.find(x=>x.name===step.name);
   assert.deepEqual(fn.buildConfig.sourceProvenance.resolvedStorageSource,step.forward.source);
   assert.equal(fn.serviceConfig.environmentVariables[flag],'disabled');
 }
 await assert.rejects(run('rollback'),/RR006_COMPATIBLE_WORKSPACE_RECOVERY_REQUIRED/);
 assert.equal(patches.length,4);
});

test('compatible successor review CLI operation rejects missing manual confirmation and never claims unverified work',async()=>{
 const {bundle,journal}=successorFixture();
 const args=successorAuthorization(bundle,journal);
 const coordinator=freshReleaseCoordinator(isolatedJournalStore(),bundle,journal);
 const initial=await coordinator.initialize();
 const fail=async()=>assert.fail('unexpected cloud operation');
 const opts={coordinator,bundle,initialJournal:journal,approval:args.approval,authorization:args,
   expectedGeneration:initial.generation,request:fail,rulesRequest:fail};
 await assert.rejects(runCompatibleOperation({...opts,operation:'initialize',manual:'wrong'}),/INITIALIZE_CONFIRMATION_REQUIRED/);
 await assert.rejects(runCompatibleOperation({...opts,operation:'functions-apply',manual:'wrong'}),/MANUAL_CONFIRMATION_REQUIRED/);
 await assert.rejects(runCompatibleOperation({...opts,operation:'functions-apply',
  manual:'CONFIRM_NICO_FUNCTION_STAGE 1 getPartnerPublishedTabs '+bundle.planHash}),/RULES_OPERATOR_VERIFIED_CHECKPOINT_REQUIRED/);
 await assert.rejects(runCompatibleOperation({...opts,operation:'rules-apply',manual:'wrong'}),/MANUAL_RULES_CONFIRMATION_REQUIRED/);
 await assert.rejects(runCompatibleOperation({...opts,operation:'hosting-apply'}),/OPERATION_UNAVAILABLE/);
 assert.deepEqual(await coordinator.read(),initial);
 const transport=functionTransport('fixture',false,true);
 await assert.rejects(transport('POST','https://storage.googleapis.com/upload/storage/v1/b/'+lock.bucket+'/o?uploadType=media&name=other&ifGenerationMatch=0',{}),/UNAPPROVED_FUNCTION_REQUEST/);
 await assert.rejects(transport('PATCH','https://cloudfunctions.googleapis.com/v2/'+bundle.plan.stages[0].name+'?updateMask=serviceConfig.environmentVariables',{}),/UNAPPROVED_FUNCTION_REQUEST/);
});

test('compatible successor review Hosting evidence requires exact private generations and refuses incomplete Functions before claim',async()=>{
 const {bundle,journal}=successorFixture(),args=successorAuthorization(bundle,journal);
 const approval=args.approval;
 const evidence={bound:Buffer.from(JSON.stringify({bundle,journal})),review:args.reportBytes,billing:args.billingBytes};
 approval.compatibleHostingEvidence=Object.fromEntries(Object.entries(evidence).map(([key,bytes],i)=>[key,{generation:String(101+i),sha256:sha256(bytes)}]));
 const request=async(method,address,body,bytes)=>{
   assert.equal(method,'GET');assert.equal(body,undefined);
   const u=new URL(address);
   if(!u.pathname.includes('/o/'))return {projectNumber:lock.number,iamConfiguration:{publicAccessPrevention:'enforced',uniformBucketLevelAccess:{enabled:true}}};
   const object=decodeURIComponent(u.pathname.split('/o/')[1]),name=object.split('/').at(-1),pin=approval.compatibleHostingEvidence[name];
   assert.equal(object,'nico-release-control/rr006-20261210/evidence/'+journal.attemptBindingSha256+'/'+name);
   assert.equal(u.searchParams.get('generation'),pin.generation);
   if(bytes)return evidence[name];
   return {bucket:lock.bucket,name:object,generation:pin.generation,size:evidence[name].length};
 };
 const loaded=await readCompatibleHostingEvidence(request,approval);
 assert.deepEqual(loaded.bundle,bundle);
 assert.deepEqual(loaded.initialJournal,journal);
 await assert.rejects(readCompatibleHostingEvidence(async(...params)=>params[3]?Buffer.from('wrong'):request(...params),approval),/EVIDENCE_HASH_MISMATCH/);
 for(const key of ['existingAccountsAndRealSaves','physicalDevicesAndOldPwa','backupRestoreAndOriginalData','fixedSourcesAndFunctionStages','authenticatedRankingAndTabs'])approval.evidence[key]='fixture';
 const coordinator=freshReleaseCoordinator(isolatedJournalStore(),bundle,journal);
 const initial=await coordinator.initialize();
 const options={coordinator,bundle,initialJournal:journal,approval,authorization:args,expectedGeneration:initial.generation,
   operation:'release',functionRequest:()=>assert.fail('unexpected function read'),request:()=>assert.fail('unexpected Hosting request'),
   expectedPlanHash:journal.attemptBinding.hostingPlanSha256,manual:'CONFIRM_NICO_HOSTING_RELEASE'};
 await assert.rejects(runCompatibleHosting(options),/COMPATIBLE_FINAL_CHECKPOINT_REQUIRED/);
 assert.deepEqual(await coordinator.read(),initial);
 await assert.rejects(runCompatibleHosting({...options,operation:'rollback',manual:'CONFIRM_NICO_HOSTING_ROLLBACK'}),/ROLLBACK_CHECKPOINT_REQUIRED/);
 assert.deepEqual(await coordinator.read(),initial);
});

for(const natural of [false,true]){
test('compatible successor review interrupted Rules handoff never replays PATCH ('+(natural?'natural window':'exclusive window')+')',async()=>{
 const {bundle,journal}=successorFixture();
 // Use a fixture with the same 24-inventory contract and derive a genuine
 // compatible binding from its predecessor rather than changing a bound plan.
 const predecessor=structuredClone(bundle.predecessor.bundle);
 const original=structuredClone(bundle.predecessor.journal);
 const functions=lock.functionNames.map(name=>({name,state:'ACTIVE'}));
 predecessor.plan.before=Object.fromEntries(functions.map(fn=>[fn.name,fingerprint(fn)]));
 predecessor.planHash=fingerprint(predecessor.plan);
 const base={planHash:predecessor.planHash,done:[],inventory:predecessor.plan.before};
 const old=bindFreshAttempt(predecessor,base,{attempt:'rr006-20261210',nonce:original.attemptBinding.nonce,createdAt:original.attemptBinding.createdAt});
 const steps=compatibleStagesFor(predecessor,old,compatibleSourcePins);
 const plan={...bundle.plan,before:predecessor.plan.before,stages:steps,
   predecessorFunctionsPlanSha256:predecessor.planHash,predecessorAttemptBindingSha256:old.attemptBindingSha256};
 const prepared={plan,planHash:fingerprint(plan)};
 const bound=bindCompatibleAttempt(predecessor,old,prepared,{nonce:journal.attemptBinding.nonce,createdAt:journal.attemptBinding.createdAt});
 const coordinator=freshReleaseCoordinator(isolatedJournalStore(),bound.bundle,bound.journal);
 const initial=await coordinator.initialize();
 const candidate=readCandidate('firestore.rules').toString('utf8');
 const baseline='projects/'+lock.project+'/rulesets/dc07784a-18e7-494f-86a8-7326e2988c9e';
 const applied='projects/'+lock.project+'/rulesets/fixture-compatible';
 const time='2026-12-10T01:00:00Z';
 await assert.rejects(coordinator.run('rules-apply',initial.generation,async({journal,save})=>{
   journal.rules={state:'PATCH_PENDING',rulesPlanHash,functionsPlanSha256:bound.bundle.planHash,
     baselineRuleset:baseline,appliedRuleset:applied,maxDocuments:1000,
     ...(natural?{preservationMode:naturalRulesWindow,beforeReadTime:'2026-12-10T00:59:59.000Z'}:{originalsSha256:'a'.repeat(64)})};
   await save(journal);throw Error('INTERRUPTED');
 }),/INTERRUPTED/);
 const stopped=await coordinator.read(),generation=stopped.generation,claimId=stopped.state.claim.id;
 let live=baseline,reads=0;
 const request=async(method,url)=>{
  assert.equal(method,'GET');reads++;
  if(url.includes('/locations/-/functions'))return {functions};
  if(url.includes('/releases?pageSize=1'))return {releases:[{name:'sites/nico-factory/releases/123',version:{name:'sites/nico-factory/versions/5bcb1cbd823f82c3'}}]};
  if(url.endsWith('/releases/cloud.firestore'))return {name:'projects/'+lock.project+'/releases/cloud.firestore',rulesetName:live,updateTime:time};
  if(url.endsWith(applied))return {name:applied,source:{files:[{name:'firestore.rules',content:candidate}]}};
  assert.fail('Unexpected '+url);
 };
 const handoffApproval={attemptBindingSha256:bound.journal.attemptBindingSha256,generation,claimId,operation:'rules-apply',
  journalSha256:fingerprint(stopped.state.journal),previousOperatorStopped:true,independentReview:'PASS',
  evidenceSha256:'b'.repeat(64),reviewedAt:new Date().toISOString()};
 const args={generation,claimId,manual:'CONFIRM_NICO_RR006_HANDOFF '+bound.journal.attemptBindingSha256+' '+generation+' '+claimId,
  readVerifiedApproval:async()=>handoffApproval,rulesRequest:request,reconcile:()=>assert.fail('caller verdict forbidden')};
 await assert.rejects(coordinator.handoff(args),/RECONCILIATION_REQUIRED/);
 assert.deepEqual(await coordinator.read(),stopped);
 live=applied;
 const recovered=await coordinator.handoff(args);
 assert.equal(recovered.state.phase,'idle');
 assert.equal(recovered.state.journal.rules.state,natural?'RULES_PRESERVATION_FAILED':'AUTHENTICATED_PROOF_PENDING');
 assert.equal(recovered.state.journal.rules.proofSha256,undefined);
 assert.equal(recovered.state.journal.rules.originalsSha256,natural?undefined:'a'.repeat(64));
 assert.equal(recovered.state.journal.rules.preservation,undefined);
 assert.ok(reads>0);
 await assert.rejects(coordinator.handoff(args),/CLAIM_MISMATCH/);
});
}

test('compatible successor review recovers interrupted Hosting rollback and verifies public baseline without replaying releases',async()=>{
 const {bundle,journal}=successorFixture(),auth=successorAuthorization(bundle,journal);
 const coordinator=freshReleaseCoordinator(isolatedJournalStore(),bundle,journal);
 const initial=await coordinator.initialize();
 const baseline=hostingLock.baselineVersion;
 const version='sites/nico-factory/versions/0123456789abcdef';
 const planHash=journal.attemptBinding.hostingPlanSha256;
 const oldIndex=Buffer.from('isolated old index'),diagnostic=Buffer.from('isolated diagnostic');
 const originalHashes=[hostingLock.liveIndexSha256,hostingLock.diagnosticSha256];
 hostingLock.liveIndexSha256=sha256(oldIndex);hostingLock.diagnosticSha256=sha256(diagnostic);
 try{
  await assert.rejects(coordinator.run('hosting-rollback',initial.generation,async({journal,save})=>{
    journal.hosting={pending:'ROLLING_BACK',released:version,rollback:baseline,planHash};
    await save(journal);throw Error('LOST_ROLLBACK_RESPONSE');
  }),/LOST_ROLLBACK_RESPONSE/);
  const stopped=await coordinator.read(),claimId=stopped.state.claim.id,generation=stopped.generation;
  let live=version,broken=false,changedManifest=false,race=false,releaseId=123,reads=0;
  const request=async(method,url)=>{
    assert.equal(method,'GET');reads++;
    if(url.endsWith('/releases?pageSize=1'))return {releases:[{name:'sites/nico-factory/releases/'+releaseId,version:{name:live}}]};
    if(url.includes('/files?'))return {files:Object.entries(changedManifest?{'/bad':'a'.repeat(64)}:hostingLock.originalFiles)
      .map(([path,hash])=>({path,hash,status:'ACTIVE'}))};
    assert.ok(url.endsWith(baseline));
    return {name:baseline,status:'FINALIZED',config:{},labels:{}};
  };
  const approval={attemptBindingSha256:journal.attemptBindingSha256,generation,claimId,operation:'hosting-rollback',
    journalSha256:fingerprint(stopped.state.journal),previousOperatorStopped:true,independentReview:'PASS',
    evidenceSha256:'a'.repeat(64),reviewedAt:new Date().toISOString()};
  const args={generation,claimId,manual:'CONFIRM_NICO_RR006_HANDOFF '+journal.attemptBindingSha256+' '+generation+' '+claimId,
    readVerifiedApproval:async()=>approval,reconcile:({operation,journal})=>reconcileInterruptedHosting({request,operation,journal})};
  await assert.rejects(coordinator.handoff(args),/RECONCILIATION_REQUIRED/);
  assert.deepEqual(await coordinator.read(),stopped);
  live=baseline;
  const recovered=await coordinator.handoff(args);
  assert.equal(recovered.state.journal.hosting.publicVerificationPending,true);
  const publicGet=async url=>{
    if(race)releaseId++;
    return {status:broken?404:200,bytes:url.endsWith('/index.html')?oldIndex:diagnostic};
  };
  const verifyArgs={generation:recovered.generation,manual:'CONFIRM_NICO_RR006_HOSTING_ROLLBACK_VERIFIED '+journal.attemptBindingSha256+' '+recovered.generation,
    approval:auth.approval,authorization:auth,hostingRequest:request,publicGet};
  await assert.rejects(coordinator.verifyHostingRollback({...verifyArgs,manual:'wrong'}),/RECOVERY_CONFIRMATION_REQUIRED/);
  broken=true;
  await assert.rejects(coordinator.verifyHostingRollback(verifyArgs),/PUBLIC_ASSET_MISMATCH/);
  assert.deepEqual(await coordinator.read(),recovered);
  broken=false;changedManifest=true;
  await assert.rejects(coordinator.verifyHostingRollback(verifyArgs),/ROLLBACK_33_ASSETS_CHANGED/);
  changedManifest=false;race=true;
  await assert.rejects(coordinator.verifyHostingRollback(verifyArgs),/ROLLBACK_LIVE_RELEASE_CHANGED/);
  assert.deepEqual(await coordinator.read(),recovered);
  race=false;
  const result=await coordinator.verifyHostingRollback(verifyArgs);
  assert.equal(result.state,'HOSTING_ROLLBACK_PUBLIC_VERIFIED');
  const after=await coordinator.read();
  assert.equal(after.generation,result.generation);
  assert.equal(after.state.journal.hosting.rolledBackTo,baseline);
  assert.equal(after.state.journal.hosting.publicVerificationPending,undefined);
  assert.match(after.state.journal.hosting.publicVerificationSha256,/^[a-f0-9]{64}$/);
  assert.deepEqual(after.state.journal.attemptedStages,journal.attemptedStages);
  assert.equal(after.state.journal.individualWriterExposed,false);
  assert.ok(reads>0);
  await assert.rejects(coordinator.verifyHostingRollback(verifyArgs),/RECOVERY_CONFIRMATION_REQUIRED/);
 }finally{
  [hostingLock.liveIndexSha256,hostingLock.diagnosticSha256]=originalHashes;
 }
});

test('compatible successor review recovers a stopped pre-intent claim across Rules Functions and Hosting without resetting attempts',async()=>{
 const original=successorFixture();
 const predecessor=structuredClone(original.bundle.predecessor.bundle);
 const records=lock.functionNames.map(name=>({name,state:'ACTIVE'}));
 predecessor.plan.before=Object.fromEntries(records.map(fn=>[fn.name,fingerprint(fn)]));
 predecessor.planHash=fingerprint(predecessor.plan);
 const old=bindFreshAttempt(predecessor,{planHash:predecessor.planHash,done:[],inventory:predecessor.plan.before},
   {attempt:'rr006-20261210',nonce:'12345678-1234-4123-8123-123456789abc',createdAt:'2026-12-01T00:00:00Z'});
 const plan={...original.bundle.plan,before:predecessor.plan.before,
   predecessorFunctionsPlanSha256:predecessor.planHash,predecessorAttemptBindingSha256:old.attemptBindingSha256,
   stages:compatibleStagesFor(predecessor,old,compatibleSourcePins)};
 const {bundle,journal}=bindCompatibleAttempt(predecessor,old,{plan,planHash:fingerprint(plan)},
   {nonce:'32345678-1234-4123-8123-123456789abc',createdAt:'2026-12-01T00:00:00Z'});
 const baseline='projects/'+lock.project+'/rulesets/dc07784a-18e7-494f-86a8-7326e2988c9e';
 const oldRules=readCandidate('firestore.rules').toString();
 // This fixture uses the real frozen legacy blob, not an invented proof.
 const {execFileSync}=await import('node:child_process');
 const legacy=execFileSync('git',['show','23f0f2d52be3590afe3dc0433fa037a51501be99:firestore.rules'],{encoding:'utf8'});
 assert.notEqual(oldRules,legacy);
 const store=isolatedJournalStore();
 let changedFunctions=false,changedRules=false,changedHosting=false,readCalls=0;
 const request=async(method,address,body,bytes)=>{
  const url=new URL(address);
  if(url.hostname==='storage.googleapis.com')return store(method,address,body,bytes);
  assert.equal(method,'GET');readCalls++;
  if(url.hostname==='cloudfunctions.googleapis.com')return {functions:changedFunctions?records.slice(1):records};
  if(address.endsWith('/releases/cloud.firestore'))return {rulesetName:changedRules?'other':baseline,updateTime:'2026-12-01T00:00:00Z'};
  if(address.endsWith(baseline))return {name:baseline,source:{files:[{name:'firestore.rules',content:legacy}]}};
  assert.fail('unexpected '+address);
 };
 const hostingRequest=async(method,address)=>{
  assert.equal(method,'GET');readCalls++;
  return {releases:[{name:'sites/nico-factory/releases/123',version:{name:changedHosting?
    'sites/nico-factory/versions/0123456789abcdef':hostingLock.baselineVersion}}]};
 };
 const coordinator=freshReleaseCoordinator(request,bundle,journal);
 await coordinator.initialize();
 const argsFor=stopped=>{
  const {generation,state}=stopped,claimId=state.claim.id;
  const approval={attemptBindingSha256:journal.attemptBindingSha256,generation,claimId,operation:state.claim.operation,
   journalSha256:fingerprint(state.journal),previousOperatorStopped:true,independentReview:'PASS',
   evidenceSha256:'d'.repeat(64),reviewedAt:new Date().toISOString()};
  return {generation,claimId,manual:'CONFIRM_NICO_RR006_HANDOFF '+journal.attemptBindingSha256+' '+generation+' '+claimId,
   readVerifiedApproval:async()=>approval,hostingRequest};
 };
 for(const operation of ['rules-apply','functions-apply','hosting-apply','rules-verify']){
  const before=await coordinator.read();
  await assert.rejects(coordinator.run(operation,before.generation,async()=>{throw Error('PRE_INTENT_STOP');}),/PRE_INTENT_STOP/);
  const stopped=await coordinator.read(),args=argsFor(stopped);
  assert.equal(stopped.state.claim.checkpointCount,0);
  changedFunctions=true;await assert.rejects(coordinator.handoff(args),/FUNCTION_INVENTORY_CHANGED/);changedFunctions=false;
  changedRules=true;await assert.rejects(coordinator.handoff(args),/LIVE_EXPECTED_RULES_NOT_VERIFIED/);changedRules=false;
  changedHosting=true;await assert.rejects(coordinator.handoff(args),/RELEASE_HANDOFF_HOSTING_CHANGED/);changedHosting=false;
  assert.deepEqual(await coordinator.read(),stopped);
  const recovered=await coordinator.handoff(args);
  assert.equal(recovered.state.phase,'idle');
  assert.deepEqual(recovered.state.journal,stopped.state.journal);
  await assert.rejects(coordinator.handoff(args),/RELEASE_JOURNAL_CLAIM_MISMATCH/);
 }
 assert.ok(readCalls>0);
 const before=await coordinator.read();
 await assert.rejects(coordinator.run('functions-apply',before.generation,async({journal,save})=>{
  await save(journal);throw Error('STOP_AFTER_CHECKPOINT');
 }),/STOP_AFTER_CHECKPOINT/);
 const stopped=await coordinator.read();
 assert.equal(stopped.state.claim.checkpointCount,1);
 await assert.rejects(coordinator.handoff(argsFor(stopped)),/PENDING_DIRECTION_MISMATCH/);
 assert.deepEqual(await coordinator.read(),stopped);
});

test('uncapped ID alone, deleted or modified Owner comments fail closed',()=>{
 const {bundle,journal}=successorFixture(),args=successorAuthorization(bundle,journal);
 const cost=args.approval.costJpy;
 Object.assign(cost,{incurred:2000,approvedCeiling:null,budgetAuthorization:{mode:'uncapped-owner-approved',ownerCommentId:'7672537233',project:'sales-management-cc116',scope:'nico-rr006-release-recovery'}});
 const report=JSON.parse(args.reportBytes);report.costPlanSha256=fingerprint(cost);
 args.reportBytes=Buffer.from(JSON.stringify(report));
 args.approval.releaseReadiness.freshAttemptReview.reportSha256=sha256(args.reportBytes);
 assert.throws(()=>validateFreshApproval(args),/FUNCTION_APPROVAL/);
 const api=()=>{throw Error('deleted')};
 assert.throws(()=>bindOwnerBudget(args.approval,journal,api),/deleted/);
 for(const c of [null,{}, {id:7672537233,user:{login:'Keikei-p',id:313776214},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/851',body:'税込1,700円は撤廃 sales-management-cc116'}])
   assert.throws(()=>bindOwnerBudget(args.approval,journal,()=>c),/BUDGET_UNVERIFIED/);
 assert.throws(()=>validateFreshApproval(args),/FUNCTION_APPROVAL/);
 const modified={...args,billingBytes:Buffer.from('changed invoice')};
 assert.throws(()=>validateFreshApproval(modified),/FUNCTION_APPROVAL/);
 cost.asOf='2020-01-01T00:00:00Z';
 assert.throws(()=>validateFreshApproval(args));
});

import {bindOwnerBudget,costBudgetSatisfied} from '../tools/hosting/nico-release-003.mjs';
const budgetAuth={mode:'uncapped-owner-approved',ownerCommentId:'7672537233',project:'sales-management-cc116',scope:'nico-rr006-release-recovery'};
const cost={incurred:2000,remainingWithRollback:1600,approvedCeiling:null,budgetAuthorization:budgetAuth};
test('legacy finite cap is retained',()=>{assert.equal(costBudgetSatisfied({incurred:76,remainingWithRollback:1538,approvedCeiling:1700}),true);assert.equal(costBudgetSatisfied({incurred:2000,remainingWithRollback:1,approvedCeiling:1700}),false)});
test('uncapped arithmetic is independent of release authorization',()=>assert.equal(costBudgetSatisfied(cost),true));
for(const [label,c] of Object.entries({wrongScope:{...cost,budgetAuthorization:{...budgetAuth,scope:"other"}},wrongMode:{...cost,budgetAuthorization:{...budgetAuth,mode:"other"}},unsafe:{...cost,incurred:Number.MAX_SAFE_INTEGER},missingMode:{...cost,budgetAuthorization:{...budgetAuth,mode:undefined}},nullAuth:{...cost,budgetAuthorization:null},array:{...cost,budgetAuthorization:[]},noAuthorization:{...cost,budgetAuthorization:undefined},numberCeiling:{...cost,approvedCeiling:1700},wrongProject:{...cost,budgetAuthorization:{...budgetAuth,project:'else'}},missingReserve:{...cost,remainingWithRollback:undefined},infinite:{...cost,incurred:Infinity},negative:{...cost,remainingWithRollback:-1}}))test('reject '+label,()=>assert.equal(costBudgetSatisfied(c),false));
test('uncapped envelope retains computed recovery reserve',()=>{const args={forward:Array(11).fill(66),rollback:Array(11).fill(66),otherForward:175,otherRollback:175,incurred:2000};const old=compatibleSuccessorCostEnvelope(args);const next=compatibleSuccessorCostEnvelope({...args,ceiling:null,budgetAuthorization:budgetAuth});assert.equal(old.reserve,next.reserve);assert.equal(next.withinCeiling,null);assert.equal(next.releaseAuthorized,false);assert.throws(()=>compatibleSuccessorCostEnvelope({...args,ceiling:null}),/INVALID/)});

// Supply a read-only API snapshot for this optional integration test. No billing data.
test('RR006 Owner budget binds exact GitHub evidence to one reviewed attempt',
 {skip:!process.env.NICO_TEST_OWNER_COMMENT},async()=>{
 const {readFileSync}=await import('node:fs');
 const {ownerBudgetMatches,checkApproval:hostingApproval}=await import('../tools/hosting/nico-release-003.mjs');
 const comment=JSON.parse(readFileSync(process.env.NICO_TEST_OWNER_COMMENT,'utf8'));
 const {bundle,journal}=successorFixture(),args=successorAuthorization(bundle,journal);
 const {approval}=args,plan=approval.costJpy;
 Object.assign(plan,{incurred:2000,approvedCeiling:null,budgetAuthorization:{...budgetAuth}});
 for(const key of ['existingAccountsAndRealSaves','physicalDevicesAndOldPwa',
   'backupRestoreAndOriginalData','fixedSourcesAndFunctionStages','authenticatedRankingAndTabs'])
   approval.evidence[key]='fixture';
 const hosting=()=>hostingApproval(approval,approval.hostingPlanSha256);
 assert.throws(hosting,/COST_EVIDENCE/);
 const review=approval.releaseReadiness.freshAttemptReview;
 function pinReport(){
   const report=JSON.parse(args.reportBytes);
   report.costPlanSha256=fingerprint(plan);
   args.reportBytes=Buffer.from(JSON.stringify(report));
   review.reportSha256=sha256(args.reportBytes);
 }
 const read=path=>{
   assert.equal(path,'repos/Keikei-p/-/issues/comments/7672537233');
   return comment;
 };
 for(const delta of [{id:1},{user:{...comment.user,login:'other'}},{user:{...comment.user,id:1}},
   {issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832'},{body:comment.body+' '}])
   assert.throws(()=>bindOwnerBudget(approval,journal,()=>({...comment,...delta})),/BUDGET_UNVERIFIED/);
 assert.throws(()=>bindOwnerBudget(approval,{attemptBindingSha256:'0'.repeat(64)},read),/BUDGET_UNVERIFIED/);
 bindOwnerBudget(approval,journal,read);
 assert.throws(()=>validateFreshApproval(args)); // Old independent cost fingerprint
 pinReport();
 assert.doesNotThrow(()=>validateFreshApproval(args));
 assert.doesNotThrow(hosting);
 assert.equal(ownerBudgetMatches(approval,'0'.repeat(64)),false);
 assert.throws(()=>validateFreshApproval({...args,billingBytes:Buffer.from('changed')}),/BILLING_EVIDENCE_HASH/);
 plan.incurred++;
 assert.throws(hosting,/COST_EVIDENCE/);
 pinReport();
 assert.throws(()=>validateFreshApproval(args),/FUNCTION_APPROVAL/);
 bindOwnerBudget(approval,journal,read);
 assert.doesNotThrow(()=>validateFreshApproval(args));
 assert.throws(()=>bindOwnerBudget(approval,journal,()=>{throw Error('deleted')}),/deleted/);
 assert.throws(()=>validateFreshApproval(args),/FUNCTION_APPROVAL/);
 plan.asOf='2020-01-01T00:00:00Z';
 pinReport();
 bindOwnerBudget(approval,journal,read);
 assert.doesNotThrow(()=>validateFreshApproval(args)); // authenticated uncapped RR006, historical invoice retained
 assert.throws(()=>validateFreshApproval({...args,billingBytes:Buffer.from('changed historical invoice')}),/BILLING_EVIDENCE_HASH/);
 assert.throws(()=>validateFreshApproval({...args,reportBytes:Buffer.from('{}')}),/FRESH_REVIEW_HASH/);
 plan.asOf='2999-01-01T00:00:00Z';
 pinReport();
 bindOwnerBudget(approval,journal,read);
 assert.throws(()=>validateFreshApproval(args),/FULL_COMBINED_STAGE_COST_REVIEW_REQUIRED/);
});


// Fixtures only: no actual Owner approval or audit is generated by tests.
function ownerFunctionsFixture(f){
 const mode='owner-accepted-functions-only-v1',release=f.evidence.releaseApproval,review=release.releaseReadiness.freshAttemptReview;
 Object.assign(release,{approvedForHosting:false,independentReview:'NOT_PERFORMED'});
 review.mode=mode;release.evidence.ownerAcceptance='fixture-only';delete release.evidence.independentReview;
 const design=JSON.parse(f.evidence.designAuditBytes);
 Object.assign(design,{schema:'nico-rr006-owner-design-acceptance-v1',reviewer:'Owner',mode,independentOfImplementation:false,result:'ACCEPTED'});
 f.evidence.designAuditBytes=Buffer.from(JSON.stringify(design));
 const pin=sha256(f.evidence.designAuditBytes);
 release.recoveryCompatibility.designReviewSha256=pin;
 const report=JSON.parse(f.evidence.costReviewBytes);
 Object.assign(report,{schema:'nico-rr006-owner-functions-acceptance-v1',reviewer:'Owner',mode,independentOfImplementation:false,result:'ACCEPTED',codeRevision:release.recoveryCompatibility.codeRevision});
 f.evidence.costReviewBytes=Buffer.from(JSON.stringify(report));review.reportSha256=sha256(f.evidence.costReviewBytes);
 const r=f.approval.stageRecovery;
 Object.assign(f.approval,{independentReview:'NOT_PERFORMED',ownerRiskAccepted:true});
 Object.assign(r,{mode,designReviewSha256:pin});
 const stage=JSON.parse(f.evidence.auditBytes);
 Object.assign(stage,{schema:'nico-rr006-owner-stage-acceptance-v1',reviewer:'Owner',mode,independentOfImplementation:false,result:'ACCEPTED'});
 f.evidence.auditBytes=Buffer.from(JSON.stringify(stage));r.ownerRiskAcceptanceSha256=sha256(f.evidence.auditBytes);delete r.independentReviewSha256;
 return f;
}
test('Owner Functions-only acceptance reconciles the existing unsigned stage with one CAS, no replay',async()=>{
 const f=ownerFunctionsFixture(await commonRecoveryCase(2,true)),before=f.writes();
 const result=await f.coordinator.handoff(f.args);
 assert.equal(result.state.journal.done.length,2);assert.equal(f.writes()-before,1);
 assert.equal(result.state.journal.sourceLineage.at(-1).provenanceMode,'unsigned-owner-accepted');
 await assert.rejects(f.coordinator.handoff(f.args));assert.equal(f.writes()-before,1);
});
for(const [label,change] of [
 ['Hosting authorization',f=>f.evidence.releaseApproval.approvedForHosting=true],
 ['missing Owner acceptance',f=>f.approval.ownerRiskAccepted=false],
 ['operator still active',f=>f.approval.previousOperatorStopped=false],
 ['unaccepted residual risk',f=>f.approval.stageRecovery.explicitRiskAccepted=false],
 ['expired cost',f=>f.evidence.releaseApproval.costJpy.asOf='2020-01-01T00:00:00Z'],
 ['forged independent claim',f=>f.approval.independentReview='PASS'],
 ['tampered stage acceptance',f=>f.evidence.auditBytes=Buffer.from('{}')],
 ['stale generation',f=>f.args.generation='999'],
 ['non-target drift',f=>f.f.records.inventory.functions[1].state='FAILED'],
])test('Owner Functions-only acceptance rejects '+label+' with no CAS',async()=>{
 const f=ownerFunctionsFixture(await commonRecoveryCase(2,true)),before=f.writes();change(f);
 await assert.rejects(f.coordinator.handoff(f.args));assert.equal(f.writes(),before);assert.deepEqual(await f.coordinator.read(),f.held);
});


test('Owner Functions-only approval cannot initialize or mutate Rules',async()=>{
 const f=ownerFunctionsFixture(await commonRecoveryCase(2,true));
 const {runCompatibleOperation}=await import('../tools/production/nico-release-003-functions.mjs');
 const {bundle}=f;
 for(const operation of ['initialize','rules-apply','rules-verify','rules-rollback']){
  await assert.rejects(runCompatibleOperation({bundle,initialJournal:f.held.state.journal,
   approval:f.evidence.releaseApproval,operation,coordinator:{read:()=>assert.fail('unexpected read')}}),/OWNER_FUNCTIONS_ONLY_OPERATION_REQUIRED/);
 }
});


test('Owner Functions-only acceptance is not a Hosting release approval',async()=>{
 const f=ownerFunctionsFixture(await commonRecoveryCase(2,true));
 const {checkApproval}=await import('../tools/hosting/nico-release-003.mjs');
 const approval=f.evidence.releaseApproval;
 assert.throws(()=>checkApproval(approval,approval.hostingPlanSha256),/RELEASE_APPROVAL_OR_COST_EVIDENCE_MISMATCH/);
});

async function dispatchFixture(){
 const f=await commonRecoveryCase(11,true);
 const idle=await f.coordinator.handoff(f.args),j=idle.state.journal;
 const approval={approvedForHosting:true,hostingPlanSha256:j.attemptBinding.hostingPlanSha256,
  releaseReadiness:{freshAttemptReview:{attemptBindingSha256:j.attemptBindingSha256}},
  hostingSuccessor:{schema:'nico-rr006-hosting-successor-v1',mergedMainSha:'a'.repeat(40)},
  hostingDispatchGrant:{schema:'nico-rr006-hosting-dispatch-grant-v1',operation:'hosting-apply',
   grantId:'32345678-1234-4123-8123-123456789abc',binding:j.attemptBindingSha256,generation:idle.generation,
   journalSha256:fingerprint(j),mainSha:'a'.repeat(40),planSha256:j.attemptBinding.hostingPlanSha256,issuedAt:new Date().toISOString()}};
 const sent=[];
 const args={coordinator:f.coordinator,generation:idle.generation,approval,approvalId:'12345',
  manual:'CONFIRM_NICO_RR006_HOSTING_DISPATCH '+j.attemptBindingSha256+' '+idle.generation+' '+approval.hostingDispatchGrant.grantId,
  readMain:async()=>approval.hostingSuccessor.mergedMainSha,send:async inputs=>{sent.push(structuredClone(inputs))}};
 return {...f,idle,approval,sent,dispatchArgs:args};
}
test('one CAS reserves a single authorized successor dispatch across competing clients',async()=>{
 const f=await dispatchFixture();
 const attempts=await Promise.allSettled([dispatchHostingOnce(f.dispatchArgs),dispatchHostingOnce(f.dispatchArgs)]);
 assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(f.sent.length,1);
 const current=await f.coordinator.read();
 assert.equal(current.state.hostingDispatch.status,'reserved');
 assert.deepEqual(current.state.journal,f.idle.state.journal);
 assert.equal(f.sent[0].journal_generation,current.generation);
 assert.equal(f.sent[0].dispatch_ticket,f.approval.hostingDispatchGrant.grantId);
 assert.equal(f.sent[0].approval_comment_id,'12345');
 assert.equal(attempts.find(r=>r.status==='fulfilled').value.state,'HOSTING_DISPATCH_ACCEPTED_NOT_RELEASED');
 await assert.rejects(f.coordinator.claim('functions-apply',current.generation),/HOSTING_DISPATCH_RESERVATION_REQUIRED/);
 await assert.rejects(f.coordinator.claim('hosting-apply',current.generation),/HOSTING_DISPATCH_RESERVATION_REQUIRED/);
 const auth={approval:f.approval,approvalId:'12345',ticket:f.sent[0].dispatch_ticket};
 for(const wrong of [{...auth,ticket:'wrong'},{...auth,approvalId:'99999'},{...auth,approval:{...f.approval,hostingDispatchGrant:{...f.approval.hostingDispatchGrant,mainSha:'b'.repeat(40)}}}])
  await assert.rejects(f.coordinator.claim('hosting-apply',current.generation,wrong));
 assert.deepEqual(await f.coordinator.read(),current);
 const claimAttempts=await Promise.allSettled([f.coordinator.claim('hosting-apply',current.generation,auth),f.coordinator.claim('hosting-apply',current.generation,auth)]);
 assert.equal(claimAttempts.filter(r=>r.status==='fulfilled').length,1);
 const claimed=await f.coordinator.read();
 assert.equal(claimed.state.hostingDispatch.status,'claimed');
 assert.equal(claimed.state.hostingDispatch.claimId,claimed.state.claim.id);
 assert.deepEqual(claimed.state.journal,current.state.journal);
});
test('ambiguous dispatch never sends again even with a different grant or new generation',async()=>{
 const f=await dispatchFixture();
 const send=async inputs=>{f.sent.push(inputs);throw Error('response lost')};
 await assert.rejects(dispatchHostingOnce({...f.dispatchArgs,send}),/HOSTING_DISPATCH_RESULT_UNKNOWN_NO_RETRY/);
 const current=await f.coordinator.read();
 assert.equal(current.state.hostingDispatch.status,'reserved');
 assert.equal(f.sent.length,1);
 await assert.rejects(dispatchHostingOnce({...f.dispatchArgs,send}),/HOSTING_DISPATCH_NOT_AVAILABLE/);
 const newApproval=structuredClone(f.approval);newApproval.hostingDispatchGrant.generation=current.generation;
 newApproval.hostingDispatchGrant.grantId='42345678-1234-4123-8123-123456789abc';
 await assert.rejects(dispatchHostingOnce({...f.dispatchArgs,generation:current.generation,approval:newApproval,send}),/HOSTING_DISPATCH_NOT_AVAILABLE/);
 assert.equal(f.sent.length,1);
 assert.deepEqual(await f.coordinator.read(),current);
});
test('lost reservation CAS response or changed main after reservation cannot dispatch',async()=>{
 const f=await dispatchFixture();
 const real=f.coordinator.reserveHostingDispatch;
 const unknown={...f.coordinator,reserveHostingDispatch:async a=>{await real(a);throw Error('response lost')}};
 await assert.rejects(dispatchHostingOnce({...f.dispatchArgs,coordinator:unknown}));
 assert.equal(f.sent.length,0);
 const current=await f.coordinator.read();assert.equal(current.state.hostingDispatch.status,'reserved');
 await assert.rejects(dispatchHostingOnce(f.dispatchArgs),/HOSTING_DISPATCH_NOT_AVAILABLE/);
 assert.equal(f.sent.length,0);
 const g=await dispatchFixture();let reads=0;
 await assert.rejects(dispatchHostingOnce({...g.dispatchArgs,readMain:async()=>++reads===1?g.approval.hostingSuccessor.mergedMainSha:'b'.repeat(40)}),/HOSTING_DISPATCH_MAIN_CHANGED/);
 assert.equal(g.sent.length,0);
 assert.equal((await g.coordinator.read()).state.hostingDispatch.status,'reserved');
});
test('dispatch requires manual confirmation, exact generation, journal, binding, plan, main, and current grant',async()=>{
 const f=await dispatchFixture(),before=f.writes();
 for(const change of [{generation:'1'},{journalSha256:'0'.repeat(64)},{binding:'0'.repeat(64)},{planSha256:'0'.repeat(64)},
  {mainSha:'0'.repeat(40)},{issuedAt:'2000-01-01T00:00:00Z'},{issuedAt:'2999-01-01T00:00:00Z'},{operation:'hosting-rollback'}]){
  const approval={...f.approval,hostingDispatchGrant:{...f.approval.hostingDispatchGrant,...change}};
  await assert.rejects(dispatchHostingOnce({...f.dispatchArgs,approval}),/HOSTING_DISPATCH_GRANT_REQUIRED/);
 }
 await assert.rejects(dispatchHostingOnce({...f.dispatchArgs,manual:'wrong'}),/HOSTING_DISPATCH_CONFIRMATION_REQUIRED/);
 assert.equal(f.sent.length,0);assert.equal(f.writes(),before);assert.deepEqual(await f.coordinator.read(),f.idle);
});
test('consumed dispatch cannot be reopened after a finished claim',async()=>{
 const f=await dispatchFixture();
 await dispatchHostingOnce(f.dispatchArgs);
 const r=await f.coordinator.read(),auth={approval:f.approval,approvalId:'12345',ticket:f.sent[0].dispatch_ticket};
 assert.equal(validateHostingDispatchClaim({state:r.state,...auth}).status,'reserved');
 await f.coordinator.run('hosting-apply',r.generation,async()=>({state:'SYNTHETIC_TEST_ONLY'}),auth);
 const after=await f.coordinator.read();
 assert.equal(after.state.phase,'idle');assert.equal(after.state.hostingDispatch.status,'claimed');
 await assert.rejects(f.coordinator.claim('hosting-apply',after.generation),/HOSTING_DISPATCH_ALREADY_USED_OR_UNRESERVED/);
 await assert.rejects(dispatchHostingOnce({...f.dispatchArgs,generation:after.generation}),/HOSTING_DISPATCH_NOT_AVAILABLE/);
 assert.equal(f.sent.length,1);
});

test('reservation retains exact Stage11 evidence generation only with the bound private authority',async()=>{
 const f=await dispatchFixture();
 assert.equal(hostingDispatchEvidenceGeneration({observed:f.idle,expectedGeneration:f.idle.generation,approval:f.approval}),f.idle.generation);
 await dispatchHostingOnce(f.dispatchArgs);
 const current=await f.coordinator.read(),authority={approval:f.approval,approvalId:'12345',ticket:f.sent[0].dispatch_ticket};
 const args={observed:current,expectedGeneration:current.generation,approval:f.approval,dispatchAuthority:authority};
 assert.equal(hostingDispatchEvidenceGeneration(args),f.idle.generation);
 for(const wrong of [{...args,expectedGeneration:f.idle.generation},{...args,dispatchAuthority:undefined},
  {...args,dispatchAuthority:{...authority,ticket:'wrong'}},{...args,dispatchAuthority:{...authority,approvalId:'999'}},
  {...args,approval:structuredClone(f.approval)},{...args,observed:{...current,generation:f.idle.generation},expectedGeneration:f.idle.generation}])
  assert.throws(()=>hostingDispatchEvidenceGeneration(wrong));
 const claim=await f.coordinator.claim('hosting-apply',current.generation,authority);
 assert.throws(()=>hostingDispatchEvidenceGeneration({...args,observed:claim,expectedGeneration:claim.generation}));
});
