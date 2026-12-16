// Draft: caller must obtain comments from GitHub and checkpoint from verified
// live journal/inventory/source. Never derive expected values from the receipt.
import {createHash} from 'node:crypto';
import {validateIsolatedBusinessCandidate} from './rr006-isolated-business-candidate.mjs';
import {loadStage10FormalAdoption} from './rr006-stage10-formal-adoption.mjs';
const issue='https://api.github.com/repos/Keikei-p/-/issues/832';
const mode='isolated-plus-live-readonly-v1',attempt='rr006-20261210';
const hash=/^[a-f0-9]{64}$/,gen=/^[1-9][0-9]*$/,commit=/^[a-f0-9]{40}$/;
const check=x=>{if(!x)throw Error('ISOLATED_EVIDENCE_ORIGINAL_REQUIRED')};
const exact=(o,keys)=>o!==null&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.slice().sort().join(',');
const equal=(a,b,keys)=>keys.every(k=>Object.hasOwn(a,k)&&Object.hasOwn(b,k)&&a[k]===b[k]);
const digest=b=>createHash('sha256').update(b).digest('hex');
function ownerPin(c,id,schema,extra){
 check(c?.user?.login==='Keikei-p'&&c.user.id===313776214&&c.issue_url===issue&&gen.test(id)&&String(c.id)===id);
 const p=JSON.parse(c.body);
 check(exact(p,['schema','binding','generation','sha256',...extra])&&p.schema===schema&&hash.test(p.binding)&&gen.test(p.generation)&&hash.test(p.sha256));
 return p;
}
export async function loadIsolatedBusinessEvidence({policyComment,policyCommentId,stageComment,stageCommentId,
 ownerRiskAdoptionComment,ownerRiskAdoptionPin,stage10IndependentReviewPin,reviewedRunnerSha,
 checkpoint,readPinnedPrivate,nowMs=Date.now()}){
 const ids=['candidate','planHash','binding'],st=['stage','revision','inventorySha256','journalGeneration','checkpointAt','sourceSha256','flagsSha256'];
 check(exact(checkpoint,[...ids,...st])&&commit.test(checkpoint.candidate)&&[8,9,10,11].includes(checkpoint.stage)&&
   gen.test(checkpoint.journalGeneration)&&typeof checkpoint.revision==='string'&&checkpoint.revision.length>0&&
   Number.isFinite(Date.parse(checkpoint.checkpointAt))&&[checkpoint.planHash,checkpoint.binding,checkpoint.inventorySha256,checkpoint.sourceSha256,checkpoint.flagsSha256].every(x=>hash.test(x))&&typeof readPinnedPrivate==='function');
 const pp=ownerPin(policyComment,policyCommentId,'nico-rr006-isolated-policy-pin-v1',[]);
 const sp=ownerPin(stageComment,stageCommentId,'nico-rr006-isolated-stage-pin-v1',['stage','policySha256']);
 check(pp.binding===checkpoint.binding&&sp.binding===checkpoint.binding&&sp.stage===checkpoint.stage&&sp.policySha256===pp.sha256);
 const prefix='nico-release-control/'+attempt+'/evidence/'+checkpoint.binding+'/isolated-business/';
 const pin=p=>({generation:p.generation,sha256:p.sha256});
 async function read(name,p){
   check(exact(p,['generation','sha256'])&&gen.test(p.generation)&&hash.test(p.sha256));
   const b=await readPinnedPrivate(prefix+name,p);
   check(Buffer.isBuffer(b)&&b.length>0&&b.length<=1048576&&digest(b)===p.sha256);
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
 }
 const p=await read('policy',pin(pp));
 check(exact(p,['schema','attempt','mode',...ids,'reviewer','reviewedAt','deferRealBusinessReceipt','stages'])&&
   p.schema==='nico-rr006-isolated-policy-v1'&&p.attempt===attempt&&p.mode===mode&&equal(p,checkpoint,ids)&&
   p.reviewer==='Muse'&&p.deferRealBusinessReceipt===true&&Number.isFinite(Date.parse(p.reviewedAt))&&Date.parse(p.reviewedAt)<=nowMs&&
   Array.isArray(p.stages)&&p.stages.length===4&&p.stages.every((s,i)=>exact(s,['stage','sourceSha256','flagsSha256','isolatedMethod'])&&s.stage===i+8&&hash.test(s.sourceSha256)&&hash.test(s.flagsSha256)&&['mock-service','firebase-emulator'].includes(s.isolatedMethod)));
 const allowed=p.stages[checkpoint.stage-8];
 check(allowed.sourceSha256===checkpoint.sourceSha256&&allowed.flagsSha256===checkpoint.flagsSha256);
 const root='stage-'+checkpoint.stage+'/';
 const m=await read(root+'manifest',pin(sp));
 check(exact(m,['schema','attempt','mode',...ids,...st,'policySha256','isolated','live'])&&m.schema==='nico-rr006-isolated-stage-manifest-v1'&&m.attempt===attempt&&m.mode===mode&&equal(m,checkpoint,[...ids,...st])&&m.policySha256===pp.sha256);
 const isolated=await read(root+'isolated',m.isolated),live=await read(root+'live',m.live);
 check(exact(isolated,['schema',...ids,'stage','sourceSha256','flagsSha256','method','productionMutation','checks'])&&isolated.schema==='nico-rr006-isolated-results-v1'&&equal(isolated,checkpoint,[...ids,'stage','sourceSha256','flagsSha256'])&&isolated.method===allowed.isolatedMethod&&isolated.productionMutation==='NOT_TESTED');
 check(exact(live,['schema',...ids,...st,'mode','observedAt','checks'])&&live.schema==='nico-rr006-live-readonly-results-v1'&&equal(live,checkpoint,[...ids,...st])&&live.mode==='authenticated-production-readonly');
 const {flagsSha256,...identity}=checkpoint;
 const base={attempt,mode,...identity,policySha256:pp.sha256,isolatedEvidenceSha256:m.isolated.sha256,liveEvidenceSha256:m.live.sha256};
 let formalAdoption={};
 if(checkpoint.stage===10){
   check(ownerRiskAdoptionComment&&ownerRiskAdoptionPin&&stage10IndependentReviewPin&&commit.test(reviewedRunnerSha??''));
   formalAdoption={flagsSha256:checkpoint.flagsSha256,...await loadStage10FormalAdoption({
     ownerRiskAdoptionComment,ownerRiskAdoptionPin,stage10IndependentReviewPin,checkpoint,reviewedRunnerSha,
     policySha256:pp.sha256,stageManifestSha256:sp.sha256,
     isolatedEvidenceSha256:m.isolated.sha256,liveEvidenceSha256:m.live.sha256,readPinnedPrivate,nowMs})};
 }else check(ownerRiskAdoptionComment===undefined&&ownerRiskAdoptionPin===undefined&&
   stage10IndependentReviewPin===undefined,'STAGE10_FORMAL_ADOPTION_SCOPE_INVALID');
 const expected={...base,...formalAdoption,authenticatedPolicyVerified:true,actualEvidenceBytesVerified:true,liveObservationVerified:true};
 const receipt={...base,...formalAdoption,liveObservedAt:live.observedAt,productionMutation:'NOT_TESTED',
   deferredRealReceiptRequired:true,isolatedChecks:isolated.checks,liveChecks:live.checks};
 return Object.freeze({...validateIsolatedBusinessCandidate(receipt,expected,nowMs),...formalAdoption,isolatedMethod:isolated.method});
}
