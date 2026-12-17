import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadIsolatedBusinessEvidence} from '../tools/production/rr006-isolated-business-evidence.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const nowMs=Date.parse('2026-12-16T20:00:00+09:00');
const checkpoint={candidate:'243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72',
  planHash:'5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f',
  binding:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',stage:10,
  revision:'submitpartnerworkspacecounts-00007-luq',inventorySha256:'1'.repeat(64),journalGeneration:'1797396867606473',
  checkpointAt:'2026-12-16T18:48:42+09:00',sourceSha256:'7fb16e32eff44b330116d4b5b61c3c4f4992706ad42320916414458d853b602a',
  flagsSha256:'06438813146f8976f0bd0dd9e5285f30193b380fcf4649552990757abebbdf7c'};
const reviewedRunnerSha='93a767184e7dcc0fc21fe704d0bcfec8ae3a3036';
function fixture(){
 const map=new Map(),prefix='nico-release-control/rr006-20261210/evidence/'+checkpoint.binding+'/isolated-business/';let n=1797397000000000;
 const put=(name,value)=>{const bytes=Buffer.from(JSON.stringify(value));const pin={generation:String(++n),sha256:sha(bytes)};map.set(prefix+name,bytes);return pin;};
 const policy={schema:'nico-rr006-isolated-policy-v1',attempt:'rr006-20261210',mode:'isolated-plus-live-readonly-v1',
  candidate:checkpoint.candidate,planHash:checkpoint.planHash,binding:checkpoint.binding,reviewer:'Muse',
  reviewedAt:'2026-12-16T19:00:00+09:00',deferRealBusinessReceipt:true,
  stages:[8,9,10,11].map(stage=>({stage,sourceSha256:checkpoint.sourceSha256,flagsSha256:checkpoint.flagsSha256,isolatedMethod:'mock-service'}))};
 const pp=put('policy',policy);
 const isolated={schema:'nico-rr006-isolated-results-v1',candidate:checkpoint.candidate,planHash:checkpoint.planHash,
  binding:checkpoint.binding,stage:10,sourceSha256:checkpoint.sourceSha256,flagsSha256:checkpoint.flagsSha256,
  method:'mock-service',productionMutation:'NOT_TESTED',checks:{versionAndAudit:'PASS',otherDataPreserved:'PASS',
    unauthorizedWriteDenied:'PASS',individualSaveReadback:'PASS'}};
 const live={schema:'nico-rr006-live-readonly-results-v1',...checkpoint,mode:'authenticated-production-readonly',
  observedAt:'2026-12-16T19:30:00+09:00',checks:{existingLogin:'PASS',selfRead:'PASS',partnerCountRead:'PASS',
    financeBoundary:'PASS',sourceAndFlags:'PASS',inventory:'PASS'}};
 const ip=put('stage-10/isolated',isolated),lp=put('stage-10/live',live);
 const manifest={schema:'nico-rr006-isolated-stage-manifest-v1',attempt:'rr006-20261210',mode:'isolated-plus-live-readonly-v1',
  ...checkpoint,policySha256:pp.sha256,isolated:ip,live:lp};
 const mp=put('stage-10/manifest',manifest);
 const comment=(id,body)=>({id:Number(id),user:{login:'Keikei-p',id:313776214},
  issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832',body:JSON.stringify(body)});
 const policyComment=comment('1',{schema:'nico-rr006-isolated-policy-pin-v1',binding:checkpoint.binding,...pp});
 const stageComment=comment('2',{schema:'nico-rr006-isolated-stage-pin-v1',binding:checkpoint.binding,stage:10,
  policySha256:pp.sha256,...mp});
 const ownerStatement={schema:'nico-rr006-stage10-owner-risk-adoption-v1',attempt:'rr006-20261210',
  mode:'isolated-plus-live-readonly-v1',candidate:checkpoint.candidate,planHash:checkpoint.planHash,
  binding:checkpoint.binding,stage:10,checkpoint:{...checkpoint},isolatedEvidenceSha256:ip.sha256,
  liveEvidenceSha256:lp.sha256,productionMutation:'NOT_TESTED',deferredRealBusinessReceiptRequired:true,
  residualRiskAccepted:true,acceptanceText:'I explicitly accept that productionMutation remains NOT_TESTED and that the real business receipt is deferred.',
  acceptedAt:'2026-12-16T19:20:00+09:00'};
 const ownerComment=comment('7777777777',ownerStatement),ownerBodySha=sha(Buffer.from(ownerComment.body));
 const ownerPrivate={schema:'nico-rr006-stage10-owner-risk-adoption-private-v1',ownerStatement,
  ownerCommentId:'7777777777',ownerCommentAuthor:'Keikei-p',ownerCommentAuthorId:313776214,
  ownerCommentBodySha256:ownerBodySha,statementSha256:sha(Buffer.from(canonical(ownerStatement)))};
 const ownerPin=put('stage-10/owner-risk-adoption',ownerPrivate);
 const ownerRiskAdoptionPin={schema:'nico-rr006-stage10-owner-risk-adoption-pin-v1',commentId:'7777777777',
  commentBodySha256:ownerBodySha,...ownerPin};
 const review={schema:'nico-rr006-stage10-independent-review-v1',reviewer:'Muse',independentOfImplementation:true,
  result:'PASS',blockingFindings:[],attempt:'rr006-20261210',mode:'isolated-plus-live-readonly-v1',
  candidate:checkpoint.candidate,planHash:checkpoint.planHash,binding:checkpoint.binding,stage:10,reviewedRunnerSha,
  checkpoint:{...checkpoint},policySha256:pp.sha256,stageManifestSha256:mp.sha256,
  isolatedEvidenceSha256:ip.sha256,liveEvidenceSha256:lp.sha256,
  ownerRiskAdoption:{commentId:'7777777777',commentBodySha256:ownerBodySha,pinGeneration:ownerPin.generation,
    pinSha256:ownerPin.sha256,statementSha256:ownerPrivate.statementSha256},
  residualRisk:{productionMutation:'NOT_TESTED',deferredRealBusinessReceiptRequired:true,ownerAccepted:true},
  checks:{exactRunnerTree:'PASS',policyPin:'PASS',stagePin:'PASS',evidenceBinding:'PASS',ownerRiskAdoption:'PASS',dataProtection:'PASS'},
  reviewedAt:'2026-12-16T19:40:00+09:00'};
 const reviewPin=put('stage-10/independent-review',review);
 const stage10IndependentReviewPin={schema:'nico-rr006-stage10-independent-review-pin-v1',...reviewPin,reviewedRunnerSha};
 const readPinnedPrivate=async(path,pin)=>{const bytes=map.get(path);assert.ok(bytes,'missing '+path);assert.equal(sha(bytes),pin.sha256);return bytes;};
 return {args:{policyComment,policyCommentId:'1',stageComment,stageCommentId:'2',checkpoint,
   ownerRiskAdoptionComment:ownerComment,ownerRiskAdoptionPin,stage10IndependentReviewPin,reviewedRunnerSha,
   readPinnedPrivate,nowMs},map};
}
test('Stage10 evidence loader accepts only a fully bound Owner adoption and MUSE review',async()=>{
 const f=fixture(),out=await loadIsolatedBusinessEvidence(f.args);
 assert.equal(out.stage,10);assert.equal(out.stage10FormalAcceptance,'PASS');
 assert.equal(out.ownerAdoptionCommentId,'7777777777');assert.equal(out.stage10IndependentReviewVerified,true);
 assert.equal(out.productionMutation,'NOT_TESTED');assert.equal(out.deferredRealReceiptRequired,true);
});
test('Stage10 evidence loader stops when Owner adoption is absent',async()=>{
 const f=fixture();delete f.args.ownerRiskAdoptionComment;delete f.args.ownerRiskAdoptionPin;
 await assert.rejects(loadIsolatedBusinessEvidence(f.args),/ISOLATED_EVIDENCE_ORIGINAL_REQUIRED/);
});
test('Stage10 evidence loader stops when MUSE review pin is absent',async()=>{
 const f=fixture();delete f.args.stage10IndependentReviewPin;
 await assert.rejects(loadIsolatedBusinessEvidence(f.args),/ISOLATED_EVIDENCE_ORIGINAL_REQUIRED/);
});
test('Stage10 evidence loader stops when three-flag hash differs from Owner statement',async()=>{
 const f=fixture();const body=JSON.parse(f.args.ownerRiskAdoptionComment.body);body.checkpoint.flagsSha256='9'.repeat(64);
 f.args.ownerRiskAdoptionComment.body=JSON.stringify(body);
 await assert.rejects(loadIsolatedBusinessEvidence(f.args));
});
test('Stage10 evidence loader stops when MUSE review binds another stage manifest',async()=>{
 const f=fixture(),path='nico-release-control/rr006-20261210/evidence/'+checkpoint.binding+'/isolated-business/stage-10/independent-review';
 const review=JSON.parse(f.map.get(path).toString());review.stageManifestSha256='9'.repeat(64);
 const bytes=Buffer.from(JSON.stringify(review));f.map.set(path,bytes);f.args.stage10IndependentReviewPin.sha256=sha(bytes);
 await assert.rejects(loadIsolatedBusinessEvidence(f.args),/STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID/);
});
