import {fingerprint,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {validateFreshApproval} from './nico-release-003-functions.mjs';
import {verifyRr006StageEvidence} from './rr006-stage-evidence.mjs';
import {validateRecoveryPolicy,isOwnerFunctionsApproval,ownerFunctionsMode,stageAcceptanceDigest} from './rr006-recovery-policy.mjs';

export const recoveryFixedMain='628dc40bd39433cc6462292e1da65826191f06d3';
export const recoveryStages=Object.freeze([2,3,4,5,6,7,8,9,10,11]);
const hash=/^[a-f0-9]{64}$/,commit=/^[a-f0-9]{40}$/;

// A reviewed implementation can be reused; a stage's actual evidence and
// claim authorization cannot. No patching or direct journal write exists here.
export function validateCommonRecovery({bundle,journal,approval,generation,claimId,evidence}){
 const r=approval?.stageRecovery,d=evidence?.dossier;
 check(journal?.pending?.direction==='apply'&&journal.pending.index===journal.done.length&&
  recoveryStages.includes(journal.done.length+1)&&approval.operation==='functions-apply'&&
  approval.generation===generation&&approval.claimId===claimId&&
  approval.journalSha256===fingerprint(journal)&&approval.previousOperatorStopped===true,
 'COMMON_RECOVERY_CLAIM_REQUIRED');
 check(r?.schema==='nico-rr006-stage-recovery-authorization-v1'&&commit.test(r.codeRevision??'')&&
  r.fixedMain===recoveryFixedMain&&hash.test(r.designReviewSha256??'')&&
  r.dossierSha256===fingerprint(d)&&approval.evidenceSha256===r.dossierSha256&&
  r.costPlanSha256===fingerprint(evidence.releaseApproval?.costJpy),
 'COMMON_RECOVERY_AUTHORIZATION_REQUIRED');
 const policy=evidence.releaseApproval?.recoveryCompatibility;
 const ownerAcceptance=isOwnerFunctionsApproval(evidence.releaseApproval);
 check(ownerAcceptance?(r.mode===ownerFunctionsMode&&approval.independentReview==='NOT_PERFORMED'&&
  approval.ownerRiskAccepted===true):r.mode===undefined&&approval.independentReview==='PASS',
  'COMMON_RECOVERY_REVIEW_MODE_MISMATCH');
 check(policy?.codeRevision===r.codeRevision&&policy.fixedMain===r.fixedMain&&
  policy.designReviewSha256===r.designReviewSha256&&r.recoveryPr===policy.recoveryPr&&
  /^[1-9]\d*$/.test(evidence.ownerCommentId??''),'COMMON_RECOVERY_COMPATIBILITY_REQUIRED');
 validateRecoveryPolicy({policy,auditBytes:evidence.designAuditBytes,planHash:bundle.planHash,
  binding:journal.attemptBindingSha256,ownerAcceptance});
 validateFreshApproval({approval:evidence.releaseApproval,bundle,journal,
  reportBytes:evidence.costReviewBytes,billingBytes:evidence.billingBytes,reviewedPr:evidence.reviewedPr,
  recoveryDesignBytes:evidence.designAuditBytes});
 return r;
}

export async function reconcileStageRecovery(args){
 const r=validateCommonRecovery(args),{bundle,journal,evidence,generation,claimId}=args;
 const result=await verifyRr006StageEvidence({request:args.request,bundle,journal,
  context:{generation,claimId},dossier:evidence.dossier,
  evidence:{auditBytes:evidence.auditBytes,supplementalLogs:evidence.supplementalLogs},
  approval:{...r,previousOperatorStopped:args.approval.previousOperatorStopped}});
 validateCommonRecovery(args); // Fresh cost, unchanged authorization after observation.
 check(result.state==='EVIDENCE_MATCHED'&&Array.isArray(result.inventory)&&result.inventory.length===24&&
  result.trafficPercent===100,'COMMON_RECOVERY_CURRENT_PROOF_REQUIRED');
 const updated=structuredClone(journal),stage=journal.pending.index+1;
 const proof={revision:result.revision,image:result.image,build:result.build,trafficPercent:100};
 updated.done.push({name:journal.pending.name,proof});
 updated.inventory=Object.fromEntries(result.inventory.map(fn=>[fn.name,fingerprint(fn)]));
 updated.checkpointAt=new Date().toISOString();
 updated.lastResolution={state:'APPLIED',direction:'apply',stage,operation:journal.pending.operation,
  dossierSha256:r.dossierSha256,designReviewSha256:r.designReviewSha256,provenanceMode:result.provenanceMode};
 const step=bundle.plan.stages[stage-1],d=evidence.dossier;
 const sourceStep=bundle.plan.stages.slice(0,stage).findLast(s=>s.name===step.name&&s.forward.source);
 updated.sourceLineage=[...(journal.sourceLineage??[]),{
  stage,target:d.target,priorSource:structuredClone(d.archives.before.source),
  plannedSource:structuredClone(sourceStep?.forward.source??d.archives.before.source),
  currentSource:structuredClone(d.archives.after.source),archiveSha256:d.archives.after.sha256,
  dossier:structuredClone(d),dossierSha256:r.dossierSha256,codeRevision:r.codeRevision,
  designReviewSha256:r.designReviewSha256,ownerCommentId:evidence.ownerCommentId,
  ...(stageAcceptanceDigest(r)?{stageReviewSha256:stageAcceptanceDigest(r)}:{}),provenanceMode:result.provenanceMode
 }];
 delete updated.pending;
 return {state:'RECONCILED',operation:'functions-apply',previousJournalSha256:fingerprint(journal),
  journal:updated,evidenceSha256:fingerprint({dossierSha256:r.dossierSha256,proof,
   designReviewSha256:r.designReviewSha256,independentReviewSha256:r.independentReviewSha256??null,
   ...(r.mode===ownerFunctionsMode?{ownerRiskAcceptanceSha256:r.ownerRiskAcceptanceSha256??null}:{})})};
}
