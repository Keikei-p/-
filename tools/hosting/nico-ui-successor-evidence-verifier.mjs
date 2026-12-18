// Draft verifier. No credentials, network, comment creation or deployment.
// The trusted caller must pin the actual runner commit and a human-authorized
// Owner comment ID/hash, and read private evidence using authenticated sources.
import {createHash} from 'node:crypto';
import {PIN,PLAN_SHA,fingerprint,assertEvidence} from './nico-ui-successor-release-core.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const need=(ok,m)=>{if(!ok)throw Error(m)};
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const commit=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const time=x=>typeof x==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(x)?Date.parse(x):NaN;
const keys=['review','accountQA','cost','functionsRules'];
const qaChecks=['ownerLogin','partnerLogin','distinctAccounts','sharedDashboard','sharedEntry','partnerCountRead','financeBoundary','roleBoundary','existingHistoryPreserved'];
const exactKeys=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join('|')===[...k].sort().join('|');
const pass=(checks,required)=>exactKeys(checks,required)&&required.every(k=>checks[k]==='PASS');
const money=x=>Number.isSafeInteger(x)&&x>=0;
export function createEvidenceVerifier({runnerHead,ownerCommentId,ownerBodySha256,readOwnerComment,readPrivateEvidence,now=Date.now,pin=PIN,planSha=PLAN_SHA}){
  need(commit(runnerHead)&&Number.isSafeInteger(ownerCommentId)&&ownerCommentId>0&&hex(ownerBodySha256)&&fingerprint(pin)===planSha,'TRUSTED_APPROVAL_PINS_REQUIRED');
  need(typeof readOwnerComment==='function'&&typeof readPrivateEvidence==='function','TRUSTED_READERS_REQUIRED');
  return async()=>{
    const c=await readOwnerComment(ownerCommentId);
    need(c?.id===ownerCommentId&&c.user?.login==='Keikei-p'&&c.user?.type==='User'&&c.issue_url==='https://api.github.com/repos/Keikei-p/-/issues/832'&&typeof c.body==='string'&&sha(c.body)===ownerBodySha256,'OWNER_COMMENT_UNVERIFIED');
    const a=JSON.parse(c.body);
    const t=now(),approved=time(a.approvedAt),expires=time(a.expiresAt),created=time(c.created_at);
    need(a.schema==='nico-ui-successor-owner-approval-v1'&&a.candidate===pin.candidate&&a.planSha256===planSha&&a.runnerHead===runnerHead&&a.approvedForRelease===true&&a.recurringCostAdded===false,'NEW_OWNER_APPROVAL_REQUIRED');
    need(Number.isFinite(t)&&Number.isFinite(created)&&Number.isFinite(approved)&&Number.isFinite(expires)&&approved<=created&&created<=t&&t<expires&&approved<expires,'APPROVAL_EXPIRED_OR_FUTURE');
    need(exactKeys(a.evidence,keys),'EVIDENCE_SET_INVALID');
    need(money(a.approvedCeilingJpy),'BUDGET_APPROVAL_INVALID');
    const docs={};
    for(const kind of keys){
      const ref=a.evidence[kind];
      need(exactKeys(ref,['object','generation','sha256'])&&ref.object==='nico-release-control/ui-successor/evidence/'+planSha+'/'+kind+'.json'&&typeof ref.generation==='string'&&/^[1-9][0-9]*$/.test(ref.generation)&&hex(ref.sha256),'EVIDENCE_PIN_INVALID '+kind);
      const bytes=await readPrivateEvidence(ref);
      need(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=65536&&sha(bytes)===ref.sha256,'EVIDENCE_HASH_MISMATCH '+kind);
      const d=JSON.parse(bytes.toString('utf8'));
      const observed=time(d.observedAt);
      need(d.schema==='nico-ui-successor-'+kind+'-v1'&&d.candidate===pin.candidate&&d.planSha256===planSha&&d.runnerHead===runnerHead&&d.result==='PASS'&&Number.isFinite(observed)&&observed<=approved,'EVIDENCE_BINDING_MISMATCH '+kind);
      docs[kind]=d;
    }
    const r=docs.review,q=docs.accountQA,b=docs.cost,f=docs.functionsRules;
    need(r.reviewer==='Muse'&&r.independentOfImplementation===true&&Array.isArray(r.blockingFindings)&&r.blockingFindings.length===0&&pass(r.checks,['releaseCore','hostingScope','journalCAS','evidenceValidation','recovery','noUnauthorizedWrite']),'RELEASE_REVIEW_REQUIRED');
    need(q.realAccounts===true&&q.candidateRawSha256===pin.newIndexRawSha256&&q.environment==='ISOLATED_CANDIDATE_REAL_AUTH'&&q.productionBusinessWrites===0&&pass(q.checks,qaChecks),'REAL_CANDIDATE_QA_REQUIRED');
    const bt=time(b.validUntil);
    need(b.billingVerified===true&&b.recurringCostAdded===false&&Number.isFinite(bt)&&time(b.observedAt)<bt&&t<bt&&money(b.incurredJpy)&&money(b.remainingWithRollbackJpy)&&Number.isSafeInteger(b.incurredJpy+b.remainingWithRollbackJpy)&&b.incurredJpy+b.remainingWithRollbackJpy<=a.approvedCeilingJpy&&hex(b.billingEvidenceSha256),'COST_EVIDENCE_INVALID');
    need(f.liveReadOnlyVerified===true&&f.previousOperatorsStopped===true&&f.functionsUnchanged===true&&f.rulesUnchanged===true&&f.baselineRelease===pin.baselineRelease&&f.completedFunctionStages===11&&hex(f.liveInventorySha256)&&hex(f.rulesEvidenceSha256),'FUNCTIONS_RULES_EVIDENCE_INVALID');
    const proof={candidate:pin.candidate,planSha256:planSha,ownerVerified:true,approvedForRelease:true,recurringCostAdded:false,independentReviewVerified:true,realCandidateAccountQAVerified:true,budgetVerified:true,functionsAndRulesVerified:true,ownerApprovalSha256:ownerBodySha256,reviewSha256:a.evidence.review.sha256,accountQASha256:a.evidence.accountQA.sha256,costSha256:a.evidence.cost.sha256,functionsRulesSha256:a.evidence.functionsRules.sha256};
    assertEvidence(pin,planSha,proof);return proof;
  };
}
