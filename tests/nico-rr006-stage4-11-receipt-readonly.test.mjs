import test from 'node:test';
import {technicalRecoveryFixture} from './fixtures/rr006-technical-recovery.mjs';
import {verifyRr006StageEvidence} from '../tools/production/rr006-stage-evidence.mjs';
import assert from 'node:assert/strict';
import {selectExistingReceipt,checkpointExpectation,inspectUpcomingArchives} from '../tools/production/rr006-stage4-11-receipt-readonly.mjs';
import {checkBusiness} from '../tools/production/nico-release-003-functions.mjs';
import {fingerprint,sha256} from '../tools/hosting/nico-release-003.mjs';

const PLAN='5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f';
const BIND='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c';
const names=['getPartnerPublishedTabs','getOwnerPartnerTabPublication','setOwnerPartnerTabPublication','getPartnerPublishedOptionalTab','getVerifiedJointCountRanking','listHubPartnerCounts','getPartnerWorkspace','submitPartnerWorkspaceCounts','correctHubPartnerCounts','submitPartnerWorkspaceCounts','correctHubPartnerCounts'];
const keys=['tabPolicyRead','ownerTabRead','ownerTabAuthorization','optionalReportsDailyHistoryGoals','jointRankingProductPersonTeam','ownerCountListParity','sharedCountReadParity','regularSaveReadback','correctionReaggregation','individualSaveReadback','individualCorrectionReaggregation'];
const legacy=['legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility','compatibleReadersAndRankings'];
const bundle={planHash:PLAN,plan:{stages:names.map(name=>({name:'projects/sales-management-cc116/locations/asia-northeast1/functions/'+name}))}};
const held=n=>({generation:'123',state:{binding:BIND,phase:'idle',claim:null,journal:{planHash:PLAN,attemptBindingSha256:BIND,done:names.slice(0,n).map((name,i)=>({name,proof:{revision:'revision-'+(i+1)}})),inventory:{fixture:'a'},checkpointAt:new Date(Date.now()-60000).toISOString(),rules:{state:'RULES_VERIFIED'},attemptedStages:names.slice(0,n).map((_,i)=>({direction:'apply',stage:i+1})),individualWriterExposed:n>=10}}});
const expectation=n=>checkpointExpectation(held(n),bundle,fingerprint).expected;
const receipt=e=>({candidate:'243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72',...e,mode:'authenticated-production',actorVerified:true,evidenceSha256:'a'.repeat(64),observedAt:new Date(Date.now()-1000).toISOString(),checks:Object.fromEntries(['existingLogin','selfRead','partnerCountRead','financeBoundary',keys[e.stage-1],...(e.stage===9?legacy:[])].map(k=>[k,'PASS']))});
const comment=(r,id=123)=>({id,user:{login:'Keikei-p',id:313776214},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832',body:JSON.stringify(r)});
const select=(cs,e)=>selectExistingReceipt(cs,e,checkBusiness);
test('all eight next Functions stages and final receipt use live checkpoint fields and the real business validator',()=>{
 for(let n=3;n<=11;n++){
  const next=checkpointExpectation(held(n),bundle,fingerprint);
  assert.equal(next.nextStage,n===11?null:n+1);
  assert.equal(next.nextFunction,names[n]??null);
  assert.equal(next.expected.stage,n);
  const r=select([comment(receipt(next.expected))],next.expected);
  assert.equal(r.action,'EXISTING_RECEIPT_FOUND');assert.equal(r.commentId,'123');
  assert.equal(r.releaseAuthorized,false);assert.equal(r.writes,0);
 }
});
test('wrong owner id, login, issue or malformed JSON cannot supply a receipt',()=>{
 const e=expectation(3),c=comment(receipt(e));
 assert.equal(select([{...c,user:{...c.user,id:1}},{...c,user:{...c.user,login:'other'}},{...c,issue_url:'wrong'},{...c,body:'not json'}],e).action,'AUTHENTICATED_RECEIPT_REQUIRED');
});
test('prior stage, stale receipt, wrong revision/inventory, future timestamp, unverified actor and finance failure rejected',()=>{
 const e=expectation(4),r=receipt(e);
 const variants=[{stage:3},{observedAt:'2000-01-01T00:00:00Z'},{revision:'wrong'},{inventorySha256:'b'.repeat(64)},{observedAt:new Date(Date.now()+3600000).toISOString()},{actorVerified:false},{checks:{...r.checks,financeBoundary:'FAIL'}}];
 for(const change of variants)assert.equal(select([comment({...r,...change})],e).action,'AUTHENTICATED_RECEIPT_REQUIRED');
});
test('stage 10 pre-exposure requires all three additional compatibility checks even when checkBusiness passes',()=>{
 const e=expectation(9),r=receipt(e);
 for(const key of legacy){
  const invalid=structuredClone(r);delete invalid.checks[key];
  assert.doesNotThrow(()=>checkBusiness(invalid,e));
  assert.equal(select([comment(invalid)],e).action,'AUTHENTICATED_RECEIPT_REQUIRED');
 }
 assert.equal(select([comment(r)],e).action,'EXISTING_RECEIPT_FOUND');
});
test('identical duplicate receipts choose largest exact decimal id; distinct valid receipts stop',()=>{
 const e=expectation(8),r=receipt(e);
 assert.equal(select([comment(r,'9007199254740993'),comment(r,'9007199254740994')],e).commentId,'9007199254740994');
 assert.equal(select([comment(r),comment({...r,evidenceSha256:'b'.repeat(64)},124)],e).action,'MULTIPLE_VALID_RECEIPTS_REVIEW');
});
test('no eligible receipt does not generate one or authorize a release',()=>{
 const r=select([],expectation(3));assert.deepEqual(r,{action:'AUTHENTICATED_RECEIPT_REQUIRED',stage:3,releaseAuthorized:false,writes:0});
});
test('busy, pending, Rules, Hosting, attempted stages and writer exposure block receipt planning',()=>{
 for(const [change,code] of [
  [h=>h.state.phase='running','RECONCILE_EXISTING_CLAIM'],
  [h=>h.state.journal.pending={name:'fixture'},'RECONCILE_EXISTING_CLAIM'],
  [h=>h.state.journal.rules.state='NOT_VERIFIED','STOP_RULES_OR_HOSTING'],
  [h=>h.state.journal.hosting={},'STOP_RULES_OR_HOSTING'],
  [h=>h.state.journal.attemptedStages.push({direction:'apply',stage:4}),'STOP_ATTEMPT_HISTORY'],
  [h=>h.state.journal.attemptedStages.push({direction:'rollback',stage:2}),'STOP_ATTEMPT_HISTORY'],
  [h=>h.state.journal.individualWriterExposed=true,'STOP_WRITER_EXPOSURE']
 ]){const h=held(3);change(h);assert.equal(checkpointExpectation(h,bundle,fingerprint).action,code);}
 const h=held(10);h.state.journal.individualWriterExposed=false;
 assert.equal(checkpointExpectation(h,bundle,fingerprint).action,'STOP_WRITER_EXPOSURE');
});
test('wrong binding and missing checkpoint fields fail closed; Stage 3 remains separate',()=>{
 const h=held(3);h.state.binding='bad';
 assert.throws(()=>checkpointExpectation(h,bundle,fingerprint),/CHECKPOINT_BINDING_INVALID/);
 const other=held(4);delete other.state.journal.done[3].proof;
 assert.throws(()=>checkpointExpectation(other,bundle,fingerprint),/CHECKPOINT_RECEIPT_FIELDS_INVALID/);
 assert.equal(checkpointExpectation(held(2),bundle,fingerprint).action,'OUTSIDE_STAGE4_11_SCOPE');
});
test('unexpected error from the actual validator is not treated as an absent receipt',()=>{
 const e=expectation(3);assert.throws(()=>selectExistingReceipt([comment(receipt(e))],e,()=>{throw Error('UNEXPECTED');}),/UNEXPECTED/);
});

const bucket='gcf-v2-sources-904932511564-asia-northeast1';
function archiveFixture(){
 const b=structuredClone(bundle),data=new Map(),calls=[];
 for(let stage=4;stage<=9;stage++){
  const step=b.plan.stages[stage-1];step.kind='combined';
  for(const direction of ['forward','reverse']){
   // Two stages share the exact same immutable archive per direction.
   const object='fixture/'+direction+'/'+Math.floor((stage-4)/2)+'.zip';
   const generation=String(100+Math.floor((stage-4)/2));
   const bytes=Buffer.from(object);
   step[direction]={source:{bucket,object,generation},sha256:sha256(bytes)};
   data.set(object,{generation,bytes});
  }
 }
 const privacy={projectNumber:'904932511564',iamConfiguration:{publicAccessPrevention:'enforced',uniformBucketLevelAccess:{enabled:true}}};
 const request=async(method,address,body,bytes)=>{
  assert.equal(method,'GET');assert.equal(body,undefined);
  calls.push(address);const url=new URL(address);
  if(!url.pathname.includes('/o/'))return privacy;
  const object=decodeURIComponent(url.pathname.split('/o/')[1]),item=data.get(object);
  assert.ok(item);assert.equal(url.searchParams.get('generation'),item.generation);
  if(item.fail)throw Error(item.fail);
  return bytes?item.bytes:{bucket,name:object,generation:item.generation,size:item.size??String(item.bytes.length)};
 };
 return {b,data,calls,privacy,request};
}
test('all 12 forward/rollback checks for stages 4–9 reuse six exact immutable archive reads and never write',async()=>{
 const f=archiveFixture(),before=structuredClone(f.b);
 const r=await inspectUpcomingArchives(f.b,f.request,sha256);
 assert.equal(r.action,'ARCHIVES_VERIFIED');assert.equal(r.uniqueArchives,6);assert.equal(r.stages.length,12);
 assert.deepEqual([...new Set(r.stages.map(x=>x.stage))],[4,5,6,7,8,9]);
 assert.equal(f.calls.length,13);assert.equal(r.writes,0);assert.equal(r.releaseAuthorized,false);
 assert.deepEqual(f.b,before);
});
test('missing source, wrong metadata and corrupted ZIP are all listed without retry or hiding other stages',async()=>{
 const f=archiveFixture(),items=[...f.data.values()];
 items[0].fail='FUNCTION_API_GET_404';items[1].size='0';items[2].bytes=Buffer.from('changed');
 const r=await inspectUpcomingArchives(f.b,f.request,sha256);
 assert.equal(r.action,'ARCHIVE_FINDINGS');
 for(const code of ['FUNCTION_API_GET_404','METADATA_MISMATCH','BYTES_MISMATCH','VERIFIED'])
  assert.ok(r.stages.some(x=>x.result===code),code);
 assert.equal(f.calls.length,11);assert.equal(r.writes,0);
});
test('contradictory digest for the same object generation is rejected before any cloud request',async()=>{
 const f=archiveFixture();f.b.plan.stages[4].forward.sha256='f'.repeat(64);
 await assert.rejects(inspectUpcomingArchives(f.b,f.request,sha256),/ARCHIVE_PIN_DIGEST_CONFLICT/);
 assert.equal(f.calls.length,0);
});
test('public storage, unpinned archive, wrong stage kind and wrong plan cannot pass',async()=>{
 const f=archiveFixture();f.privacy.iamConfiguration.publicAccessPrevention='inherited';
 await assert.rejects(inspectUpcomingArchives(f.b,f.request,sha256),/PRIVATE_STORAGE_UNVERIFIED/);assert.equal(f.calls.length,1);
 for(const [mutate,code] of [
  [a=>a.b.plan.stages[3].forward.source.generation='latest',/ARCHIVE_PIN_INVALID/],
  [a=>a.b.plan.stages[8].kind='flags',/ARCHIVE_STAGE_KIND_INVALID/],
  [a=>a.b.planHash='b'.repeat(64),/ARCHIVE_PLAN_SCOPE_INVALID/]
 ]){const a=archiveFixture();mutate(a);await assert.rejects(inspectUpcomingArchives(a.b,a.request,sha256),code);assert.equal(a.calls.length,0);}
});

// Extend the original single-stage negative evidence tests to each remaining
// function. The actual production evidence verifier is used, but all cloud
// responses, identities and approvals are synthetic; not a live deploy.
for(let stage=4;stage<=11;stage++){
 for(const [label,mutate,code] of [
  ['unexpected target settings',f=>f.records.inventory.functions[0].serviceConfig.environmentVariables.PRESERVE='changed',/PROTECTED_CONFIG_CHANGED/],
  ['non-target drift',f=>f.records.inventory.functions[1].state='FAILED',/INVENTORY_CHANGED/],
  ['incomplete traffic switch',f=>f.records.service.trafficStatuses=[{revision:f.dossier.revision,percent:99},{revision:'other',percent:1}],/TRAFFIC_UNVERIFIED/],
  ['wrong source bytes',f=>f.archives.set(fingerprint(f.dossier.archives.after.source),Buffer.from('corrupt')),/ARCHIVE_BYTES_MISMATCH/]
 ])test('stage '+stage+' refuses '+label+' without changing checkpoint or submitting PATCH',async()=>{
  const f=technicalRecoveryFixture({stage,unsigned:false});mutate(f);
  const before=structuredClone(f.journal);
  await assert.rejects(verifyRr006StageEvidence(f),code);
  assert.deepEqual(f.journal,before);
  assert.ok(f.calls.every(c=>c.method==='GET'));
 });
}

// Continuous synthetic evidence rehearsal: one immutable plan, one inventory,
// one checkpoint chain, exact prior receipt checks and repeated writer targets.
// This does not call the live apply runner or synthesize real production receipts.
async function rehearseRemaining({corruptStage=null}={}){
 const fixtures=Array.from({length:8},(_,i)=>technicalRecoveryFixture({stage:i+4,unsigned:false}));
 const plan=structuredClone(fixtures[0].bundle.plan),records=new Map(),progress=[];
 const hashInventory=rows=>Object.fromEntries(rows.map(row=>[row.name,fingerprint(row)]));
 for(const f of fixtures.slice(0,6)){
  const d=f.dossier,stage=d.stage;
  const step=structuredClone(f.bundle.plan.stages[stage-1]);
  if(stage===8||stage===9)step.forward.flags.INDIVIDUAL='disabled';
  plan.stages[stage-1]=step;
  const before=structuredClone(f.records.inventory.functions[0]);
  before.serviceConfig.revision=f.journal.pending.prior.revision;
  before.buildConfig.build=f.journal.pending.prior.build;
  before.serviceConfig.environmentVariables.ENABLED='disabled';
  before.buildConfig.source.storageSource=structuredClone(d.archives.before.source);
  before.buildConfig.sourceProvenance.resolvedStorageSource=structuredClone(d.archives.before.source);
  records.set(d.target,before);
 }
 for(let stage=10;stage<=11;stage++)plan.stages[stage-1].forward.flags={INDIVIDUAL:'enabled'};
 for(const row of fixtures[0].records.inventory.functions.slice(1,19))records.set(row.name,structuredClone(row));
 assert.equal(records.size,24);
 const b={plan,planHash:fingerprint(plan)};
 const j={planHash:b.planHash,attemptBindingSha256:'b'.repeat(64),done:structuredClone(fixtures[0].journal.done),
  inventory:hashInventory([...records.values()]),rules:structuredClone(fixtures[0].journal.rules),
  checkpointAt:new Date(Date.now()-1000).toISOString(),individualWriterExposed:false,attemptedStages:[1,2,3].map(stage=>({direction:'apply',stage}))};
 const expected=()=>({planHash:b.planHash,stage:j.done.length,revision:j.done.at(-1).proof.revision,
  inventorySha256:fingerprint(j.inventory),checkpointAt:j.checkpointAt});
 let previous=receipt(expected());
 const history=[];
 for(const f of fixtures){
  const d=f.dossier,stage=d.stage,step=b.plan.stages[stage-1],prior=records.get(d.target);
  assert.equal(j.done.length,stage-1);
  checkBusiness(previous,expected());
  if(stage===10)assert.ok(legacy.every(k=>previous.checks[k]==='PASS'));
  assert.equal(fingerprint(prior),j.inventory[d.target]);
  // Retain the previous stage's actual synthetic runtime record, including the
  // stage 8/9 archive for stage 10/11. Only the individual flag is activated.
  const after=structuredClone(prior);
  after.updateTime=d.timestamps.liveUpdate;
  d.revision=d.revision+'-s'+stage;
  after.serviceConfig.revision=d.revision;
  Object.assign(after.serviceConfig.environmentVariables,step.forward.flags);
  after.buildConfig.build=d.build;
  if(stage>=10){
   const earlier=fixtures[stage-10+4]; // stages 8/9
   const pin=structuredClone(earlier.dossier.archives.after);
   const bytes=earlier.archives.get(fingerprint(pin.source));
   assert.deepEqual(prior.buildConfig.source.storageSource,pin.source);
   d.archives.before=structuredClone(pin);
   d.archives.after={...structuredClone(pin),source:{...pin.source,generation:String(BigInt(pin.source.generation)+1n)}};
   f.archives.clear();
   f.archives.set(fingerprint(d.archives.before.source),Buffer.from(bytes));
   f.archives.set(fingerprint(d.archives.after.source),Buffer.from(bytes));
  }
  after.buildConfig.source.storageSource=structuredClone(d.archives.after.source);
  after.buildConfig.sourceProvenance.resolvedStorageSource=structuredClone(d.archives.after.source);
  f.records.build.sourceProvenance.resolvedStorageSource=structuredClone(d.archives.after.source);
  f.records.service.latestReadyRevision=f.records.service.name+'/revisions/'+d.revision;
  f.records.service.trafficStatuses=[{revision:d.revision,percent:100}];
  f.records.revision.name=f.records.service.name+'/revisions/'+d.revision;
  f.records.operation.response=structuredClone(after);
  f.records.operation.response.updateTime=d.timestamps.responseUpdate;
  const protectedPrior=structuredClone(prior);
  delete protectedPrior.updateTime;delete protectedPrior.serviceConfig.revision;delete protectedPrior.buildConfig.build;
  for(const key of Object.keys(step.forward.flags))delete protectedPrior.serviceConfig.environmentVariables[key];
  if(step.kind==='combined'){delete protectedPrior.buildConfig.source;delete protectedPrior.buildConfig.sourceProvenance;}
  const pending={...structuredClone(f.journal.pending),priorSource:structuredClone(d.archives.before.source),
   prior:{revision:prior.serviceConfig.revision,build:prior.buildConfig.build},configSha256:fingerprint(protectedPrior)};
  const running={...structuredClone(j),pending,attemptedStages:[...j.attemptedStages,{direction:'apply',stage}],
   individualWriterExposed:j.individualWriterExposed||stage>=10};
  f.bundle=b;f.journal=running;
  d.planHash=b.planHash;d.binding=running.attemptBindingSha256;d.journalSha256=fingerprint(running);
  f.records.inventory.functions=[after,...[...records.values()].filter(row=>row.name!==d.target)];
  if(stage===corruptStage)f.archives.set(fingerprint(d.archives.after.source),Buffer.from('corrupted repeated-stage bytes'));
  const before=structuredClone(running);
  if(stage===corruptStage){
   await assert.rejects(verifyRr006StageEvidence(f),/ARCHIVE_BYTES_MISMATCH/);
   assert.deepEqual(running,before);assert.ok(f.calls.every(c=>c.method==='GET'));
   return {progress,j,history,stopped:stage};
  }
  const observed=await verifyRr006StageEvidence(f);
  assert.equal(observed.state,'EVIDENCE_MATCHED');assert.equal(observed.stage,stage);
  assert.equal(observed.releaseAuthorized,false);assert.deepEqual(running,before);
  assert.ok(f.calls.every(c=>c.method==='GET'));
  // Model the post-verification checkpoint only in the synthetic harness.
  // The real coordinator's CAS and Owner approval gates are not replaced.
  records.clear();for(const row of observed.inventory)records.set(row.name,row);
  j.inventory=hashInventory(observed.inventory);
  j.done.push({name:step.name.split('/').at(-1),proof:{revision:observed.revision,image:observed.image,build:observed.build,trafficPercent:100}});
  j.attemptedStages=running.attemptedStages;j.individualWriterExposed=running.individualWriterExposed;
  j.checkpointAt=new Date(Date.now()-1000).toISOString();
  previous=receipt(expected());
  checkBusiness(previous,expected());
  if(stage===10||stage===11){
   const previousProof=j.done.findLast((x,i)=>i<j.done.length-1&&x.name===step.name.split('/').at(-1));
   assert.notEqual(previousProof.proof.revision,observed.revision);
   assert.equal(d.archives.before.sha256,d.archives.after.sha256);
   assert.equal(d.archives.before.source.object,d.archives.after.source.object);
  }
  history.push({stage,target:d.target,inventorySha256:fingerprint(j.inventory),writerExposed:j.individualWriterExposed});
  progress.push(stage);
 }
 assert.equal(j.done.length,11);checkBusiness(previous,expected());
 return {progress,j,history,stopped:null};
}
test('continuous stage 4–11 evidence rehearsal preserves a single inventory, receipts and writer source continuity',async()=>{
 const r=await rehearseRemaining();
 assert.deepEqual(r.progress,[4,5,6,7,8,9,10,11]);assert.equal(r.j.done.length,11);
 assert.equal(new Set(r.history.map(x=>x.inventorySha256)).size,8);
 assert.deepEqual(r.history.map(x=>x.writerExposed),[false,false,false,false,false,false,true,true]);
});
test('continuous rehearsal stops at stage 10 on changed writer archive bytes without advancing the stage 9 checkpoint',async()=>{
 const r=await rehearseRemaining({corruptStage:10});
 assert.deepEqual(r.progress,[4,5,6,7,8,9]);assert.equal(r.stopped,10);
 assert.equal(r.j.done.length,9);assert.equal(r.j.individualWriterExposed,false);
 assert.equal(r.history.at(-1).inventorySha256,fingerprint(r.j.inventory));
});
