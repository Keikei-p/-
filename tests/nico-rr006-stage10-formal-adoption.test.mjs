import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadStage10FormalAdoption} from '../tools/production/rr006-stage10-formal-adoption.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const nowMs=Date.parse('2026-12-16T20:00:00+09:00');
const checkpoint={candidate:'243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72',planHash:'5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f',
  binding:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',stage:10,
  journalGeneration:'1797396867606473',revision:'submitpartnerworkspacecounts-00007-luq',
  inventorySha256:'1'.repeat(64),checkpointAt:'2026-12-16T18:48:42+09:00',
  sourceSha256:'7fb16e32eff44b330116d4b5b61c3c4f4992706ad42320916414458d853b602a',
  flagsSha256:'06438813146f8976f0bd0dd9e5285f30193b380fcf4649552990757abebbdf7c'};
const reviewedRunnerSha='93a767184e7dcc0fc21fe704d0bcfec8ae3a3036';
function fixture(){
  const statement={schema:'nico-rr006-stage10-owner-risk-adoption-v1',attempt:'rr006-20261210',
    mode:'isolated-plus-live-readonly-v1',candidate:checkpoint.candidate,planHash:checkpoint.planHash,
    binding:checkpoint.binding,stage:10,checkpoint:{...checkpoint},
    isolatedEvidenceSha256:'2'.repeat(64),liveEvidenceSha256:'3'.repeat(64),productionMutation:'NOT_TESTED',
    deferredRealBusinessReceiptRequired:true,residualRiskAccepted:true,
    acceptanceText:'I explicitly accept that productionMutation remains NOT_TESTED and that the real business receipt is deferred.',
    acceptedAt:'2026-12-16T19:20:00+09:00'};
  const body=JSON.stringify(statement,null,2),commentId='7777777777',bodySha=sha(Buffer.from(body));
  const ownerPin={schema:'nico-rr006-stage10-owner-risk-adoption-pin-v1',commentId,
    commentBodySha256:bodySha,generation:'1797397000000001',sha256:''};
  const ownerPrivate={schema:'nico-rr006-stage10-owner-risk-adoption-private-v1',ownerStatement:statement,
    ownerCommentId:commentId,ownerCommentAuthor:'Keikei-p',ownerCommentAuthorId:313776214,
    ownerCommentBodySha256:bodySha,statementSha256:sha(Buffer.from(canonical(statement)))};
  const ownerBytes=Buffer.from(JSON.stringify(ownerPrivate));ownerPin.sha256=sha(ownerBytes);
  const policySha256='4'.repeat(64),stageManifestSha256='5'.repeat(64);
  const review={schema:'nico-rr006-stage10-independent-review-v1',reviewer:'Muse',independentOfImplementation:true,
    result:'PASS',blockingFindings:[],attempt:'rr006-20261210',mode:'isolated-plus-live-readonly-v1',
    candidate:checkpoint.candidate,planHash:checkpoint.planHash,binding:checkpoint.binding,stage:10,reviewedRunnerSha,
    checkpoint:{...checkpoint},policySha256,stageManifestSha256,
    isolatedEvidenceSha256:statement.isolatedEvidenceSha256,liveEvidenceSha256:statement.liveEvidenceSha256,
    ownerRiskAdoption:{commentId,commentBodySha256:bodySha,pinGeneration:ownerPin.generation,
      pinSha256:ownerPin.sha256,statementSha256:ownerPrivate.statementSha256},
    residualRisk:{productionMutation:'NOT_TESTED',deferredRealBusinessReceiptRequired:true,ownerAccepted:true},
    checks:{exactRunnerTree:'PASS',policyPin:'PASS',stagePin:'PASS',evidenceBinding:'PASS',ownerRiskAdoption:'PASS',dataProtection:'PASS'},
    reviewedAt:'2026-12-16T19:30:00+09:00'};
  const reviewBytes=Buffer.from(JSON.stringify(review));
  const reviewPin={schema:'nico-rr006-stage10-independent-review-pin-v1',generation:'1797397000000002',
    sha256:sha(reviewBytes),reviewedRunnerSha};
  const map=new Map([
    ['nico-release-control/rr006-20261210/evidence/'+checkpoint.binding+'/isolated-business/stage-10/owner-risk-adoption',ownerBytes],
    ['nico-release-control/rr006-20261210/evidence/'+checkpoint.binding+'/isolated-business/stage-10/independent-review',reviewBytes]
  ]);
  const readPinnedPrivate=async(path,pin)=>{const bytes=map.get(path);assert.ok(bytes,'unexpected private path '+path);assert.equal(sha(bytes),pin.sha256);return bytes;};
  const comment={id:Number(commentId),issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832',
    user:{login:'Keikei-p',id:313776214},body};
  return {statement,comment,ownerPin,reviewPin,ownerPrivate,review,ownerBytes,reviewBytes,
    readPinnedPrivate,policySha256,stageManifestSha256};
}
function replaceOwnerStatement(f,statement){
  f.statement=statement;f.comment.body=JSON.stringify(statement);
  f.ownerPin.commentBodySha256=sha(Buffer.from(f.comment.body));
}
const args=f=>({ownerRiskAdoptionComment:f.comment,ownerRiskAdoptionPin:f.ownerPin,
  stage10IndependentReviewPin:f.reviewPin,checkpoint,reviewedRunnerSha,policySha256:f.policySha256,
  stageManifestSha256:f.stageManifestSha256,isolatedEvidenceSha256:f.statement.isolatedEvidenceSha256,
  liveEvidenceSha256:f.statement.liveEvidenceSha256,readPinnedPrivate:f.readPinnedPrivate,nowMs});
test('Stage10 formal adoption passes only with Owner comment, private pin, and MUSE review all bound',async()=>{
  const f=fixture(),result=await loadStage10FormalAdoption(args(f));
  assert.equal(result.ownerRiskAdoptionVerified,true);assert.equal(result.ownerAcceptedDeferredMutation,true);
  assert.equal(result.stage10IndependentReviewVerified,true);
  assert.equal(result.stage10IndependentReviewReviewedRunnerSha,reviewedRunnerSha);
});
test('reject non-Owner author',async()=>{const f=fixture();f.comment.user.login='someone-else';await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_OWNER_COMMENT_AUTHORITY_INVALID/)});
test('reject wrong Owner id',async()=>{const f=fixture();f.comment.user.id=1;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_OWNER_COMMENT_AUTHORITY_INVALID/)});
test('reject wrong issue',async()=>{const f=fixture();f.comment.issue_url='https://api.github.com/repos/Keikei-p/-/issues/831';await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_OWNER_COMMENT_AUTHORITY_INVALID/)});
test('reject comment body hash mismatch',async()=>{const f=fixture();f.comment.body+=' ';await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_OWNER_COMMENT_AUTHORITY_INVALID/)});
test('reject missing explicit residual-risk acceptance',async()=>{const f=fixture();const s={...f.statement,residualRiskAccepted:false};replaceOwnerStatement(f,s);await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_FORMAL_ADOPTION_INVALID/)});
test('reject production mutation claimed as tested',async()=>{const f=fixture();const s={...f.statement,productionMutation:'PASS'};replaceOwnerStatement(f,s);await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_FORMAL_ADOPTION_INVALID/)});
test('reject mismatched three-flag hash',async()=>{const f=fixture();const s={...f.statement,checkpoint:{...f.statement.checkpoint,flagsSha256:'9'.repeat(64)}};replaceOwnerStatement(f,s);await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_FORMAL_ADOPTION_INVALID/)});
test('reject private owner artifact with wrong comment body SHA',async()=>{const f=fixture();const bad={...f.ownerPrivate,ownerCommentBodySha256:'8'.repeat(64)};const bytes=Buffer.from(JSON.stringify(bad));f.ownerPin.sha256=sha(bytes);f.readPinnedPrivate=async(path)=>bytes;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_OWNER_PRIVATE_BINDING_MISMATCH/)});
test('reject MUSE review for a different runner',async()=>{const f=fixture();const review={...f.review,reviewedRunnerSha:'a'.repeat(40)};const bytes=Buffer.from(JSON.stringify(review));f.reviewPin.sha256=sha(bytes);f.readPinnedPrivate=async(path)=>path.endsWith('owner-risk-adoption')?f.ownerBytes:bytes;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID/)});
test('reject MUSE review with a blocking finding',async()=>{const f=fixture();const review={...f.review,blockingFindings:['UNVERIFIED']};const bytes=Buffer.from(JSON.stringify(review));f.reviewPin.sha256=sha(bytes);f.readPinnedPrivate=async(path)=>path.endsWith('owner-risk-adoption')?f.ownerBytes:bytes;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID/)});
test('reject MUSE review when Stage10 policy pin differs',async()=>{const f=fixture();const review={...f.review,policySha256:'9'.repeat(64)};const bytes=Buffer.from(JSON.stringify(review));f.reviewPin.sha256=sha(bytes);f.readPinnedPrivate=async(path)=>path.endsWith('owner-risk-adoption')?f.ownerBytes:bytes;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID/)});
test('reject MUSE review with an incomplete check set',async()=>{const f=fixture();const review={...f.review,checks:{...f.review.checks,stagePin:'NOT_REVIEWED'}};const bytes=Buffer.from(JSON.stringify(review));f.reviewPin.sha256=sha(bytes);f.readPinnedPrivate=async(path)=>path.endsWith('owner-risk-adoption')?f.ownerBytes:bytes;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID/)});
test('reject deferred real-business receipt being silently cleared',async()=>{const f=fixture();const review={...f.review,residualRisk:{...f.review.residualRisk,deferredRealBusinessReceiptRequired:false}};const bytes=Buffer.from(JSON.stringify(review));f.reviewPin.sha256=sha(bytes);f.readPinnedPrivate=async(path)=>path.endsWith('owner-risk-adoption')?f.ownerBytes:bytes;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID/)});
test('reject future-dated MUSE review',async()=>{const f=fixture();const review={...f.review,reviewedAt:'2026-12-17T00:00:00+09:00'};const bytes=Buffer.from(JSON.stringify(review));f.reviewPin.sha256=sha(bytes);f.readPinnedPrivate=async(path)=>path.endsWith('owner-risk-adoption')?f.ownerBytes:bytes;await assert.rejects(loadStage10FormalAdoption(args(f)),/STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID/)});
