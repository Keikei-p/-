import {fingerprint,sha256,requireCondition as check} from '../hosting/nico-release-003.mjs';

// Explicit Owner acceptance is not an independent review. This exception is
// scoped to the existing RR006 Functions release, not Hosting or Rules.
export const ownerFunctionsMode='owner-accepted-functions-only-v1';
export function isOwnerFunctionsApproval(approval){
 const review=approval?.releaseReadiness?.freshAttemptReview;
 return review?.mode===ownerFunctionsMode&&review.ownerAccepted===true&&
  approval.approvedForHosting===false&&approval.independentReview==='NOT_PERFORMED'&&
  !!approval.recoveryCompatibility;
}
export function stageAcceptanceDigest(r){
 return r?.mode===ownerFunctionsMode?r.ownerRiskAcceptanceSha256:r?.independentReviewSha256;
}
export const recoveryPolicyFixedMain='628dc40bd39433cc6462292e1da65826191f06d3';
export const recoveryPolicyStages=Object.freeze([2,3,4,5,6,7,8,9,10,11]);
const digest=/^[a-f0-9]{64}$/,commit=/^[a-f0-9]{40}$/;
const keys=['schema','fixedMain','codeRevision','designReviewSha256','recoveryPr','stages'].sort().join(',');
const checks=['fixedMainCompatibility','oneCas','noRedeploy','authorization','stageScope','cost','originalProtection'];
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
function frozen(value){
 if(value&&typeof value==='object'){
  for(const child of Object.values(value))frozen(child);
  Object.freeze(value);
 }
 return value;
}

// The caller separately authenticates the Owner comment and reviewed checkout.
// This immutable design review can be reused for the SAME code/plan/binding.
// It neither adopts a stage's unsigned evidence nor relaxes cost freshness.
export function validateRecoveryPolicy({policy,auditBytes,planHash,binding,ownerAcceptance=false}){
 check(object(policy)&&Object.keys(policy).sort().join(',')===keys&&
  policy.schema==='nico-rr006-recovery-compatibility-v1'&&
  policy.fixedMain===recoveryPolicyFixedMain&&commit.test(policy.codeRevision??'')&&
  digest.test(policy.designReviewSha256??'')&&policy.recoveryPr===851&&
  Array.isArray(policy.stages)&&fingerprint(policy.stages)===fingerprint(recoveryPolicyStages)&&
  digest.test(planHash??'')&&digest.test(binding??''),'RECOVERY_COMPATIBILITY_POLICY_REQUIRED');
 check(Buffer.isBuffer(auditBytes)&&auditBytes.length>0&&auditBytes.length<=1024*1024&&
  sha256(auditBytes)===policy.designReviewSha256,'RECOVERY_DESIGN_ORIGINAL_BYTES_REQUIRED');
 let audit;
 try{audit=JSON.parse(auditBytes.toString('utf8').replace(/^\uFEFF/,''));}
 catch{throw Error('RECOVERY_DESIGN_AUDIT_INVALID');}
 const expected={fixedMain:recoveryPolicyFixedMain,codeRevision:policy.codeRevision,
  planHash,binding,stages:recoveryPolicyStages};
 const reviewedAt=typeof audit?.reviewedAt==='string'?Date.parse(audit.reviewedAt):NaN;
 const authority=ownerAcceptance?
  audit?.schema==='nico-rr006-owner-design-acceptance-v1'&&audit.reviewer==='Owner'&&
   audit.mode===ownerFunctionsMode&&audit.independentOfImplementation===false&&audit.result==='ACCEPTED':
  audit?.schema==='nico-rr006-common-recovery-design-review-v1'&&audit.reviewer==='Muse'&&
   audit.independentOfImplementation===true&&audit.result==='PASS';
 check(object(audit)&&authority&&
  Array.isArray(audit.blockingFindings)&&audit.blockingFindings.length===0&&
  object(audit.scope)&&fingerprint(audit.scope)===fingerprint(expected)&&
  Number.isFinite(reviewedAt)&&reviewedAt<=Date.now()&&object(audit.checks)&&
  checks.every(name=>audit.checks[name]==='PASS'),'RECOVERY_DESIGN_REVIEW_REQUIRED');
 return frozen(audit);
}
