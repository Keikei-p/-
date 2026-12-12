import {fingerprint,sha256,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {verifyRr006StageOneRecords} from './verify-rr006-stage1-records.mjs';

// A one-claim compatibility adapter. This is not a general provenance exception.
export const stageOnePins=Object.freeze({
 fixedMain:'628dc40bd39433cc6462292e1da65826191f06d3',
 verifierRevision:'744cf99ad8ba038fdb9f4909b5fc35bf334eba27',
 binding:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',
 plan:'5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f',
 generation:'1796920703540824',claimId:'c1e4db98-c189-4475-85b0-41920caaf7d9',
 journal:'209b9fa64c2e10571f91a6c777829c0671122c656d7c6778dad5a594fcd52c2b',
 journalRaw:'f7363219b63a794b6bdf1b9a0f3ab73eef4cc0769fcfd46a25ecad8f0186080d',
 collection:'2398c6dd30a6033e1e18deb60ba4e74a22e70125cd566edba04ea86bfe5ccecb',
 loggingResponse:'e7afee32e8fe67ab03d9e344734bb79e440fc953236b4db2d9268698846cca23',
 supplementalLogs:'8bba9b45cb08d3a52f760469f94dc240fc62259fb7344872385a3baf8a9c34bc',
 liveState:'b412b0f5e01266699ba07a0de0e921bd3514e77dcab66c469b7e369d858ac420',
 costPlan:'e8bc68538dd091f29a9b882a944888ae2c03fafda8ed9e9ba37fcc5b8c0316a6',
 costReview:'f131379ecf8272e470733f1226b2f6bdf45625ffd77519e45f3881c4546369c7',
 costOriginal:'79b37b6c9667f2dc85a718d20c0dc196da15e0c7cfbc7b528bf7ea4e35e78404',
 billing:'e7e941989752e4ceaa8bb53e916d16b153361eea060ae61217efb65a30aecbe2',
 risk:'unsigned-source-to-image-same-build-window-upload-not-excluded',
});
const hash=/^[a-f0-9]{64}$/,commit=/^[a-f0-9]{40}$/;
const target='projects/sales-management-cc116/locations/asia-northeast1/functions/getPartnerPublishedTabs';
const parse=bytes=>JSON.parse(bytes.toString('utf8'));
const raw=(bytes,pin)=>check(Buffer.isBuffer(bytes)&&sha256(bytes)===pin,'STAGE1_EVIDENCE_BYTES_MISMATCH');

export function validateStageOneRecovery({approval,evidence,generation,claimId,bundle,journal}){
 const p=stageOnePins,r=approval?.stageOneRecovery;
 check(generation===p.generation&&claimId===p.claimId&&approval?.previousOperatorStopped===true&&
  bundle?.planHash===p.plan&&journal?.attemptBindingSha256===p.binding&&fingerprint(journal)===p.journal&&
  journal.done?.length===0&&journal.pending?.index===0&&journal.pending?.direction==='apply'&&
  journal.pending?.name==='getPartnerPublishedTabs'&&journal.rules?.state==='RULES_VERIFIED',
 'STAGE1_RECOVERY_SCOPE_MISMATCH');
 check(r?.fixedMain===p.fixedMain&&r.verifierRevision===p.verifierRevision&&commit.test(r.codeRevision??'')&&
  r.explicitRiskAccepted===true&&r.residualRisk===p.risk&&r.costPlanSha256===p.costPlan&&
  r.costReviewSha256===p.costReview&&r.billingSha256===p.billing&&hash.test(r.auditSha256??'')&&
  hash.test(r.archiveComparisonSha256??''),'STAGE1_EXPLICIT_ADOPTION_REQUIRED');
 raw(evidence?.journal,p.journalRaw);raw(evidence?.collection,p.collection);
 raw(evidence?.loggingResponse,p.loggingResponse);raw(evidence?.supplementalLogs,p.supplementalLogs);
 raw(evidence?.audit,r.auditSha256);raw(evidence?.archiveComparison,r.archiveComparisonSha256);
 raw(evidence?.costOriginal,p.costOriginal);raw(evidence?.costReview,p.costReview);raw(evidence?.billing,p.billing);
 const cost=parse(evidence.costOriginal).costJpy,costReview=parse(evidence.costReview);
 check(fingerprint(cost)===p.costPlan&&costReview.costPlanSha256===p.costPlan&&
  costReview.result==='PASS'&&costReview.attemptBindingSha256===p.binding&&
  cost.incurred+cost.remainingWithRollback===1614&&cost.approvedCeiling===1700&&
  cost.billingEvidenceSha256===p.billing&&Date.parse(cost.asOf)<=Date.now()&&
  Date.now()-Date.parse(cost.asOf)<=86400000,'STAGE1_COST_EVIDENCE_EXPIRED_OR_CHANGED');
 const held=parse(evidence.journal),collection=parse(evidence.collection),reply=parse(evidence.loggingResponse);
 check(held.binding===p.binding&&held.phase==='running'&&held.claim?.id===p.claimId&&
  held.claim.operation==='functions-apply'&&fingerprint(held.journal)===p.journal&&
  collection.binding===p.binding&&collection.claimId===p.claimId&&collection.generation===p.generation&&
  collection.journalSha256===p.journal&&collection.journalRawSha256===p.journalRaw&&
  collection.loggingResponseSha256===p.loggingResponse&&collection.logPins?.sha256===p.supplementalLogs&&
  reply.entries?.length===2&&!reply.nextPageToken&&
  fingerprint(reply.entries)===fingerprint(parse(evidence.supplementalLogs)), 'STAGE1_EVIDENCE_BINDING_MISMATCH');
 const archive=parse(evidence.archiveComparison);
 check(archive.previousGeneration==='1795911418955262'&&archive.currentGeneration==='1796920703136014'&&
  archive.bucket==='gcf-v2-sources-904932511564-asia-northeast1'&&
  archive.object==='getPartnerPublishedTabs/function-source.zip'&&archive.bytes===45897&&
  hash.test(archive.previousSha256??'')&&archive.previousSha256===archive.currentSha256&&
  archive.byteEqual===true,'STAGE1_ARCHIVE_COMPARISON_REQUIRED');
 const audit=parse(evidence.audit);
 const expected={...p,codeRevision:r.codeRevision,archiveComparisonSha256:r.archiveComparisonSha256};
 check(audit.schema==='nico-rr006-stage1-adoption-review-v1'&&audit.reviewer==='Muse'&&
  audit.independentOfImplementation===true&&audit.result==='PASS'&&audit.blockingFindings?.length===0&&
  fingerprint(audit.scope)===fingerprint(expected)&&audit.previousOperatorStopped===true&&
  ['timestamps','rawEvidence','journal','archiveComparison','casIntegration','residualRisk','cost'].every(k=>audit.checks?.[k]==='PASS')&&
  Date.parse(audit.reviewedAt)<=Date.now()&&Date.now()-Date.parse(audit.reviewedAt)<=86400000,
 'STAGE1_INDEPENDENT_ADOPTION_REVIEW_REQUIRED');
 return {collection,auditSha256:r.auditSha256};
}

// Only a detached candidate journal is changed here. The coordinator owns the
// sole write and retains its original manual gate and generation precondition.
export async function reconcileStageOneRecovery(args){
 const {request,journal}=args;
 const {collection,auditSha256}=validateStageOneRecovery(args);
 let inventory;
 const result=await verifyRr006StageOneRecords({accessToken:'coordinator-get-only',
  baseline:{inventory:journal.inventory,protectedConfigSha256:journal.pending.configSha256,
   ruleset:journal.rules.appliedRuleset,rulesUpdateTime:journal.rules.appliedUpdateTime},
  logEvidence:args.evidence.supplementalLogs,logPins:collection.logPins,
  fetchImpl:async(url,options)=>{
   check(options.method==='GET'&&options.body===undefined&&options.redirect==='error','STAGE1_GET_ONLY');
   const value=await request('GET',url);
   if(url.includes('/locations/-/functions?'))inventory=value.functions;
   return {status:200,redirected:false,json:async()=>value};
  }});
 check(result.state==='EVIDENCE_MATCHED'&&result.liveStateSha256===stageOnePins.liveState&&
  Array.isArray(inventory)&&inventory.some(fn=>fn.name===target),'STAGE1_CURRENT_STATE_MISMATCH');
 // Recheck freshness after the observation window, immediately before the
 // coordinator can submit its one CAS. No grace period across cost expiry.
 validateStageOneRecovery(args);
 const proof={revision:result.revision,image:result.image,build:result.build,trafficPercent:100};
 const updated=structuredClone(journal);
 updated.done.push({name:'getPartnerPublishedTabs',proof});
 updated.inventory=Object.fromEntries(inventory.map(fn=>[fn.name,fingerprint(fn)]));
 updated.checkpointAt=new Date().toISOString();
 updated.lastResolution={state:'APPLIED',direction:'apply',stage:1,operation:result.operation};
 delete updated.pending;
 return {state:'RECONCILED',operation:'functions-apply',previousJournalSha256:stageOnePins.journal,
  journal:updated,evidenceSha256:fingerprint({result,auditSha256,archiveComparisonSha256:args.approval.stageOneRecovery.archiveComparisonSha256})};
}
