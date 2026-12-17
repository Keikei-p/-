// DRAFT ONLY: not imported by the production runner. The expected object MUST be built by a separately reviewed authenticated policy/evidence loader, never from the submitted receipt. No production-write proof is emitted.
export function validateIsolatedBusinessCandidate(receipt, expected, nowMs=Date.now()) {
  const fail=()=>{throw Error('ISOLATED_BUSINESS_EVIDENCE_NOT_VERIFIED')};
  const hash=/^[a-f0-9]{64}$/, sha=/^[a-f0-9]{40}$/, gen=/^[1-9][0-9]*$/;
  const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
  const own=(x,k)=>Object.prototype.hasOwnProperty.call(x,k);
  const exact=(x,keys)=>object(x)&&Object.keys(x).sort().join(',')===keys.slice().sort().join(',');
  const pass=(x,keys)=>exact(x,keys)&&keys.every(k=>own(x,k)&&x[k]==='PASS');
  if(!object(expected)||!object(receipt)||expected.attempt!=='rr006-20261210'||
    ![8,9,10,11].includes(expected.stage)||expected.mode!=='isolated-plus-live-readonly-v1'||
    expected.authenticatedPolicyVerified!==true||expected.actualEvidenceBytesVerified!==true||
    expected.liveObservationVerified!==true)fail();
  const ownerFields=['flagsSha256','ownerRiskAdoptionVerified','ownerAcceptedDeferredMutation','ownerAdoptionCommentId',
    'ownerAdoptionCommentAuthor','ownerAdoptionCommentAuthorId','ownerAdoptionCommentBodySha256',
    'ownerRiskAdoptionGeneration','ownerRiskAdoptionSha256','ownerRiskAdoptionStatementSha256',
    'stage10IndependentReviewVerified','stage10IndependentReviewGeneration','stage10IndependentReviewSha256',
    'stage10IndependentReviewReviewedRunnerSha','stage10IndependentReviewReviewer','stage10IndependentReviewReviewedAt'];
  if(expected.stage===10){
    if(expected.ownerRiskAdoptionVerified!==true||expected.ownerAcceptedDeferredMutation!==true||
      expected.ownerAdoptionCommentAuthor!=='Keikei-p'||expected.ownerAdoptionCommentAuthorId!==313776214||
      !gen.test(expected.ownerAdoptionCommentId??'')||!gen.test(expected.ownerRiskAdoptionGeneration??'')||
      !hash.test(expected.flagsSha256??'')||!hash.test(expected.ownerAdoptionCommentBodySha256??'')||
      !hash.test(expected.ownerRiskAdoptionSha256??'')||!hash.test(expected.ownerRiskAdoptionStatementSha256??'')||
      expected.stage10IndependentReviewVerified!==true||!gen.test(expected.stage10IndependentReviewGeneration??'')||
      !hash.test(expected.stage10IndependentReviewSha256??'')||!sha.test(expected.stage10IndependentReviewReviewedRunnerSha??'')||
      expected.stage10IndependentReviewReviewer!=='Muse'||
      !Number.isFinite(Date.parse(expected.stage10IndependentReviewReviewedAt))||
      Date.parse(expected.stage10IndependentReviewReviewedAt)>nowMs)fail();
  }else if(ownerFields.some(k=>own(expected,k)||own(receipt,k)))fail();
  const identity=['attempt','mode','stage','candidate','planHash','binding','revision','inventorySha256','journalGeneration',
    'checkpointAt','sourceSha256','isolatedEvidenceSha256','liveEvidenceSha256','policySha256',
    ...(expected.stage===10?ownerFields:[])];
  if(!identity.every(k=>own(expected,k)&&own(receipt,k)&&receipt[k]===expected[k])||
    !sha.test(expected.candidate)||!gen.test(expected.journalGeneration)||typeof expected.revision!=='string'||!expected.revision||
    !['planHash','binding','inventorySha256','sourceSha256','isolatedEvidenceSha256','liveEvidenceSha256','policySha256'].every(k=>hash.test(expected[k])))fail();
  const checkpoint=Date.parse(expected.checkpointAt),observed=Date.parse(receipt.liveObservedAt);
  if(!Number.isFinite(nowMs)||!Number.isFinite(checkpoint)||!Number.isFinite(observed)||observed<checkpoint||observed>nowMs||
     receipt.productionMutation!=='NOT_TESTED'||receipt.deferredRealReceiptRequired!==true)fail();
  const specific={8:['regularSaveReadback'],9:['correctionReaggregation','legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility'],10:['individualSaveReadback'],11:['individualCorrectionReaggregation']};
  const live=['existingLogin','selfRead','partnerCountRead','financeBoundary','sourceAndFlags','inventory'];
  if(expected.stage===9)live.push('compatibleReadersAndRankings');
  if(!exact(receipt,[...identity,'liveObservedAt','productionMutation','deferredRealReceiptRequired','isolatedChecks','liveChecks'])||
     !pass(receipt.isolatedChecks,['versionAndAudit','otherDataPreserved','unauthorizedWriteDenied',...specific[expected.stage]])||
     !pass(receipt.liveChecks,live))fail();
  return Object.freeze({mode:receipt.mode,stage:receipt.stage,isolatedVerification:'PASS',liveReadOnlyVerification:'PASS',
    ...(expected.stage===10?{stage10FormalAcceptance:'PASS',ownerRiskAdoptionVerified:true,
      stage10IndependentReviewVerified:true}:{}),
    productionMutation:'NOT_TESTED',deferredRealReceiptRequired:true});
}
