import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprint} from '../tools/hosting/nico-release-003.mjs';
import {readRecoveryLineageAuthorities,matchesApprovedSource} from '../tools/production/nico-release-003-functions.mjs';

function fixture(){
 const d={schema:'nico-rr006-stage-dossier-v1',stage:2,target:'target',generation:'123',claimId:'claim',
  journalSha256:'a'.repeat(64),planHash:'b'.repeat(64),binding:'c'.repeat(64)};
 const policy={fixedMain:'628dc40bd39433cc6462292e1da65826191f06d3',codeRevision:'d'.repeat(40),designReviewSha256:'e'.repeat(64)};
 const r={schema:'nico-rr006-stage-recovery-authorization-v1',...policy,dossierSha256:fingerprint(d),
  explicitRiskAccepted:true,residualRisk:'unsigned-source-to-image-same-build-window-upload-not-excluded',independentReviewSha256:'f'.repeat(64)};
 const owner={operation:'functions-apply',previousOperatorStopped:true,generation:d.generation,claimId:d.claimId,
  journalSha256:d.journalSha256,evidenceSha256:fingerprint(d),stageRecovery:r};
 const entry={stage:2,target:d.target,dossier:d,ownerCommentId:'456',dossierSha256:fingerprint(d),
  codeRevision:policy.codeRevision,designReviewSha256:policy.designReviewSha256,provenanceMode:'unsigned-reviewed',stageReviewSha256:r.independentReviewSha256};
 return {journal:{planHash:d.planHash,attemptBindingSha256:d.binding,sourceLineage:[entry]},approval:{recoveryCompatibility:policy},owner};
}
test('no lineage needs no recovery policy or Owner lookup',async()=>{
 assert.deepEqual(await readRecoveryLineageAuthorities({}, {},()=>{throw Error('unexpected');}),{});
});
test('historical authority requires original authenticated Owner decision',async()=>{
 const f=fixture(),calls=[];
 const a=await readRecoveryLineageAuthorities(f.journal,f.approval,id=>{calls.push(id);return f.owner;});
 assert.deepEqual(calls,['456']);assert.equal(a[2].dossierSha256,fingerprint(f.journal.sourceLineage[0].dossier));
});
for(const [name,mutate] of [
 ['missing policy',f=>delete f.approval.recoveryCompatibility],
 ['missing Owner reference',f=>delete f.journal.sourceLineage[0].ownerCommentId],
 ['different Owner dossier',f=>f.owner.stageRecovery.dossierSha256='0'.repeat(64)],
 ['different approved code',f=>f.approval.recoveryCompatibility.codeRevision='0'.repeat(40)],
 ['different plan',f=>f.journal.planHash='0'.repeat(64)],
 ['different binding',f=>f.journal.attemptBindingSha256='0'.repeat(64)],
 ['unaccepted residual risk',f=>f.owner.stageRecovery.explicitRiskAccepted=false],
 ['different stage audit',f=>f.owner.stageRecovery.independentReviewSha256='0'.repeat(64)],
 ['operator not stopped',f=>f.owner.previousOperatorStopped=false],
 ['duplicate authority',f=>f.journal.sourceLineage.push(structuredClone(f.journal.sourceLineage[0]))],
 ['forged dossier with copied authority hash',f=>f.journal.sourceLineage[0].dossier.target='other'],
])test('lineage rejects '+name,async()=>{
 const f=fixture();mutate(f);await assert.rejects(()=>readRecoveryLineageAuthorities(f.journal,f.approval,()=>f.owner),/RECOVERY_LINEAGE/);
});
test('source mismatch without authenticated authority remains rejected',()=>{
 const source={bucket:'gcf-v2-sources-904932511564-asia-northeast1',object:'test.zip',generation:'1'};
 assert.equal(matchesApprovedSource({fn:{buildConfig:{source:{storageSource:{...source,generation:'2'}}}},
  expected:{source,sha256:'a'.repeat(64)},target:'target',sourceStage:4,journal:{},authorization:{}}),false);
});

test('source guard rejects contradictory or missing resolved provenance even with the exact configured source',()=>{
 const source={bucket:'gcf-v2-sources-904932511564-asia-northeast1',object:'test.zip',generation:'1'};
 const args={fn:{buildConfig:{source:{storageSource:source},sourceProvenance:{resolvedStorageSource:source}}},
  expected:{source,sha256:'a'.repeat(64)},target:'target',sourceStage:4,journal:{},authorization:{}};
 assert.equal(matchesApprovedSource(args),true);
 args.fn.buildConfig.sourceProvenance.resolvedStorageSource={...source,generation:'999'};
 assert.equal(matchesApprovedSource(args),false);
 delete args.fn.buildConfig.sourceProvenance;
 assert.equal(matchesApprovedSource(args),false);
});


test('Owner-accepted historical lineage must retain its actual authenticated risk acceptance',async()=>{
 const f=fixture(),r=f.owner.stageRecovery,entry=f.journal.sourceLineage[0];
 Object.assign(f.owner,{independentReview:'NOT_PERFORMED',ownerRiskAccepted:true});
 Object.assign(r,{mode:'owner-accepted-functions-only-v1',ownerRiskAcceptanceSha256:r.independentReviewSha256});
 delete r.independentReviewSha256;entry.provenanceMode='unsigned-owner-accepted';
 const read=()=>readRecoveryLineageAuthorities(f.journal,f.approval,()=>f.owner);
 const result=await read();assert.equal(result[2].provenanceMode,'unsigned-owner-accepted');
 assert.equal(result[2].stageReviewSha256,r.ownerRiskAcceptanceSha256);
 entry.provenanceMode='unsigned-reviewed';await assert.rejects(read,/RECOVERY_LINEAGE/);
 entry.provenanceMode='unsigned-owner-accepted';f.owner.ownerRiskAccepted=false;await assert.rejects(read,/RECOVERY_LINEAGE/);
});
