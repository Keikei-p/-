import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprint} from '../tools/hosting/nico-release-003.mjs';
import {matchesRr006PlannedSource} from '../tools/production/rr006-source-lineage.mjs';

// Synthetic evidence only; no Owner/Muse approval is issued by these tests.
const root='projects/sales-management-cc116/locations/asia-northeast1/functions/';
function fixture(stage=10){
 const expectedSource={bucket:'gcf-v2-sources-904932511564-asia-northeast1',object:'approved/fixed-archive.zip',generation:'100'};
 const liveSource={...expectedSource,generation:'200'},expectedSha256='a'.repeat(64);
 const target=root+(stage===10?'submitPartnerWorkspaceCounts':'correctHubPartnerCounts');
 const dossier={schema:'nico-rr006-stage-dossier-v1',fixedMain:'628dc40bd39433cc6462292e1da65826191f06d3',
  stage,target,planHash:'b'.repeat(64),binding:'c'.repeat(64),generation:'123',claimId:'isolated-stage-'+stage,
  archives:{before:{source:expectedSource,sha256:expectedSha256,bytes:500},after:{source:liveSource,sha256:expectedSha256,bytes:500}},
  provenancePolicy:'unsigned-reviewed'};
 const dossierSha256=fingerprint(dossier),codeRevision='d'.repeat(40),designReviewSha256='e'.repeat(64),stageReviewSha256='f'.repeat(64);
 return {expectedSource,expectedSha256,target,stage,sourceStage:stage===10?8:9,liveSource,
  lineage:{stage,target,plannedSource:structuredClone(expectedSource),priorSource:structuredClone(expectedSource),currentSource:structuredClone(liveSource),archiveSha256:expectedSha256,
   dossierSha256,codeRevision,designReviewSha256,stageReviewSha256,provenanceMode:'unsigned-reviewed'},
  authorization:{dossier,dossierSha256,codeRevision,designReviewSha256,stageReviewSha256,planHash:dossier.planHash,binding:dossier.binding}};
}

test('exact planned source needs no lineage or recovery authority',()=>{
 const f=fixture();f.liveSource=structuredClone(f.expectedSource);delete f.lineage;delete f.authorization;
 assert.equal(matchesRr006PlannedSource(f),true);
});
for(const stage of [10,11])test('accepts same-archive approved stage '+stage+' lineage without changing inputs',()=>{
 const f=fixture(stage),before=structuredClone(f);assert.equal(matchesRr006PlannedSource(f),true);assert.deepEqual(f,before);
});
test('structured lineage does not require an unsigned adoption review',()=>{
 const f=fixture();f.lineage.provenanceMode='structured';delete f.lineage.stageReviewSha256;delete f.authorization.stageReviewSha256;
 assert.equal(matchesRr006PlannedSource(f),true);
});

for(const [name,mutate] of [
 ['absent lineage',f=>delete f.lineage],
 ['absent authority',f=>delete f.authorization],
 ['wrong activation stage',f=>f.stage=9],
 ['wrong predecessor plan stage',f=>f.sourceStage=7],
 ['wrong target',f=>f.target=root+'getPartnerWorkspace'],
 ['entry belongs to other stage',f=>f.lineage.stage=11],
 ['entry belongs to other target',f=>f.lineage.target=root+'correctHubPartnerCounts'],
 ['planned source generation altered',f=>f.expectedSource={...f.expectedSource,generation:'99'}],
 ['current source generation altered',f=>f.liveSource={...f.liveSource,generation:'201'}],
 ['same digest cannot allow a different source object',f=>{f.liveSource={...f.liveSource,object:'other.zip'};f.lineage.currentSource=structuredClone(f.liveSource);}],
 ['generation moves backwards',f=>{f.liveSource={...f.liveSource,generation:'99'};f.lineage.currentSource=structuredClone(f.liveSource);}],
 ['wrong archive digest',f=>f.lineage.archiveSha256='0'.repeat(64)],
 ['wrong code revision',f=>f.lineage.codeRevision='0'.repeat(40)],
 ['wrong design review',f=>f.lineage.designReviewSha256='0'.repeat(64)],
 ['wrong dossier digest',f=>f.lineage.dossierSha256='0'.repeat(64)],
 ['wrong plan hash',f=>f.authorization.planHash='0'.repeat(64)],
 ['wrong binding',f=>f.authorization.binding='0'.repeat(64)],
 ['unsigned stage review absent',f=>{delete f.lineage.stageReviewSha256;delete f.authorization.stageReviewSha256;}],
 ['unsigned stage review wrong',f=>f.lineage.stageReviewSha256='0'.repeat(64)],
 ['forged source fields borrowing an approved dossier hash',f=>{
  f.liveSource={...f.liveSource,generation:'999'};f.lineage.currentSource=structuredClone(f.liveSource);
 }],
 ['altered full dossier still carrying its original approved hash',f=>f.authorization.dossier.archives.after.source.generation='999'],
 ['unknown provenance mode',f=>f.lineage.provenanceMode='skip'],
 ['source generation is not a canonical string',f=>f.liveSource.generation=200],
 ['unexpected source field',f=>f.liveSource.extra='unreviewed'],
])test('rejects '+name,()=>{
 const f=fixture();mutate(f);assert.equal(matchesRr006PlannedSource(f),false);
});

test('structured lineage cannot borrow a mismatching stage review',()=>{
 const f=fixture();f.lineage.provenanceMode='structured';f.authorization.stageReviewSha256='0'.repeat(64);
 assert.equal(matchesRr006PlannedSource(f),false);
});


test('Owner-accepted unsigned lineage must match the authenticated provenance mode',()=>{
 const f=fixture();f.lineage.provenanceMode='unsigned-owner-accepted';
 assert.equal(matchesRr006PlannedSource(f),false);
 f.authorization.provenanceMode='unsigned-owner-accepted';assert.equal(matchesRr006PlannedSource(f),true);
 f.lineage.provenanceMode='unsigned-reviewed';assert.equal(matchesRr006PlannedSource(f),false);
});

function managedFixture(stage=10){
 const f=fixture(stage);
 if(stage===4){f.stage=4;f.sourceStage=4;f.target=root+'getPartnerPublishedOptionalTab';}
 const prior={...f.expectedSource,object:f.target.slice(root.length)+'/function-source.zip',generation:'175'};
 f.liveSource={...prior,generation:'200'};
 const d=f.authorization.dossier;
 d.stage=f.stage;d.target=f.target;d.archives.before.source=structuredClone(prior);
 if(stage===4)d.archives.before.sha256='1'.repeat(64);
 d.archives.after.source=structuredClone(f.liveSource);
 Object.assign(f.lineage,{stage:f.stage,target:f.target,priorSource:structuredClone(prior),currentSource:structuredClone(f.liveSource),dossierSha256:fingerprint(d)});
 f.authorization.dossierSha256=f.lineage.dossierSha256;
 return f;
}
for(const stage of [4,10,11])test('authenticated managed source lineage '+stage,()=>{
 const f=managedFixture(stage);assert.equal(matchesRr006PlannedSource(f),true);
});
test('managed source lineage rejects a different function even with rebound evidence',()=>{
 const f=managedFixture(4);
 f.liveSource.object='getPartnerWorkspace/function-source.zip';
 f.lineage.currentSource=structuredClone(f.liveSource);
 f.authorization.dossier.archives.after.source=structuredClone(f.liveSource);
 f.lineage.dossierSha256=f.authorization.dossierSha256=fingerprint(f.authorization.dossier);
 assert.equal(matchesRr006PlannedSource(f),false);
});
test('managed flags lineage cannot introduce a new object',()=>{
 const f=managedFixture(10);
 f.lineage.priorSource.object='approved/fixed-archive.zip';
 f.authorization.dossier.archives.before.source=structuredClone(f.lineage.priorSource);
 f.lineage.dossierSha256=f.authorization.dossierSha256=fingerprint(f.authorization.dossier);
 assert.equal(matchesRr006PlannedSource(f),false);
});
test('managed source lineage cannot move backwards from the prior managed generation',()=>{
 const f=managedFixture(4);
 f.liveSource.generation='170';f.lineage.currentSource=structuredClone(f.liveSource);
 f.authorization.dossier.archives.after.source=structuredClone(f.liveSource);
 f.lineage.dossierSha256=f.authorization.dossierSha256=fingerprint(f.authorization.dossier);
 assert.equal(matchesRr006PlannedSource(f),false);
});
