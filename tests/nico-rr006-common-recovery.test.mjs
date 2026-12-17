import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {fingerprint} from '../tools/hosting/nico-release-003.mjs';
import {readRecoveryLineageAuthorities,matchesApprovedSource,readOwnerFunctionsApproval,matchesHistoricalRr006Stage2Policy,matchesHistoricalRr006Stage3Policy} from '../tools/production/nico-release-003-functions.mjs';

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

// Private approval regression cases moved into the existing no-deploy CI suite.
{
const binding='a'.repeat(64), id='123', bucket='gcf-v2-sources-904932511564-asia-northeast1';
const schema='nico-rr006-private-owner-approval-v1', mode='owner-accepted-functions-only-v1';
function setup(kind,mutate=()=>{}){
 const body=kind==='release'?{approvedForHosting:false,independentReview:'NOT_PERFORMED',recoveryCompatibility:{},
  releaseReadiness:{freshAttemptReview:{mode,ownerAccepted:true,attemptBindingSha256:binding}}}:
  {attemptBindingSha256:binding,stageRecovery:{mode}};
 mutate(body);
 const bytes=Buffer.from(JSON.stringify(body)), sha256=createHash('sha256').update(bytes).digest('hex');
 const pin={schema,kind,binding,generation:'123456',sha256};
 const comment={id:Number(id),user:{login:'Keikei-p',id:313776214},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832'};
 const calls=[], name='nico-release-control/rr006-20261210/evidence/'+binding+'/approval-'+kind;
 let privateBucket=true;
 const request=async(method,address,unused,raw)=>{
  assert.equal(method,'GET'); assert.equal(unused,undefined);
  const url=new URL(address); calls.push(url);
  if(calls.length===1)return {projectNumber:'904932511564',iamConfiguration:{publicAccessPrevention:privateBucket?'enforced':'inherited',uniformBucketLevelAccess:{enabled:true}}};
  assert.equal(url.searchParams.get('generation'),pin.generation);
  assert.equal(decodeURIComponent(url.pathname).endsWith('/o/'+name),true);
  return raw?bytes:{bucket,name,generation:pin.generation,size:String(bytes.length)};
 };
 return {body,pin,comment,calls,makePublic:()=>{privateBucket=false;},
  read:(kindOverride=kind)=>readOwnerFunctionsApproval({...comment,body:JSON.stringify(pin)},id,binding,kindOverride,request)};
}
for(const kind of ['release','handoff'])test('resolves '+kind+' from the exact private generation',async()=>{
 const fixture=setup(kind);
 assert.deepEqual(await fixture.read(),fixture.body);
 assert.equal(fixture.calls.length,3);
});
test('rejects wrong GitHub Owner, wrong kind or binding before reading GCS',async()=>{
 const fixture=setup('release');
 await assert.rejects(fixture.read('handoff'),/PIN_REQUIRED/);
 fixture.pin.binding='b'.repeat(64);
 await assert.rejects(fixture.read(),/PIN_REQUIRED/);
 fixture.comment.user.id=42;
 await assert.rejects(fixture.read(),/ISSUE_APPROVAL_REQUIRED/);
 assert.equal(fixture.calls.length,0);
});
test('reevaluates privacy and rejects changed payload hashes',async()=>{
 const publicBucket=setup('release');
 publicBucket.makePublic();
 await assert.rejects(publicBucket.read(),/PRIVATE_STORAGE_UNVERIFIED/);
 assert.equal(publicBucket.calls.length,1);
 const wrongHash=setup('handoff');
 wrongHash.pin.sha256='0'.repeat(64);
 await assert.rejects(wrongHash.read(),/HASH_MISMATCH/);
});

function independent(kind,mutate=()=>{}){
 return setup(kind,body=>{
  if(kind==='release'){
   delete body.releaseReadiness.freshAttemptReview.mode;
   body.approvedForHosting=true;body.independentReview='PASS';
   body.recoveryCompatibility.schema='nico-rr006-recovery-compatibility-v1';
  }else{
   delete body.stageRecovery.mode;
   body.stageRecovery.schema='nico-rr006-stage-recovery-authorization-v1';
   Object.assign(body,{operation:'functions-apply',previousOperatorStopped:true,independentReview:'PASS'});
  }
  mutate(body);
 });
}
for(const kind of ['release','handoff'])test('private independent '+kind+' preserves exact pinned bytes',async()=>{
 const f=independent(kind);assert.deepEqual(await f.read(),f.body);assert.equal(f.calls.length,3);
});
for(const [kind,name,mutate] of [
 ['release','foreign binding',b=>b.releaseReadiness.freshAttemptReview.attemptBindingSha256='b'.repeat(64)],
 ['release','unknown mode',b=>b.releaseReadiness.freshAttemptReview.mode='unknown'],
 ['release','missing policy',b=>delete b.recoveryCompatibility],
 ['release','not accepted',b=>b.releaseReadiness.freshAttemptReview.ownerAccepted=false],
 ['release','not reviewed',b=>b.independentReview='NOT_PERFORMED'],
 ['release','Functions-only flag',b=>b.approvedForHosting=false],
 ['handoff','foreign binding',b=>b.attemptBindingSha256='b'.repeat(64)],
 ['handoff','unknown mode',b=>b.stageRecovery.mode='unknown'],
 ['handoff','wrong schema',b=>b.stageRecovery.schema='unknown'],
 ['handoff','not reviewed',b=>b.independentReview='NOT_PERFORMED'],
 ['handoff','operator running',b=>b.previousOperatorStopped=false],
 ['handoff','wrong operation',b=>b.operation='rules-apply'],
])test('private independent rejects '+kind+' '+name,async()=>{
 await assert.rejects(independent(kind,mutate).read(),/PRIVATE_OWNER_APPROVAL_SCOPE_MISMATCH/);
});
test('private independent rejects public bucket and altered bytes',async()=>{
 const f=independent('release');f.makePublic();await assert.rejects(f.read(),/PRIVATE_STORAGE_UNVERIFIED/);
 const g=independent('handoff');g.pin.sha256='0'.repeat(64);await assert.rejects(g.read(),/HASH_MISMATCH/);
});
}

test('only the exact already-committed RR006 Stage2 policy survives a reviewed runner update',()=>{
 const fixedMain='628dc40bd39433cc6462292e1da65826191f06d3';
 const journal={attemptBindingSha256:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',
  planHash:'5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f'};
 const entry={stage:2,ownerCommentId:'7720735129',
  target:'projects/sales-management-cc116/locations/asia-northeast1/functions/getOwnerPartnerTabPublication',
  codeRevision:'201e149f92723713afe18c420cdb7842c4e44063',
  designReviewSha256:'8e16fef646b92a01210da0fc132a906fce692b55ba3de993dc7547226d2d367f',
  dossierSha256:'cff815962ac3698683cd579cd4f34541aae971e2a6bb683927c77f33e3ab37fa'};
 const stageRecovery={fixedMain,codeRevision:entry.codeRevision,designReviewSha256:entry.designReviewSha256,dossierSha256:entry.dossierSha256};
 const policy={fixedMain,codeRevision:'7daa8f021d56112f18058fa22b6133fa525c35f3',
  designReviewSha256:'72992770a63e4ff86acc38c6f1a3c0f8b1a25eba7c7b40428bd0b5c2fa843c86'};
 const args={journal,entry,stageRecovery,policy};
 assert.equal(matchesHistoricalRr006Stage2Policy(args),true);
 for(const k of Object.keys(args))for(const field of Object.keys(args[k])){
  const altered=structuredClone(args);altered[k][field]='invalid';
  assert.equal(matchesHistoricalRr006Stage2Policy(altered),false,k+'.'+field);
 }
 for(const [key,field,value] of [
  ['entry','stage',3],['entry','ownerCommentId','7720734482'],
  ['journal','attemptBindingSha256','0'.repeat(64)],['entry','dossierSha256','0'.repeat(64)],
  ['stageRecovery','designReviewSha256','0'.repeat(64)],
  ['policy','codeRevision',entry.codeRevision]
 ]){
  const altered=structuredClone(args);altered[key][field]=value;
  assert.equal(matchesHistoricalRr006Stage2Policy(altered),false,key+'.'+field);
 }
});


test('only the exact committed RR006 Stage3 authority survives the reviewed runner change',()=>{
 const fixedMain='628dc40bd39433cc6462292e1da65826191f06d3';
 const journal={attemptBindingSha256:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',
  planHash:'5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f'};
 const entry={stage:3,ownerCommentId:'7725546453',
  target:'projects/sales-management-cc116/locations/asia-northeast1/functions/setOwnerPartnerTabPublication',
  codeRevision:'7ac4558a1392c4f1d552723671f6de7ed45348ba',
  designReviewSha256:'243872fd08cd127754efc8e88bb5f299922f3aac0c4db210f1871325aecadb99',
  dossierSha256:'b3b7c5b08d7ac2a48437d9f682de31860a0b01ad68a00b3f9f6116655a763fa0',
  provenanceMode:'unsigned-reviewed',stageReviewSha256:'af6dc9be8348459dfb8675ca32cdfcf9fed47b59134f355a773d24e0474f3d3d'};
 const stageRecovery={fixedMain,codeRevision:entry.codeRevision,designReviewSha256:entry.designReviewSha256,
  dossierSha256:entry.dossierSha256,recoveryPr:851,explicitRiskAccepted:true,
  residualRisk:'unsigned-source-to-image-same-build-window-upload-not-excluded',
  costPlanSha256:'d21fed2fe2b6401c32228995ab6f504a3a93fe04ecc3e77eb4288490f72c8654',
  independentReviewSha256:entry.stageReviewSha256};
 const owner={operation:'functions-apply',previousOperatorStopped:true,independentReview:'PASS',
  attemptBindingSha256:journal.attemptBindingSha256,evidenceSha256:entry.dossierSha256,
  generation:'1797313861422518',claimId:'c34a3a9b-97b0-4857-8083-314cca62357c',
  journalSha256:'cd3af69b31cd9439b972ade647cb601231d754621262f4b6ba1148039edbcf7e'};
 const policy={fixedMain,codeRevision:'1708326acb0fd04adb580482292d6cb92e8963ce',
  designReviewSha256:'b2f36a2ee80b87d41d517d18fbe9122a8b36b21c30121e7c9cf86c0e6f4cd575'};
 const args={journal,entry,stageRecovery,policy,owner};
 assert.equal(matchesHistoricalRr006Stage3Policy(args),true);
 // These are unit fixtures for an already committed checkpoint, not approval.
 for(const [key,value] of Object.entries(args))for(const field of Object.keys(value)){
  const altered=structuredClone(args);altered[key][field]='invalid';
  assert.equal(matchesHistoricalRr006Stage3Policy(altered),false,key+'.'+field);
 }
 for(const [key,field,value] of [
  ['entry','stage',4],['entry','ownerCommentId','7720735129'],
  ['entry','provenanceMode','unsigned-owner-accepted'],
  ['stageRecovery','mode','owner-accepted-functions-only-v1'],
  ['stageRecovery','ownerRiskAcceptanceSha256','f'.repeat(64)],
  ['stageRecovery','explicitRiskAccepted',false],
  ['owner','previousOperatorStopped',false],['owner','independentReview','NOT_PERFORMED'],
  ['policy','codeRevision',entry.codeRevision]
 ]){
  const altered=structuredClone(args);altered[key][field]=value;
  assert.equal(matchesHistoricalRr006Stage3Policy(altered),false,key+'.'+field);
 }
});

// Host migration must select a whole reviewed manifest, never mix profile pins.
import {reviewedToolProfile} from '../tools/production/rr006-stage-recover.mjs';
const officeProfileDigest='b68eea2d7bd0cccf14e255cc03d7ab1916d72b193f306bb45ebfb9d181494adc';
const homeProfileDigest='a28a4fb1042233df04bed7672f3e837eb4da8c9428dcb22334c1f3e846d76b83';
test('host profiles retain existing pins and select the exact home Git core',()=>{
 const office=reviewedToolProfile(officeProfileDigest),home=reviewedToolProfile(homeProfileDigest);
 assert.deepEqual(office.gitCore,['ucrt64','bin','git.exe']);
 assert.equal(office.gitCoreSha256,'9bf8ee81d79f38a11eaf7799499a634c46a718e009a4a9b2b20b115804643302');
 assert.deepEqual(home.gitCore,['mingw64','bin','git.exe']);
 assert.equal(home.gitCoreSha256,'1a0043555d254618f2d56c936c3d9a1fbfb878bc878416a133c346bc7835eda9');
 assert.equal(home.sdkSha256,office.sdkSha256);
 assert.equal(Object.isFrozen(home.gitCore),true);
});
test('unknown profile and cross-profile expected digest are rejected',()=>{
 for(const digest of [null,'0'.repeat(64),'__proto__','constructor']) assert.throws(()=>reviewedToolProfile(digest),/REVIEWED_COMMAND_MANIFEST_REQUIRED/);
 assert.throws(()=>reviewedToolProfile(homeProfileDigest,officeProfileDigest),/REVIEWED_COMMAND_MANIFEST_REQUIRED/);
 assert.throws(()=>reviewedToolProfile(officeProfileDigest,homeProfileDigest),/REVIEWED_COMMAND_MANIFEST_REQUIRED/);
 assert.equal(reviewedToolProfile(homeProfileDigest,homeProfileDigest),reviewedToolProfile(homeProfileDigest));
});

// Exact historical Stage4/5 approvals remain bound to their original immutable
// decisions; tests use the reported historical pins, not newly issued approvals.
import {matchesHistoricalRr006Stage45Policy} from '../tools/production/nico-release-003-functions.mjs';
const historical45Cases=[
 [4,'7727690924','getPartnerPublishedOptionalTab','a87e5d45a45aa7f2ac734466f917b25426f85ce97468375b82b1dd8ddd13e957','0ed4a4337e9a7bfbc9b95cb0be45a44bd0adb778edcf3000efcf67aecd2be662','1797318809723774','4c14a556-c21c-49ec-b259-ca1ea09f83d0','0c274a17f1955fb0c40f14759340dba0cd8cca7d640721966803cc816d10e637'],
 [5,'7728495119','getVerifiedJointCountRanking','a30450205ae5cb65763e960c8a22dfeac89a88c577c559f489dd2046fece9753','c3c6fcbd56984f512243dadec35f336c5d724a759b3d14daf8977458d4bafbda','1797322539587323','25f2cd50-5504-464e-b7ab-336990bced05','26053e42edb75728c0d75c33c29f70d673fd36ac5f0580d7c4be98789632f0b3']
];
function historical45Fixture([stage,ownerCommentId,name,dossierSha256,review,generation,claimId,journalSha256]){
 const fixedMain='628dc40bd39433cc6462292e1da65826191f06d3',codeRevision='ba777d2205dd00c57a30b0d26226e43ec658741f',
  designReviewSha256='0fc3ebec0a7dbfa496bc406e9e4defb0dbeaceb0dbdf05cd4797f9dc82e6d2e3',
  attemptBindingSha256='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c';
 return {
  journal:{attemptBindingSha256,planHash:'5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f'},
  policy:{fixedMain,codeRevision:'a'.repeat(40),designReviewSha256:'b'.repeat(64)},
  entry:{stage,ownerCommentId,target:'projects/sales-management-cc116/locations/asia-northeast1/functions/'+name,codeRevision,designReviewSha256,dossierSha256,provenanceMode:'unsigned-reviewed',stageReviewSha256:review},
  stageRecovery:{fixedMain,codeRevision,designReviewSha256,dossierSha256,independentReviewSha256:review,recoveryPr:851,explicitRiskAccepted:true,residualRisk:'unsigned-source-to-image-same-build-window-upload-not-excluded',costPlanSha256:'d21fed2fe2b6401c32228995ab6f504a3a93fe04ecc3e77eb4288490f72c8654'},
  owner:{operation:'functions-apply',previousOperatorStopped:true,independentReview:'PASS',attemptBindingSha256,evidenceSha256:dossierSha256,generation,claimId,journalSha256}
 };
}
const historical45Mutations=[
 ['stage',f=>f.entry.stage=6],['comment',f=>f.entry.ownerCommentId='123'],['target',f=>f.entry.target='other'],['head',f=>f.stageRecovery.codeRevision='0'.repeat(40)],
 ['design',f=>f.entry.designReviewSha256='0'.repeat(64)],['dossier',f=>f.stageRecovery.dossierSha256='0'.repeat(64)],['stage review',f=>f.stageRecovery.independentReviewSha256='0'.repeat(64)],
 ['binding',f=>f.journal.attemptBindingSha256='0'.repeat(64)],['plan',f=>f.journal.planHash='0'.repeat(64)],['cost',f=>f.stageRecovery.costPlanSha256='0'.repeat(64)],
 ['generation',f=>f.owner.generation='1'],['claim',f=>f.owner.claimId='other'],['journal',f=>f.owner.journalSha256='0'.repeat(64)],
 ['risk',f=>f.stageRecovery.explicitRiskAccepted=false],['operator',f=>f.owner.previousOperatorStopped=false],['mode',f=>f.stageRecovery.mode='other'],
 ['unchanged revision',f=>f.policy.codeRevision=f.stageRecovery.codeRevision],['fixed main',f=>f.policy.fixedMain='0'.repeat(40)]
];
for(const row of historical45Cases){
 test('exact checkpointed RR006 Stage'+row[0]+' historic decision survives a reviewed revision change',()=>{
  assert.equal(matchesHistoricalRr006Stage45Policy(historical45Fixture(row)),true);
 });
 for(const [name,mutate] of historical45Mutations)test('historic Stage'+row[0]+' rejects changed '+name,()=>{
  const f=historical45Fixture(row);mutate(f);assert.equal(matchesHistoricalRr006Stage45Policy(f),false);
 });
}
