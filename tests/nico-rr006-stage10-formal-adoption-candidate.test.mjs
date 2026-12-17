import test from 'node:test';
import assert from 'node:assert/strict';
import {validateIsolatedBusinessCandidate} from '../tools/production/rr006-isolated-business-candidate.mjs';
const base=(stage)=>({attempt:'rr006-20261210',mode:'isolated-plus-live-readonly-v1',stage,
  candidate:'243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72',planHash:'5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f',
  binding:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',
  revision:'submitpartnerworkspacecounts-00007-luq',inventorySha256:'1'.repeat(64),journalGeneration:'1797396867606473',
  checkpointAt:'2026-12-16T18:48:42+09:00',sourceSha256:'7fb16e32eff44b330116d4b5b61c3c4f4992706ad42320916414458d853b602a',
  isolatedEvidenceSha256:'2'.repeat(64),liveEvidenceSha256:'3'.repeat(64),policySha256:'4'.repeat(64),
  authenticatedPolicyVerified:true,actualEvidenceBytesVerified:true,liveObservationVerified:true});
const owner={flagsSha256:'06438813146f8976f0bd0dd9e5285f30193b380fcf4649552990757abebbdf7c',
  ownerRiskAdoptionVerified:true,ownerAcceptedDeferredMutation:true,ownerAdoptionCommentId:'7777777777',
  ownerAdoptionCommentAuthor:'Keikei-p',ownerAdoptionCommentAuthorId:313776214,ownerAdoptionCommentBodySha256:'5'.repeat(64),
  ownerRiskAdoptionGeneration:'1797397000000001',ownerRiskAdoptionSha256:'6'.repeat(64),ownerRiskAdoptionStatementSha256:'7'.repeat(64),
  stage10IndependentReviewVerified:true,stage10IndependentReviewGeneration:'1797397000000002',
  stage10IndependentReviewSha256:'8'.repeat(64),stage10IndependentReviewReviewedRunnerSha:'93a767184e7dcc0fc21fe704d0bcfec8ae3a3036',
  stage10IndependentReviewReviewer:'Muse',stage10IndependentReviewReviewedAt:'2026-12-16T19:30:00+09:00'};
function receipt(stage){
  const expected={...base(stage),...(stage===10?owner:{})};
  const specific={8:['regularSaveReadback'],9:['correctionReaggregation','legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility'],
    10:['individualSaveReadback'],11:['individualCorrectionReaggregation']}[stage];
  const live=['existingLogin','selfRead','partnerCountRead','financeBoundary','sourceAndFlags','inventory',...(stage===9?['compatibleReadersAndRankings']:[])];
  const identity=['attempt','mode','stage','candidate','planHash','binding','revision','inventorySha256','journalGeneration',
    'checkpointAt','sourceSha256','isolatedEvidenceSha256','liveEvidenceSha256','policySha256',...(stage===10?Object.keys(owner):[])];
  const receiptBase=Object.fromEntries(identity.map(k=>[k,expected[k]]));
  return {expected,receipt:{...receiptBase,liveObservedAt:'2026-12-16T19:40:00+09:00',productionMutation:'NOT_TESTED',
    deferredRealReceiptRequired:true,isolatedChecks:{versionAndAudit:'PASS',otherDataPreserved:'PASS',unauthorizedWriteDenied:'PASS',
      ...Object.fromEntries(specific.map(k=>[k,'PASS']))},liveChecks:Object.fromEntries(live.map(k=>[k,'PASS']))}};
}
const now=Date.parse('2026-12-16T20:00:00+09:00');
test('Stage10 candidate requires verified Owner adoption and MUSE independent review',()=>{
  const f=receipt(10);assert.equal(validateIsolatedBusinessCandidate(f.receipt,f.expected,now).stage10FormalAcceptance,'PASS');
});
test('Stage10 candidate rejects synthetic owner acceptance',()=>{
  const f=receipt(10);delete f.expected.ownerRiskAdoptionVerified;delete f.receipt.ownerRiskAdoptionVerified;
  assert.throws(()=>validateIsolatedBusinessCandidate(f.receipt,f.expected,now));
});
test('Stage10 candidate rejects missing MUSE review pin',()=>{
  const f=receipt(10);delete f.expected.stage10IndependentReviewSha256;delete f.receipt.stage10IndependentReviewSha256;
  assert.throws(()=>validateIsolatedBusinessCandidate(f.receipt,f.expected,now));
});
test('Stage10 candidate rejects altered Owner comment body SHA',()=>{
  const f=receipt(10);f.receipt.ownerAdoptionCommentBodySha256='9'.repeat(64);
  assert.throws(()=>validateIsolatedBusinessCandidate(f.receipt,f.expected,now));
});
test('Stage10 candidate rejects a different reviewed runner',()=>{
  const f=receipt(10);f.receipt.stage10IndependentReviewReviewedRunnerSha='a'.repeat(40);
  assert.throws(()=>validateIsolatedBusinessCandidate(f.receipt,f.expected,now));
});
test('non-Stage10 candidates remain independent of Stage10 adoption',()=>{
  for(const stage of [8,9,11]){const f=receipt(stage);assert.equal(validateIsolatedBusinessCandidate(f.receipt,f.expected,now).isolatedVerification,'PASS');}
});
test('non-Stage10 candidate rejects injected Stage10 adoption fields',()=>{
  const f=receipt(9);f.expected.ownerRiskAdoptionVerified=true;f.receipt.ownerRiskAdoptionVerified=true;
  assert.throws(()=>validateIsolatedBusinessCandidate(f.receipt,f.expected,now));
});
