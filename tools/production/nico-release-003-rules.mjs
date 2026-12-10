/**
 * Manual Rules-only release. Reuses the reviewed #834 gate and exact #831
 * candidate. No Firestore document writes. Do not run without approved
 * compatibility, real-account evidence, original-data proof and cost proof.
 * A switch is pending authenticated verification, never automatically PASS.
 */
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,renameSync,existsSync,openSync,closeSync,unlinkSync,statSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkRulesWindow,freshReleaseCoordinator,freshReleaseJournalReadUrl,freshReleaseSave,inspectFreshFunctionsBaseline,validateFreshApproval,verifyActivationRules,liveRuleset,legacyRulesBlob,candidateRulesBlob,rulesPlanHash,naturalRulesWindow,lock} from './nico-release-003-functions.mjs';
import {readCandidate,fingerprint,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {collect,compareBusinessWindow,fingerprint as snapshotHash,validateSafeCall} from '../readonly-backup/backup.mjs';
import {summarizeBackups} from './inspect-firestore-backups-readonly.mjs';

const project=lock.project;
const root='https://firebaserules.googleapis.com/v1/';
const releaseName='projects/'+project+'/releases/cloud.firestore';
const releaseUrl=root+releaseName;
const backupUrl='https://firestore.googleapis.com/v1/projects/'+project+'/locations/-/backups';
const rulesetUrl=root+'projects/'+project+'/rulesets';
const validRuleset=x=>typeof x==='string'&&/^projects\/sales-management-cc116\/rulesets\/[A-Za-z0-9_-]{1,200}$/.test(x);
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const gitBlob=x=>createHash('sha1').update('blob '+Buffer.byteLength(x)+'\0').update(x).digest('hex');
const confirmation=(mode,plan)=>'CONFIRM_NICO_RULES_'+mode.toUpperCase()+' '+plan;
const hashPlan=()=>createHash('sha256').update(JSON.stringify({project,releaseName,baselineRuleset:liveRuleset,baselineBlob:legacyRulesBlob,candidateBlob:candidateRulesBlob})).digest('hex');
function exactCandidate(){
 const source=readCandidate('firestore.rules').toString('utf8');
 check(gitBlob(source)===candidateRulesBlob&&hashPlan()===rulesPlanHash,'RULES_CANDIDATE_OR_PLAN_MISMATCH');
 return source;
}
async function readSource(request,name,blob){
 check(validRuleset(name),'RULESET_NAME_UNVERIFIED');
 const result=await request('GET',root+name);
 const file=result?.source?.files?.[0];
 check(result?.name===name&&result.source?.files?.length===1&&file?.name==='firestore.rules'&&
  typeof file.content==='string'&&gitBlob(file.content)===blob,'RULESET_SOURCE_UNVERIFIED');
}
async function readActive(request){
 const state=await request('GET',releaseUrl);
 check(state?.name===releaseName&&validRuleset(state.rulesetName)&&Number.isFinite(Date.parse(state.updateTime)),'RULES_RELEASE_UNVERIFIED');
 return state;
}
async function expectActive(request,name,blob){
 const a=await readActive(request);
 check(a.rulesetName===name,'RULES_RELEASE_CHANGED');
 await readSource(request,name,blob);
 const b=await readActive(request);
 check(a.rulesetName===b.rulesetName&&a.updateTime===b.updateTime,'RULES_RELEASE_CHANGED_DURING_CHECK');
 return b;
}
function checkReceipt(approval,bundle){
 const proof=approval?.rulesCutover;
 const receipt=proof?.originals;
 const approvedWindow=proof?.preservationMode===naturalRulesWindow||
  proof?.preservationMode===undefined&&receipt?.exclusiveBusinessWriteWindow===true;
 check(approval?.functionsPlanSha256===bundle?.planHash&&receipt?.mode==='authenticated-readonly'&&
  hex(receipt.restoreEvidenceSha256)&&receipt.isolatedFieldsAndIdsRestored===true&&
  approvedWindow&&receipt.maxDocuments>0&&Number.isSafeInteger(receipt.maxDocuments)&&receipt.maxDocuments<=10000&&
  Number.isFinite(Date.parse(receipt.reviewedAt))&&Date.parse(receipt.reviewedAt)<=Date.now()&&Date.now()-Date.parse(receipt.reviewedAt)<=24*3600000,
  'RULES_ORIGINAL_DATA_RESTORE_REVIEW_REQUIRED');
 return receipt;
}
async function hostingBaseline(request){
 const data=await request('GET','https://firebasehosting.googleapis.com/v1beta1/sites/'+lock.site+'/releases?pageSize=1');
 check(data.releases?.length===1&&data.releases[0]?.version?.name==='sites/nico-factory/versions/5bcb1cbd823f82c3'&&
  /^sites\/nico-factory\/releases\/\d+$/.test(data.releases[0].name),'RULES_HOSTING_BASELINE_CHANGED');
 return data.releases[0].name;
}
async function backupReady(request){
 const b=summarizeBackups(await request('GET',backupUrl));
 check(b.recentReadyWithin48hAndExpiryBuffer>0,'FRESH_READY_BACKUP_REQUIRED');
 return b;
}

export async function inspectFreshAttemptBaseline({request,bundle,journal,hostingBundle}){
 const hostingPlanSha256=journal.attemptBinding?.hostingPlanSha256;
 const hostingRelease=hostingBundle?.plan?.live?.name;
 check(hex(hostingPlanSha256)&&hostingBundle?.planHash===hostingPlanSha256&&
  fingerprint(hostingBundle.plan)===hostingPlanSha256&&hostingBundle.plan.candidate===lock.candidate&&
  hostingBundle.plan.live.version==='sites/nico-factory/versions/5bcb1cbd823f82c3'&&
  /^sites\/nico-factory\/releases\/\d+$/.test(hostingRelease??''),'FIXED_HOSTING_EVIDENCE_REQUIRED');
 const before=await inspectFreshFunctionsBaseline({request,bundle,journal});
 const rules=await expectActive(request,liveRuleset,legacyRulesBlob);
 check(await hostingBaseline(request)===hostingRelease,'RULES_HOSTING_BASELINE_CHANGED');
 const backup=await backupReady(request);
 const after=await inspectFreshFunctionsBaseline({request,bundle,journal});
 check(before.liveInventorySha256===after.liveInventorySha256,'FUNCTION_BASELINE_CHANGED_DURING_CHECK');
 check(await hostingBaseline(request)===hostingRelease,'RULES_HOSTING_BASELINE_CHANGED');
 const finalRules=await readActive(request);
 check(finalRules.rulesetName===rules.rulesetName&&finalRules.updateTime===rules.updateTime,
  'RULES_RELEASE_CHANGED_DURING_CHECK');
 return {
  state:'BASELINE_VERIFIED_READ_ONLY',
  attemptBindingSha256:journal.attemptBindingSha256,
  rulesPlanHash, functionsPlanSha256:bundle.planHash, hostingPlanSha256,
  rulesReleaseUpdateTime:rules.updateTime,
  hostingRelease, ...after,
  recentReadyBackups:backup.recentReadyWithin48hAndExpiryBuffer,
  observedAt:new Date().toISOString(),releaseAuthorized:false,writes:0
 };
}
async function originalFingerprint(request,receipt,readTime){
 // Never return document bodies or identifiers to logs or GitHub.
 return snapshotHash(await collect(request,{maxDocuments:receipt.maxDocuments,readTime}));
}
function bracketsRulesPatch(before,applied,after){
 const start=Date.parse(before),switched=Date.parse(applied),end=Date.parse(after);
 return start<switched&&switched<end&&end-start<=60_000;
}
function recordCheck(record,bundle){
 check(record?.rulesPlanHash===rulesPlanHash&&record?.functionsPlanSha256===bundle.planHash&&
  record.baselineRuleset===liveRuleset&&validRuleset(record.appliedRuleset)&&record.appliedRuleset!==liveRuleset&&
  (record.preservationMode===naturalRulesWindow||
   record.preservationMode===undefined&&hex(record.originalsSha256))&&
  Number.isSafeInteger(record.maxDocuments)&&record.maxDocuments>0&&record.maxDocuments<=10000,
  'RULES_JOURNAL_UNVERIFIED');
}
function exactManual(mode,manual){check(manual===confirmation(mode,rulesPlanHash),'MANUAL_RULES_CONFIRMATION_REQUIRED');}
async function point(request,name){
 return request('PATCH',releaseUrl,{release:{name:releaseName,rulesetName:name},updateMask:'rulesetName'});
}

/** Injected transport; CI uses mocks only. CLI additionally checks reviewed main. */
export async function applyRules({request,bundle,journal,approval,authorization,manual,save,scope,preSwitch=checkRulesWindow,scan=originalFingerprint,now=Date.now}){
 exactManual('apply',manual);
 if(journal.attemptBinding||approval?.releaseReadiness?.attempt==='rr006-20261210')
  save=freshReleaseSave('rules-apply',journal,scope);
 const candidate=exactCandidate();
 check(typeof save==='function'&&!journal.rules,'RULES_ALREADY_STARTED_RECONCILE_REQUIRED');
 const receipt=checkReceipt(approval,bundle);
 await preSwitch({request,bundle,journal,approval,authorization});
 const hosting=await hostingBaseline(request);
 await backupReady(request);
 const before=await expectActive(request,liveRuleset,legacyRulesBlob);
 const natural=approval.rulesCutover.preservationMode===naturalRulesWindow;
 const originalsSha256=natural?undefined:await scan(request,receipt);
 check(natural||hex(originalsSha256),'ORIGINALS_FINGERPRINT_REQUIRED');
 // Persist the intent before creating a ruleset. A lost POST response never
 // authorizes a retry; reconcile an unknown creation manually.
 const record={state:'CREATING',rulesPlanHash,functionsPlanSha256:bundle.planHash,
  baselineRuleset:liveRuleset,baselineUpdateTime:before.updateTime,maxDocuments:receipt.maxDocuments,
  ...(natural?{preservationMode:naturalRulesWindow}:{originalsSha256})};
 journal.rules=record;await save(journal);
 const created=await request('POST',rulesetUrl,{source:{files:[{name:'firestore.rules',content:candidate}]}});
 check(validRuleset(created?.name)&&created.name!==liveRuleset,'CREATED_RULESET_UNKNOWN');
 record.appliedRuleset=created.name;record.state='CREATED';await save(journal);
 await readSource(request,record.appliedRuleset,candidateRulesBlob);
 await preSwitch({request,bundle,journal,approval,authorization});
 await backupReady(request);
 if(!natural)check(await scan(request,receipt)===originalsSha256,'ORIGINALS_CHANGED_BEFORE_RULES');
 check(await hostingBaseline(request)===hosting,'RULES_HOSTING_BASELINE_CHANGED');
 const final=await expectActive(request,liveRuleset,legacyRulesBlob);
 check(final.updateTime===before.updateTime,'RULES_RELEASE_CHANGED_BEFORE_PATCH');
 if(natural)record.beforeReadTime=new Date(now()).toISOString();
 record.state='PATCH_PENDING';await save(journal);
 if(natural){
  const elapsed=now()-Date.parse(record.beforeReadTime);
  if(elapsed<0||elapsed>=60_000){
   const unchanged=await expectActive(request,liveRuleset,legacyRulesBlob);
   check(unchanged.updateTime===before.updateTime,'RULES_RELEASE_CHANGED_BEFORE_PATCH');
   record.state='RULES_NOT_SWITCHED';await save(journal);
   return {state:record.state,rulesPlanHash,productionDocumentWrites:0,verified:false};
  }
 }
 const patched=await point(request,record.appliedRuleset);
 const afterReadTime=natural?new Date(now()).toISOString():undefined;
 const applied=await expectActive(request,record.appliedRuleset,candidateRulesBlob);
 record.appliedUpdateTime=applied.updateTime;
 if(natural){
  // The timestamps bound the control-plane PATCH, not scans or Rules propagation.
  // A write inside the window is deliberately not classified as authorized.
  if(patched?.name===releaseName&&patched.rulesetName===record.appliedRuleset&&
   patched.updateTime===applied.updateTime&&bracketsRulesPatch(record.beforeReadTime,applied.updateTime,afterReadTime)){
   const [beforeHash,afterHash]=await Promise.all([
    scan(request,receipt,record.beforeReadTime),scan(request,receipt,afterReadTime)
   ]);
   if(hex(beforeHash)&&beforeHash===afterHash)record.preservation={
    beforeReadTime:record.beforeReadTime,afterReadTime,originalsSha256:beforeHash,
    appliedRuleset:record.appliedRuleset,appliedUpdateTime:applied.updateTime,
    functionsPlanSha256:bundle.planHash,attemptBindingSha256:journal.attemptBindingSha256,
    restoreEvidenceSha256:receipt.restoreEvidenceSha256
   };
  }
  record.state=record.preservation?'AUTHENTICATED_PROOF_PENDING':'RULES_PRESERVATION_FAILED';
  await save(journal);
 }else{
  record.state='AUTHENTICATED_PROOF_PENDING';await save(journal);
  check(await scan(request,receipt)===originalsSha256,'ORIGINALS_CHANGED_AFTER_RULES');
 }
 const reread=await expectActive(request,record.appliedRuleset,candidateRulesBlob);
 check(reread.updateTime===record.appliedUpdateTime,'RULES_RELEASE_CHANGED_AFTER_PATCH');
 return {state:record.state,appliedRuleset:record.appliedRuleset,rulesPlanHash,
  ...(record.preservation?{preservation:record.preservation,preservationSha256:fingerprint(record.preservation)}:{}),
  productionDocumentWrites:0,verified:false};
}

// Recover an interrupted, known Rules transition without another POST/PATCH.
// A candidate that is active remains pending authenticated proof and the
// original-data equality check; a lost response never becomes a PASS.
export async function reconcileInterruptedRules({request,bundle,journal,operation}){
 const r=journal.rules;
 const forward=operation==='rules-apply';
 const reverse=operation==='rules-rollback';
 if(!(forward&&['PATCH_PENDING','AUTHENTICATED_PROOF_PENDING','RULES_PRESERVATION_FAILED'].includes(r?.state)||
   reverse&&r?.state==='ROLLBACK_PENDING'))return {state:'UNKNOWN'};
 recordCheck(r,bundle);
 check(journal.done.length===0&&!journal.pending&&!journal.hosting&&!journal.individualWriterExposed&&
  fingerprint(journal.inventory)===fingerprint(bundle.plan.before),'RULES_HANDOFF_DEPENDENCY_REVIEW_REQUIRED');
 const readOnly=(method,url,body)=>{
  check(method==='GET'&&body===undefined,'RELEASE_HANDOFF_READ_ONLY_REQUIRED');
  return request(method,url);
 };
 const verifyFunctions=()=>inspectFreshFunctionsBaseline({request:readOnly,bundle,
  journal:Object.fromEntries(Object.entries(journal).filter(([key])=>key!=='rules'))});
 await verifyFunctions();
 const hosting=await hostingBaseline(readOnly);
 const active=await readActive(readOnly);
 const expected=forward?r.appliedRuleset:liveRuleset;
 if(active.rulesetName!==expected)return {state:'UNKNOWN'};
 const observed=await expectActive(readOnly,expected,forward?candidateRulesBlob:legacyRulesBlob);
 if(observed.updateTime!==active.updateTime||
   forward&&r.appliedUpdateTime&&observed.updateTime!==r.appliedUpdateTime)return {state:'UNKNOWN'};
 await verifyFunctions();
 check(await hostingBaseline(readOnly)===hosting,'RULES_HANDOFF_HOSTING_CHANGED');
 const final=await readActive(readOnly);
 if(final.rulesetName!==expected||final.updateTime!==observed.updateTime)return {state:'UNKNOWN'};
 const pendingState=r.preservationMode===naturalRulesWindow&&!r.preservation
  ?'RULES_PRESERVATION_FAILED':'AUTHENTICATED_PROOF_PENDING';
 const rules={...r,state:forward?pendingState:'ROLLED_BACK',
  ...(forward?{appliedUpdateTime:observed.updateTime}:{})};
 return {state:'RECONCILED',operation,previousJournalSha256:fingerprint(journal),
  evidenceSha256:fingerprint({operation,expected,updateTime:observed.updateTime,hosting,inventory:journal.inventory}),
  journal:{...journal,rules}};
}

export async function reconcileRules({request,bundle,journal,save,scope}){
 if(journal.attemptBinding)save=freshReleaseSave('rules-reconcile',journal,scope);
 const r=journal.rules;
 if(r?.state==='CREATING'&&!r.appliedRuleset)return {state:'UNKNOWN_RULESET_CREATION_REVIEW_REQUIRED',productionDocumentWrites:0,verified:false};
 recordCheck(r,bundle);
 check(['CREATED','PATCH_PENDING','AUTHENTICATED_PROOF_PENDING','ROLLBACK_PENDING','BASELINE_ACTIVE_REVIEW_REQUIRED'].includes(r.state),'RULES_RECONCILE_STATE_UNVERIFIED');
 const active=await readActive(request);
 if(active.rulesetName===liveRuleset){
  await expectActive(request,liveRuleset,legacyRulesBlob);
  // A failed attempt or an external rollback is not permission to re-apply.
  r.state='BASELINE_ACTIVE_REVIEW_REQUIRED';await save(journal);
 }else if(active.rulesetName===r.appliedRuleset){
  const live=await expectActive(request,r.appliedRuleset,candidateRulesBlob);
  r.appliedUpdateTime=live.updateTime;
  r.state=r.preservationMode===naturalRulesWindow&&!r.preservation?'RULES_PRESERVATION_FAILED':'AUTHENTICATED_PROOF_PENDING';
  await save(journal);
 }else return {state:'UNKNOWN_CONCURRENT_RELEASE',productionDocumentWrites:0,verified:false};
 return {state:r.state,appliedRuleset:r.appliedRuleset,productionDocumentWrites:0,verified:false};
}

export async function finalizeRules({request,bundle,journal,approval,save,scope,scan=originalFingerprint}){
 if(journal.attemptBinding||approval?.releaseReadiness?.attempt==='rr006-20261210')
  save=freshReleaseSave('rules-verify',journal,scope);
 const r=journal.rules;recordCheck(r,bundle);
 check(r.state==='AUTHENTICATED_PROOF_PENDING'&&approval?.rulesCutover?.appliedRuleset===r.appliedRuleset&&
  approval.functionsPlanSha256===bundle.planHash,'RULES_PENDING_PROOF_REQUIRED');
 const receipt=checkReceipt(approval,bundle);
 check(receipt.maxDocuments===r.maxDocuments,'RULES_SCAN_LIMIT_CHANGED');
 await verifyActivationRules(request,approval.rulesCutover,r);
 const current=await expectActive(request,r.appliedRuleset,candidateRulesBlob);
 check(current.updateTime===r.appliedUpdateTime,'RULES_RELEASE_CHANGED_BEFORE_VERIFY');
 if(r.preservationMode===naturalRulesWindow){
  const p=r.preservation;
  check(p?.appliedRuleset===r.appliedRuleset&&p.appliedUpdateTime===r.appliedUpdateTime&&
   p.functionsPlanSha256===bundle.planHash&&p.attemptBindingSha256===journal.attemptBindingSha256&&
   p.restoreEvidenceSha256===receipt.restoreEvidenceSha256&&
   p.beforeReadTime===r.beforeReadTime&&bracketsRulesPatch(p.beforeReadTime,p.appliedUpdateTime,p.afterReadTime),
   'RULES_PRESERVATION_CHECKPOINT_MISMATCH');
 }else check(await scan(request,receipt)===r.originalsSha256,'ORIGINALS_CHANGED_AFTER_RULES');
 const final=await expectActive(request,r.appliedRuleset,candidateRulesBlob);
 check(final.updateTime===r.appliedUpdateTime,'RULES_RELEASE_CHANGED_DURING_VERIFY');
 r.state='RULES_VERIFIED';r.proofSha256=approval.rulesCutover.authenticatedPostCutover.evidenceSha256;
 await save(journal);
 return {state:r.state,appliedRuleset:r.appliedRuleset,productionDocumentWrites:0,verified:true};
}

export async function rollbackRules({request,bundle,journal,approval,manual,save,scope}){
 exactManual('rollback',manual);
 if(journal.attemptBinding||approval?.releaseReadiness?.attempt==='rr006-20261210')
  save=freshReleaseSave('rules-rollback',journal,scope);
 const r=journal.rules;recordCheck(r,bundle);
 // This operator only reverses Rules BEFORE any Functions/Hosting release.
 // Later recovery requires independent proof all dependent features are closed.
 check(!journal.pending&&journal.done.length===0&&fingerprint(journal.inventory)===fingerprint(bundle.plan.before)&&
  approval?.functionsPlanSha256===bundle.planHash&&approval?.rulesCutover?.approvedForRulesRollback===true&&
  approval.rulesCutover.appliedRuleset===r.appliedRuleset&&approval.rulesCutover.rulesPlanHash===rulesPlanHash&&
  (r.preservationMode===naturalRulesWindow?approval.rulesCutover.preservationMode===naturalRulesWindow:
   approval.rulesCutover.exclusiveWindow===true)&&hex(approval.rulesCutover.rollbackReviewSha256),
  'RULES_ROLLBACK_DEPENDENCY_REVIEW_REQUIRED');
 // checkRulesWindow expects OLD active Rules; check the actual Functions
 // independently through the same existing readonly inventory endpoint.
 const data=await request('GET','https://cloudfunctions.googleapis.com/v2/projects/'+project+'/locations/-/functions?pageSize=100');
 check(Array.isArray(data.functions)&&!data.nextPageToken&&!data.unreachable?.length&&
  data.functions.length===lock.functionNames.length&&fingerprint(Object.fromEntries(data.functions.map(fn=>[fn.name,fingerprint(fn)])))===fingerprint(bundle.plan.before),
  'RULES_ROLLBACK_FUNCTIONS_CHANGED');
 const hosting=await hostingBaseline(request);
 const current=await expectActive(request,r.appliedRuleset,candidateRulesBlob);
 check(!r.appliedUpdateTime||current.updateTime===r.appliedUpdateTime,'RULES_ROLLBACK_CONCURRENT_CHANGE');
 await readSource(request,liveRuleset,legacyRulesBlob);
 check(await hostingBaseline(request)===hosting,'RULES_ROLLBACK_HOSTING_CHANGED');
 const rechecked=await request('GET','https://cloudfunctions.googleapis.com/v2/projects/'+project+'/locations/-/functions?pageSize=100');
 check(Array.isArray(rechecked.functions)&&!rechecked.nextPageToken&&!rechecked.unreachable?.length&&
  rechecked.functions.length===lock.functionNames.length&&fingerprint(Object.fromEntries(rechecked.functions.map(fn=>[fn.name,fingerprint(fn)])))===fingerprint(bundle.plan.before),'RULES_ROLLBACK_FUNCTIONS_CHANGED');
 const final=await expectActive(request,r.appliedRuleset,candidateRulesBlob);
 check(final.updateTime===current.updateTime,'RULES_ROLLBACK_CONCURRENT_CHANGE');
 r.state='ROLLBACK_PENDING';await save(journal);
 await point(request,liveRuleset);
 await expectActive(request,liveRuleset,legacyRulesBlob);
 r.state='ROLLED_BACK';await save(journal);
 return {state:r.state,productionDocumentWrites:0,verified:false};
}

function readJson(file){return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
function ownerApproval(id){
 check(/^\d+$/.test(id),'OWNER_APPROVAL_REQUIRED');
 const row=JSON.parse(execFileSync('gh',['api','repos/Keikei-p/-/issues/comments/'+id],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
 check(row.user?.login==='Keikei-p'&&/^https:\/\/api\.github\.com\/repos\/Keikei-p\/-\/issues\/832$/i.test(row.issue_url||''),'OWNER_APPROVAL_REQUIRED');
 return JSON.parse(row.body.trim());
}
/**
 * The repository explicitly permits a solo owner to merge manually.
 * In that case an independently prepared, owner-reviewed audit report is
 * acceptable instead of a second GitHub account. This is an attestation,
 * not proof of the reviewer's cryptographic identity. No self-review,
 * outstanding findings, wrong SHA, or missing report is accepted.
 */
export function verifyIndependentReview({reviews,pr,approval,reportBytes}){
 check(Array.isArray(reviews)&&reviews.length<100,'INDEPENDENT_REVIEW_INCOMPLETE');
 const latestReviews=new Map();
 for(const review of reviews){
  if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(review.state))latestReviews.set(review.user?.login,review);
 }
 const rows=[...latestReviews.values()];
 check(!rows.some(review=>review.state==='CHANGES_REQUESTED'&&review.commit_id===pr.head.sha),'INDEPENDENT_REVIEW_CHANGES_REQUESTED');
 if(rows.some(review=>review.state==='APPROVED'&&review.commit_id===pr.head.sha&&
  review.user?.type==='User'&&review.user.login!=='Keikei-p'&&review.user.login!==pr.user?.login&&
  ['MEMBER','COLLABORATOR','OWNER'].includes(review.author_association)))return 'GITHUB_INDEPENDENT_APPROVAL';
 const receipt=approval?.rulesCutover?.soloOwnerIndependentReview;
 check(receipt?.mode==='owner-accepted-independent-audit'&&receipt.ownerAccepted===true&&
  receipt.reviewer==='Muse'&&receipt.reviewedHead===pr.head.sha&&
  hex(receipt.reportSha256)&&Buffer.isBuffer(reportBytes)&&reportBytes.length>0&&reportBytes.length<=1024*1024&&
  createHash('sha256').update(reportBytes).digest('hex')===receipt.reportSha256,'EXACT_INDEPENDENT_REVIEW_REQUIRED');
 let report;
 try{report=JSON.parse(reportBytes.toString('utf8').replace(/^\uFEFF/,''));}catch{throw Error('INDEPENDENT_AUDIT_REPORT_INVALID');}
 check(report?.schema==='nico-independent-release-review-v1'&&report.reviewer==='Muse'&&
  report.repository==='Keikei-p/-'&&report.pr===834&&report.reviewedHead===pr.head.sha&&
  report.candidate===lock.candidate&&report.candidateRulesBlob===candidateRulesBlob&&
  report.functionsPlanSha256===approval.functionsPlanSha256&&report.rulesPlanHash===rulesPlanHash&&
  report.result==='PASS'&&report.independentOfImplementation===true&&
  Array.isArray(report.blockingFindings)&&report.blockingFindings.length===0&&
  Number.isFinite(Date.parse(report.reviewedAt))&&Date.parse(report.reviewedAt)<=Date.now()&&
  ['rulesReleaseRecovery','functionStagesRecovery','compatibilityAndOldClients','financeBoundary','backupRestore','costEvidence','releaseGateIntegrity']
   .every(key=>report.checks?.[key]==='PASS')&&hex(report.evidenceSha256),
  'INDEPENDENT_AUDIT_REPORT_INVALID');
 return 'OWNER_ACCEPTED_INDEPENDENT_AUDIT';
}
function verifyPaidSuccessor({approval, planFile, head, gh, git, originalPr}) {
 const oldMain='aabd81b90a09284b032a30009338a75f0456316b';
 const receipt=approval.rulesCutover.paidSuccessorReview;
 check(originalPr.merge_commit_sha===oldMain&&git('rev-parse','HEAD^1')===oldMain&&
  Number.isSafeInteger(receipt?.pr)&&receipt.pr>0&&receipt.ownerAccepted===true&&
  /^[a-f0-9]{40}$/.test(receipt.reviewedHead??'')&&hex(receipt.reportSha256),
  'OWNER_ACCEPTED_PAID_SUCCESSOR_REQUIRED');

 const successor=gh('repos/Keikei-p/-/pulls/'+receipt.pr);
 check(successor.merged===true&&successor.merge_commit_sha===head&&successor.base?.ref==='main'&&
  successor.base.repo?.full_name==='Keikei-p/-'&&successor.head?.sha===receipt.reviewedHead&&
  successor.head.repo?.full_name==='Keikei-p/-','REVIEWED_PAID_SUCCESSOR_NOT_MERGED');
 const reviewedTree=gh('repos/Keikei-p/-/git/commits/'+receipt.reviewedHead).tree?.sha;
 const changed=git('diff','--name-only',oldMain,head).split('\n').sort();
 check(git('rev-parse','HEAD^{tree}')===reviewedTree&&
  changed.length===3&&changed[0]==='tools/hosting/nico-release-003.mjs'&&
  changed[1]==='tools/production/nico-release-003-functions.mjs'&&
  changed[2]==='tools/production/nico-release-003-rules.mjs'&&
  git('rev-parse','HEAD:'+changed[1])==='87932001926a0bfc5e1cf209c8b54067cf21ea7d',
  'REVIEWED_PAID_SUCCESSOR_TREE_MISMATCH');

 const readEvidence=(name,digest)=>{
  const path=resolve(planFile,'../'+name);
  check(hex(digest)&&existsSync(path),'PAID_SUCCESSOR_EVIDENCE_REQUIRED');
  const bytes=readFileSync(path);
  check(bytes.length>0&&bytes.length<=1024*1024&&createHash('sha256').update(bytes).digest('hex')===digest,
   'PAID_SUCCESSOR_EVIDENCE_HASH_MISMATCH');
  return bytes;
 };
 const bytes=readEvidence('paid-successor-review.json',receipt.reportSha256);
 let report;
 try{report=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));}catch{throw Error('PAID_SUCCESSOR_REVIEW_INVALID');}
 check(report?.schema==='nico-paid-release-successor-review-v1'&&report.reviewer==='Muse'&&
  report.independentOfImplementation===true&&report.result==='PASS'&&
  Array.isArray(report.blockingFindings)&&report.blockingFindings.length===0&&
  report.repository==='Keikei-p/-'&&report.pr===receipt.pr&&report.reviewedHead===receipt.reviewedHead&&
  report.previousMainSha===oldMain&&report.attempt==='rr005-retry-20261205'&&report.candidate===lock.candidate&&
  report.functionsPlanSha256===approval.functionsPlanSha256&&report.rulesPlanHash===rulesPlanHash&&
  report.hostingPlanSha256==='ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e'&&
  report.costPrHeads?.['839']==='adac3b11ff899f051a364fc823ac989882fe96b7'&&
  report.costPrHeads?.['840']==='e656375ce3f494507355dfa83eb7d39e929151e9'&&
  report.checks?.forward==='PASS'&&report.checks?.rollback==='PASS'&&
  Number.isFinite(Date.parse(report.reviewedAt))&&Date.parse(report.reviewedAt)<=Date.now(),
  'PAID_SUCCESSOR_REVIEW_INVALID');
 readEvidence('paid-cost-review.md',report.costReviewSha256);
}

function approvedCheckout(approval,planFile){
 const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 const head=git('rev-parse','HEAD');
 check(git('status','--porcelain','--untracked-files=no')===''&&git('branch','--show-current')==='main'&&
  head===git('rev-parse','origin/main')&&approval?.rulesCutover?.reviewedMainSha===head&&
  ['https://github.com/Keikei-p/-.git','https://github.com/Keikei-p/-','git@github.com:Keikei-p/-.git'].includes(git('remote','get-url','origin')),
  'REVIEWED_CLEAN_MAIN_REQUIRED');
 const remote=JSON.parse(execFileSync('gh',['api','repos/Keikei-p/-/git/ref/heads/main'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
 check(remote.object?.sha===head,'REVIEWED_MAIN_MOVED');
 const gh=(endpoint)=>JSON.parse(execFileSync('gh',['api',endpoint],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
 const pr=gh('repos/Keikei-p/-/pulls/834');
 check(pr.merged===true&&pr.head?.sha===approval.rulesCutover.reviewedPrHead,
  'REVIEWED_RELEASE_PR_NOT_MERGED');
 const reviews=gh('repos/Keikei-p/-/pulls/834/reviews?per_page=100');
 const reportPath=resolve(planFile,'../independent-review.json');
 const reportBytes=approval.rulesCutover.soloOwnerIndependentReview&&existsSync(reportPath)?readFileSync(reportPath):undefined;
 verifyIndependentReview({reviews,pr,approval,reportBytes});
 if(pr.merge_commit_sha!==head)verifyPaidSuccessor({approval,planFile,head,gh,git,originalPr:pr});
}
export function rulesTransport(token,writable=false){
 return async(method,url,body)=>{
  const u=new URL(url);
  const rulesRead=method==='GET'&&(url===releaseUrl||url.startsWith(root)&&validRuleset(url.slice(root.length)));
  const supportingRead=method==='GET'&&(url===backupUrl||
   url==='https://cloudfunctions.googleapis.com/v2/projects/'+project+'/locations/-/functions?pageSize=100'||
   url==='https://firebasehosting.googleapis.com/v1beta1/sites/'+lock.site+'/releases?pageSize=1');
  const journalUrl=freshReleaseJournalReadUrl();
  const journalRead=method==='GET'&&(url===journalUrl||
   url.startsWith(journalUrl+'?alt=media&generation=')&&/^[1-9][0-9]*$/.test(u.searchParams.get('generation')??'')&&
   url===freshReleaseJournalReadUrl(u.searchParams.get('generation')));
  const rulesCreate=writable&&method==='POST'&&url===rulesetUrl&&body?.source?.files?.length===1&&
   body.source.files[0].name==='firestore.rules'&&body.source.files[0].content===exactCandidate();
  const rulesPatch=writable&&method==='PATCH'&&url===releaseUrl&&body?.updateMask==='rulesetName'&&
   body.release?.name===releaseName&&validRuleset(body.release.rulesetName);
  check(rulesRead||supportingRead||journalRead||validateSafeCall(method,url,body)||rulesCreate||rulesPatch,'UNAPPROVED_RULES_API_REQUEST');
  check(!u.username&&!u.password&&!u.hash,'UNAPPROVED_RULES_API_REQUEST');
  const response=await fetch(url,{method,headers:{Authorization:'Bearer '+token,'x-goog-user-project':project,...(body?{'Content-Type':'application/json'}:{})},
   body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(60000)});
  check(response.ok,'RULES_API_'+method+'_'+response.status);
  return response.json();
 };
}
// A separate evidence-only operation. No lock claim, rules creation, deploy,
 // Firestore mutations or changes to the existing release gate.
export async function inspectBusinessWindow({request,beforeReadTime,afterReadTime,maxDocuments}){
 check(Number.isSafeInteger(maxDocuments)&&maxDocuments>=1&&maxDocuments<=10000&&
  typeof beforeReadTime==='string'&&typeof afterReadTime==='string'&&
  Date.parse(beforeReadTime)<Date.parse(afterReadTime),'BUSINESS_WINDOW_ARGUMENTS_REQUIRED');
 const readOnly=(method,url,body)=>{
  check(validateSafeCall(method,url,body),'BUSINESS_WINDOW_READ_ONLY_REQUIRED');
  return request(method,url,body);
 };
 const before=await collect(readOnly,{maxDocuments,readTime:beforeReadTime});
 const after=await collect(readOnly,{maxDocuments,readTime:afterReadTime});
 return compareBusinessWindow(before,after);
}
async function main(){
 const [mode,id,planFile,journalFile]=process.argv.slice(2);
 if(mode==='inspect-business-window'){
  check(process.argv.length===7&&process.argv[6]==='CONFIRM_READ_ONLY_BUSINESS_WINDOW',
   'BUSINESS_WINDOW_ARGUMENTS_REQUIRED');
  const report=await inspectBusinessWindow({request:rulesTransport(operatorToken(),false),
   beforeReadTime:id,afterReadTime:planFile,maxDocuments:Number(journalFile)});
  console.log(JSON.stringify(report));
  return;
 }
 if(mode==='inspect-fresh-baseline'){
  const [functionsFile,hostingFile,freshJournalFile]=[id,planFile,journalFile];
  const [approvalId,reviewFile,billingFile]=process.argv.slice(6);
  const withApproval=process.argv.length===9;
  check((process.argv.length===6||withApproval)&&functionsFile&&hostingFile&&freshJournalFile,
   'FRESH_ATTEMPT_PLANS_AND_JOURNAL_REQUIRED');
  const journal=readJson(freshJournalFile);
  check(journal.attemptBindingSha256==='3fcd407be1851259b026f0b7bd5deac46813129ea1532ef7e6290a0c54bd7ecb',
   'RR006_JOURNAL_BINDING_REQUIRED');
  const bundle=readJson(functionsFile);
  const hostingBundle=readJson(hostingFile);
  if(withApproval){
   const readEvidence=path=>{
    const info=statSync(path);
    check(info.isFile()&&info.size>0&&info.size<=1024*1024,'FRESH_EVIDENCE_FILE_REQUIRED');
    return readFileSync(path);
   };
   const reviewedPr=JSON.parse(execFileSync('gh',['api','repos/Keikei-p/-/pulls/849'],
    {encoding:'utf8',stdio:['ignore','pipe','ignore']}));
   validateFreshApproval({approval:ownerApproval(approvalId),bundle,journal,
    reportBytes:readEvidence(reviewFile),billingBytes:readEvidence(billingFile),reviewedPr});
  }
  const request=rulesTransport(operatorToken(),false);
  const result=await inspectFreshAttemptBaseline({request,bundle,hostingBundle,journal});
  let workingJournalGeneration;
  if(withApproval){
   const working=await freshReleaseCoordinator(request,bundle,journal).read();
   check(working.state.phase==='idle'&&fingerprint(working.state.journal)===fingerprint(journal),
    'RELEASE_OPERATION_IN_PROGRESS_OR_JOURNAL_MISMATCH');
   workingJournalGeneration=working.generation;
  }
  console.log(JSON.stringify({...result,approvalEvidenceVerified:withApproval,workingJournalGeneration}));
  return;
 }
 check(['apply','reconcile','verify','rollback'].includes(mode)&&planFile&&journalFile&&existsSync(planFile)&&existsSync(journalFile),'RULES_MODE_OR_PLAN_REQUIRED');
 const approval=mode==='reconcile'?undefined:ownerApproval(id);
 if(mode!=='reconcile')approvedCheckout(approval,planFile);
 const token=operatorToken();
 const file=journalFile+'.lock',fd=openSync(file,'wx',0o600);
 try{
  writeFileSync(fd,JSON.stringify({pid:process.pid,createdAt:new Date().toISOString()}));
  const save=value=>{const tmp=journalFile+'.'+process.pid+'.rules.tmp';writeFileSync(tmp,JSON.stringify(value,null,2)+'\n',{mode:0o600,flag:'wx'});renameSync(tmp,journalFile);};
  const options={request:rulesTransport(token,['apply','rollback'].includes(mode)),bundle:readJson(planFile),journal:readJson(journalFile),approval,manual:process.env.NICO_RULES_CONFIRMATION,save};
  const result=await ({apply:applyRules,reconcile:reconcileRules,verify:finalizeRules,rollback:rollbackRules}[mode])(options);
  console.log(JSON.stringify(result));
 }finally{closeSync(fd);unlinkSync(file);}
}
function operatorToken(){
 let token;
 try{
  token=execFileSync(process.platform==='win32'?'gcloud.cmd':'gcloud',['auth','application-default','print-access-token','--quiet'],
   {encoding:'utf8',stdio:['ignore','pipe','ignore'],shell:process.platform==='win32'}).trim();
 }catch{throw Error('OPERATOR_ADC_REQUIRED');}
 check(token.length>30&&!/\s/.test(token),'OPERATOR_ADC_REQUIRED');
 return token;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 main().catch(error=>{console.error('STOP '+(/^[A-Z0-9_]+$/.test(error.message)?error.message:'RULES_OPERATION_UNVERIFIED')+'; inspect existing journal; no blind retry');process.exitCode=1;});
}
