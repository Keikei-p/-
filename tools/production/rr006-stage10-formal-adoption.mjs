import {createHash} from 'node:crypto';

const attempt='rr006-20261210';
const mode='isolated-plus-live-readonly-v1';
const issue='https://api.github.com/repos/Keikei-p/-/issues/832';
const ownerLogin='Keikei-p', ownerId=313776214;
const ownerCommentSchema='nico-rr006-stage10-owner-risk-adoption-v1';
const ownerPinSchema='nico-rr006-stage10-owner-risk-adoption-pin-v1';
const reviewPinSchema='nico-rr006-stage10-independent-review-pin-v1';
const reviewSchema='nico-rr006-stage10-independent-review-v1';
const acceptanceText='I explicitly accept that productionMutation remains NOT_TESTED and that the real business receipt is deferred.';
const hash=/^[a-f0-9]{64}$/;
const generation=/^[1-9][0-9]*$/;
const commit=/^[a-f0-9]{40}$/;
const check=(value,code='STAGE10_FORMAL_ADOPTION_INVALID')=>{if(!value)throw Error(code)};
const exact=(value,keys)=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).sort().join(',')===keys.slice().sort().join(',');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function canonical(value){
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
const statementKeys=['schema','attempt','mode','candidate','planHash','binding','stage','checkpoint',
  'isolatedEvidenceSha256','liveEvidenceSha256','productionMutation','deferredRealBusinessReceiptRequired',
  'residualRiskAccepted','acceptanceText','acceptedAt'];
const checkpointKeys=['candidate','planHash','binding','stage','revision','inventorySha256','journalGeneration',
  'checkpointAt','sourceSha256','flagsSha256'];
const ownerPrivateKeys=['schema','ownerStatement','ownerCommentId','ownerCommentAuthor','ownerCommentAuthorId',
  'ownerCommentBodySha256','statementSha256'];
const reviewKeys=['schema','reviewer','independentOfImplementation','result','blockingFindings','attempt','mode',
  'candidate','planHash','binding','stage','reviewedRunnerSha','checkpoint','policySha256','stageManifestSha256',
  'isolatedEvidenceSha256','liveEvidenceSha256','ownerRiskAdoption','residualRisk','checks','reviewedAt'];
const reviewOwnerKeys=['commentId','commentBodySha256','pinGeneration','pinSha256','statementSha256'];
const reviewRiskKeys=['productionMutation','deferredRealBusinessReceiptRequired','ownerAccepted'];
const reviewCheckKeys=['exactRunnerTree','policyPin','stagePin','evidenceBinding','ownerRiskAdoption','dataProtection'];
function pickCheckpoint(cp){return Object.fromEntries(checkpointKeys.map(k=>[k,cp?.[k]]));}
function validateCheckpoint(cp){
  check(cp&&exact(cp,checkpointKeys)&&commit.test(cp.candidate??'')&&hash.test(cp.planHash??'')&&
    hash.test(cp.binding??'')&&cp.stage===10&&generation.test(cp.journalGeneration??'')&&
    typeof cp.revision==='string'&&cp.revision.length>0&&Number.isFinite(Date.parse(cp.checkpointAt))&&
    ['inventorySha256','sourceSha256','flagsSha256'].every(k=>hash.test(cp[k]??'')));
}
function validateIdentity(statement,checkpoint,checkpointView,isolatedEvidenceSha256,liveEvidenceSha256,nowMs){
  check(exact(statement,statementKeys)&&statement.schema===ownerCommentSchema&&statement.attempt===attempt&&
    statement.mode===mode&&statement.candidate===checkpoint.candidate&&statement.planHash===checkpoint.planHash&&
    statement.binding===checkpoint.binding&&statement.stage===10&&exact(statement.checkpoint,checkpointKeys)&&
    checkpointKeys.every(k=>statement.checkpoint[k]===checkpointView[k])&&
    statement.isolatedEvidenceSha256===isolatedEvidenceSha256&&statement.liveEvidenceSha256===liveEvidenceSha256&&
    hash.test(statement.isolatedEvidenceSha256??'')&&hash.test(statement.liveEvidenceSha256??'')&&
    statement.productionMutation==='NOT_TESTED'&&statement.deferredRealBusinessReceiptRequired===true&&
    statement.residualRiskAccepted===true&&statement.acceptanceText===acceptanceText&&
    Number.isFinite(Date.parse(statement.acceptedAt))&&Date.parse(statement.acceptedAt)>=Date.parse(checkpoint.checkpointAt)&&
    Date.parse(statement.acceptedAt)<=nowMs);
}
export async function loadStage10OwnerRiskAdoption({comment,pin,checkpoint,isolatedEvidenceSha256,
  liveEvidenceSha256,readPinnedPrivate,nowMs=Date.now()}){
  const checkpointView=pickCheckpoint(checkpoint);
  validateCheckpoint(checkpointView);
  check(checkpoint.stage===10&&typeof readPinnedPrivate==='function');
  check(exact(pin,['schema','commentId','commentBodySha256','generation','sha256'])&&
    pin.schema===ownerPinSchema&&generation.test(pin.commentId??'')&&
    hash.test(pin.commentBodySha256??'')&&generation.test(pin.generation??'')&&hash.test(pin.sha256??''));
  check(comment?.user?.login===ownerLogin&&comment.user.id===ownerId&&comment.issue_url===issue&&
    String(comment.id)===pin.commentId&&typeof comment.body==='string'&&comment.body.length>0&&
    digest(Buffer.from(comment.body,'utf8'))===pin.commentBodySha256,'STAGE10_OWNER_COMMENT_AUTHORITY_INVALID');
  let statement;
  try{statement=JSON.parse(comment.body.trim());}catch{throw Error('STAGE10_OWNER_COMMENT_JSON_INVALID');}
  validateIdentity(statement,checkpoint,checkpointView,isolatedEvidenceSha256,liveEvidenceSha256,nowMs);
  const object='nico-release-control/'+attempt+'/evidence/'+checkpoint.binding+
    '/isolated-business/stage-10/owner-risk-adoption';
  const bytes=await readPinnedPrivate(object,{generation:pin.generation,sha256:pin.sha256});
  check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=65536&&digest(bytes)===pin.sha256,
    'STAGE10_OWNER_PRIVATE_PIN_MISMATCH');
  let privateRecord;
  try{privateRecord=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{throw Error('STAGE10_OWNER_PRIVATE_JSON_INVALID');}
  const bodySha=digest(Buffer.from(comment.body,'utf8'));
  const statementSha=digest(Buffer.from(canonical(statement),'utf8'));
  check(exact(privateRecord,ownerPrivateKeys)&&privateRecord.schema==='nico-rr006-stage10-owner-risk-adoption-private-v1'&&
    canonical(privateRecord.ownerStatement)===canonical(statement)&&
    privateRecord.ownerCommentId===pin.commentId&&privateRecord.ownerCommentAuthor===ownerLogin&&
    privateRecord.ownerCommentAuthorId===ownerId&&privateRecord.ownerCommentBodySha256===bodySha&&
    privateRecord.statementSha256===statementSha,'STAGE10_OWNER_PRIVATE_BINDING_MISMATCH');
  return Object.freeze({ownerRiskAdoptionVerified:true,ownerAcceptedDeferredMutation:true,
    ownerAdoptionCommentId:pin.commentId,ownerAdoptionCommentAuthor:ownerLogin,
    ownerAdoptionCommentAuthorId:ownerId,ownerAdoptionCommentBodySha256:bodySha,
    ownerRiskAdoptionGeneration:pin.generation,ownerRiskAdoptionSha256:pin.sha256,
    ownerRiskAdoptionStatementSha256:statementSha});
}
export async function loadStage10IndependentReview({pin,checkpoint,reviewedRunnerSha,policySha256,
  stageManifestSha256,isolatedEvidenceSha256,liveEvidenceSha256,ownerAdoption,
  readPinnedPrivate,nowMs=Date.now()}){
  const checkpointView=pickCheckpoint(checkpoint);
  validateCheckpoint(checkpointView);
  check(checkpoint.stage===10&&commit.test(reviewedRunnerSha??'')&&hash.test(policySha256??'')&&
    hash.test(stageManifestSha256??'')&&hash.test(isolatedEvidenceSha256??'')&&
    hash.test(liveEvidenceSha256??'')&&ownerAdoption?.ownerRiskAdoptionVerified===true&&
    typeof readPinnedPrivate==='function');
  check(exact(pin,['schema','generation','sha256','reviewedRunnerSha'])&&pin.schema===reviewPinSchema&&
    generation.test(pin.generation??'')&&hash.test(pin.sha256??'')&&pin.reviewedRunnerSha===reviewedRunnerSha,
    'STAGE10_MUSE_REVIEW_PIN_INVALID');
  const object='nico-release-control/'+attempt+'/evidence/'+checkpoint.binding+
    '/isolated-business/stage-10/independent-review';
  const bytes=await readPinnedPrivate(object,{generation:pin.generation,sha256:pin.sha256});
  check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=131072&&digest(bytes)===pin.sha256,
    'STAGE10_MUSE_REVIEW_PRIVATE_PIN_MISMATCH');
  let review;
  try{review=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}
  catch{throw Error('STAGE10_MUSE_REVIEW_JSON_INVALID');}
  const ownerScope={commentId:ownerAdoption.ownerAdoptionCommentId,
    commentBodySha256:ownerAdoption.ownerAdoptionCommentBodySha256,
    pinGeneration:ownerAdoption.ownerRiskAdoptionGeneration,
    pinSha256:ownerAdoption.ownerRiskAdoptionSha256,
    statementSha256:ownerAdoption.ownerRiskAdoptionStatementSha256};
  const risk={productionMutation:'NOT_TESTED',deferredRealBusinessReceiptRequired:true,ownerAccepted:true};
  check(exact(review,reviewKeys)&&review.schema===reviewSchema&&review.reviewer==='Muse'&&
    review.independentOfImplementation===true&&review.result==='PASS'&&Array.isArray(review.blockingFindings)&&
    review.blockingFindings.length===0&&review.attempt===attempt&&review.mode===mode&&
    review.candidate===checkpoint.candidate&&review.planHash===checkpoint.planHash&&review.binding===checkpoint.binding&&
    review.stage===10&&review.reviewedRunnerSha===reviewedRunnerSha&&exact(review.checkpoint,checkpointKeys)&&
    checkpointKeys.every(k=>review.checkpoint[k]===checkpointView[k])&&review.policySha256===policySha256&&
    review.stageManifestSha256===stageManifestSha256&&review.isolatedEvidenceSha256===isolatedEvidenceSha256&&
    review.liveEvidenceSha256===liveEvidenceSha256&&exact(review.ownerRiskAdoption,reviewOwnerKeys)&&
    reviewOwnerKeys.every(k=>review.ownerRiskAdoption[k]===ownerScope[k])&&
    exact(review.residualRisk,reviewRiskKeys)&&reviewRiskKeys.every(k=>review.residualRisk[k]===risk[k])&&
    exact(review.checks,reviewCheckKeys)&&reviewCheckKeys.every(k=>review.checks[k]==='PASS')&&
    Number.isFinite(Date.parse(review.reviewedAt))&&Date.parse(review.reviewedAt)>=Date.parse(checkpoint.checkpointAt)&&
    Date.parse(review.reviewedAt)<=nowMs,'STAGE10_MUSE_INDEPENDENT_REVIEW_INVALID');
  return Object.freeze({stage10IndependentReviewVerified:true,
    stage10IndependentReviewGeneration:pin.generation,stage10IndependentReviewSha256:pin.sha256,
    stage10IndependentReviewReviewedRunnerSha:reviewedRunnerSha,
    stage10IndependentReviewReviewer:'Muse',stage10IndependentReviewReviewedAt:review.reviewedAt});
}
export async function loadStage10FormalAdoption(args){
  const ownerAdoption=await loadStage10OwnerRiskAdoption({comment:args.ownerRiskAdoptionComment,
    pin:args.ownerRiskAdoptionPin,checkpoint:args.checkpoint,
    isolatedEvidenceSha256:args.isolatedEvidenceSha256,liveEvidenceSha256:args.liveEvidenceSha256,
    readPinnedPrivate:args.readPinnedPrivate,nowMs:args.nowMs});
  const review=await loadStage10IndependentReview({pin:args.stage10IndependentReviewPin,
    checkpoint:args.checkpoint,reviewedRunnerSha:args.reviewedRunnerSha,policySha256:args.policySha256,
    stageManifestSha256:args.stageManifestSha256,isolatedEvidenceSha256:args.isolatedEvidenceSha256,
    liveEvidenceSha256:args.liveEvidenceSha256,ownerAdoption,readPinnedPrivate:args.readPinnedPrivate,
    nowMs:args.nowMs});
  return Object.freeze({...ownerAdoption,...review});
}
