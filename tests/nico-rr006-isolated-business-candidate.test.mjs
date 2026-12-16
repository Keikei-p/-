import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateIsolatedBusinessCandidate} from '../tools/production/rr006-isolated-business-candidate.mjs';
const H="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", C="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", now=1797404400000, cp="2026-12-16T04:54:27.513Z", ts="2026-12-16T06:59:00Z";
function fixture(stage=8){
 const r={attempt:"rr006-20261210",mode:"isolated-plus-live-readonly-v1",stage,candidate:C,planHash:H,binding:H,revision:"verified-revision",inventorySha256:H,journalGeneration:"1797396867606473",checkpointAt:cp,sourceSha256:H,isolatedEvidenceSha256:H,liveEvidenceSha256:H,policySha256:H};
 const e={...r,authenticatedPolicyVerified:true,actualEvidenceBytesVerified:true,liveObservationVerified:true,ownerAcceptedDeferredMutation:true};
 const specific={8:["regularSaveReadback"],9:["correctionReaggregation","legacySaveAfterCompatibility","legacyCorrectionAfterCompatibility"],10:["individualSaveReadback"],11:["individualCorrectionReaggregation"]};
 const pass=keys=>Object.fromEntries(keys.map(k=>[k,"PASS"]));
 return {r:{...r,liveObservedAt:ts,productionMutation:"NOT_TESTED",deferredRealReceiptRequired:true,isolatedChecks:pass(["versionAndAudit","otherDataPreserved","unauthorizedWriteDenied",...specific[stage]]),liveChecks:pass(["existingLogin","selfRead","partnerCountRead","financeBoundary","sourceAndFlags","inventory",...(stage===9?["compatibleReadersAndRankings"]:[])])},e};
}
for(const stage of [8,9,10,11])test('stage '+stage+' preserves deferred production mutation',()=>{const {r,e}=fixture(stage);const o=validateIsolatedBusinessCandidate(r,e,now);assert.equal(o.productionMutation,'NOT_TESTED');assert.equal(o.stage,stage)});
const mutations=[(r,e)=>e.authenticatedPolicyVerified=false,
(r,e)=>e.actualEvidenceBytesVerified=false,
(r,e)=>e.liveObservationVerified=false,
(r,e)=>e.ownerAcceptedDeferredMutation=false,
(r,e)=>r.mode="authenticated-production",
(r,e)=>r.productionMutation="PASS",
(r,e)=>r.deferredRealReceiptRequired=false,
(r,e)=>r.sourceSha256="c".repeat(64),
(r,e)=>r.inventorySha256="c".repeat(64),
(r,e)=>r.policySha256="c".repeat(64),
(r,e)=>r.binding="c".repeat(64),
(r,e)=>r.journalGeneration="1797396867606474",
(r,e)=>r.revision="different",
(r,e)=>r.liveObservedAt="2026-12-16T04:54:26Z",
(r,e)=>r.liveObservedAt="2026-12-17T00:00:00Z",
(r,e)=>delete r.liveChecks.financeBoundary,
(r,e)=>r.isolatedChecks.regularSaveReadback="FAIL",
(r,e)=>r.liveChecks.regularSaveReadback="PASS",
(r,e)=>delete r.isolatedChecks.legacySaveAfterCompatibility,
(r,e)=>delete r.liveChecks.compatibleReadersAndRankings,
(r,e)=>{r.stage=7;e.stage=7}];
for(let i=0;i<mutations.length;i++)test('reject invalid candidate '+i,()=>{const {r,e}=fixture([18,19].includes(i)?9:8);mutations[i](r,e);assert.throws(()=>validateIsolatedBusinessCandidate(r,e,now),/ISOLATED_BUSINESS_EVIDENCE_NOT_VERIFIED/)});
