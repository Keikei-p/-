import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {readFileSync, writeFileSync, renameSync, existsSync, openSync, closeSync, unlinkSync, statSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {fingerprint, origin, requireCondition as check, sha256, bindOwnerBudget, ownerBudgetMatches, budgetAuthorizationMode, costBudgetSatisfied} from '../hosting/nico-release-003.mjs';
import {validateRecoveryPolicy,isOwnerFunctionsApproval,ownerFunctionsMode,stageAcceptanceDigest} from './rr006-recovery-policy.mjs';
import {validateRecoveryCheckout} from './rr006-recovery-checkout.mjs';
import {validateIsolatedMigrationReview,validateIsolatedMigrationCheckout,validateHostingSuccessorReview} from './rr006-isolated-runner-migration.mjs';
import {matchesRr006PlannedSource} from './rr006-source-lineage.mjs';

export const lock = JSON.parse(readFileSync(new URL('./nico-release-003-functions-lock.json', import.meta.url)));
const {project, region, bucket, candidate} = lock;
const prefix = `projects/${project}/locations/${region}`;
const functionsApi = 'https://cloudfunctions.googleapis.com/v2/';
const runApi = 'https://run.googleapis.com/v2/';
const buildApi = 'https://cloudbuild.googleapis.com/v1/';
const rulesApi = 'https://firebaserules.googleapis.com/v1/';
export const liveRuleset = `projects/${project}/rulesets/dc07784a-18e7-494f-86a8-7326e2988c9e`;
export const legacyRulesBlob = '6d3f165791188394d473417414e34208cd56bae6';
export const candidateRulesBlob = '9eca5c49957d370bbf092b9783dfa0e97f1a735a';
export const rulesPlanHash = '78825425cc8faea1d05f6434332bb6498a1c8260b15da6a4d4f1e5feb46463ee';
export const naturalRulesWindow = 'natural-quiet-window-v1';
const mask = {flags:'serviceConfig.environmentVariables',
  combined:'buildConfig.source,serviceConfig.environmentVariables'};
const publication = {NICO_PARTNER_TAB_PUBLICATION_ENABLED:'enabled'};
const individual = {NICO_PARTNER_COUNT_PUBLICATION_WRITE_ENABLED:'enabled', NICO_PARTNER_INDIVIDUAL_COUNT_INPUT_ENABLED:'enabled'};
const flagOnlyFunctions = {
  getPartnerPublishedTabs:'getpartnerpublishedtabs-00001-yos',
  getOwnerPartnerTabPublication:'getownerpartnertabpublication-00001-tap',
  setOwnerPartnerTabPublication:'setownerpartnertabpublication-00001-zin',
};
const flagSteps = [
  ['getPartnerPublishedTabs',publication],
  ['getOwnerPartnerTabPublication',publication],
  ['setOwnerPartnerTabPublication',publication],
  ['getPartnerPublishedOptionalTab',{...publication,NICO_PARTNER_OPTIONAL_TAB_DATA_VERIFIED:'enabled'}],
  ['getVerifiedJointCountRanking',{NICO_JOINT_COUNT_RANKING_ENABLED:'enabled',NICO_JOINT_ZERO_SETUP_COUNT_LINK_ENABLED:'enabled',NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED:'enabled'}],
  ['listHubPartnerCounts',individual],
  ['getPartnerWorkspace',individual],
  ['submitPartnerWorkspaceCounts',individual],
  ['correctHubPartnerCounts',{...individual,HUB_OWNER_COUNT_CORRECTION_V3_ENABLED:'enabled'}],
];
const legacyWorkspaceRecoveryTargets = new Set([
  'getPartnerWorkspace','submitPartnerWorkspaceCounts','correctHubPartnerCounts'
]);
const hashPattern = /^[a-f0-9]{64}$/;
const rr006Attempt = 'rr006-20261210';
export const freshReleaseJournalObject = 'nico-release-control/rr006-20261210.json';
const freshReleaseJournalUrl = `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(freshReleaseJournalObject)}`;
const freshReleaseJournalUpload = `https://storage.googleapis.com/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(freshReleaseJournalObject)}`;
const generationPattern = /^[1-9][0-9]*$/;
const coordinatedOperations = new Set(['rules-apply','rules-verify','rules-rollback','rules-reconcile',
  'functions-apply','functions-rollback','functions-reconcile','hosting-apply','hosting-rollback']);
const activeReleaseOperations = new WeakMap();
export function freshReleaseSave(operation,journal,scope){
  const active=activeReleaseOperations.get(scope);
  check(active?.operation===operation&&active.journal===journal&&journal?.attemptBinding?.attempt===rr006Attempt,
    'FRESH_RELEASE_OPERATION_CLAIM_REQUIRED');
  return active.save;
}
const validName = value => typeof value === 'string' && value.startsWith(`${prefix}/functions/`) && lock.functionNames.includes(value);
const sourceOf = fn => fn.buildConfig?.sourceProvenance?.resolvedStorageSource;
const same = (a,b) => fingerprint(a) === fingerprint(b);
const normalizedSource = value => value && ({bucket:value.bucket,object:value.object,generation:String(value.generation)});
const sameSource = (a,b) => !!a && !!b && same(normalizedSource(a), normalizedSource(b));
const hashInventory = records => Object.fromEntries([...records].sort(([a],[b])=>a.localeCompare(b)).map(([name,record])=>[name,fingerprint(record)]));

export function stagesFor(sourcePackages) {
  check(Object.keys(sourcePackages ?? {}).length === 4, 'FIXED_SOURCE_MAP_REQUIRED');
  for (const item of lock.packages) validateStorage(sourcePackages[item.name],item.generation);
  return flagSteps.map(([name,flags])=>{
    const target = lock.targets.find(item=>item.name===name);
    const resource = `${prefix}/functions/${name}`;
    if (!target) return {name:resource,kind:'flags',forward:{flags}};
    return {name:resource,kind:'combined',
      forward:{source:sourcePackages[target.archive],sha256:lock.packages.find(item=>item.name===target.archive).sha256,flags},
      reverse:{source:target.source,sha256:target.rollbackSha256}};
  });
}

function paidCostPlan(approval, count, freshAttempt = false) {
  const cost = approval?.costJpy;
  return cost?.mode === 'paid-no-free-minutes' && (budgetAuthorizationMode(cost)==='uncapped' || budgetAuthorizationMode(cost)==='legacy' && cost.approvedCeiling === 1700) &&
    approval.releaseReadiness?.attempt === (freshAttempt ? rr006Attempt : 'rr005-retry-20261205') &&
    /^\d+$/.test(approval.releaseReadiness?.diagnosticCommentId ?? '') &&
    (count === 9 || freshAttempt && count === 11 && cost.recoveryMode === 'compatible-retained-after-exposure') &&
    (freshAttempt ? [cost.incurred,cost.remainingWithRollback,cost.otherForward,cost.otherRollback].every(Number.isSafeInteger) &&
      cost.otherForward >= 175 && cost.otherRollback >= 175 : cost.remainingWithRollback === 1502 &&
      cost.otherForward === 175 && cost.otherRollback === 175) &&
    cost.freeTier === undefined && Array.isArray(cost.stages) && cost.stages.length === count &&
    cost.stages.every(item => (freshAttempt ? Number.isSafeInteger(item?.forward) && Number.isSafeInteger(item.rollback) : item?.forward === 64 && item.rollback === 64) &&
      item.forwardFreeMinutes === 0 && item.rollbackFreeMinutes === 0);
}

function validateFunctionsApproval(approval, planHash, count, freshAttempt) {
  const evidence = ['finance','fixedArchives','oldClients','backupRestore',
    freshAttempt&&isOwnerFunctionsApproval(approval)?'ownerAcceptance':'independentReview','costReview'];
  const cost = approval?.costJpy;
  check(approval?.candidate === candidate && approval.functionsPlanSha256 === planHash &&
    approval.approvedForFunctionSources === true && approval.approvedForFunctionFlags === true && approval.approvedForCombinedUpdates === true &&
    approval.recurringCostAdded === false && evidence.every(key => typeof approval.evidence?.[key] === 'string' && approval.evidence[key].trim()) &&
    costBudgetSatisfied(cost) &&
    (budgetAuthorizationMode(cost)==='legacy' || freshAttempt && count===11 &&
      ownerBudgetMatches(approval,approval.releaseReadiness?.freshAttemptReview?.attemptBindingSha256)) &&
    (freshAttempt ? paidCostPlan(approval,count,true) :
      cost.mode === undefined && cost.approvedCeiling <= 500 || paidCostPlan(approval,count)),
    'FUNCTION_APPROVAL_OR_COST_EVIDENCE_MISMATCH');
  // RR006 only: the authenticated uncapped Owner policy does not expire on invoice age.
  // Keep the original invoice/report hashes, reserve, zero complimentary minutes,
  // nonfuture observation time and all operation-specific authorizations intact.
  const historicalInvoiceAllowed = freshAttempt && count===11 &&
    budgetAuthorizationMode(cost)==='uncapped' && ownerBudgetMatches(approval,approval.releaseReadiness?.freshAttemptReview?.attemptBindingSha256) &&
    cost.mode==='paid-no-free-minutes' && cost.freeTier===undefined &&
    Array.isArray(cost.stages) && cost.stages.every(s=>s.forwardFreeMinutes===0&&s.rollbackFreeMinutes===0);
  // Use zero complimentary minutes unless a fresh account-level allocation covers the plan.
  const floor = minutes => Math.ceil((60-minutes) * 0.006 * cost.usdJpy * (1+cost.taxRate));
  const free = item=>[item.forwardFreeMinutes ?? 0,item.rollbackFreeMinutes ?? 0];
  check(Number.isFinite(cost.usdJpy) && cost.usdJpy > 0 && hashPattern.test(cost.fxEvidenceSha256) &&
    Number.isFinite(cost.taxRate) && cost.taxRate >= 0 && hashPattern.test(cost.taxEvidenceSha256) &&
    Array.isArray(cost.stages) && cost.stages.length === count && cost.stages.every((item,index)=>item?.stage === index+1 &&
    free(item).every(value=>Number.isInteger(value)&&value>=0&&value<=60) &&
    [item.forward,item.rollback].every((value,direction)=>Number.isFinite(value)&&value>=floor(free(item)[direction]))) &&
    [cost.otherForward,cost.otherRollback].every(value=>Number.isFinite(value)&&value>=0) &&
    (freshAttempt&&count===11?compatibleSuccessorCostEnvelope({
      forward:cost.stages.map(x=>x.forward),rollback:cost.stages.map(x=>x.rollback),
      otherForward:cost.otherForward,otherRollback:cost.otherRollback,incurred:cost.incurred,ceiling:cost.approvedCeiling,budgetAuthorization:cost.budgetAuthorization
    }).reserve:cost.stages.reduce((total,item)=>total+item.forward+item.rollback,cost.otherForward+cost.otherRollback)) <= cost.remainingWithRollback &&
    hashPattern.test(cost.billingEvidenceSha256) && Date.now()-Date.parse(cost.asOf) >= 0 &&
    (historicalInvoiceAllowed || Date.now()-Date.parse(cost.asOf) <= 24*60*60*1000), 'FULL_COMBINED_STAGE_COST_REVIEW_REQUIRED');
  const usedFree = cost.stages.flatMap(free).reduce((total,value)=>total+value,0);
  check(usedFree === 0 || cost.freeTier?.pool === 'e2-standard-2-default' &&
    Number.isInteger(cost.freeTier.confirmedAvailable) && cost.freeTier.confirmedAvailable >= usedFree &&
    cost.freeTier.confirmedAvailable <= 2500 && cost.freeTier.exclusiveBudgetWindow === true &&
    hashPattern.test(cost.freeTier.evidenceSha256), 'ACCOUNT_FREE_MINUTES_NOT_VERIFIED');
}

export function functionsApproval(approval, planHash, count) {
  validateFunctionsApproval(approval,planHash,count,false);
}

export function freshReleaseJournalReadUrl(generation) {
  if(generation===undefined)return freshReleaseJournalUrl;
  check(typeof generation==='string'&&generationPattern.test(generation),'RELEASE_JOURNAL_GENERATION_INVALID');
  return `${freshReleaseJournalUrl}?alt=media&generation=${generation}`;
}

// Store the lock and journal together so every checkpoint has one generation.
// An interrupted writer leaves its claim in place. There is no timer or
// unconditional unlock that could allow a second publisher to enter.
export function validateHandoffApproval(approval,{binding,generation,claimId,operation,journalSha256}){
  check(approval?.attemptBindingSha256===binding&&approval.generation===generation&&
    approval.claimId===claimId&&approval.operation===operation&&
    approval.journalSha256===journalSha256&&approval.previousOperatorStopped===true&&
    (approval.stageRecovery?.mode===ownerFunctionsMode?
      operation==='functions-apply'&&approval.independentReview==='NOT_PERFORMED'&&approval.ownerRiskAccepted===true:
      approval.independentReview==='PASS')&&hashPattern.test(approval.evidenceSha256)&&
    Number.isFinite(Date.parse(approval.reviewedAt))&&Date.parse(approval.reviewedAt)<=Date.now()&&
    Date.now()-Date.parse(approval.reviewedAt)<=24*3600000,'RELEASE_HANDOFF_APPROVAL_MISMATCH');
}
// A private Owner grant is bound to the idle journal generation before
// dispatch. Its reservation is consumed in the same CAS as the Hosting claim.
// Neither transport errors nor a later handoff can reset this one-use record.
const hostingDispatchUuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const hostingDispatchCommit=/^[a-f0-9]{40}$/;
const exactDispatchKeys=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.slice().sort().join(',');
function dispatchJournalReady(j){
  return j.done.length===11&&j.individualWriterExposed===true&&j.rules?.state==='RULES_VERIFIED'&&!j.pending&&!j.hosting;
}
function dispatchReservationFor({approval,journal,generation,approvalId,now=Date.now()}){
  const grant=approval?.hostingDispatchGrant,successor=approval?.hostingSuccessor;
  const binding=journal.attemptBindingSha256,plan=journal.attemptBinding?.hostingPlanSha256;
  check(exactDispatchKeys(grant,['schema','operation','grantId','binding','generation','journalSha256','mainSha','planSha256','issuedAt'])&&
    grant.schema==='nico-rr006-hosting-dispatch-grant-v1'&&grant.operation==='hosting-apply'&&
    typeof grant.grantId==='string'&&hostingDispatchUuid.test(grant.grantId)&&hashPattern.test(binding??'')&&grant.binding===binding&&
    typeof generation==='string'&&generationPattern.test(generation)&&grant.generation===generation&&
    grant.journalSha256===fingerprint(journal)&&hashPattern.test(plan??'')&&grant.planSha256===plan&&
    approval.hostingPlanSha256===plan&&approval.approvedForHosting===true&&
    approval.releaseReadiness?.freshAttemptReview?.attemptBindingSha256===binding&&
    successor?.schema==='nico-rr006-hosting-successor-v1'&&hostingDispatchCommit.test(successor.mergedMainSha??'')&&
    grant.mainSha===successor.mergedMainSha&&journal.attemptBinding?.attempt===rr006Attempt&&
    typeof approvalId==='string'&&generationPattern.test(approvalId)&&
    typeof grant.issuedAt==='string'&&Number.isFinite(Date.parse(grant.issuedAt))&&Date.parse(grant.issuedAt)<=now&&now-Date.parse(grant.issuedAt)<=24*3600000,
    'HOSTING_DISPATCH_GRANT_REQUIRED');
  return {schema:'nico-rr006-hosting-dispatch-reservation-v1',binding,grantId:grant.grantId,
    grantSha256:fingerprint(grant),approvalId,baseGeneration:generation,journalSha256:grant.journalSha256,
    mainSha:grant.mainSha,planSha256:plan,status:'reserved',claimId:null};
}
function validateHostingDispatchReservation(state,binding){
  const r=state.hostingDispatch;
  if(r===undefined)return;
  check(exactDispatchKeys(r,['schema','binding','grantId','grantSha256','approvalId','baseGeneration','journalSha256','mainSha','planSha256','status','claimId'])&&
    r.schema==='nico-rr006-hosting-dispatch-reservation-v1'&&r.binding===binding&&
    hostingDispatchUuid.test(r.grantId??'')&&hashPattern.test(r.grantSha256??'')&&
    typeof r.approvalId==='string'&&generationPattern.test(r.approvalId)&&
    typeof r.baseGeneration==='string'&&generationPattern.test(r.baseGeneration)&&
    hashPattern.test(r.journalSha256??'')&&hostingDispatchCommit.test(r.mainSha??'')&&
    r.planSha256===state.journal.attemptBinding?.hostingPlanSha256&&
    (r.status==='reserved'?r.claimId===null&&state.phase==='idle'&&state.claim===null&&
      r.journalSha256===fingerprint(state.journal)&&dispatchJournalReady(state.journal):
      r.status==='claimed'&&hostingDispatchUuid.test(r.claimId??'')&&
      (state.claim?.operation!=='hosting-apply'||state.claim.id===r.claimId)),
    'HOSTING_DISPATCH_RESERVATION_INVALID');
}
export function validateHostingDispatchClaim({state,approval,approvalId,ticket}){
  const r=state.hostingDispatch;
  check(state.phase==='idle'&&r?.status==='reserved'&&ticket===r.grantId,'HOSTING_DISPATCH_RESERVATION_REQUIRED');
  const expected=dispatchReservationFor({approval,journal:state.journal,generation:r.baseGeneration,approvalId});
  check(same(expected,r),'HOSTING_DISPATCH_RESERVATION_MISMATCH');
  return r;
}
// A reservation CAS changes only the outer control record. Stage 11's
// exact evidence generation remains the verified idle base generation.
// Never accept a caller-provided generation override: recover it only from
// the current validated reservation, grant, approval ID and ticket.
export function hostingDispatchEvidenceGeneration({observed,expectedGeneration,approval,dispatchAuthority}){
  check(observed.generation===expectedGeneration,'RELEASE_JOURNAL_STALE_OR_BUSY');
  if(!dispatchAuthority){
    check(!observed.state.hostingDispatch,'HOSTING_DISPATCH_EVIDENCE_AUTHORITY_REQUIRED');
    return expectedGeneration;
  }
  check(dispatchAuthority.approval===approval&&dispatchJournalReady(observed.state.journal),
    'HOSTING_DISPATCH_EVIDENCE_AUTHORITY_REQUIRED');
  const r=validateHostingDispatchClaim({state:observed.state,approval,
    approvalId:dispatchAuthority.approvalId,ticket:dispatchAuthority.ticket});
  check(r.baseGeneration!==observed.generation,'HOSTING_DISPATCH_RESERVATION_UNVERIFIED');
  return r.baseGeneration;
}
export async function dispatchHostingOnce({coordinator,generation,approval,approvalId,manual,readMain,send}){
  check(typeof readMain==='function'&&typeof send==='function'&&
    hostingDispatchCommit.test(approval?.hostingSuccessor?.mergedMainSha??''),'HOSTING_DISPATCH_ADAPTER_REQUIRED');
  check(await readMain()===approval.hostingSuccessor.mergedMainSha,'HOSTING_DISPATCH_MAIN_CHANGED');
  const reserved=await coordinator.reserveHostingDispatch({generation,approval,approvalId,manual});
  // Exact readback is mandatory; an unknown reservation response is not
  // permission to send. The reservation is never removed on failure.
  const after=await coordinator.read();
  check(after.generation===reserved.generation&&same(after.state,reserved.state),'HOSTING_DISPATCH_RESERVATION_UNVERIFIED');
  const r=validateHostingDispatchClaim({state:after.state,approval,approvalId,ticket:approval.hostingDispatchGrant.grantId});
  check(await readMain()===r.mainSha,'HOSTING_DISPATCH_MAIN_CHANGED');
  try{
    await send({mode:'release',confirmation:'CONFIRM_NICO_HOSTING_RELEASE',plan_sha256:r.planSha256,
      approval_comment_id:r.approvalId,journal_generation:after.generation,dispatch_ticket:r.grantId});
  }catch{
    throw Error('HOSTING_DISPATCH_RESULT_UNKNOWN_NO_RETRY');
  }
  return {state:'HOSTING_DISPATCH_ACCEPTED_NOT_RELEASED',generation:after.generation,grantId:r.grantId};
}
export function freshReleaseCoordinator(request,bundle,attemptJournal) {
  validateJournal(bundle,attemptJournal);
  check(attemptJournal.attemptBinding?.attempt===rr006Attempt,'FRESH_ATTEMPT_BINDING_MISMATCH');
  const binding=attemptJournal.attemptBindingSha256;
  const validMetadata=meta=>meta?.bucket===bucket&&meta.name===freshReleaseJournalObject&&
    typeof meta.generation==='string'&&generationPattern.test(meta.generation);
  const validate=state=>{
    check(state?.schema==='nico-rr006-working-journal-v1'&&state.binding===binding&&
      typeof state.phase==='string'&&['idle','running','closed'].includes(state.phase)&&
      (state.phase==='running' ? typeof state.claim?.id==='string'&&
        coordinatedOperations.has(state.claim.operation) : state.claim===null),'RELEASE_JOURNAL_STATE_INVALID');
    validateJournal(bundle,state.journal);
    check(state.journal.attemptBindingSha256===binding,'FRESH_ATTEMPT_BINDING_MISMATCH');
    validateHostingDispatchReservation(state,binding);
  };
  const read=async()=>{
    const meta=await request('GET',freshReleaseJournalReadUrl());
    check(validMetadata(meta),'RELEASE_JOURNAL_GENERATION_INVALID');
    const state=await request('GET',freshReleaseJournalReadUrl(meta.generation));
    validate(state);
    return {generation:meta.generation,state};
  };
  const write=async(generation,state)=>{
    check(typeof generation==='string'&&(generation==='0'||generationPattern.test(generation)),
      'RELEASE_JOURNAL_GENERATION_INVALID');
    validate(state);
    const meta=await request('POST',`${freshReleaseJournalUpload}&ifGenerationMatch=${generation}`,state);
    check(validMetadata(meta)&&meta.generation!==generation,'RELEASE_JOURNAL_WRITE_UNVERIFIED');
    return {generation:meta.generation,state};
  };
  const initialize=async()=>{
    check(attemptJournal.done.length===0&&!Object.hasOwn(attemptJournal,'pending')&&!Object.hasOwn(attemptJournal,'rules')&&
      same(attemptJournal.inventory,bundle.plan.before),'FRESH_UNSTARTED_ATTEMPT_REQUIRED');
    return write('0',{schema:'nico-rr006-working-journal-v1',binding,phase:'idle',claim:null,journal:attemptJournal});
  };
  const reserveHostingDispatch=async({generation,approval,approvalId,manual})=>{
    const observed=await read(),state=observed.state;
    check(isCompatiblePlan(bundle.plan)&&observed.generation===generation&&state.phase==='idle'&&
      state.hostingDispatch===undefined&&dispatchJournalReady(state.journal),'HOSTING_DISPATCH_NOT_AVAILABLE');
    const reservation=dispatchReservationFor({approval,journal:state.journal,generation,approvalId});
    check(manual===`CONFIRM_NICO_RR006_HOSTING_DISPATCH ${binding} ${generation} ${reservation.grantId}`,
      'HOSTING_DISPATCH_CONFIRMATION_REQUIRED');
    try{return await write(generation,{...state,hostingDispatch:reservation});}
    catch{throw Error('HOSTING_DISPATCH_RESERVATION_UNVERIFIED');}
  };
  const claim=async(operation,expectedGeneration,dispatchAuthority)=>{
    check(coordinatedOperations.has(operation),'RELEASE_OPERATION_INVALID');
    const {generation,state}=await read();
    check(generation===expectedGeneration,'RELEASE_JOURNAL_STALE');
    check(state.phase==='idle','RELEASE_OPERATION_IN_PROGRESS_OR_CLOSED');
    const claimId=randomUUID(),r=state.hostingDispatch;
    let consumed;
    if(r?.status==='reserved'){
      check(operation==='hosting-apply'&&dispatchAuthority,'HOSTING_DISPATCH_RESERVATION_REQUIRED');
      validateHostingDispatchClaim({...dispatchAuthority,state});
      consumed={...r,status:'claimed',claimId};
    }else{
      check(!dispatchAuthority&&!(r&&operation==='hosting-apply'),'HOSTING_DISPATCH_ALREADY_USED_OR_UNRESERVED');
    }
    return write(generation,{...state,...(consumed?{hostingDispatch:consumed}:{}),phase:'running',claim:{id:claimId,operation,
      ...(isCompatiblePlan(bundle.plan)?{initialJournalSha256:fingerprint(state.journal),checkpointCount:0}:{})}});
  };
  const operationSettled=journal=>!journal.pending&&!journal.hosting?.pending&&
    !['CREATING','CREATED','PATCH_PENDING','ROLLBACK_PENDING','BASELINE_ACTIVE_REVIEW_REQUIRED'].includes(journal.rules?.state);
  const checkpoint=async({generation,claimId,journal,finish=false,close=false})=>{
    const latest=await read();
    check(latest.generation===generation&&latest.state.phase==='running'&&latest.state.claim.id===claimId,
      'RELEASE_JOURNAL_CLAIM_MISMATCH');
    check(latest.state.journal.individualWriterExposed!==true||journal.individualWriterExposed===true,
      'RR006_INDIVIDUAL_WRITER_EXPOSURE_MUST_BE_PRESERVED');
    if(isCompatiblePlan(bundle.plan)){
      const before=latest.state.journal.attemptedStages;
      check(same(before,journal.attemptedStages.slice(0,before.length))&&
        journal.attemptedStages.length<=before.length+1,'COMPATIBLE_ATTEMPT_HISTORY_MUST_BE_PRESERVED');
    }
    check(!close||finish,'RELEASE_JOURNAL_CLOSE_REQUIRES_FINISH');
    check(!finish||operationSettled(journal),'RELEASE_OPERATION_RECONCILIATION_REQUIRED');
    const claim=latest.state.claim;
    const tracked=Object.hasOwn(claim,'checkpointCount');
    if(tracked)check(Number.isSafeInteger(claim.checkpointCount)&&claim.checkpointCount>=0&&
      hashPattern.test(claim.initialJournalSha256),'RELEASE_CLAIM_PROGRESS_INVALID');
    return write(generation,{...latest.state,journal,
      phase:close?'closed':finish?'idle':'running',claim:finish?null:tracked?{...claim,checkpointCount:claim.checkpointCount+1}:claim});
  };
  // The operator must supply independently verified Owner authorization and a
  // GET-only, operation-specific reconciler. A stale or unknown observation
  // cannot replace the active claim. No release endpoint calls this directly.
  const handoff=async({generation,claimId,manual,readVerifiedApproval,reconcile,rulesRequest,hostingRequest,stageOneEvidence,stageEvidence})=>{
    check(typeof readVerifiedApproval==='function'&&
      manual===`CONFIRM_NICO_RR006_HANDOFF ${binding} ${generation} ${claimId}`,
      'RELEASE_HANDOFF_CONFIRMATION_REQUIRED');
    const before=await read();
    const {state}=before;
    check(before.generation===generation&&state.phase==='running'&&state.claim.id===claimId,
      'RELEASE_JOURNAL_CLAIM_MISMATCH');
    const hostingOperation=['hosting-apply','hosting-rollback'].includes(state.claim.operation);
    const functionOperation=['functions-apply','functions-rollback'].includes(state.claim.operation);
    const rulesOperation=isCompatiblePlan(bundle.plan)&&['rules-apply','rules-rollback'].includes(state.claim.operation);
    // All production mutation paths persist intent before the first cloud
    // configuration write. Older claims lack a trustworthy initial marker.
    const untouched=isCompatiblePlan(bundle.plan)&&state.claim.checkpointCount===0&&
      state.claim.initialJournalSha256===fingerprint(state.journal)&&operationSettled(state.journal)&&
      (functionOperation||hostingOperation||rulesOperation||state.claim.operation==='rules-verify');
    check(untouched||functionOperation||hostingOperation&&typeof reconcile==='function'||
      rulesOperation&&typeof rulesRequest==='function','RELEASE_HANDOFF_RECONCILER_UNAVAILABLE');
    const approval=await readVerifiedApproval();
    validateHandoffApproval(approval,{binding,generation,claimId,operation:state.claim.operation,journalSha256:fingerprint(state.journal)});
    if(approval.stageRecovery?.mode===ownerFunctionsMode)check(!untouched&&isCompatiblePlan(bundle.plan)&&
      state.journal.pending?.direction==='apply'&&state.journal.pending.index>=1&&
      isOwnerFunctionsApproval(stageEvidence?.releaseApproval),'OWNER_FUNCTIONS_RECOVERY_SCOPE_REQUIRED');
    if(untouched){
      check(typeof hostingRequest==='function','RELEASE_HANDOFF_HOSTING_READ_REQUIRED');
      const j=state.journal;
      check(!j.hosting?.publicVerificationPending,'RELEASE_HANDOFF_PUBLIC_PROOF_REQUIRED');
      const getOnly=(method,address,body)=>{
        check(method==='GET'&&body===undefined,'RELEASE_HANDOFF_READ_ONLY_REQUIRED');
        return request(method,address);
      };
      const readHosting=async()=>{
        const value=await hostingRequest('GET','https://firebasehosting.googleapis.com/v1beta1/sites/nico-factory/releases?pageSize=1');
        const row=value.releases?.[0],expected=j.hosting?.released??j.hosting?.rolledBackTo??'sites/nico-factory/versions/5bcb1cbd823f82c3';
        check(value.releases?.length===1&&row?.version?.name===expected&&
          /^sites\/nico-factory\/releases\/\d+$/.test(row.name),'RELEASE_HANDOFF_HOSTING_CHANGED');
        return {name:row.name,version:expected};
      };
      const readFunctions=async()=>{
        const live=await inventory(getOnly);
        check([...live.values()].every(fn=>fn.state==='ACTIVE')&&same(hashInventory(live),j.inventory),
          'RELEASE_HANDOFF_FUNCTIONS_CHANGED');
      };
      const readRules=async()=>{
        const candidateActive=['AUTHENTICATED_PROOF_PENDING','RULES_PRESERVATION_FAILED','RULES_VERIFIED'].includes(j.rules?.state);
        check(!j.rules||candidateActive||j.rules.state==='ROLLED_BACK','RELEASE_HANDOFF_RULES_UNKNOWN');
        const live=await activeRules(getOnly,candidateActive?j.rules.appliedRuleset:liveRuleset,
          candidateActive?candidateRulesBlob:legacyRulesBlob);
        check(!candidateActive||live.updateTime===j.rules.appliedUpdateTime,'RELEASE_HANDOFF_RULES_CHANGED');
        return {rulesetName:live.rulesetName,updateTime:live.updateTime};
      };
      await readFunctions();
      const rules=await readRules(),hosting=await readHosting();
      await readFunctions();
      check(same(await readRules(),rules)&&same(await readHosting(),hosting),'RELEASE_HANDOFF_LIVE_CHANGED');
      // Same journal, no replay and no attempt reset. If any intent was saved
      // this branch is unreachable, even if the resulting inventory is equal.
      return write(generation,{...state,phase:'idle',claim:null,lastHandoff:{
        claimId,operation:state.claim.operation,approvalSha256:approval.evidenceSha256,
        reconciliationSha256:fingerprint({state:'NO_INTENT_RECORDED',journalSha256:approval.journalSha256,rules,hosting})}});
    }
    let observed;
    if(functionOperation){
      const copy=structuredClone(state.journal);
      check(copy.pending?.direction===state.claim.operation.slice('functions-'.length),
        'RELEASE_HANDOFF_PENDING_DIRECTION_MISMATCH');
      // Use the existing operation/runtime verifier, not a caller-supplied
      // verdict. The observer cannot PATCH or update the shared journal.
      const readOnly=async(method,address,body,bytes)=>{
        check(method==='GET'&&body===undefined,'RELEASE_HANDOFF_READ_ONLY_REQUIRED');
        return request(method,address,undefined,bytes);
      };
      check(!(approval.stageOneRecovery&&approval.stageRecovery),'AMBIGUOUS_RECOVERY_AUTHORIZATION');
      if(approval.stageRecovery){
        const {reconcileStageRecovery}=await import('./rr006-stage-handoff.mjs');
        observed=await reconcileStageRecovery({request:readOnly,bundle,journal:copy,approval,generation,claimId,evidence:stageEvidence});
      }else if(approval.stageOneRecovery){
        const {reconcileStageOneRecovery}=await import('./rr006-stage1-handoff.mjs');
        observed=await reconcileStageOneRecovery({request:readOnly,bundle,journal:copy,approval,generation,claimId,evidence:stageOneEvidence});
      }else{
        const result=await reconcileFunctionCheckpoint({request:readOnly,bundle,journal:copy,save:async()=>{}});
        check(['APPLIED','PREVIOUS'].includes(result.state),'RELEASE_OPERATION_RECONCILIATION_REQUIRED');
        observed={state:'RECONCILED',operation:state.claim.operation,previousJournalSha256:approval.journalSha256,
          journal:copy,evidenceSha256:fingerprint({result,journal:copy,previousJournalSha256:approval.journalSha256})};
      }
    }else if(rulesOperation){
      const {reconcileInterruptedRules}=await import('./nico-release-003-rules.mjs');
      observed=await reconcileInterruptedRules({request:async(method,address,body)=>{
        check(method==='GET'&&body===undefined,'RELEASE_HANDOFF_READ_ONLY_REQUIRED');
        return rulesRequest(method,address);
      },bundle,operation:state.claim.operation,journal:structuredClone(state.journal)});
    }else{
      observed=await reconcile({operation:state.claim.operation,journal:structuredClone(state.journal)});
    }
    check(observed?.state==='RECONCILED'&&observed.operation===state.claim.operation&&
      observed.previousJournalSha256===approval.journalSha256&&hashPattern.test(observed.evidenceSha256)&&
      observed.journal&&operationSettled(observed.journal),'RELEASE_OPERATION_RECONCILIATION_REQUIRED');
    if(hostingOperation){
      const {hosting:previousHosting,...previousOther}=state.journal;
      const {hosting,...preserved}=observed.journal;
      check(same(previousOther,preserved)&&hosting?.planHash===previousHosting?.planHash&&
        hosting.publicVerificationPending===true,'RELEASE_HANDOFF_JOURNAL_SCOPE_MISMATCH');
    }else if(rulesOperation){
      const {rules:previousRules,...previousOther}=state.journal;
      const {rules,...preserved}=observed.journal;
      const stable=value=>Object.fromEntries(Object.entries(value).filter(([key])=>!['state','appliedUpdateTime'].includes(key)));
      const pendingState=previousRules.preservationMode===naturalRulesWindow&&!previousRules.preservation
        ?'RULES_PRESERVATION_FAILED':'AUTHENTICATED_PROOF_PENDING';
      check(same(previousOther,preserved)&&same(stable(previousRules),stable(rules))&&
        rules.state===(state.claim.operation==='rules-apply'?pendingState:'ROLLED_BACK'),
        'RELEASE_HANDOFF_JOURNAL_SCOPE_MISMATCH');
    }else{
      const stable=value=>Object.fromEntries(Object.entries(value).filter(([key])=>
        !['pending','done','inventory','checkpointAt','lastResolution','sourceLineage'].includes(key)));
      const previousLineage=state.journal.sourceLineage??[],nextLineage=observed.journal.sourceLineage??[];
      if(nextLineage.length!==previousLineage.length){
        check(approval.stageRecovery&&state.journal.pending.index>=1&&nextLineage.length===previousLineage.length+1&&
          same(nextLineage.slice(0,-1),previousLineage)&&nextLineage.at(-1).stage===state.journal.pending.index+1&&
          nextLineage.at(-1).dossierSha256===approval.stageRecovery.dossierSha256&&
          nextLineage.at(-1).ownerCommentId===stageEvidence?.ownerCommentId,
          'RELEASE_HANDOFF_LINEAGE_SCOPE_MISMATCH');
      }else check(same(previousLineage,nextLineage),'RELEASE_HANDOFF_LINEAGE_SCOPE_MISMATCH');
      check(same(stable(state.journal),stable(observed.journal))&&
        !observed.journal.pending,'RELEASE_HANDOFF_JOURNAL_SCOPE_MISMATCH');
    }
    return write(generation,{...state,phase:'idle',claim:null,journal:observed.journal,
      lastHandoff:{claimId,operation:state.claim.operation,approvalSha256:approval.evidenceSha256,
        reconciliationSha256:observed.evidenceSha256}});
  };
  // No cloud configuration writes in this recovery step. A single CAS commits
  // the already verified public rollback; a competing claim invalidates it.
  const verifyHostingRollback=async({generation,manual,hostingRequest,publicGet,approval,authorization})=>{
    const before=await read(),{state}=before;
    check(isCompatiblePlan(bundle.plan)&&before.generation===generation&&state.phase==='idle'&&
      manual===`CONFIRM_NICO_RR006_HOSTING_ROLLBACK_VERIFIED ${binding} ${generation}`,
      'HOSTING_RECOVERY_CONFIRMATION_REQUIRED');
    check(!isOwnerFunctionsApproval(approval),'OWNER_FUNCTIONS_ONLY_OPERATION_REQUIRED');
    validateFreshApproval({...authorization,approval,bundle,journal:state.journal});
    check(approval.approvedForCompatibleRecovery===true,'COMPATIBLE_REVIEW_AND_MERGE_REQUIRED');
    const {verifyRecoveredHostingRollback}=await import('../hosting/nico-release-003.mjs');
    const observed=await verifyRecoveredHostingRollback({
      request:async(method,address,body)=>{
        check(method==='GET'&&body===undefined,'RELEASE_HANDOFF_READ_ONLY_REQUIRED');
        return hostingRequest(method,address);
      },publicGet,journal:state.journal});
    check(observed.state==='HOSTING_ROLLBACK_PUBLIC_VERIFIED','HOSTING_RECOVERY_NOT_VERIFIED');
    const current=await read();
    check(current.generation===generation&&same(current.state,state),'RELEASE_JOURNAL_STALE');
    const journal=structuredClone(state.journal);
    delete journal.hosting.publicVerificationPending;
    journal.hosting.publicVerificationSha256=observed.evidenceSha256;
    const result=await write(generation,{...state,journal});
    return {state:observed.state,generation:result.generation,productionDocumentWrites:0};
  };
  const run=async(operation,expectedGeneration,execute,dispatchAuthority)=>{
    check(typeof execute==='function','RELEASE_OPERATION_INVALID');
    let held=await claim(operation,expectedGeneration,dispatchAuthority);
    const claimId=held.state.claim.id;
    const journal=structuredClone(held.state.journal);
    const scope=Object.freeze({});
    const save=async value=>{
      check(value===journal,'RELEASE_JOURNAL_CLAIM_MISMATCH');
      held=await checkpoint({generation:held.generation,claimId,journal:value});
    };
    activeReleaseOperations.set(scope,{operation,journal,save});
    try {
      const result=await execute({journal,scope,save});
      check(typeof result?.state==='string'&&!/UNKNOWN|REVIEW_REQUIRED/.test(result.state),
        'RELEASE_OPERATION_RECONCILIATION_REQUIRED');
      await checkpoint({generation:held.generation,claimId,journal,finish:true});
      return result;
    } finally {
      activeReleaseOperations.delete(scope);
    }
  };
  return {read,initialize,claim,checkpoint,run,handoff,verifyHostingRollback,reserveHostingDispatch};
}

export function validateFreshApproval({approval,bundle,journal,reportBytes,billingBytes,reviewedPr,recoveryDesignBytes,isolatedMigrationReviewBytes,isolatedAdoptionBytes,hostingSuccessorReviewBytes}){
  validateJournal(bundle,journal);
  const binding=journal.attemptBinding;
  const review=approval?.releaseReadiness?.freshAttemptReview;
  const ownerAcceptance=isOwnerFunctionsApproval(approval);
  check(review?.mode===undefined||ownerAcceptance&&isCompatiblePlan(bundle.plan),'OWNER_FUNCTIONS_REVIEW_SCOPE_REQUIRED');
  if(approval?.recoveryCompatibility)validateRecoveryPolicy({policy:approval.recoveryCompatibility,
    auditBytes:recoveryDesignBytes,planHash:bundle.planHash,binding:journal.attemptBindingSha256,ownerAcceptance});
  if(approval?.isolatedBusinessPolicy||approval?.isolatedRunnerMigration){
    check(isCompatiblePlan(bundle.plan)&&!ownerAcceptance,'ISOLATED_MIGRATION_SCOPE_REQUIRED');
    validateIsolatedMigrationReview({approval,planHash:bundle.planHash,binding:journal.attemptBindingSha256,
      reviewBytes:isolatedMigrationReviewBytes,adoptionBytes:isolatedAdoptionBytes});
  }
  if(approval?.hostingSuccessor!==undefined){
    check(isCompatiblePlan(bundle.plan)&&!ownerAcceptance,'HOSTING_SUCCESSOR_SCOPE_REQUIRED');
    validateHostingSuccessorReview({approval,reviewBytes:hostingSuccessorReviewBytes});
  }
  check(binding?.attempt===rr006Attempt&&
    approval?.releaseReadiness?.attempt===rr006Attempt&&review?.attemptBindingSha256===journal.attemptBindingSha256&&
    approval.hostingPlanSha256===binding.hostingPlanSha256&&
    approval.rulesCutover?.rulesPlanHash===binding.rulesPlanHash&&
    approval.rulesCutover.candidateRulesBlob===candidateRulesBlob&&
    approval.rulesCutover.approvedForRules===true&&(ownerAcceptance?approval.approvedForHosting===false:approval.approvedForHosting===true)&&
    review.ownerAccepted===true&&review.pr===849&&/^[a-f0-9]{40}$/.test(review.reviewedHead??'')&&
    hashPattern.test(review.reportSha256),'FRESH_ATTEMPT_APPROVAL_MISMATCH');
  check(reviewedPr?.number===849&&reviewedPr.base?.ref==='main'&&
    reviewedPr.base.repo?.full_name==='Keikei-p/-'&&reviewedPr.head?.repo?.full_name==='Keikei-p/-'&&
    reviewedPr.head.sha===review.reviewedHead,'FRESH_ATTEMPT_REVIEWED_HEAD_CHANGED');
  validateFunctionsApproval(approval,bundle.planHash,bundle.plan.stages.length,true);
  check(Buffer.isBuffer(billingBytes)&&billingBytes.length>0&&billingBytes.length<=1024*1024&&
    sha256(billingBytes)===approval.costJpy.billingEvidenceSha256,'FRESH_BILLING_EVIDENCE_HASH_MISMATCH');
  check(Buffer.isBuffer(reportBytes)&&reportBytes.length>0&&reportBytes.length<=1024*1024&&
    sha256(reportBytes)===review.reportSha256,'FRESH_REVIEW_HASH_MISMATCH');
  let report;
  try{report=JSON.parse(reportBytes.toString('utf8').replace(/^\uFEFF/,''));}
  catch{throw Error('FRESH_ATTEMPT_REVIEW_INVALID');}
  const required=['deploymentExclusivity','singleWorkingJournal','mixedVersionCompatibility',
    'businessWritePreservation','configurationOnlyRollback','costEvidence'];
  if(isCompatiblePlan(bundle.plan)){
    required.push('compatibleArchiveGenerations','postExposureRecovery','noDoubleCounting','cachedNewPwaRecovery','singleAttemptBudget');
    check(reviewedPr.merged===true&&/^[a-f0-9]{40}$/.test(reviewedPr.merge_commit_sha??'')&&
      approval.rulesCutover.reviewedMainSha===reviewedPr.merge_commit_sha&&
      approval.approvedForCompatibleRecovery===true&&
      report.compatibleSourceHead===compatibleSourceHead&&
      report.predecessorAttemptBindingSha256===bundle.plan.predecessorAttemptBindingSha256,
      'COMPATIBLE_REVIEW_AND_MERGE_REQUIRED');
  }
  const authority=ownerAcceptance?
    report?.schema==='nico-rr006-owner-functions-acceptance-v1'&&report.reviewer==='Owner'&&
     report.mode===ownerFunctionsMode&&report.independentOfImplementation===false&&report.result==='ACCEPTED'&&
     report.codeRevision===approval.recoveryCompatibility.codeRevision:
    report?.schema==='nico-rr006-independent-review-v1'&&report.reviewer==='Muse'&&
     report.independentOfImplementation===true&&report.result==='PASS';
  check(authority&&report.reviewId==='PREP-019'&&
    Array.isArray(report.blockingFindings)&&report.blockingFindings.length===0&&
    report.repository==='Keikei-p/-'&&report.project===project&&report.pr===review.pr&&
    report.reviewedHead===review.reviewedHead&&report.attemptBindingSha256===journal.attemptBindingSha256&&
    report.candidate===candidate&&report.candidateRulesBlob===candidateRulesBlob&&
    report.functionsPlanSha256===bundle.planHash&&report.rulesPlanHash===binding.rulesPlanHash&&
    report.hostingPlanSha256===binding.hostingPlanSha256&&
    (approval.rulesCutover.preservationMode!==naturalRulesWindow||
      isCompatiblePlan(bundle.plan)&&report.rulesPreservationMode===naturalRulesWindow)&&
    report.costPlanSha256===fingerprint(approval.costJpy)&&
    Number.isFinite(Date.parse(report.reviewedAt))&&Date.parse(report.reviewedAt)<=Date.now()&&
    required.every(key=>report.checks?.[key]==='PASS'),'FRESH_ATTEMPT_REVIEW_INVALID');
}

const stageCheck = ['tabPolicyRead','ownerTabRead','ownerTabAuthorization',
  'optionalReportsDailyHistoryGoals','jointRankingProductPersonTeam','ownerCountListParity','sharedCountReadParity',
  'regularSaveReadback','correctionReaggregation','individualSaveReadback','individualCorrectionReaggregation'];

export function checkBusiness(receipt, expected) {
  const required = ['existingLogin','selfRead','partnerCountRead','financeBoundary',stageCheck[expected.stage-1]];
  check(receipt?.candidate === candidate && receipt.planHash === expected.planHash && receipt.stage === expected.stage &&
    receipt.revision === expected.revision && receipt.inventorySha256 === expected.inventorySha256 &&
    receipt.mode === 'authenticated-production' && hashPattern.test(receipt.evidenceSha256) &&
    Number.isFinite(Date.parse(expected.checkpointAt)) && Date.parse(receipt.observedAt) >= Date.parse(expected.checkpointAt) &&
    Date.parse(receipt.observedAt) <= Date.now() && receipt.actorVerified === true &&
    required.every(key=>key && receipt.checks?.[key] === 'PASS'), 'PREVIOUS_STAGE_AUTHENTICATED_BUSINESS_EVIDENCE_REQUIRED');
}

// Draft alternate mode: an in-process ticket cannot be supplied as JSON or
// manufactured from a legacy receipt. Existing real-business mode is unchanged.
const isolatedTickets=new WeakMap();
const isolatedMode='isolated-plus-live-readonly-v1';
function isolatedJournalDigest(journal){
  const {hosting,...rest}=journal;
  return fingerprint(rest);
}
function isolatedApprovalPolicy(approval,journal){
  const p=approval?.isolatedBusinessPolicy;
  check(p&&Object.keys(p).sort().join(',')==='binding,mode,planHash,policyCommentId,policySha256,reviewedRunnerSha'&&
    p.mode===isolatedMode&&p.binding===journal.attemptBindingSha256&&p.planHash===journal.planHash&&
    generationPattern.test(p.policyCommentId??'')&&hashPattern.test(p.policySha256??'')&&
    /^[a-f0-9]{40}$/.test(p.reviewedRunnerSha??'')&&p.reviewedRunnerSha===approval.isolatedRunnerMigration?.reviewedRunnerSha,
    'ISOLATED_POLICY_FORMAL_APPROVAL_REQUIRED');
  return p;
}
export async function prepareIsolatedBusinessTicket({request,bundle,initialJournal,approval,authorization,
  expectedGeneration,stageCommentId,readOwnerComment,dispatchAuthority}){
  // The existing checkout/approval path remains mandatory. This draft does not
  // update the fixed runner checkout authority or publish an approval.
  const p=isolatedApprovalPolicy(approval,initialJournal);
  check(generationPattern.test(stageCommentId??''),'ISOLATED_STAGE_COMMENT_REQUIRED');
  const preview=await previewIsolatedBusinessEvidence({request,bundle,initialJournal,approval,authorization,
    expectedGeneration,policyCommentId:p.policyCommentId,stageCommentId,readOwnerComment,
    expectedPolicySha256:p.policySha256,dispatchAuthority});
  const evidenceGeneration=dispatchAuthority?approval.hostingDispatchGrant?.generation:expectedGeneration;
  check(preview.state==='ISOLATED_EVIDENCE_REVIEW_CANDIDATE'&&preview.result?.mode===isolatedMode&&
    preview.result.stage===preview.checkpoint.stage&&preview.result.productionMutation==='NOT_TESTED'&&
    preview.result.deferredRealReceiptRequired===true&&preview.checkpoint.journalGeneration===evidenceGeneration&&
    (!dispatchAuthority||preview.observedGeneration===expectedGeneration),
    'ISOLATED_VERIFIED_PREVIEW_REQUIRED');
  const ticket=Object.freeze({});
  isolatedTickets.set(ticket,{stage:preview.checkpoint.stage,binding:p.binding,planHash:p.planHash,
    approvalDigest:fingerprint(approval),journalDigest:preview.journalDigest,generation:expectedGeneration,
    inventorySha256:preview.checkpoint.inventorySha256,revision:preview.checkpoint.revision});
  return ticket;
}
function checkCompatibleBusiness(receipt,{bundle,journal,approval,generation}){
  const stage=journal.done.length,expected={planHash:bundle.planHash,stage,revision:journal.done[stage-1]?.proof.revision,
    checkpointAt:journal.checkpointAt,inventorySha256:fingerprint(journal.inventory)};
  const t=receipt&&typeof receipt==='object'?isolatedTickets.get(receipt):undefined;
  if(!t){checkBusiness(receipt,expected);return false;}
  isolatedApprovalPolicy(approval,journal);
  check(isCompatiblePlan(bundle.plan)&&[8,9,10,11].includes(stage)&&!journal.pending&&
    journal.rules?.state==='RULES_VERIFIED'&&!journal.attemptedStages.some(x=>x.direction==='rollback')&&
    (stage===11||!journal.hosting)&&t.stage===stage&&t.binding===journal.attemptBindingSha256&&
    t.planHash===bundle.planHash&&t.approvalDigest===fingerprint(approval)&&
    t.journalDigest===isolatedJournalDigest(journal)&&t.inventorySha256===expected.inventorySha256&&
    t.revision===expected.revision&&(generation===undefined||t.generation===generation),
    'ISOLATED_TICKET_CHECKPOINT_MISMATCH');
  return true;
}

function compatibilityVerified(proof) {
  const value = proof?.compatibility;
  return proof?.rulesPlanHash === rulesPlanHash && proof.baselineRuleset === liveRuleset &&
    proof.candidateRulesBlob === candidateRulesBlob && value?.officialOrigin === origin &&
    value.mode === 'authenticated-production' && value.noNewPublicAccess === true &&
    ['officialRegularSave','officialRegularCorrection','officialPartnerCountRoute','existingLogin','oldPwa','physicalDevices','backupRestore','independentReview']
      .every(key=>value[key] === 'PASS') && hashPattern.test(value.evidenceSha256);
}

const rulesRelease = `${rulesApi}projects/${project}/releases/cloud.firestore`;

async function activeRules(request,name,expectedBlob) {
  const before = await request('GET',rulesRelease);
  check(before.rulesetName === name && Number.isFinite(Date.parse(before.updateTime)), 'LIVE_EXPECTED_RULES_NOT_VERIFIED');
  const ruleset = await request('GET',rulesApi+name);
  const file = ruleset.source?.files?.[0];
  check(ruleset.name === name && ruleset.source?.files?.length === 1 && file?.name === 'firestore.rules' &&
    typeof file.content === 'string','LIVE_RULES_SOURCE_UNVERIFIED');
  const blob = createHash('sha1').update(`blob ${Buffer.byteLength(file.content)}\0`).update(file.content).digest('hex');
  check(blob === expectedBlob,'LIVE_RULES_BLOB_MISMATCH');
  const after = await request('GET',rulesRelease);
  check(after.rulesetName === name && after.updateTime === before.updateTime,'RULES_CHANGED_DURING_CHECK');
  return before;
}

export async function checkRulesWindow({request,bundle,journal,approval,authorization}) {
  validateJournal(bundle,journal);
  if(isCompatiblePlan(bundle.plan))validateFreshApproval({...authorization,approval,bundle,journal});
  else{
    check(!journal.attemptBinding,'FRESH_ATTEMPT_REVIEW_NOT_CONNECTED');
    functionsApproval(approval,bundle.planHash,bundle.plan.stages.length);
  }
  const proof = approval.rulesCutover;
  const approvedWindow = proof?.preservationMode === naturalRulesWindow
    ? isCompatiblePlan(bundle.plan)
    : proof?.preservationMode === undefined && proof?.exclusiveWindow === true;
  check(!journal.pending && journal.done.length === 0 && proof?.phase === 'compatibility-verified' &&
    proof.approvedForRules === true && approvedWindow && compatibilityVerified(proof),
  'RULES_WINDOW_INDEPENDENT_COMPATIBILITY_EVIDENCE_REQUIRED');
  check(same(hashInventory(await inventory(request)),bundle.plan.before), 'FUNCTION_BASELINE_CHANGED_BEFORE_RULES');
  await activeRules(request,liveRuleset,legacyRulesBlob);
  check(same(hashInventory(await inventory(request)),bundle.plan.before), 'FUNCTION_BASELINE_CHANGED_DURING_CHECK');
  return {state:'READY_FOR_REVIEWED_MANUAL_RULES_SWITCH',rulesPlanHash,functionsPlanSha256:bundle.planHash,writes:0};
}

// This check provides evidence for review. It never grants write authorization.
export async function inspectFreshFunctionsBaseline({request,bundle,journal}) {
  validateJournal(bundle,journal);
  check(journal.attemptBinding &&
    journal.done.length === 0 && !Object.hasOwn(journal,'pending') && !Object.hasOwn(journal,'rules') &&
    same(journal.inventory,bundle.plan.before), 'FRESH_UNSTARTED_ATTEMPT_REQUIRED');
  const live = await inventory(request);
  const liveInventorySha256 = fingerprint(hashInventory(live));
  check(liveInventorySha256 === journal.attemptBinding.baselineInventorySha256,
    'FUNCTION_BASELINE_CHANGED_BEFORE_RULES');
  return {functionsCount:live.size, liveInventorySha256};
}

export async function verifyActivationRules(request, proof, record) {
  const applied = proof?.appliedRuleset;
  const scope = proof?.authenticatedPostCutover;
  const preservation = record?.preservation;
  const approvedWindow = proof?.preservationMode === naturalRulesWindow
    ? record?.preservationMode === naturalRulesWindow &&
      typeof preservation?.originalsSha256 === 'string' && hashPattern.test(preservation.originalsSha256) &&
      preservation.appliedRuleset === applied && preservation.appliedUpdateTime === record.appliedUpdateTime &&
      Date.parse(scope?.observedAt) >= Date.parse(preservation.afterReadTime) &&
      scope?.preservationSha256 === fingerprint(preservation)
    : proof?.preservationMode === undefined && record?.preservationMode === undefined &&
      proof?.exclusiveWindow === true;
  const resolved = (key,unavailable)=>scope?.[key] === 'PASS' ||
    scope?.[key] === unavailable && proof?.independentAbsenceDecision?.[key]?.accepted === true &&
    hashPattern.test(proof.independentAbsenceDecision[key].evidenceSha256);
  check(proof?.phase === 'rules-verified' && proof.approvedForRules === true && approvedWindow && compatibilityVerified(proof) && applied !== liveRuleset &&
    /^projects\/sales-management-cc116\/rulesets\/[a-f0-9-]{36}$/.test(applied) &&
    scope?.mode === 'authenticated-production' &&
    ['ownerAccess','partnerDenial','independentUid','originalsPreserved'].every(key=>scope?.[key] === 'PASS') &&
    resolved('existingRevenueGoalGet','NO_EXISTING_DOCUMENT') && resolved('activeSecondary','NO_ELIGIBLE_ACCOUNT') &&
    hashPattern.test(scope.evidenceSha256) && Number.isFinite(Date.parse(scope.observedAt)) && Date.parse(scope.observedAt) <= Date.now(),
  'VERIFIED_RULES_CUTOVER_AND_AUTHENTICATED_EVIDENCE_REQUIRED');
  const before = await activeRules(request,applied,candidateRulesBlob);
  check(!record?.appliedUpdateTime || record.appliedUpdateTime === before.updateTime,
    'RULES_RELEASE_CHANGED_SINCE_CHECKPOINT');
  check(Date.parse(scope.observedAt) >= Date.parse(before.updateTime),'RULES_ACCOUNT_EVIDENCE_PREDATES_CUTOVER');
}

function validateStorage(source, generation) {
  check(source?.bucket === bucket && source.generation === generation && typeof source.object === 'string' &&
    source.object.length > 0 && !/[\x00-\x1f\x7f]/.test(source.object), 'INVALID_FIXED_STORAGE_SOURCE');
}

async function verifyArchive(request, artifact) {
  validateStorage(artifact.source, artifact.source?.generation);
  check(/^\d+$/.test(artifact.source.generation) && hashPattern.test(artifact.sha256), 'INVALID_ARCHIVE_PIN');
  const {object,generation} = artifact.source;
  const address = `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(object)}?generation=${generation}`;
  const meta = await request('GET',address);
  check(meta.bucket === bucket && meta.name === object && String(meta.generation) === generation &&
    Number(meta.size) > 0 && Number(meta.size) < 20*1024*1024, 'FIXED_STORAGE_METADATA_MISMATCH');
  const bytes = await request('GET',address+'&alt=media',undefined,true);
  check(bytes.length === Number(meta.size) && sha256(bytes) === artifact.sha256, 'FIXED_STORAGE_ZIP_SHA256_MISMATCH');
}

async function inventory(request) {
  const reply = await request('GET',`${functionsApi}projects/${project}/locations/-/functions?pageSize=100`);
  check(Array.isArray(reply.functions) && !reply.nextPageToken && !reply.unreachable?.length, 'INCOMPLETE_FUNCTION_INVENTORY');
  const records = new Map(reply.functions.map(fn=>[fn.name,fn]));
  check(records.size === lock.functionNames.length && reply.functions.length === records.size &&
    lock.functionNames.every(name=>records.has(name)), 'FUNCTION_INVENTORY_CHANGED');
  return records;
}

async function bucketPrivacy(request) {
  const response = await request('GET',`https://storage.googleapis.com/storage/v1/b/${bucket}`);
  check(String(response.projectNumber) === lock.number && response.iamConfiguration?.publicAccessPrevention === 'enforced' &&
    response.iamConfiguration?.uniformBucketLevelAccess?.enabled === true, 'PRIVATE_STORAGE_UNVERIFIED');
}

export async function createPlan(request, preflight) {
  check(['nico-release-ready-002-preflight-v1','nico-release-ready-003-fixed-archive-v1'].includes(preflight?.format) && preflight.project === project &&
    preflight.candidate === candidate && preflight.lockSha256 === 'd5aac49f35f465be5ac6770368faa9bc6ea8aac239b23ebc6fb1668cb20fce50' &&
    Object.keys(preflight.sourcePackages ?? {}).length === 4, 'EXACT_ARCHIVE_ENTRY_PREFLIGHT_REQUIRED');
  const details = await request('GET',`https://cloudresourcemanager.googleapis.com/v3/projects/${lock.number}`);
  check(details.projectId === project && details.state === 'ACTIVE', 'PRODUCTION_PROJECT_UNVERIFIED');
  await bucketPrivacy(request);
  const start = await inventory(request);
  for (const target of lock.targets) {
    const fn = start.get(`${prefix}/functions/${target.name}`);
    const flags = Object.fromEntries(Object.entries(fn.serviceConfig?.environmentVariables ?? {}).filter(([key])=>key.endsWith('_ENABLED')));
    check(fn.state === 'ACTIVE' && fn.serviceConfig?.revision === target.revision && sameSource(sourceOf(fn),target.source) &&
      same(flags,target.flags), `TARGET_BASELINE_CHANGED ${target.name}`);
  }
  for (const [name,revision] of Object.entries(flagOnlyFunctions)) {
    const fn = start.get(`${prefix}/functions/${name}`);
    check(fn.state === 'ACTIVE' && fn.serviceConfig?.revision === revision &&
      fn.serviceConfig.environmentVariables?.NICO_PARTNER_TAB_PUBLICATION_ENABLED === 'disabled' &&
      fn.serviceConfig.environmentVariables?.NICO_PARTNER_OPTIONAL_TAB_DATA_VERIFIED === 'disabled', 'FLAG_ONLY_FUNCTION_BASELINE_CHANGED');
  }
  const hashes = hashInventory(start);
  check(same(hashInventory(await inventory(request)),hashes), 'FUNCTIONS_CHANGED_DURING_PLAN');
  const stages = stagesFor(preflight.sourcePackages);
  const legacyFlags = Object.fromEntries(stages.map(step=>[step.name,
    Object.fromEntries(Object.keys(step.forward.flags).map(key=>[key,start.get(step.name).serviceConfig.environmentVariables?.[key] ?? null])),
  ]));
  for (const step of stages) {
    check(!same(step.forward.flags,legacyFlags[step.name]),'ALREADY_SATISFIED_FLAGS_REPLAN_REQUIRED');
    if (step.forward.source) check(!sameSource(step.forward.source,sourceOf(start.get(step.name))), 'ALREADY_SATISFIED_SOURCE_REPLAN_REQUIRED');
  }
  const plan = {schema:'rules-first-combined-v1',project,candidate,before:hashes,sourcePackages:preflight.sourcePackages,legacyFlags,stages};
  return {plan,planHash:fingerprint(plan)};
}

export function patchFor(step, fn, change) {
  check(validName(step.name) && fn.name === step.name && fn.state === 'ACTIVE' && fn.environment === 'GEN_2', 'INVALID_FUNCTION_TARGET');
  const allowed = new Set(Object.keys(step.forward.flags));
  check(['flags','combined'].includes(step.kind) && !!change.source === (step.kind === 'combined') &&
    Object.keys(change.flags).length === allowed.size &&
    Object.keys(change.flags).every(key=>allowed.has(key)), 'FLAG_SCOPE_CHANGED');
  const flags = {...fn.serviceConfig.environmentVariables};
  for (const [key,value] of Object.entries(change.flags)) {
    if (value === null) delete flags[key];
    else flags[key] = value;
  }
  const body = {name:step.name,serviceConfig:{environmentVariables:flags}};
  if (change.source) body.buildConfig = {source:{storageSource:change.source}};
  return {updateMask:mask[step.kind],body};
}

function preservedConfig(fn, step) {
  const data = structuredClone(fn);
  delete data.updateTime;
  delete data.serviceConfig.revision;
  delete data.buildConfig.build;
  if (step.forward.source) {
    delete data.buildConfig.source;
    delete data.buildConfig.sourceProvenance;
  }
  for (const key of Object.keys(step.forward.flags)) delete data.serviceConfig.environmentVariables[key];
  return data;
}

const isOperation = name => new RegExp(`^projects/(?:${project}|${lock.number})/locations/${region}/operations/[A-Za-z0-9_-]+$`).test(name);
async function operationDone(request, name) {
  check(isOperation(name), 'INVALID_FUNCTION_OPERATION');
  const deadline = Date.now()+15*60*1000;
  do {
    const response = await request('GET',functionsApi+name);
    if (response.done) {
      check(!response.error, 'FUNCTION_OPERATION_FAILED');
      return;
    }
    await wait(5000);
  } while (Date.now()<deadline);
  throw Error('FUNCTION_OPERATION_PENDING');
}

async function runningProof(request, record) {
  const serviceName = record.serviceConfig.service;
  check(new RegExp(`^projects/(?:${project}|${lock.number})/locations/${region}/services/[a-z0-9-]+$`).test(serviceName), 'INVALID_RUN_SERVICE');
  const revision = record.serviceConfig.revision;
  check(/^[a-z0-9-]+$/.test(revision) && record.state === 'ACTIVE', 'FUNCTION_REVISION_UNVERIFIED');
  const service = await request('GET',runApi+serviceName);
  const traffic = (service.trafficStatuses ?? []).filter(row=>Number(row.percent)>0);
  check(!service.reconciling && service.latestReadyRevision?.endsWith(`/revisions/${revision}`) &&
    traffic.length === 1 && Number(traffic[0].percent) === 100 &&
    (traffic[0].revision === revision || traffic[0].revision?.endsWith(`/revisions/${revision}`) ||
      (!traffic[0].revision && traffic[0].type === 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST')), 'FUNCTION_TRAFFIC_UNVERIFIED');
  const running = await request('GET',`${runApi}${serviceName}/revisions/${revision}`);
  const image = running.containers?.[0]?.image;
  check(typeof image === 'string' && /@sha256:[a-f0-9]{64}$/.test(image), 'RUN_IMAGE_DIGEST_UNVERIFIED');
  return {revision,image,build:record.buildConfig.build,trafficPercent:100};
}

async function runtimeProof(request, record, pending, step, change) {
  const proof = await runningProof(request,record);
  check(proof.revision !== pending.prior.revision,'NEW_FUNCTION_REVISION_UNVERIFIED');
  const {image,build:buildName} = proof;
  if (step.forward.source || buildName !== pending.prior.build) {
    check(new RegExp(`^projects/(?:${project}|${lock.number})/locations/${region}/builds/[A-Fa-f0-9-]+$`).test(buildName), 'INVALID_FUNCTION_BUILD');
    const build = await request('GET',buildApi+buildName);
    check(build.status === 'SUCCESS' && sameSource(build.sourceProvenance?.resolvedStorageSource,sourceOf(record)) &&
      (build.results?.images ?? []).some(item=>typeof item.digest === 'string' && image.endsWith(`@${item.digest}`)), 'BUILD_SOURCE_OR_IMAGE_UNVERIFIED');
    if (step.forward.source) check(sameSource(sourceOf(record),change.source), 'BUILD_NOT_FROM_APPROVED_FIXED_GENERATION');
  }
  return proof;
}

const isCompatiblePlan=plan=>plan?.schema==='nico-compatible-functions-plan-v1';
function validateJournal(bundle,journal) {
  const {plan,planHash} = bundle;
  check(planHash === fingerprint(plan) && plan.project === project && plan.candidate === candidate &&
    journal.planHash === planHash && Array.isArray(journal.done) &&
    journal.done.every((record,index)=>record.name===plan.stages[index]?.name.split('/').at(-1)),
    'INVALID_FUNCTION_PLAN');
  if(isCompatiblePlan(plan)){
    const predecessor=bundle.predecessor;
    check(predecessor?.bundle?.plan?.schema==='rules-first-combined-v1','COMPATIBLE_PREDECESSOR_REQUIRED');
    const expected=buildCompatiblePlan(predecessor.bundle,predecessor.journal,compatibleSourcePins);
    check(same(plan,expected),'COMPATIBLE_PLAN_CHANGED');
    check(journal.attemptBinding&&journal.attemptBinding.predecessorAttemptBindingSha256===plan.predecessorAttemptBindingSha256&&
      typeof journal.individualWriterExposed==='boolean'&&Array.isArray(journal.attemptedStages)&&
      journal.attemptedStages.every(x=>['apply','rollback'].includes(x.direction)&&Number.isInteger(x.stage)&&x.stage>=1&&x.stage<=11)&&
      new Set(journal.attemptedStages.map(x=>x.direction+':'+x.stage)).size===journal.attemptedStages.length&&
      journal.done.every((_,i)=>journal.attemptedStages.some(x=>x.direction==='apply'&&x.stage===i+1))&&
      (journal.done.length<=9||journal.individualWriterExposed===true)&&
      (!journal.pending||journal.attemptedStages.some(x=>x.direction===journal.pending.direction&&x.stage===journal.pending.index+1)),
      'COMPATIBLE_JOURNAL_INVALID');
    check(!journal.attemptedStages.some(x=>x.direction==='apply'&&x.stage>=10)||journal.individualWriterExposed===true,
      'COMPATIBLE_EXPOSURE_MARKER_REQUIRED');
  }else{
    check(plan.schema==='rules-first-combined-v1'&&same(plan.stages,stagesFor(plan.sourcePackages)),'INVALID_FUNCTION_PLAN');
  }
  verifyBoundAttempt(bundle,journal);
}

// New attempt identity is prepared locally, separately from the immutable plan.
 // Binding is not an approval and never authorizes a Rules or Functions update.
export function bindFreshAttempt(bundle,journal,{attempt,nonce,createdAt}) {
  validateJournal(bundle,journal);
  check(attempt==='rr006-20261210' &&
    typeof nonce==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(nonce) &&
    Number.isFinite(Date.parse(createdAt)) && Date.parse(createdAt)<=Date.now() &&
    Object.keys(journal).sort().join(',')==='done,inventory,planHash' &&
    journal.done.length===0 && same(journal.inventory,bundle.plan.before),
    'FRESH_UNSTARTED_ATTEMPT_REQUIRED');
  const binding={schema:'nico-fresh-attempt-v1',attempt,nonce,createdAt,project,candidate,
    previousAttempt:'rr005-retry-20261205',functionsPlanSha256:bundle.planHash,
    rulesPlanHash,hostingPlanSha256:'ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e',
    baselineInventorySha256:fingerprint(bundle.plan.before)};
  return {...journal,attemptBinding:binding,attemptBindingSha256:fingerprint(binding)};
}

function verifyBoundAttempt(bundle,journal) {
  if(!Object.hasOwn(journal,'attemptBinding')&&!Object.hasOwn(journal,'attemptBindingSha256'))return;
  const a=journal.attemptBinding;
  check(a?.schema==='nico-fresh-attempt-v1' && a.attempt==='rr006-20261210' &&
    a.project===project && a.candidate===candidate && a.previousAttempt==='rr005-retry-20261205' &&
    a.functionsPlanSha256===bundle.planHash && a.rulesPlanHash===rulesPlanHash &&
    a.hostingPlanSha256==='ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e' &&
    typeof a.nonce==='string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(a.nonce) &&
    Number.isFinite(Date.parse(a.createdAt)) && Date.parse(a.createdAt)<=Date.now() &&
    a.baselineInventorySha256===fingerprint(bundle.plan.before) &&
    journal.attemptBindingSha256===fingerprint(a),'FRESH_ATTEMPT_BINDING_MISMATCH');
}

// Offline successor review only. The old rr006 execution schema, binding,
// costs and release gates remain unchanged. New source generations must be
// verified in the authorized environment before an executable plan exists.
const compatibleSourceHead='9f54af5cf751431895eb88428a85c908a22bc71a';
const compatibleArchives=Object.freeze({
  'functions-hub-owner-correction':{sha256:'91e65a11081c1c8b70c37d76638f87c6a8be013c488d514c090ed4ee6117eab9',size:39687},
  'functions-partner-workspace':{sha256:'7fb16e32eff44b330116d4b5b61c3c4f4992706ad42320916414458d853b602a',size:43626}
});
export const compatibleSourcePins=Object.freeze(Object.fromEntries(Object.entries(
  JSON.parse(readFileSync(new URL('./nico-rr006-compatible-sources.json',import.meta.url))))
  .map(([name,source])=>[name,Object.freeze(source)])));
const mutationFlag='NICO_PARTNER_INDIVIDUAL_COUNT_MUTATION_ENABLED';
// Reserve the maximum of mutually exclusive recovery paths, not their sum.
 // No retries or restoration of incompatible sources after exposure. This is
 // an offline estimate, never authority to deploy or to change the cost gate.
export function compatibleSuccessorCostEnvelope({forward,rollback,otherForward,otherRollback,incurred,ceiling=1700,budgetAuthorization}){
  check(Array.isArray(forward)&&forward.length===11&&Array.isArray(rollback)&&rollback.length===11&&
    [...forward,...rollback,otherForward,otherRollback,incurred].every(x=>Number.isSafeInteger(x)&&x>=0)&&
    (budgetAuthorizationMode({approvedCeiling:ceiling,budgetAuthorization})==='uncapped'||budgetAuthorization===undefined&&ceiling===1700),'COMPATIBLE_COST_ENVELOPE_INVALID');
  const sum=values=>values.reduce((a,b)=>a+b,0);
  const other=otherForward+otherRollback;
  const beforeExposure=sum(forward.slice(0,9))+sum(rollback.slice(0,9))+other;
  const afterExposure=sum(forward)+sum(rollback.slice(9))+other;
  const reserve=Math.max(beforeExposure,afterExposure);
  check(Number.isSafeInteger(reserve)&&Number.isSafeInteger(incurred+reserve),'COMPATIBLE_COST_ENVELOPE_OVERFLOW');
  return {beforeExposure,afterExposure,reserve,incurred,ceiling,total:incurred+reserve,
    withinCeiling:budgetAuthorizationMode({approvedCeiling:ceiling,budgetAuthorization})==='uncapped'?null:incurred+reserve<=ceiling,
    assumptions:{noBlindRetries:true,retainCompatibleBackendAfterExposure:true,additionalRepairRequiresNewBudgetReview:true},
    releaseAuthorized:false};
}

export function reviewCompatibleSuccessor(bundle,journal,manifest,readArchive) {
  validateJournal(bundle,journal);
  check(journal.attemptBinding?.attempt===rr006Attempt&&journal.done.length===0&&
    Object.keys(journal).sort().join(',')==='attemptBinding,attemptBindingSha256,done,inventory,planHash'&&
    same(journal.inventory,bundle.plan.before),'FRESH_UNSTARTED_ATTEMPT_REQUIRED');
  check(manifest?.sourceHead===compatibleSourceHead&&manifest.mode==='offline-compatible-source-only'&&
    manifest.releaseAuthorized===false&&Array.isArray(manifest.packages)&&manifest.packages.length===2&&
    typeof readArchive==='function','COMPATIBLE_SOURCE_MANIFEST_REQUIRED');
  for(const [name,pin] of Object.entries(compatibleArchives)){
    const rows=manifest.packages.filter(p=>p.name===name);
    check(rows.length===1&&rows[0].zipSha256===pin.sha256&&rows[0].size===pin.size,'COMPATIBLE_ARCHIVE_MANIFEST_MISMATCH');
    const bytes=readArchive(name);
    check(Buffer.isBuffer(bytes)&&bytes.length===pin.size&&sha256(bytes)===pin.sha256,'COMPATIBLE_ARCHIVE_BYTES_MISMATCH');
  }
  const stages=bundle.plan.stages.map((stage,index)=>{
    const name=stage.name.split('/').at(-1);
    const target=lock.targets.find(x=>x.name===name);
    const replacement=compatibleArchives[target?.archive];
    const forward=structuredClone(stage.forward);
    if(replacement){
      delete forward.source;
      forward.sha256=replacement.sha256;
      forward.sourceCandidate={archive:target.archive,storageGeneration:null,sourceHead:compatibleSourceHead};
      forward.flags[mutationFlag]='disabled';
    }
    return {stage:index+1,name:stage.name,kind:stage.kind,forward,
      legacyRecoveryBeforeExposure:{...structuredClone(stage.reverse??{}),flags:structuredClone(bundle.plan.legacyFlags?.[stage.name]??{}),
        ...(replacement?{mutationFlagBaselineRequiresLiveVerification:true}:{})}};
  });
  const writers=['submitPartnerWorkspaceCounts','correctHubPartnerCounts'];
  for(const name of writers)stages.push({stage:stages.length+1,name:prefix+'/functions/'+name,kind:'flags',
    forward:{flags:{[mutationFlag]:'enabled'}},requires:{allCompatibleFunctionsVerified:true,trafficPercent:100,
      legacySaveAndCorrectionVerified:true,independentReview:true,approvedCost:true,sharedExclusiveJournal:true},
    beforeFirstMutation:'PERSIST_EXPOSURE_INTENT_BEFORE_PATCH'});
  const review={schema:'nico-compatible-successor-review-v1',project,
    sourceHead:compatibleSourceHead,predecessorCandidate:candidate,predecessorFunctionsPlanSha256:bundle.planHash,
    predecessorAttemptBindingSha256:journal.attemptBindingSha256,hostingPlanSha256:journal.attemptBinding.hostingPlanSha256,
    rulesPlanHash,baselineInventorySha256:journal.attemptBinding.baselineInventorySha256,
    compatibleArchives:structuredClone(compatibleArchives),stages,
    recovery:{beforeExposure:'REVERSE_ONLY_VERIFIED_APPLIED_STAGES_WITH_LIVE_BASELINE',
      afterExposure:{retainCompatibleFunctions:true,retainFinanceBoundary:true,legacySourceRollbackForbidden:true,
        stopNewMutations:writers.map(name=>({name:prefix+'/functions/'+name,flags:{[mutationFlag]:'disabled'}})),
        hostingFallbackRequiresReviewedOldClientCompatibility:true,noDataRestoreOrRewrite:true,
        cachedNewPwaRecoveryRequiresProof:true}},
    costs:{ceilingJpy:1700,historicalPerUpdateJpy:64,historicalOtherBothDirectionsJpy:350,
      illustrativeConservativeReserveJpy:11*2*64+350,
      conditionalRecoveryEnvelope:compatibleSuccessorCostEnvelope({
        forward:Array(11).fill(64),rollback:Array(11).fill(64),otherForward:175,otherRollback:175,incurred:198}),
      historicalIncurredLimitOnly:true,actualIncurredJpy:null,
      billingVerified:false,approved:false,
      conditionalEnvelopeRequiresIndependentRecoveryProofAndExecutableBudgetGate:true},
    requiredBeforeExecution:['GCS_GENERATIONS_AND_ARCHIVE_BYTES','LIVE_FUNCTIONS_AND_HOSTING','STORAGE_IAM_AND_RETENTION',
      'ACTUAL_BILLING_AND_RECOVERY_COST','REAL_PWA_AND_BUSINESS','INDEPENDENT_REVIEW','NEW_ATTEMPT_BINDING_AND_RUNNER_INTEGRATION','OWNER_APPROVAL'],
    executable:false,releaseAuthorized:false,writes:0};
  return {review,reviewHash:fingerprint(review)};
}

// Prepare the actual per-stage PATCH inputs using the existing runner's shape.
// Keep the predecessor immutable. This helper does not grant execution rights.
const compatibleWriters=['submitPartnerWorkspaceCounts','correctHubPartnerCounts'];
export function compatibleStagesFor(bundle,journal,sources){
  validateJournal(bundle,journal);
  check(journal.attemptBinding?.attempt===rr006Attempt&&journal.done.length===0&&
    !journal.pending&&!journal.rules&&same(journal.inventory,bundle.plan.before),'FRESH_UNSTARTED_ATTEMPT_REQUIRED');
  check(Object.keys(sources??{}).sort().join(',')===Object.keys(compatibleArchives).sort().join(','),
    'COMPATIBLE_SOURCE_MAP_REQUIRED');
  for(const [name,source] of Object.entries(sources)){
    validateStorage(source,source.generation);
    check(generationPattern.test(source.generation)&&
      source.object==='nico-reviewed-release/'+compatibleSourceHead+'/'+name+'.zip'&&
      same(source,compatibleSourcePins[name]),
      'COMPATIBLE_SOURCE_GENERATION_REQUIRED');
  }
  check(Object.keys(bundle.plan.legacyFlags??{}).length===9,'COMPATIBLE_LEGACY_FLAGS_REQUIRED');
  const steps=bundle.plan.stages.map(step=>{
    const target=lock.targets.find(x=>prefix+'/functions/'+x.name===step.name);
    const archive=compatibleArchives[target?.archive];
    const forward=structuredClone(step.forward);
    const reverse={...structuredClone(step.reverse??{}),flags:structuredClone(bundle.plan.legacyFlags[step.name])};
    check(reverse.flags&&same(Object.keys(reverse.flags).sort(),Object.keys(forward.flags).sort()),'COMPATIBLE_LEGACY_FLAGS_REQUIRED');
    if(archive){
      forward.source=structuredClone(sources[target.archive]);
      forward.sha256=archive.sha256;
      forward.flags[mutationFlag]='disabled';
      // Fixed predecessor inventory must prove this newly introduced key absent.
      check(!Object.hasOwn(target.flags,mutationFlag),'COMPATIBLE_MUTATION_BASELINE_CHANGED');
      reverse.flags[mutationFlag]=null;
    }
    return {name:step.name,kind:step.kind,forward,reverse};
  });
  for(const name of compatibleWriters)steps.push({name:prefix+'/functions/'+name,kind:'flags',
    forward:{flags:{[mutationFlag]:'enabled'}},reverse:{flags:{[mutationFlag]:'disabled'}}});
  return steps;
}

// Post-exposure rollback may ONLY close the two writers. Before exposure,
// every applied stage has a fixed previous source and flags. Unknown intent
// must be reconciled; neither branch silently clears a pending operation.
export function compatibleRecoveryStages(stages,progress){
  check(Array.isArray(stages)&&stages.length===11&&Array.isArray(progress?.done)&&
    progress.done.length<=11&&progress.done.every((record,i)=>record.name===stages[i].name.split('/').at(-1))&&
    !Object.hasOwn(progress,'pending')&&typeof progress.individualWriterExposed==='boolean',
    'COMPATIBLE_RECOVERY_CHECKPOINT_REQUIRED');
  check(progress.done.length<=9||progress.individualWriterExposed,'COMPATIBLE_EXPOSURE_MARKER_REQUIRED');
  if(progress.individualWriterExposed){
    check(progress.done.length>=9,'COMPATIBLE_RECOVERY_CHECKPOINT_REQUIRED');
    return stages.slice(9,progress.done.length).reverse().map(step=>structuredClone(step));
  }
  return stages.slice(0,progress.done.length).reverse().map(step=>structuredClone(step));
}

// Existing transport is read-only here. Verify exact GCS object bytes and
// generations and the predecessor's live inventory before writing a local plan.
export async function prepareCompatibleFunctionsPlan(request,bundle,journal,sources){
  const stages=compatibleStagesFor(bundle,journal,sources);
  const before=await inventory(request);
  check(same(hashInventory(before),bundle.plan.before),'FUNCTION_BASELINE_CHANGED_BEFORE_RULES');
  await bucketPrivacy(request);
  for(const target of lock.targets.filter(x=>compatibleArchives[x.archive])){
    const fn=before.get(prefix+'/functions/'+target.name);
    check(fn?.state==='ACTIVE'&&
      !Object.hasOwn(fn.serviceConfig?.environmentVariables??{},mutationFlag),
      'COMPATIBLE_MUTATION_BASELINE_CHANGED');
  }
  for(const [name,pin] of Object.entries(compatibleArchives)){
    await verifyArchive(request,{source:sources[name],sha256:pin.sha256});
  }
  // Reuse the unchanged forward archives and verify every fixed rollback ZIP.
  for(const step of stages.slice(0,9)){
    if(step.kind!=='combined')continue;
    if(!Object.values(sources).some(source=>sameSource(source,step.forward.source)))await verifyArchive(request,step.forward);
    await verifyArchive(request,step.reverse);
  }
  check(same(hashInventory(await inventory(request)),bundle.plan.before),'FUNCTIONS_CHANGED_DURING_PLAN');
  const plan=buildCompatiblePlan(bundle,journal,sources);
  return {plan,planHash:fingerprint(plan),writes:0};
}
function buildCompatiblePlan(bundle,journal,sources){
  const stages=compatibleStagesFor(bundle,journal,sources);
  return {schema:'nico-compatible-functions-plan-v1',project,candidate,sourceHead:compatibleSourceHead,
    predecessorFunctionsPlanSha256:bundle.planHash,predecessorAttemptBindingSha256:journal.attemptBindingSha256,
    before:structuredClone(bundle.plan.before),sourcePackages:{...structuredClone(bundle.plan.sourcePackages),...structuredClone(sources)},
    stages,executionAuthorized:false};
}

// Bind the independently prepared plan to a new journal without modifying the
// predecessor. The same shared coordinator object prevents parallel old/new runs.
export function bindCompatibleAttempt(predecessor,predecessorJournal,prepared,{nonce,createdAt}){
  const plan=buildCompatiblePlan(predecessor,predecessorJournal,compatibleSourcePins);
  check(prepared?.planHash===fingerprint(plan)&&same(prepared.plan,plan),'COMPATIBLE_PLAN_CHANGED');
  const original=predecessorJournal.attemptBinding;
  check(nonce!==original.nonce,'COMPATIBLE_NEW_NONCE_REQUIRED');
  const binding={...structuredClone(original),nonce,createdAt,functionsPlanSha256:prepared.planHash,
    predecessorAttemptBindingSha256:predecessorJournal.attemptBindingSha256};
  const bundle={plan,planHash:prepared.planHash,predecessor:{bundle:structuredClone(predecessor),journal:structuredClone(predecessorJournal)}};
  const journal={planHash:bundle.planHash,done:[],inventory:structuredClone(plan.before),
    attemptedStages:[],individualWriterExposed:false,attemptBinding:binding,attemptBindingSha256:fingerprint(binding)};
  validateJournal(bundle,journal);
  return {bundle,journal};
}

function changeFor(plan,step,direction) {
  return direction === 'apply' ? step.forward : isCompatiblePlan(plan)?step.reverse:{...step.reverse,flags:plan.legacyFlags[step.name]};
}

export function matchesApprovedSource({fn,expected,target,sourceStage,journal,authorization}){
  const liveSource=sourceOf(fn);
  if(!sameSource(liveSource,fn?.buildConfig?.source?.storageSource))return false;
  if(sameSource(expected.source,liveSource))return true;
  const lineage=journal.sourceLineage?.findLast(entry=>entry.target===target);
  return !!lineage&&matchesRr006PlannedSource({expectedSource:expected.source,expectedSha256:expected.sha256,
    target,sourceStage,stage:lineage.stage,liveSource,lineage,
    authorization:authorization?.lineageAuthorities?.[lineage.stage]});
}

// Historical stage decisions are authenticated from their original Owner
// comments, never from mutable journal fields. Their current cost authority is
// checked separately by validateFreshApproval immediately before each write.
// The already-committed RR006 stage-2 checkpoint predates the invoice-age
// policy update. Only its exact authenticated historic decision can survive
// a reviewed runner revision change; no other lineage can use this exception.
export function matchesHistoricalRr006Stage2Policy({journal,entry,stageRecovery:r,policy}){
  return policy?.fixedMain==='628dc40bd39433cc6462292e1da65826191f06d3'&&
    r?.fixedMain===policy.fixedMain&&
    /^[a-f0-9]{40}$/.test(policy.codeRevision??'')&&hashPattern.test(policy.designReviewSha256??'')&&
    policy.codeRevision!==r.codeRevision&&
    journal.attemptBindingSha256==='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c'&&
    journal.planHash==='5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f'&&
    entry.stage===2&&entry.ownerCommentId==='7720735129'&&
    entry.target===prefix+'/functions/getOwnerPartnerTabPublication'&&
    entry.codeRevision==='201e149f92723713afe18c420cdb7842c4e44063'&&
    r.codeRevision===entry.codeRevision&&
    entry.designReviewSha256==='8e16fef646b92a01210da0fc132a906fce692b55ba3de993dc7547226d2d367f'&&
    r.designReviewSha256===entry.designReviewSha256&&
    entry.dossierSha256==='cff815962ac3698683cd579cd4f34541aae971e2a6bb683927c77f33e3ab37fa'&&
    r.dossierSha256===entry.dossierSha256;
}

// The already-committed Stage3 decision predates managed-copy recovery.
// Keep its exact authenticated historical authority, not a new approval.
// The caller still reads the original Owner pin and checks the full dossier.
export function matchesHistoricalRr006Stage3Policy({journal,entry,stageRecovery:r,policy,owner}){
  return policy?.fixedMain==='628dc40bd39433cc6462292e1da65826191f06d3'&&
    r?.fixedMain===policy.fixedMain&&
    /^[a-f0-9]{40}$/.test(policy.codeRevision??'')&&hashPattern.test(policy.designReviewSha256??'')&&
    policy.codeRevision!==r.codeRevision&&
    journal.attemptBindingSha256==='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c'&&
    journal.planHash==='5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f'&&
    entry.stage===3&&entry.ownerCommentId==='7725546453'&&
    entry.target===prefix+'/functions/setOwnerPartnerTabPublication'&&
    entry.codeRevision==='7ac4558a1392c4f1d552723671f6de7ed45348ba'&&r.codeRevision===entry.codeRevision&&
    entry.designReviewSha256==='243872fd08cd127754efc8e88bb5f299922f3aac0c4db210f1871325aecadb99'&&
    r.designReviewSha256===entry.designReviewSha256&&
    entry.dossierSha256==='b3b7c5b08d7ac2a48437d9f682de31860a0b01ad68a00b3f9f6116655a763fa0'&&
    r.dossierSha256===entry.dossierSha256&&
    entry.provenanceMode==='unsigned-reviewed'&&r.mode===undefined&&
    entry.stageReviewSha256==='af6dc9be8348459dfb8675ca32cdfcf9fed47b59134f355a773d24e0474f3d3d'&&
    r.independentReviewSha256===entry.stageReviewSha256&&r.ownerRiskAcceptanceSha256===undefined&&
    r.recoveryPr===851&&r.explicitRiskAccepted===true&&
    r.residualRisk==='unsigned-source-to-image-same-build-window-upload-not-excluded'&&
    r.costPlanSha256==='d21fed2fe2b6401c32228995ab6f504a3a93fe04ecc3e77eb4288490f72c8654'&&
    owner?.operation==='functions-apply'&&owner.previousOperatorStopped===true&&owner.independentReview==='PASS'&&
    owner.attemptBindingSha256===journal.attemptBindingSha256&&owner.evidenceSha256===entry.dossierSha256&&
    owner.generation==='1797313861422518'&&owner.claimId==='c34a3a9b-97b0-4857-8083-314cca62357c'&&
    owner.journalSha256==='cd3af69b31cd9439b972ade647cb601231d754621262f4b6ba1148039edbcf7e';
}

// Preserve only the exact previously checkpointed Stage4/5 decisions when a
// separately reviewed runner revision changes. Never re-authorize old writes.
const rr006Historical45=Object.freeze({
  4:Object.freeze({comment:'7727690924',name:'getPartnerPublishedOptionalTab',
    dossier:'a87e5d45a45aa7f2ac734466f917b25426f85ce97468375b82b1dd8ddd13e957',
    review:'0ed4a4337e9a7bfbc9b95cb0be45a44bd0adb778edcf3000efcf67aecd2be662',
    generation:'1797318809723774',claim:'4c14a556-c21c-49ec-b259-ca1ea09f83d0',
    journal:'0c274a17f1955fb0c40f14759340dba0cd8cca7d640721966803cc816d10e637'}),
  5:Object.freeze({comment:'7728495119',name:'getVerifiedJointCountRanking',
    dossier:'a30450205ae5cb65763e960c8a22dfeac89a88c577c559f489dd2046fece9753',
    review:'c3c6fcbd56984f512243dadec35f336c5d724a759b3d14daf8977458d4bafbda',
    generation:'1797322539587323',claim:'25f2cd50-5504-464e-b7ab-336990bced05',
    journal:'26053e42edb75728c0d75c33c29f70d673fd36ac5f0580d7c4be98789632f0b3'})
});
export function matchesHistoricalRr006Stage45Policy({journal,entry,stageRecovery:r,policy,owner}){
  if(!Number.isInteger(entry?.stage)||![4,5].includes(entry.stage))return false;
  const p=rr006Historical45[entry.stage],oldHead='ba777d2205dd00c57a30b0d26226e43ec658741f',
    oldDesign='0fc3ebec0a7dbfa496bc406e9e4defb0dbeaceb0dbdf05cd4797f9dc82e6d2e3';
  return policy?.fixedMain==='628dc40bd39433cc6462292e1da65826191f06d3'&&
    r?.fixedMain===policy.fixedMain&&/^[a-f0-9]{40}$/.test(policy.codeRevision??'')&&
    hashPattern.test(policy.designReviewSha256??'')&&policy.codeRevision!==oldHead&&
    journal.attemptBindingSha256==='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c'&&
    journal.planHash==='5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f'&&
    entry.ownerCommentId===p.comment&&entry.target===prefix+'/functions/'+p.name&&
    entry.codeRevision===oldHead&&r.codeRevision===oldHead&&
    entry.designReviewSha256===oldDesign&&r.designReviewSha256===oldDesign&&
    entry.dossierSha256===p.dossier&&r.dossierSha256===p.dossier&&
    entry.provenanceMode==='unsigned-reviewed'&&r.mode===undefined&&
    entry.stageReviewSha256===p.review&&r.independentReviewSha256===p.review&&r.ownerRiskAcceptanceSha256===undefined&&
    r.recoveryPr===851&&r.explicitRiskAccepted===true&&
    r.residualRisk==='unsigned-source-to-image-same-build-window-upload-not-excluded'&&
    r.costPlanSha256==='d21fed2fe2b6401c32228995ab6f504a3a93fe04ecc3e77eb4288490f72c8654'&&
    owner?.operation==='functions-apply'&&owner.previousOperatorStopped===true&&owner.independentReview==='PASS'&&
    owner.attemptBindingSha256===journal.attemptBindingSha256&&owner.evidenceSha256===p.dossier&&
    owner.generation===p.generation&&owner.claimId===p.claim&&owner.journalSha256===p.journal;
}

export async function readRecoveryLineageAuthorities(journal,approval,readOwner=getApproval){
  const result={},policy=approval?.recoveryCompatibility;
  check(Array.isArray(journal.sourceLineage??[]),'RECOVERY_LINEAGE_INVALID');
  for(const entry of journal.sourceLineage??[]){
    check(policy&&/^[1-9]\d*$/.test(entry.ownerCommentId??'')&&
      Number.isInteger(entry.stage)&&entry.stage>=2&&entry.stage<=11&&!result[entry.stage],
      'RECOVERY_LINEAGE_OWNER_AUTHORITY_REQUIRED');
    const owner=await readOwner(entry.ownerCommentId),r=owner?.stageRecovery,d=entry.dossier;
    check(owner.operation==='functions-apply'&&owner.previousOperatorStopped===true&&
      owner.generation===d?.generation&&owner.claimId===d.claimId&&owner.journalSha256===d.journalSha256&&
      owner.evidenceSha256===fingerprint(d)&&r?.schema==='nico-rr006-stage-recovery-authorization-v1'&&
      r.fixedMain===policy.fixedMain&&
      (r.codeRevision===policy.codeRevision&&r.designReviewSha256===policy.designReviewSha256||
       matchesHistoricalRr006Stage2Policy({journal,entry,stageRecovery:r,policy})||
       matchesHistoricalRr006Stage3Policy({journal,entry,stageRecovery:r,policy,owner})||
       matchesHistoricalRr006Stage45Policy({journal,entry,stageRecovery:r,policy,owner}))&&
      r.dossierSha256===fingerprint(d)&&
      entry.dossierSha256===r.dossierSha256&&entry.codeRevision===r.codeRevision&&
      entry.designReviewSha256===r.designReviewSha256&&d.stage===entry.stage&&d.target===entry.target&&
      d.planHash===journal.planHash&&d.binding===journal.attemptBindingSha256,
      'RECOVERY_LINEAGE_OWNER_AUTHORITY_REQUIRED');
    if(['unsigned-reviewed','unsigned-owner-accepted'].includes(entry.provenanceMode))check(r.explicitRiskAccepted===true&&
      (entry.provenanceMode==='unsigned-owner-accepted'?r.mode===ownerFunctionsMode&&
       owner.independentReview==='NOT_PERFORMED'&&owner.ownerRiskAccepted===true&&r.independentReviewSha256===undefined:
       r.mode===undefined&&r.ownerRiskAcceptanceSha256===undefined)&&
      r.residualRisk==='unsigned-source-to-image-same-build-window-upload-not-excluded'&&
      hashPattern.test(stageAcceptanceDigest(r)??'')&&entry.stageReviewSha256===stageAcceptanceDigest(r),
      'RECOVERY_LINEAGE_RISK_AUTHORITY_REQUIRED');
    result[entry.stage]={dossier:d,dossierSha256:r.dossierSha256,codeRevision:r.codeRevision,
      designReviewSha256:r.designReviewSha256,stageReviewSha256:stageAcceptanceDigest(r),
      planHash:journal.planHash,binding:journal.attemptBindingSha256,
      ...(r.mode===ownerFunctionsMode?{provenanceMode:entry.provenanceMode}:{})};
  }
  return result;
}

async function verifyCompatibleActivation(request,plan,journal,current,authorization){
  check(journal.done.length===9||journal.done.length===10,'COMPATIBLE_ACTIVATION_ORDER_REQUIRED');
  for(const [index,step] of plan.stages.slice(5,9).entries()){
    const fn=current.get(step.name);
    const flags={...step.forward.flags};
    if(journal.done.length===10&&step.name.endsWith('/submitPartnerWorkspaceCounts'))flags[mutationFlag]='enabled';
    check(matchesApprovedSource({fn,expected:step.forward,target:step.name,sourceStage:index+6,journal,authorization})&&
      Object.entries(flags).every(([key,value])=>fn.serviceConfig.environmentVariables?.[key]===value),
      'COMPATIBLE_ACTIVATION_SOURCE_OR_FLAGS_UNVERIFIED');
    const record=journal.done.findLast(x=>x.name===step.name.split('/').at(-1));
    check(record?.proof&&same(await runningProof(request,fn),record.proof),'COMPATIBLE_ACTIVATION_RUNTIME_UNVERIFIED');
  }
}

export async function executeStep({request, bundle, journal, direction, manual, approval, authorization, previousBusiness, save, scope, log = () => {}}) {
  validateJournal(bundle,journal);
  check(!journal.pending,'INVALID_OR_PENDING_FUNCTION_PLAN');
  const {plan,planHash} = bundle;
  const forward = direction === 'apply';
  check(forward || direction === 'rollback', 'UNKNOWN_FUNCTION_DIRECTION');
  const next = forward ? journal.done.length : journal.done.length-1;
  const step = plan.stages[next];
  check(step && validName(step.name), 'NO_FUNCTION_STAGE_AVAILABLE');
  const name = step.name.split('/').at(-1);
  check(manual === `CONFIRM_NICO_${forward?'FUNCTION_STAGE':'FUNCTION_ROLLBACK'} ${next+1} ${name} ${planHash}`,
    'EXACT_FUNCTION_MANUAL_CONFIRMATION_REQUIRED');
  const compatible=isCompatiblePlan(plan);
  if(compatible){
    save=freshReleaseSave('functions-'+direction,journal,scope);
    validateFreshApproval({...authorization,approval,bundle,journal});
    check(!journal.attemptedStages.some(x=>x.direction===direction&&x.stage===next+1),
      'COMPATIBLE_STAGE_ALREADY_ATTEMPTED');
    if(forward){
      check(!journal.attemptedStages.some(x=>x.direction==='rollback'),'COMPATIBLE_RECOVERY_ALREADY_STARTED');
    }else{
      check(compatibleRecoveryStages(plan.stages,journal)[0]?.name===step.name&&
        (!journal.individualWriterExposed||next>=9),'RR006_COMPATIBLE_WORKSPACE_RECOVERY_REQUIRED');
      check(!journal.hosting||journal.hosting.rolledBackTo==='sites/nico-factory/versions/5bcb1cbd823f82c3'&&
        journal.hosting.planHash===journal.attemptBinding.hostingPlanSha256&&!journal.hosting.pending&&
        journal.hosting.publicVerificationPending!==true,'COMPATIBLE_HOSTING_RECOVERY_REQUIRED');
    }
  }
  if(!compatible&&!forward&&journal.attemptBinding&&legacyWorkspaceRecoveryTargets.has(name)){
    const individualWriterExposed=journal.individualWriterExposed===true||
      journal.done.some(item=>item.name==='submitPartnerWorkspaceCounts');
    check(!individualWriterExposed,'RR006_COMPATIBLE_WORKSPACE_RECOVERY_REQUIRED');
  }
  if (forward) {
    if(!compatible){
      check(!journal.attemptBinding,'FRESH_ATTEMPT_REVIEW_NOT_CONNECTED');
      functionsApproval(approval,planHash,plan.stages.length);
    }
    check(journal.rules?.state==='RULES_VERIFIED' && journal.rules.rulesPlanHash===rulesPlanHash &&
      journal.rules.functionsPlanSha256===planHash && journal.rules.appliedRuleset===approval.rulesCutover?.appliedRuleset &&
      journal.rules.proofSha256===approval.rulesCutover?.authenticatedPostCutover?.evidenceSha256 &&
      hashPattern.test(journal.rules.proofSha256), 'RULES_OPERATOR_VERIFIED_CHECKPOINT_REQUIRED');
    let isolatedBusiness=false;
    if(next>0){
      if(compatible)isolatedBusiness=checkCompatibleBusiness(previousBusiness,{bundle,journal,approval});
      else checkBusiness(previousBusiness,{planHash,stage:next,revision:journal.done[next-1].proof.revision,
        checkpointAt:journal.checkpointAt,inventorySha256:fingerprint(journal.inventory)});
    }
    // The alternate loader already requires all three legacy compatibility
    // checks in separate isolated/live evidence at stage 9; never fake a PASS
    // property on the old production receipt.
    if(compatible&&next===9&&!isolatedBusiness){
      check(['legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility','compatibleReadersAndRankings']
        .every(key=>previousBusiness?.checks?.[key]==='PASS'),'COMPATIBLE_LEGACY_BUSINESS_PROOF_REQUIRED');
    }
    await verifyActivationRules(request,approval.rulesCutover,journal.rules);
  }
  if(journal.attemptBinding)save=freshReleaseSave('functions-'+direction,journal,scope);
  const expected = journal.inventory;
  const current = await inventory(request);
  check(same(hashInventory(current),expected), 'FUNCTION_INVENTORY_CHANGED_SINCE_CHECKPOINT');
  const prior = current.get(step.name);
  if(compatible&&forward&&next>=9)await verifyCompatibleActivation(request,plan,journal,current,authorization);
  const reverse = changeFor(plan,step,'rollback');
  const expectedFlags = forward ? reverse.flags : step.forward.flags;
  check(expectedFlags && Object.entries(expectedFlags).every(([key,value])=>
    (prior.serviceConfig.environmentVariables?.[key] ?? null) === value), 'FLAG_STAGE_BASELINE_CHANGED');
  const change = changeFor(plan,step,direction);
  if (step.forward.source) {
    await bucketPrivacy(request);
    await verifyArchive(request,change);
    if (forward) await verifyArchive(request,reverse);
  }
  const {updateMask,body} = patchFor(step,prior,change);
  const priorProof = await runningProof(request,prior);
  if (forward) await verifyActivationRules(request,approval.rulesCutover,journal.rules);
  check(same(hashInventory(await inventory(request)),expected), 'FUNCTION_INVENTORY_CHANGED_BEFORE_PATCH');
  journal.pending = {direction,index:next,name,startedAt:new Date().toISOString(),prior:priorProof,
    priorSource:normalizedSource(sourceOf(prior)),configSha256:fingerprint(preservedConfig(prior,step))};
  // An ambiguous update may already have enabled the writer. Preserve the
  // marker before PATCH so recovery never assumes new-format data is absent.
  if(compatible){
    journal.attemptedStages.push({direction,stage:next+1});
    if(forward&&next>=9)journal.individualWriterExposed=true;
  }else if(forward&&journal.attemptBinding&&name==='submitPartnerWorkspaceCounts')journal.individualWriterExposed=true;
  await save(journal);
  log(`PATCH_ATTEMPT ${direction} ${next+1} ${name}`);
  const operation = await request('PATCH',`${functionsApi}${step.name}?updateMask=${updateMask}`,body);
  journal.pending.operation = operation.name;
  await save(journal);
  await operationDone(request,operation.name);
  return await checkpointApplied({request,bundle,journal,save});
}

async function checkpointApplied({request,bundle,journal,save}) {
  const {plan} = bundle;
  const pending = journal.pending;
  const {direction,index:next,name} = pending;
  const step = plan.stages[next];
  const change = changeFor(plan,step,direction);
  const expected = journal.inventory;
  const after = await inventory(request);
  const released = after.get(step.name);
  const actualHashes = hashInventory(after);
  check(Object.keys(expected).filter(other=>other!==step.name).every(other=>expected[other]===actualHashes[other]) &&
    fingerprint(preservedConfig(released,step)) === pending.configSha256, 'NON_TARGET_FUNCTION_OR_SETTINGS_CHANGED');
  check(sameSource(change.source ?? pending.priorSource,sourceOf(released)) && Object.entries(change.flags).every(([key,value])=>
    (released.serviceConfig.environmentVariables?.[key] ?? null) === value), 'EXPECTED_SOURCE_AND_FLAGS_UNVERIFIED');
  const proof = await runtimeProof(request,released,pending,step,change);
  check(same(hashInventory(await inventory(request)),actualHashes), 'FUNCTIONS_CHANGED_DURING_RUNTIME_PROOF');
  if (direction === 'apply') journal.done.push({name,proof});
  else {
    journal.done.pop();
    const preceding = journal.done.findLast(record=>record.name===name);
    if (preceding) preceding.proof = proof;
  }
  journal.inventory = actualHashes;
  journal.checkpointAt = new Date().toISOString();
  journal.lastResolution = {state:'APPLIED',direction,stage:next+1,operation:pending.operation};
  delete journal.pending;
  await save(journal);
  return {state:'APPLIED',direction,name,stage:next+1,remaining:plan.stages.length-journal.done.length,
    checkpointAt:journal.checkpointAt,inventorySha256:fingerprint(actualHashes),...proof};
}

async function findOperation(request,pending,step) {
  const matches = operation => {
    const target = operation?.metadata?.target?.replace(/^.*?(?=projects\/)/,'');
    const matchesTarget = target === step.name || target === step.name.replace(`/`+project+`/`,`/`+lock.number+`/`);
    return isOperation(operation?.name) && matchesTarget && /^update(?:function)?$/i.test(operation.metadata?.verb) &&
      Date.parse(operation.metadata?.createTime) >= Date.parse(pending.startedAt)-1000;
  };
  if (pending.operation) {
    check(isOperation(pending.operation),'INVALID_FUNCTION_OPERATION');
    const response = await request('GET',functionsApi+pending.operation);
    return response.name === pending.operation && matches(response) ? response : undefined;
  }
  const found = new Map();
  const seen = new Set();
  let token = '';
  do {
    if (seen.has(token) || seen.size >= 25) return;
    seen.add(token);
    const params = new URLSearchParams({pageSize:'100'});
    if (token) params.set('pageToken',token);
    const page = await request('GET',`${functionsApi}${prefix}/operations?${params}`);
    for (const op of page.operations ?? []) if (matches(op)) found.set(op.name,op);
    token = page.nextPageToken ?? '';
  } while (token);
  if (found.size === 1) return found.values().next().value;
}

export async function reconcileStep({request,bundle,journal,save,scope}) {
  if(journal.attemptBinding)save=freshReleaseSave('functions-reconcile',journal,scope);
  return reconcileFunctionCheckpoint({request,bundle,journal,save});
}

async function reconcileFunctionCheckpoint({request,bundle,journal,save}) {
  validateJournal(bundle,journal);
  const pending = journal.pending;
  const step = bundle.plan.stages[pending?.index];
  check(step && ['apply','rollback'].includes(pending.direction) && pending.name === step.name.split('/').at(-1) &&
    pending.index === journal.done.length - Number(pending.direction === 'rollback') && pending.prior &&
    hashPattern.test(pending.configSha256) && Number.isFinite(Date.parse(pending.startedAt)), 'RECONCILE_CHECKPOINT_REQUIRED');
  const unknown = reason => ({state:'UNKNOWN',reason,stage:pending.index+1,name:pending.name});
  try {
    const operation = await findOperation(request,pending,step);
    if (!operation?.done) return unknown('NO_UNIQUE_TERMINAL_OPERATION');
    if (operation.error) {
      const before = await inventory(request);
      if (!same(hashInventory(before),journal.inventory) || !same(await runningProof(request,before.get(step.name)),pending.prior) ||
        !same(hashInventory(await inventory(request)),journal.inventory)) return unknown('FAILED_OPERATION_STATE_CHANGED');
      delete journal.pending;
      journal.lastResolution = {state:'PREVIOUS',operation:operation.name,stage:pending.index+1};
      await save(journal);
      return journal.lastResolution;
    }
    // Verify on a detached copy, then persist through the original claimed
    // object. The shared coordinator deliberately rejects detached writes.
    const reconciled = structuredClone(journal);
    reconciled.pending.operation = operation.name;
    const result = await checkpointApplied({request,bundle,journal:reconciled,save:async()=>{}});
    const original = structuredClone(journal);
    for(const key of Object.keys(journal))delete journal[key];
    Object.assign(journal,reconciled);
    try { await save(journal); }
    catch(error){
      for(const key of Object.keys(journal))delete journal[key];
      Object.assign(journal,original);
      throw error;
    }
    return result;
  } catch { return unknown('CLOUD_CHECKPOINT_UNVERIFIED'); }
}

export function functionTransport(token, writable=false, journalWritable=false) {
  const origins = new Set([new URL(functionsApi).origin,new URL(runApi).origin,new URL(buildApi).origin,new URL(rulesApi).origin,
    'https://storage.googleapis.com','https://cloudresourcemanager.googleapis.com']);
  return async (method,address,body,bytes) => {
    const url = new URL(address);
    const generation=url.searchParams.get('ifGenerationMatch');
    const journalWrite=journalWritable&&method==='POST'&&
      (generation==='0'||generationPattern.test(generation??''))&&
      address===freshReleaseJournalUpload+'&ifGenerationMatch='+generation&&
      body?.schema==='nico-rr006-working-journal-v1'&&hashPattern.test(body.binding??'');
    check(!url.username&&!url.password&&!url.hash&&origins.has(url.origin) &&
      (method === 'GET' || journalWrite || (writable && method === 'PATCH' && url.origin === new URL(functionsApi).origin &&
      validName(url.pathname.slice(4)) && body?.name===url.pathname.slice(4)&&
      Object.values(mask).includes(url.searchParams.get('updateMask')))), 'UNAPPROVED_FUNCTION_REQUEST');
    const headers = {Authorization:`Bearer ${token}`,'x-goog-user-project':project};
    if (body !== undefined) headers['Content-Type']='application/json';
    const response = await fetch(url,{method,headers,redirect:'error',signal:AbortSignal.timeout(60000),
      body:body === undefined ? undefined : JSON.stringify(body)});
    check(response.ok,`FUNCTION_API_${method}_${response.status}`);
    return bytes ? Buffer.from(await response.arrayBuffer()) : response.json();
  };
}

// Draft-only preview of the alternate evidence path. The current write gates
// remain unchanged until an independently reviewed runner is authorized.
// This uses the existing exact-generation journal, full inventory and lineage
// adapters; no caller-supplied checkpoint or evidence PASS flags are accepted.
export async function previewIsolatedBusinessEvidence({request,bundle,initialJournal,approval,authorization,
  expectedGeneration,policyCommentId,stageCommentId,readOwnerComment,expectedPolicySha256,dispatchAuthority}){
  check(typeof readOwnerComment==='function','ISOLATED_OWNER_COMMENT_READER_REQUIRED');
  const readOnly=async(method,address,body,bytes)=>{
    check(method==='GET'&&body===undefined,'ISOLATED_PREVIEW_GET_ONLY');
    return request(method,address,undefined,bytes);
  };
  const coordinator=freshReleaseCoordinator(readOnly,bundle,initialJournal);
  const observed=await coordinator.read(),journal=observed.state.journal;
  check(observed.generation===expectedGeneration&&observed.state.phase==='idle'&&!observed.state.claim,
    'RELEASE_JOURNAL_STALE_OR_BUSY');
  validateFreshApproval({...authorization,approval,bundle,journal});
  const evidenceGeneration=hostingDispatchEvidenceGeneration({observed,expectedGeneration,approval,dispatchAuthority});
  await bucketPrivacy(readOnly);
  const readComment=async id=>{
    check(generationPattern.test(id??''),'OWNER_ISSUE_APPROVAL_REQUIRED');
    const comment=await readOwnerComment(id);
    check(comment?.user?.login==='Keikei-p'&&comment.user.id===313776214&&String(comment.id)===id&&
      comment.issue_url==='https://api.github.com/repos/Keikei-p/-/issues/832','OWNER_ISSUE_APPROVAL_REQUIRED');
    return comment;
  };
  const verifiedAuthorization={...authorization,lineageAuthorities:await readRecoveryLineageAuthorities(journal,approval,
    async id=>readHistoricalOwnerHandoff(await readComment(id),id,journal.attemptBindingSha256,readOnly))};
  const {observeIsolatedCheckpoint}=await import('./rr006-isolated-checkpoint.mjs');
  const {loadIsolatedBusinessEvidence}=await import('./rr006-isolated-business-evidence.mjs');
  const checkpoint=await observeIsolatedCheckpoint({bundle,journal,generation:evidenceGeneration,
    records:await inventory(readOnly),authorization:verifiedAuthorization,
    adapters:{fingerprint,hashInventory,matchesApprovedSource,sourceOf,
      runningProof:fn=>runningProof(readOnly,fn),verifyArchive:artifact=>verifyArchive(readOnly,artifact)}});
  await verifyActivationRules(readOnly,approval.rulesCutover,journal.rules);
  const policyComment=await readComment(policyCommentId);
  if(expectedPolicySha256!==undefined)check(hashPattern.test(expectedPolicySha256)&&
    JSON.parse(policyComment.body).sha256===expectedPolicySha256,'ISOLATED_POLICY_APPROVAL_PIN_CHANGED');
  const stageComment=await readComment(stageCommentId);
  let ownerRiskAdoptionComment,ownerRiskAdoptionPin,stage10IndependentReviewPin;
  if(checkpoint.stage===10){
    const adoption=approval?.stage10OwnerRiskAdoption;
    const review=approval?.stage10IndependentReview;
    check(adoption&&Object.keys(adoption).sort().join(',')==='commentBodySha256,commentId,generation,schema,sha256'&&
      adoption.schema==='nico-rr006-stage10-owner-risk-adoption-pin-v1'&&
      generationPattern.test(adoption.commentId??'')&&generationPattern.test(adoption.generation??'')&&
      hashPattern.test(adoption.commentBodySha256??'')&&hashPattern.test(adoption.sha256??''),
      'STAGE10_OWNER_RISK_ADOPTION_PIN_REQUIRED');
    check(review&&Object.keys(review).sort().join(',')==='generation,reviewedRunnerSha,schema,sha256'&&
      review.schema==='nico-rr006-stage10-independent-review-pin-v1'&&
      generationPattern.test(review.generation??'')&&hashPattern.test(review.sha256??'')&&
      /^[a-f0-9]{40}$/.test(review.reviewedRunnerSha??'')&&
      review.reviewedRunnerSha===approval.isolatedBusinessPolicy?.reviewedRunnerSha,
      'STAGE10_MUSE_REVIEW_PIN_REQUIRED');
    ownerRiskAdoptionPin=adoption;
    stage10IndependentReviewPin=review;
    ownerRiskAdoptionComment=await readComment(adoption.commentId);
  }
  const result=await loadIsolatedBusinessEvidence({checkpoint,policyComment,policyCommentId,stageComment,stageCommentId,
    ownerRiskAdoptionComment,ownerRiskAdoptionPin,stage10IndependentReviewPin,
    reviewedRunnerSha:approval.isolatedBusinessPolicy?.reviewedRunnerSha,
    readPinnedPrivate:(object,pin)=>pinnedEvidenceBytes(readOnly,object,pin)});
  const latest=await coordinator.read();
  check(latest.generation===observed.generation&&same(latest.state,observed.state)&&
    same(hashInventory(await inventory(readOnly)),journal.inventory),'ISOLATED_PREVIEW_CHECKPOINT_CHANGED');
  return {state:'ISOLATED_EVIDENCE_REVIEW_CANDIDATE',stage:checkpoint.stage,checkpoint,result,
    ...(dispatchAuthority?{observedGeneration:observed.generation}:{}),
    journalDigest:isolatedJournalDigest(journal),productionMutation:'NOT_TESTED',releaseAuthorized:false,writes:0};
}

// Verify all final sources and flags (including the two additional writers)
// against the shared checkpoint. Called immediately before each Hosting write.
export async function verifyCompatibleFinalInventory({request,bundle,journal,approval,authorization,isolatedFinalBusiness}){
  validateJournal(bundle,journal);
  check(isCompatiblePlan(bundle.plan),'COMPATIBLE_PLAN_REQUIRED');
  validateFreshApproval({...authorization,approval,bundle,journal});
  check(journal.done.length===11&&!journal.pending&&journal.individualWriterExposed===true&&
    !journal.attemptedStages.some(x=>x.direction==='rollback')&&
    journal.rules?.state==='RULES_VERIFIED'&&journal.rules.functionsPlanSha256===bundle.planHash&&
    journal.rules.appliedRuleset===approval.rulesCutover?.appliedRuleset&&
    journal.rules.proofSha256===approval.rulesCutover?.authenticatedPostCutover?.evidenceSha256&&
    approval.finalFunctionsInventorySha256===fingerprint(journal.inventory),
    'COMPATIBLE_FINAL_CHECKPOINT_REQUIRED');
  const records=await inventory(request);
  check(same(hashInventory(records),journal.inventory),'FINAL_FUNCTION_CHECKPOINT_CHANGED');
  const targets=new Map();
  for(const [index,step] of bundle.plan.stages.entries()){
    const previous=targets.get(step.name)??{flags:{}};
    targets.set(step.name,{source:step.forward.source??previous.source,sha256:step.forward.sha256??previous.sha256,
      sourceStage:step.forward.source?index+1:previous.sourceStage,flags:{...previous.flags,...step.forward.flags}});
  }
  for(const [name,expected] of targets){
    const fn=records.get(name);
    check(fn?.state==='ACTIVE'&&(!expected.source||matchesApprovedSource({fn,expected,target:name,
      sourceStage:expected.sourceStage,journal,authorization}))&&
      Object.entries(expected.flags).every(([key,value])=>fn.serviceConfig.environmentVariables?.[key]===value),
      'REQUIRED_LIVE_FUNCTION_FLAGS_OR_SOURCE_UNVERIFIED');
    const latest=journal.done.findLast(row=>row.name===name.split('/').at(-1));
    check(latest?.proof&&same(await runningProof(request,fn),latest.proof),'COMPATIBLE_FINAL_RUNTIME_UNVERIFIED');
  }
  const final=journal.done.at(-1);
  if(isolatedFinalBusiness!==undefined){
    check(checkCompatibleBusiness(isolatedFinalBusiness,{bundle,journal,approval}),'ISOLATED_FINAL_BUSINESS_TICKET_REQUIRED');
  }else checkBusiness(approval.finalBusiness,{planHash:bundle.planHash,stage:11,revision:final.proof.revision,
    checkpointAt:journal.checkpointAt,inventorySha256:approval.finalFunctionsInventorySha256});
  await verifyActivationRules(request,approval.rulesCutover,journal.rules);
  check(same(hashInventory(await inventory(request)),journal.inventory),'FINAL_FUNCTION_CHECKPOINT_CHANGED');
  return {state:'FINAL_FUNCTIONS_VERIFIED',completed:11,writes:0};
}

export async function verifyFinalInventory(token, expected, receipt, approval) {
  check(hashPattern.test(expected), 'FINAL_FUNCTION_CHECKPOINT_REQUIRED');
  const request = functionTransport(token,false);
  const records = await inventory(request);
  check(fingerprint(hashInventory(records)) === expected, 'FINAL_FUNCTION_CHECKPOINT_CHANGED');
  for (const [target,flags] of flagSteps) {
    const fn = records.get(`${prefix}/functions/${target}`);
    check(fn.state === 'ACTIVE' && Object.entries(flags).every(([key,value])=>fn.serviceConfig.environmentVariables?.[key]===value),
      'REQUIRED_LIVE_FUNCTION_FLAGS_UNVERIFIED');
  }
  functionsApproval(approval,approval?.functionsPlanSha256,flagSteps.length);
  const final = records.get(`${prefix}/functions/correctHubPartnerCounts`);
  checkBusiness(receipt,{planHash:approval.functionsPlanSha256,stage:flagSteps.length,revision:final.serviceConfig.revision,
    checkpointAt:final.updateTime,inventorySha256:expected});
  await verifyActivationRules(request,approval.rulesCutover);
}

function json(path) { return JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,'')); }
function writeJson(path, value) { writeFileSync(path,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'}); }
function getApproval(id) {
  check(/^\d+$/.test(id),'OWNER_ISSUE_APPROVAL_REQUIRED');
  const data = execFileSync('gh',['api',`repos/Keikei-p/-/issues/comments/${id}`],{encoding:'utf8',stdio:['ignore','pipe','ignore']});
  const comment = JSON.parse(data);
  check(comment.user?.login === 'Keikei-p' && /^https:\/\/api\.github\.com\/repos\/Keikei-p\/-\/issues\/832$/i.test(comment.issue_url ?? ''),
    'OWNER_ISSUE_APPROVAL_REQUIRED');
  return JSON.parse(comment.body.trim());
}

export function readOwnerFunctionsApproval(comment,id,binding,kind,request){
  return readPinnedOwnerApproval(comment,id,binding,kind,request,false);
}

// Hosting uses its own private object, never the historical Functions archive.
export function readOwnerHostingHandoff(comment,id,binding,request,expected){
  check(expected?.binding===binding&&hashPattern.test(binding??'')&&
    expected.operation==='hosting-apply'&&generationPattern.test(expected.generation??'')&&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(expected.claimId??'')&&
    hashPattern.test(expected.journalSha256??''),'HOSTING_HANDOFF_EXPECTATION_REQUIRED');
  return readPinnedOwnerApproval(comment,id,binding,'handoff',request,false,expected);
}

// Only a checkpointed lineage reader may use an immutable backup. Current
// release/handoff approvals retain their exact-generation-only contract.
export function readHistoricalOwnerHandoff(comment,id,binding,request){
  return readPinnedOwnerApproval(comment,id,binding,'handoff',request,true);
}

async function readPinnedOwnerApproval(comment,id,binding,kind,request,historical,hostingExpected){
  check(comment?.user?.login==='Keikei-p'&&comment.user.id===313776214&&
    String(comment.id)===id&&comment.issue_url==='https://api.github.com/repos/Keikei-p/-/issues/832',
    'OWNER_ISSUE_APPROVAL_REQUIRED');
  const pin=JSON.parse(comment.body.trim());
  if(pin?.schema!=='nico-rr006-private-owner-approval-v1'){
    check(!hostingExpected,'PRIVATE_HOSTING_HANDOFF_PIN_REQUIRED');
    check(pin?.hostingSuccessor===undefined&&pin?.hostingDispatchGrant===undefined,'PRIVATE_HOSTING_SUCCESSOR_PIN_REQUIRED');
    return pin;
  }
  check(['release','handoff'].includes(kind)&&hashPattern.test(binding??'')&&
    Object.keys(pin).sort().join(',')==='binding,generation,kind,schema,sha256'&&
    pin.kind===kind&&pin.binding===binding&&typeof pin.generation==='string'&&
    generationPattern.test(pin.generation)&&hashPattern.test(pin.sha256??''),'PRIVATE_OWNER_APPROVAL_PIN_REQUIRED');
  const object='nico-release-control/rr006-20261210/evidence/'+binding+'/approval-'+(hostingExpected?'hosting-handoff':kind);
  await bucketPrivacy(request);
  let bytes;
  try {
    bytes=await pinnedEvidenceBytes(request,object,pin);
  } catch(error) {
    // A missing old generation is not permission to use the current object.
    // Fail closed on permission, integrity, transport and all other failures.
    if(!historical||kind!=='handoff'||error?.message!=='FUNCTION_API_GET_404')throw error;
    const archived=object+'-history/'+id+'/'+pin.generation+'/'+pin.sha256;
    const meta=await request('GET','https://storage.googleapis.com/storage/v1/b/'+bucket+'/o/'+encodeURIComponent(archived));
    check(meta.bucket===bucket&&meta.name===archived&&generationPattern.test(String(meta.generation??''))&&
      meta.metadata?.originalGeneration===pin.generation&&meta.metadata?.originalSha256===pin.sha256&&
      meta.metadata?.ownerCommentId===id,'HISTORICAL_HANDOFF_ARCHIVE_METADATA_MISMATCH');
    // Pin the backup generation for the actual byte read; the original,
    // authenticated Owner comment still supplies the expected SHA-256.
    bytes=await pinnedEvidenceBytes(request,archived,{generation:String(meta.generation),sha256:pin.sha256});
  }
  const approval=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
  if(hostingExpected){
    check(!historical&&kind==='handoff'&&
      Object.keys(approval??{}).sort().join(',')===
        'attemptBindingSha256,claimId,evidenceSha256,generation,independentReview,journalSha256,operation,previousOperatorStopped,reviewedAt,schema'&&
      approval.schema==='nico-rr006-hosting-handoff-v1'&&approval.operation==='hosting-apply'&&
      approval.independentReview==='PASS','PRIVATE_HOSTING_HANDOFF_SCOPE_MISMATCH');
    validateHandoffApproval(approval,hostingExpected);
    return approval;
  }
  // Private storage is a transport, not a review-mode exemption. Both modes
  // still require the exact Owner comment, generation, hash and downstream validators.
  const review=approval?.releaseReadiness?.freshAttemptReview,stage=approval?.stageRecovery;
  const independentRelease=review?.mode===undefined&&review?.ownerAccepted===true&&
    approval?.approvedForHosting===true&&
    (approval.independentReview===undefined||approval.independentReview==='PASS')&&
    approval.recoveryCompatibility?.schema==='nico-rr006-recovery-compatibility-v1';
  const independentHandoff=stage?.mode===undefined&&approval?.independentReview==='PASS'&&
    approval.operation==='functions-apply'&&approval.previousOperatorStopped===true&&
    stage?.schema==='nico-rr006-stage-recovery-authorization-v1';
  check(kind==='release'?((isOwnerFunctionsApproval(approval)||independentRelease)&&
    review?.attemptBindingSha256===binding):
    (approval?.attemptBindingSha256===binding&&(stage?.mode===ownerFunctionsMode||independentHandoff)),
    'PRIVATE_OWNER_APPROVAL_SCOPE_MISMATCH');
  return approval;
}

async function pinnedEvidenceBytes(request,object,pin){
  const address='https://storage.googleapis.com/storage/v1/b/'+bucket+'/o/'+encodeURIComponent(object)+'?generation='+pin.generation;
  const meta=await request('GET',address);
  check(meta.bucket===bucket&&meta.name===object&&String(meta.generation)===pin.generation&&
    Number.isSafeInteger(Number(meta.size))&&Number(meta.size)>0&&Number(meta.size)<=1024*1024,
    'COMPATIBLE_HOSTING_EVIDENCE_METADATA_MISMATCH');
  const bytes=await request('GET',address+'&alt=media',undefined,true);
  check(Buffer.isBuffer(bytes)&&bytes.length===Number(meta.size)&&sha256(bytes)===pin.sha256,
    'COMPATIBLE_HOSTING_EVIDENCE_HASH_MISMATCH');
  return bytes;
}

// Only the private existing release-control prefix and exact object
// generation/hash from the Owner approval are accepted. Never log contents.
export async function readCompatibleHostingEvidence(request,approval){
  const binding=approval?.releaseReadiness?.freshAttemptReview?.attemptBindingSha256;
  const evidence=approval?.compatibleHostingEvidence;
  const names=approval?.recoveryCompatibility?['bound','review','billing','recoveryDesign']:['bound','review','billing'];
  if(approval?.isolatedRunnerMigration)names.push('isolatedMigrationReview','isolatedAdoption');
  if(approval?.hostingSuccessor!==undefined){
    check(approval.isolatedRunnerMigration,'HOSTING_SUCCESSOR_SCOPE_REQUIRED');
    names.push('hostingSuccessorReview');
  }
  check(hashPattern.test(binding??'')&&Object.keys(evidence??{}).sort().join(',')===[...names].sort().join(','),
    'COMPATIBLE_HOSTING_EVIDENCE_REQUIRED');
  await bucketPrivacy(request);
  const result={};
  for(const name of names){
    const pin=evidence[name];
    check(hashPattern.test(pin?.sha256??'')&&typeof pin.generation==='string'&&generationPattern.test(pin.generation),
      'COMPATIBLE_HOSTING_EVIDENCE_PIN_REQUIRED');
    const object='nico-release-control/rr006-20261210/evidence/'+binding+'/'+name;
    result[name]=await pinnedEvidenceBytes(request,object,pin);
  }
  check(sha256(result.review)===approval.releaseReadiness.freshAttemptReview.reportSha256&&
    sha256(result.billing)===approval.costJpy.billingEvidenceSha256,'COMPATIBLE_HOSTING_EVIDENCE_HASH_MISMATCH');
  const {bundle,journal:initialJournal}=JSON.parse(result.bound.toString('utf8').replace(/^\uFEFF/,''));
  validateJournal(bundle,initialJournal);
  check(isCompatiblePlan(bundle.plan)&&initialJournal.attemptBindingSha256===binding&&initialJournal.done.length===0&&
    !initialJournal.rules&&!initialJournal.pending&&same(initialJournal.inventory,bundle.plan.before),
    'COMPATIBLE_HOSTING_BINDING_MISMATCH');
  if(approval?.hostingSuccessor!==undefined)
    validateHostingSuccessorReview({approval,reviewBytes:result.hostingSuccessorReview});
  return {bundle,initialJournal,reportBytes:result.review,billingBytes:result.billing,recoveryDesignBytes:result.recoveryDesign,
    ...(approval?.isolatedRunnerMigration?{isolatedMigrationReviewBytes:result.isolatedMigrationReview,isolatedAdoptionBytes:result.isolatedAdoption}:{}),
    ...(approval?.hostingSuccessor!==undefined?{hostingSuccessorReviewBytes:result.hostingSuccessorReview}:{})};
}

function readEvidenceFile(path){
  const info=statSync(path);
  check(info.isFile()&&info.size>0&&info.size<=1024*1024,'FRESH_EVIDENCE_FILE_REQUIRED');
  return readFileSync(path);
}

function approvedCompatibleCheckout(approval,operation,hostingSuccessorReviewBytes){
  const root=resolve(fileURLToPath(new URL('../../',import.meta.url)));
  const git=(...args)=>execFileSync('git',['-c','safe.directory='+root,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  const gh=endpoint=>JSON.parse(execFileSync('gh',['api',endpoint],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
  if(approval.hostingSuccessor!==undefined){
    check(['hosting-handoff','hosting-verify-rollback','hosting-dispatch'].includes(operation),'HOSTING_SUCCESSOR_SCOPE_REQUIRED');
    return validateIsolatedMigrationCheckout({root,approval,git,gh,hosting:true,localHandoff:true,hostingSuccessorReviewBytes});
  }
  if(approval.isolatedRunnerMigration)return validateIsolatedMigrationCheckout({root,approval,git,gh});
  if(approval.recoveryCompatibility)return validateRecoveryCheckout({root,policy:approval.recoveryCompatibility,releaseApproval:approval,git,gh});
  const head=git('rev-parse','HEAD');
  check(resolve(git('rev-parse','--show-toplevel'))===resolve(fileURLToPath(new URL('../../',import.meta.url)))&&
    git('status','--porcelain','--untracked-files=no')===''&&git('branch','--show-current')==='main'&&
    head===git('rev-parse','origin/main')&&approval.rulesCutover?.reviewedMainSha===head&&
    ['https://github.com/Keikei-p/-.git','https://github.com/Keikei-p/-','git@github.com:Keikei-p/-.git'].includes(git('remote','get-url','origin')),
    'REVIEWED_CLEAN_MAIN_REQUIRED');
  check(gh('repos/Keikei-p/-/git/ref/heads/main').object?.sha===head,'REVIEWED_MAIN_MOVED');
  const pr=gh('repos/Keikei-p/-/pulls/849');
  check(pr.merged===true&&pr.merge_commit_sha===head&&
    git('rev-parse','HEAD^{tree}')===gh('repos/Keikei-p/-/git/commits/'+pr.head.sha).tree?.sha,
    'COMPATIBLE_REVIEWED_TREE_REQUIRED');
  const reviews=gh('repos/Keikei-p/-/pulls/849/reviews?per_page=100');
  check(Array.isArray(reviews)&&reviews.length<100,'INDEPENDENT_REVIEW_INCOMPLETE');
  const latest=new Map();
  for(const row of reviews)if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(row.state))latest.set(row.user?.login,row);
  check(![...latest.values()].some(row=>row.state==='CHANGES_REQUESTED'&&row.commit_id===pr.head.sha),
    'INDEPENDENT_REVIEW_CHANGES_REQUESTED');
  return pr;
}
function operatorToken(){
  const command=process.platform==='win32'?'gcloud.cmd':'gcloud';
  const token=execFileSync(command,['auth','application-default','print-access-token','--quiet'],
    {encoding:'utf8',stdio:['ignore','pipe','ignore'],shell:process.platform==='win32'}).trim();
  check(token.length>30&&!/\s/.test(token),'OPERATOR_ADC_REQUIRED');
  return token;
}

// A single CLI for the existing coordinator, not a new release system.
// All production operations retain the approved main/Owner/audit gates.
// The Hosting workflow remains the sole Hosting release entrypoint.
export async function runCompatibleOperation({coordinator,bundle,initialJournal,operation,approval,authorization,
  expectedGeneration,manual,previousBusiness,request,rulesRequest,hostingBundle,isolatedStageCommentId,readOwnerComment}){
  validateJournal(bundle,initialJournal);
  check(isCompatiblePlan(bundle.plan),'COMPATIBLE_PLAN_REQUIRED');
  const isRules=operation.startsWith('rules-');
  check(!isOwnerFunctionsApproval(approval)||['functions-apply','functions-rollback'].includes(operation),
    'OWNER_FUNCTIONS_ONLY_OPERATION_REQUIRED');
  check(['initialize','rules-apply','rules-verify','rules-rollback','functions-apply','functions-rollback'].includes(operation),
    'COMPATIBLE_OPERATION_UNAVAILABLE');
  validateFreshApproval({...authorization,approval,bundle,journal:initialJournal});
  if(operation==='initialize'){
    check(manual==='CONFIRM_NICO_COMPATIBLE_INITIALIZE '+initialJournal.attemptBindingSha256,
      'COMPATIBLE_INITIALIZE_CONFIRMATION_REQUIRED');
    const {inspectFreshAttemptBaseline}=await import('./nico-release-003-rules.mjs');
    await inspectFreshAttemptBaseline({request:rulesRequest,bundle,journal:initialJournal,hostingBundle});
    const predecessor=bundle.predecessor;
    const current=await prepareCompatibleFunctionsPlan(request,predecessor.bundle,predecessor.journal,compatibleSourcePins);
    check(current.planHash===bundle.planHash,'COMPATIBLE_PLAN_CHANGED');
    const result=await coordinator.initialize();
    return {state:'JOURNAL_INITIALIZED',generation:result.generation,productionDocumentWrites:0};
  }
  const observed=await coordinator.read(),journal=observed.state.journal;
  check(observed.generation===expectedGeneration&&observed.state.phase==='idle','RELEASE_JOURNAL_STALE_OR_BUSY');
  validateFreshApproval({...authorization,approval,bundle,journal});
  if(isRules){
    const {applyRules,finalizeRules,rollbackRules}=await import('./nico-release-003-rules.mjs');
    check(manual==='CONFIRM_NICO_RULES_'+operation.slice(6).toUpperCase()+' '+rulesPlanHash,
      'MANUAL_RULES_CONFIRMATION_REQUIRED');
    if(operation==='rules-apply'){
      check(!journal.rules,'RULES_ALREADY_STARTED_RECONCILE_REQUIRED');
      await checkRulesWindow({request:rulesRequest,bundle,journal,approval,authorization});
    }else if(operation==='rules-verify'){
      check(journal.rules?.state==='AUTHENTICATED_PROOF_PENDING','RULES_PENDING_PROOF_REQUIRED');
      await verifyActivationRules(rulesRequest,approval.rulesCutover,journal.rules);
    }else{
      check(!journal.individualWriterExposed&&journal.done.length===0&&
        approval.rulesCutover?.approvedForRulesRollback===true&&
        same(journal.inventory,bundle.plan.before),'RULES_ROLLBACK_DEPENDENCY_REVIEW_REQUIRED');
    }
    return coordinator.run(operation,expectedGeneration,({journal,scope})=>
      ({'rules-apply':applyRules,'rules-verify':finalizeRules,'rules-rollback':rollbackRules}[operation])(
        {request:rulesRequest,bundle,journal,approval,authorization,manual,scope}));
  }
  const direction=operation.slice('functions-'.length),forward=direction==='apply';
  const index=journal.done.length-Number(!forward),step=bundle.plan.stages[index];
  check(step&&manual==='CONFIRM_NICO_'+(forward?'FUNCTION_STAGE':'FUNCTION_ROLLBACK')+' '+(index+1)+' '+step.name.split('/').at(-1)+' '+bundle.planHash,
    'EXACT_FUNCTION_MANUAL_CONFIRMATION_REQUIRED');
  check(!journal.pending&&!journal.attemptedStages.some(x=>x.direction===direction&&x.stage===index+1),'COMPATIBLE_STAGE_ALREADY_ATTEMPTED');
  if(forward){
    check(journal.rules?.state==='RULES_VERIFIED','RULES_OPERATOR_VERIFIED_CHECKPOINT_REQUIRED');
    if(isolatedStageCommentId!==undefined){
      check(previousBusiness===undefined&&[8,9,10].includes(index),'ISOLATED_FORWARD_STAGE_ONLY');
      previousBusiness=await prepareIsolatedBusinessTicket({request,bundle,initialJournal,approval,authorization,
        expectedGeneration,stageCommentId:isolatedStageCommentId,readOwnerComment});
    }
    if(index>0)checkCompatibleBusiness(previousBusiness,{bundle,journal,approval,generation:expectedGeneration});
  }else{
    check(isolatedStageCommentId===undefined,'ISOLATED_FORWARD_STAGE_ONLY');
    check(compatibleRecoveryStages(bundle.plan.stages,journal)[0]?.name===step.name&&
      (!journal.individualWriterExposed||index>=9),'RR006_COMPATIBLE_WORKSPACE_RECOVERY_REQUIRED');
  }
  return coordinator.run(operation,expectedGeneration,({journal,scope})=>
    executeStep({request,bundle,journal,scope,direction,approval,authorization,previousBusiness,manual}));
}

async function compatibleCli(args){
  const [operation,...rest]=args;
  if(operation==='bind'){
    const [predecessorFile,predecessorJournalFile,preparedFile,out]=rest;
    check(rest.length===4&&rest.every(Boolean)&&!existsSync(out),'COMPATIBLE_BIND_OUTPUT_REQUIRED');
    const result=bindCompatibleAttempt(json(predecessorFile),json(predecessorJournalFile),json(preparedFile),
      {nonce:randomUUID(),createdAt:new Date().toISOString()});
    writeJson(out,result);
    console.log('COMPATIBLE_BINDING_SHA256='+result.journal.attemptBindingSha256+' WRITES=0 RELEASE_AUTHORIZED=NO');
    return;
  }
  const [boundFile,approvalId,reviewFile,billingFile,generation,extra]=rest;
  check(boundFile&&existsSync(boundFile),'COMPATIBLE_BOUND_FILE_REQUIRED');
  const {bundle,journal:initialJournal}=json(boundFile);
  validateJournal(bundle,initialJournal);
  check(isCompatiblePlan(bundle.plan),'COMPATIBLE_PLAN_REQUIRED');
  if(operation==='status'){
    check(rest.length===1,'COMPATIBLE_STATUS_ARGUMENTS');
    const coordinator=freshReleaseCoordinator(functionTransport(operatorToken()),bundle,initialJournal);
    const {generation,state}=await coordinator.read();
    console.log(JSON.stringify({generation,phase:state.phase,operation:state.claim?.operation??null,claimId:state.claim?.id??null,
      completed:state.journal.done.length,total:11,rules:state.journal.rules?.state??'NOT_STARTED',
      rulesPreservationSha256:state.journal.rules?.preservation?fingerprint(state.journal.rules.preservation):undefined,
      hosting:state.journal.hosting??null,pending:state.journal.pending?.name??null,
      attemptBindingSha256:state.binding,journalSha256:fingerprint(state.journal),
      ...(state.hostingDispatch?{hostingDispatch:{status:state.hostingDispatch.status,grantId:state.hostingDispatch.grantId,
        baseGeneration:state.hostingDispatch.baseGeneration,claimId:state.hostingDispatch.claimId}}:{}),writes:0}));
    return;
  }
  check(['initialize','rules-apply','rules-verify','rules-rollback','functions-apply','functions-rollback','functions-handoff','rules-handoff','hosting-handoff','hosting-verify-rollback','hosting-dispatch'].includes(operation)&&
    rest.length>=5&&rest.length<=6&&rest.slice(0,5).every(Boolean),'COMPATIBLE_OPERATION_ARGUMENTS');
  const token=operatorToken();
  const readOnly=functionTransport(token,false);
  const readOwner=(id,kind,historical=false,hostingExpected)=>{
    check(/^[1-9]\d*$/.test(id??''),'OWNER_ISSUE_APPROVAL_REQUIRED');
    const comment=JSON.parse(execFileSync('gh',['api','repos/Keikei-p/-/issues/comments/'+id],
      {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']}));
    if(hostingExpected){
      check(kind==='handoff'&&!historical,'PRIVATE_HOSTING_HANDOFF_SCOPE_MISMATCH');
      return readOwnerHostingHandoff(comment,id,initialJournal.attemptBindingSha256,readOnly,hostingExpected);
    }
    return historical?readHistoricalOwnerHandoff(comment,id,initialJournal.attemptBindingSha256,readOnly):
      readOwnerFunctionsApproval(comment,id,initialJournal.attemptBindingSha256,kind,readOnly);
  };
  const approval=await readOwner(approvalId,'release');
  check(!isOwnerFunctionsApproval(approval)||['functions-apply','functions-rollback'].includes(operation),
    'OWNER_FUNCTIONS_ONLY_OPERATION_REQUIRED');
  bindOwnerBudget(approval,initialJournal,endpoint=>JSON.parse(execFileSync('gh',['api',endpoint],
    {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']})));
  const request=functionTransport(token,['functions-apply','functions-rollback'].includes(operation));
  const authorization={reportBytes:readEvidenceFile(reviewFile),billingBytes:readEvidenceFile(billingFile)};
  if(approval.recoveryCompatibility){
    const pinned=await readCompatibleHostingEvidence(functionTransport(token,false),approval);
    check(pinned.bundle.planHash===bundle.planHash&&same(pinned.initialJournal,initialJournal)&&
      pinned.reportBytes.equals(authorization.reportBytes)&&pinned.billingBytes.equals(authorization.billingBytes),
      'RECOVERY_APPROVAL_EVIDENCE_CHANGED');
    authorization.recoveryDesignBytes=pinned.recoveryDesignBytes;
    if(approval.isolatedRunnerMigration){
      authorization.isolatedMigrationReviewBytes=pinned.isolatedMigrationReviewBytes;
      authorization.isolatedAdoptionBytes=pinned.isolatedAdoptionBytes;
    }
    if(approval.hostingSuccessor!==undefined)authorization.hostingSuccessorReviewBytes=pinned.hostingSuccessorReviewBytes;
  }
  authorization.reviewedPr=approvedCompatibleCheckout(approval,operation,authorization.hostingSuccessorReviewBytes);
  validateFreshApproval({...authorization,approval,bundle,journal:initialJournal});
  const coordinator=freshReleaseCoordinator(functionTransport(token,false,true),bundle,initialJournal);
  authorization.lineageAuthorities=await readRecoveryLineageAuthorities((await coordinator.read()).state.journal,approval,
    id=>readOwner(id,'handoff',true));
  const manual=process.env.NICO_COMPATIBLE_CONFIRMATION;
  if(operation==='hosting-dispatch'){
    check(rest.length===5&&generationPattern.test(generation)&&approval.hostingSuccessor,
      'HOSTING_DISPATCH_ARGUMENTS');
    const {checkApproval}=await import('../hosting/nico-release-003.mjs');
    checkApproval(approval,initialJournal.attemptBinding.hostingPlanSha256);
    const pre=await coordinator.read();
    check(pre.generation===generation&&pre.state.phase==='idle'&&!pre.state.hostingDispatch&&
      dispatchJournalReady(pre.state.journal),'HOSTING_DISPATCH_NOT_AVAILABLE');
    const proposed=dispatchReservationFor({approval,journal:pre.state.journal,generation,approvalId});
    check(manual===`CONFIRM_NICO_RR006_HOSTING_DISPATCH ${proposed.binding} ${generation} ${proposed.grantId}`,
      'HOSTING_DISPATCH_CONFIRMATION_REQUIRED');
    const actor=JSON.parse(execFileSync('gh',['api','user'],{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']}));
    check(actor.login==='Keikei-p'&&actor.id===313776214,'HOSTING_DISPATCH_OWNER_REQUIRED');
    // Prove final business evidence at the actual idle generation before
    // spending the one-use grant. The workflow repeats only its existing live
    // safety checks and uses the same immutable evidence after the control CAS.
    let isolatedFinalBusiness;
    const final=approval.finalBusiness;
    if(final?.mode==='isolated-plus-live-readonly-v1'){
      check(Object.keys(final).sort().join(',')==='mode,stageCommentId','ISOLATED_FINAL_BUSINESS_PIN_REQUIRED');
      isolatedFinalBusiness=await prepareIsolatedBusinessTicket({request:readOnly,bundle,initialJournal,approval,authorization,
        expectedGeneration:generation,stageCommentId:final.stageCommentId,
        readOwnerComment:id=>JSON.parse(execFileSync('gh',['api','repos/Keikei-p/-/issues/comments/'+id],
          {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']}))});
    }
    await verifyCompatibleFinalInventory({request:readOnly,bundle,journal:pre.state.journal,approval,authorization,isolatedFinalBusiness});
    const readMain=()=>JSON.parse(execFileSync('gh',['api','repos/Keikei-p/-/git/ref/heads/main'],
      {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']})).object?.sha;
    const result=await dispatchHostingOnce({coordinator,generation,approval,approvalId,manual,readMain,
      send:inputs=>execFileSync('gh',['workflow','run','nico-shared-hosting-release-003.yml','--repo','Keikei-p/-','--ref','main',
        ...Object.entries(inputs).flatMap(([key,value])=>['-f',key+'='+value])],
        {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']})});
    console.log(JSON.stringify(result));return;
  }
  if(operation==='hosting-verify-rollback'){
    check(rest.length===5&&generationPattern.test(generation),'HOSTING_RECOVERY_CONFIRMATION_REQUIRED');
    const {hostingTransport,publicGet}=await import('../hosting/nico-release-003.mjs');
    const result=await coordinator.verifyHostingRollback({generation,manual,approval,authorization,
      hostingRequest:hostingTransport(()=>token,false),publicGet});
    console.log(JSON.stringify(result));return;
  }
  if(['functions-handoff','rules-handoff','hosting-handoff'].includes(operation)){
    check(extra&&generationPattern.test(generation),'RELEASE_HANDOFF_CONFIRMATION_REQUIRED');
    const {state}=await coordinator.read();
    const allowed=operation==='rules-handoff'?['rules-apply','rules-rollback','rules-verify']:
      operation==='hosting-handoff'?['hosting-apply','hosting-rollback']:['functions-apply','functions-rollback'];
    check(allowed.includes(state.claim?.operation),'RELEASE_HANDOFF_RECONCILER_UNAVAILABLE');
    const {rulesTransport}=await import('./nico-release-003-rules.mjs');
    const {hostingTransport,reconcileInterruptedHosting}=await import('../hosting/nico-release-003.mjs');
    const hostingRequest=hostingTransport(()=>token,false);
    // Only the pre-intent failed release is admitted by this new private path.
    // Existing coordinator still re-reads, checks live inventory twice and CASes.
    let hostingExpected;
    if(operation==='hosting-handoff'&&state.claim.operation==='hosting-apply'&&state.claim.checkpointCount===0){
      const j=state.journal;
      const journalSha256=fingerprint(j);
      check(state.claim.initialJournalSha256===journalSha256&&j.done.length===11&&
        j.rules?.state==='RULES_VERIFIED'&&!j.pending&&!j.hosting,'PRIVATE_HOSTING_HANDOFF_UNTOUCHED_REQUIRED');
      hostingExpected={binding:initialJournal.attemptBindingSha256,generation,claimId:state.claim.id,
        operation:'hosting-apply',journalSha256};
    }
    const result=await coordinator.handoff({generation,claimId:state.claim.id,manual,
      ...(operation==='hosting-handoff'?{reconcile:({operation,journal})=>
        reconcileInterruptedHosting({request:hostingRequest,operation,journal})}:{}),
      hostingRequest,rulesRequest:rulesTransport(token,false),readVerifiedApproval:()=>readOwner(extra,'handoff',false,hostingExpected)});
    console.log(JSON.stringify({state:'HANDOFF_RECONCILED',generation:result.generation,completed:result.state.journal.done.length}));
    return;
  }
  const {rulesTransport}=await import('./nico-release-003-rules.mjs');
  const rulesRequest=rulesTransport(token,['rules-apply','rules-rollback'].includes(operation));
  const isolated=operation==='functions-apply'&&typeof extra==='string'&&extra.startsWith('isolated:');
  const result=await runCompatibleOperation({coordinator,bundle,initialJournal,operation,approval,authorization,
    expectedGeneration:generation,manual,request,rulesRequest,
    hostingBundle:operation==='initialize'?json(extra):undefined,
    previousBusiness:operation==='functions-apply'&&extra&&!isolated?getApproval(extra):undefined,
    ...(isolated?{isolatedStageCommentId:extra.slice('isolated:'.length),
      readOwnerComment:id=>JSON.parse(execFileSync('gh',['api','repos/Keikei-p/-/issues/comments/'+id],
        {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']}))}:{})});
  console.log(JSON.stringify(result));
  if(['RULES_PRESERVATION_FAILED','RULES_NOT_SWITCHED'].includes(result.state))process.exitCode=1;
}

async function main() {
  const [mode,arg,planFile,journalFile,previousBusinessId] = process.argv.slice(2);
  if(mode==='compatible'){await compatibleCli(process.argv.slice(3));return;}
  if(mode==='prepare-compatible-functions'){
    // arg=predecessor plan, planFile=predecessor journal,
    // journalFile=two verified GCS source pins, previousBusinessId=new local output.
    check(process.argv.length===7&&arg&&planFile&&journalFile&&previousBusinessId&&
      !existsSync(previousBusinessId),'COMPATIBLE_PLAN_OUTPUT_REQUIRED');
    const command=process.platform==='win32'?'gcloud.cmd':'gcloud';
    const token=execFileSync(command,['auth','application-default','print-access-token','--quiet'],
      {encoding:'utf8',stdio:['ignore','pipe','ignore'],shell:process.platform==='win32'}).trim();
    check(token.length>30&&!/\s/.test(token),'OPERATOR_ADC_REQUIRED');
    const result=await prepareCompatibleFunctionsPlan(functionTransport(token,false),json(arg),json(planFile),json(journalFile));
    writeJson(previousBusinessId,result);
    console.log('COMPATIBLE_FUNCTIONS_PLAN_SHA256='+result.planHash+' WRITES=0 RELEASE_AUTHORIZED=NO');
    return;
  }
  if(mode==='review-compatible-successor'){
    // arg=old Functions plan, planFile=old journal, journalFile=extracted source archive dir,
    // previousBusinessId=new output file. No ADC or remote requests in this mode.
    check(process.argv.length===7&&arg&&planFile&&journalFile&&previousBusinessId&&
      !existsSync(previousBusinessId),'COMPATIBLE_REVIEW_OUTPUT_REQUIRED');
    const result=reviewCompatibleSuccessor(json(arg),json(planFile),json(resolve(journalFile,'manifest.json')),
      name=>readFileSync(resolve(journalFile,name+'.zip')));
    writeJson(previousBusinessId,result);
    console.log('COMPATIBLE_REVIEW_SHA256='+result.reviewHash+' WRITES=0 READY_FOR_OWNER_APPROVAL=NO');
    return;
  }
  check(['plan','apply','rollback','reconcile','rules-window','bind-attempt'].includes(mode), 'UNKNOWN_FUNCTION_MODE');
  if(mode==='bind-attempt') {
    // arg=attempt, planFile=existing plan, journalFile=existing fresh journal,
    // previousBusinessId=new output path. Never overwrite the existing journal.
    check(process.argv.length===7 && planFile && journalFile && previousBusinessId &&
      !existsSync(previousBusinessId) && !existsSync(journalFile+'.lock'),'FRESH_ATTEMPT_LOCAL_FILES_REQUIRED');
    const bound=bindFreshAttempt(json(planFile),json(journalFile),{attempt:arg,nonce:randomUUID(),createdAt:new Date().toISOString()});
    writeJson(previousBusinessId,bound);
    console.log('ATTEMPT_BINDING_SHA256='+bound.attemptBindingSha256+' WRITES=0 READY_FOR_OWNER_RELEASE=NO');
    return;
  }
  const command = process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud';
  const token = execFileSync(command,['auth','application-default','print-access-token','--quiet'],
    {encoding:'utf8',stdio:['ignore','pipe','ignore'],shell:process.platform==='win32'}).trim();
  check(token.length>30 && !/\s/.test(token),'OPERATOR_ADC_REQUIRED');
  const request = functionTransport(token,['apply','rollback'].includes(mode));
  if (mode === 'plan') {
    check(planFile && journalFile && !existsSync(planFile) && !existsSync(journalFile),'PLAN_OR_JOURNAL_ALREADY_EXISTS');
    const result = await createPlan(request,json(arg));
    writeJson(planFile,result);
    writeJson(journalFile,{planHash:result.planHash,done:[],inventory:result.plan.before});
    console.log(`FUNCTION_PLAN_SHA256=${result.planHash} WRITES=0`);
    return;
  }
  check(planFile && journalFile,'PLAN_AND_JOURNAL_REQUIRED');
  if (mode==='rules-window') {
    console.log(JSON.stringify(await checkRulesWindow({request,bundle:json(planFile),journal:json(journalFile),approval:getApproval(arg)})));
    return;
  }
  const file = `${journalFile}.lock`;
  const fd = openSync(file,'wx',0o600);
  try {
    writeFileSync(fd,JSON.stringify({pid:process.pid,createdAt:new Date().toISOString()}));
    const save = value => {
      const tmp = `${journalFile}.${process.pid}.tmp`;
      writeJson(tmp,value);
      renameSync(tmp,journalFile);
    };
    const options = {request,bundle:json(planFile),journal:json(journalFile),save};
    const result = mode==='reconcile' ? await reconcileStep(options) : await executeStep({...options,direction:mode,
      manual:process.env.NICO_FUNCTION_CONFIRMATION,approval:mode==='apply'?getApproval(arg):undefined,
      previousBusiness:mode==='apply'&&previousBusinessId ? getApproval(previousBusinessId) : undefined,log:console.log});
    console.log(JSON.stringify(result));
    if (result.state === 'UNKNOWN') process.exitCode = 2;
  } finally {closeSync(fd);unlinkSync(file);}
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error=>{
    console.error(`STOP ${/^[A-Z0-9_ /.-]+$/.test(error.message)?error.message:'FUNCTION_OPERATION_UNVERIFIED'}; inspect journal and cloud state before retry`);
    process.exitCode=1;
  });
}
