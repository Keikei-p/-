import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {applyRules,reconcileRules,finalizeRules,rollbackRules,verifyIndependentReview} from '../tools/production/nico-release-003-rules.mjs';
import {liveRuleset,rulesPlanHash,lock,candidateRulesBlob,naturalRulesWindow} from '../tools/production/nico-release-003-functions.mjs';
import {readCandidate,fingerprint} from '../tools/hosting/nico-release-003.mjs';
import {execFileSync} from 'node:child_process';
const applied='projects/sales-management-cc116/rulesets/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const release='projects/sales-management-cc116/releases/cloud.firestore';
const root='https://firebaserules.googleapis.com/v1/';
const old=execFileSync('git',['show','23f0f2d52be3590afe3dc0433fa037a51501be99:firestore.rules'],{encoding:'utf8'});
const next=readCandidate('firestore.rules').toString();
const ok=(...names)=>Object.fromEntries(names.map(n=>[n,'PASS']));
function fixture({patchTime}={}){
 let active=liveRuleset,version='2026-12-03T00:00:00Z',fault='',data='a'.repeat(64),scanCalls=0;
 const writes=[],saves=[];
 const funcs=lock.functionNames.map(name=>({name,state:'ACTIVE'}));
 const before=Object.fromEntries(funcs.map(fn=>[fn.name,fingerprint(fn)]));
 const bundle={plan:{before},planHash:'c'.repeat(64)};
 const journal={planHash:bundle.planHash,inventory:before,done:[]};
 const approval={functionsPlanSha256:bundle.planHash,rulesCutover:{phase:'compatibility-verified',approvedForRules:true,
  exclusiveWindow:true,baselineRuleset:liveRuleset,rulesPlanHash,candidateRulesBlob,
  originals:{mode:'authenticated-readonly',restoreEvidenceSha256:'b'.repeat(64),isolatedFieldsAndIdsRestored:true,
   exclusiveBusinessWriteWindow:true,maxDocuments:1000,reviewedAt:new Date().toISOString()},
  compatibility:{...ok('officialRegularSave','officialRegularCorrection','officialPartnerCountRoute','existingLogin','oldPwa','physicalDevices','backupRestore','independentReview'),
   officialOrigin:'https://nico-factory.web.app',mode:'authenticated-production',noNewPublicAccess:true,evidenceSha256:'b'.repeat(64)}}};
 const request=async(method,url,body)=>{
  if(method==='POST'){
   assert.equal(url,root+'projects/sales-management-cc116/rulesets');
   assert.equal(body.source.files[0].content,next);writes.push({method,url,body});
   if(fault==='lostCreate')throw Error('LOST_CREATE');
   return {name:applied};
  }
  if(method==='PATCH'){
   assert.equal(url,root+release);assert.equal(body.updateMask,'rulesetName');
   writes.push({method,url,body});active=body.release.rulesetName;version=patchTime??new Date(Date.now()-1000).toISOString();
   if(fault==='lostPatch')throw Error('LOST_PATCH');
   return {name:release,rulesetName:active,updateTime:version};
  }
  assert.equal(method,'GET');
  if(url===root+release)return {name:release,rulesetName:active,updateTime:version};
  if(url===root+liveRuleset||url===root+applied)return {name:url.slice(root.length),source:{files:[{name:'firestore.rules',content:url===root+liveRuleset?old:fault==='wrongSource'?'bad':next}]}};
  if(url.includes('/locations/-/backups'))return {backups:[{database:'projects/sales-management-cc116/databases/(default)',state:'READY',
   snapshotTime:new Date(Date.now()-(fault==='staleBackup'?60:1)*3600000).toISOString(),expireTime:new Date(Date.now()+72*3600000).toISOString()}]};
  if(url.includes('firebasehosting.googleapis.com'))return {releases:[{name:'sites/nico-factory/releases/123',version:{name:'sites/nico-factory/versions/'+(fault==='hosting'?'aaaaaaaaaaaaaaaa':'5bcb1cbd823f82c3')}}]};
  if(url.includes('cloudfunctions.googleapis.com'))return {functions:funcs};
  throw Error('UNEXPECTED_REQUEST');
 };
 const scan=async()=>{scanCalls++;return fault==='changedOriginals'&&scanCalls>1?'f'.repeat(64):data;};
 const options={request,bundle,journal,approval,save:j=>saves.push(structuredClone(j)),scan,
  manual:'CONFIRM_NICO_RULES_APPLY '+rulesPlanHash,preSwitch:async()=>{if(fault==='preflight')throw Error('PREFLIGHT_DENIED');}};
 const post=()=>{
  approval.rulesCutover.phase='rules-verified';approval.rulesCutover.appliedRuleset=applied;
  approval.rulesCutover.authenticatedPostCutover={...ok('ownerAccess','partnerDenial','independentUid','originalsPreserved','existingRevenueGoalGet','activeSecondary'),
   mode:'authenticated-production',evidenceSha256:'d'.repeat(64),observedAt:new Date().toISOString()};
 };
 return {options,writes,saves,journal,approval,post,setFault:v=>fault=v,setActive:v=>active=v,setData:v=>data=v};
}
function naturalWindowFixture({changed=false,elapsed=2000}={}){
 const start=Date.now()-120_000;
 const beforeReadTime=new Date(start).toISOString(),afterReadTime=new Date(start+elapsed).toISOString();
 const f=fixture({patchTime:new Date(start+1000).toISOString()});
 const reads=[];
 const {request}=f.options;
 const clock=[start,start+10,start+elapsed];
 delete f.approval.rulesCutover.exclusiveWindow;
 delete f.approval.rulesCutover.originals.exclusiveBusinessWriteWindow;
 f.approval.rulesCutover.preservationMode=naturalRulesWindow;
 delete f.options.scan;
 f.options.now=()=>clock.shift();
 f.options.request=async(method,address,body)=>{
  const url=new URL(address);
  if(url.hostname!=='firestore.googleapis.com'||url.pathname.endsWith('/backups'))return request(method,address,body);
  const readTime=method==='POST'?body.readTime:url.searchParams.get('readTime');
  assert.ok([beforeReadTime,afterReadTime].includes(readTime));
  reads.push(readTime);
  if(method==='POST')return {collectionIds:url.pathname.endsWith('/documents:listCollectionIds')?['records']:[]};
  const documentTime=changed&&readTime===afterReadTime?afterReadTime:beforeReadTime;
  return {documents:[{name:'projects/'+lock.project+'/databases/(default)/documents/records/example',
   createTime:beforeReadTime,updateTime:documentTime,fields:{count:{integerValue:documentTime===beforeReadTime?'1':'2'}}}]};
 };
 return {...f,reads,beforeReadTime,afterReadTime};
}
test('natural quiet switch uses only two pinned inventories and finalizes after ordinary input resumes',async()=>{
 const f=naturalWindowFixture();
 const result=await applyRules(f.options);
 assert.equal(result.state,'AUTHENTICATED_PROOF_PENDING');
 assert.deepEqual(new Set(f.reads),new Set([f.beforeReadTime,f.afterReadTime]));
 assert.equal(f.reads.length,6);
 assert.equal(f.saves.find(x=>x.rules.state==='PATCH_PENDING').rules.beforeReadTime,f.beforeReadTime);
 assert.equal(result.preservationSha256,fingerprint(f.journal.rules.preservation));
 f.post();
 await assert.rejects(finalizeRules(f.options),/VERIFIED_RULES_CUTOVER/);
 f.approval.rulesCutover.authenticatedPostCutover.preservationSha256=result.preservationSha256;
 assert.equal((await finalizeRules(f.options)).verified,true);
 assert.equal(f.reads.length,6,'post-cutover verification must not re-read current documents');
});
test('a concurrent write or an out-of-bounds patch blocks activation and remains eligible for configuration rollback',async()=>{
 for(const options of [{changed:true},{elapsed:61_000}]){
  const f=naturalWindowFixture(options);
  const result=await applyRules(f.options);
  assert.equal(result.state,'RULES_PRESERVATION_FAILED');
  assert.equal(f.journal.rules.preservation,undefined);
  if(options.elapsed)assert.equal(f.reads.length,0);
  f.post();
  await assert.rejects(finalizeRules(f.options),/RULES_PENDING_PROOF_REQUIRED/);
  Object.assign(f.approval.rulesCutover,{approvedForRulesRollback:true,rollbackReviewSha256:'b'.repeat(64)});
  const rollback=await rollbackRules({...f.options,manual:'CONFIRM_NICO_RULES_ROLLBACK '+rulesPlanHash});
  assert.equal(rollback.state,'ROLLED_BACK');
  assert.equal(f.writes.at(-1).body.release.rulesetName,liveRuleset);
 }
});
test('an expired pre-PATCH interval leaves the legacy Rules active',async()=>{
 const f=naturalWindowFixture();
 const times=[Date.parse(f.beforeReadTime),Date.parse(f.beforeReadTime)+60_000];
 f.options.now=()=>times.shift();
 const result=await applyRules(f.options);
 assert.equal(result.state,'RULES_NOT_SWITCHED');
 assert.deepEqual(f.writes.map(x=>x.method),['POST']);
 assert.equal(f.reads.length,0);
});
test('manual rules switch persists intent, preserves original data and requires real post-cutover receipt',async()=>{
 const f=fixture(),out=await applyRules(f.options);
 assert.equal(out.state,'AUTHENTICATED_PROOF_PENDING');assert.equal(out.verified,false);
 assert.deepEqual(f.writes.map(x=>x.method),['POST','PATCH']);
 assert.deepEqual(f.saves.map(x=>x.rules.state),['CREATING','CREATED','PATCH_PENDING','AUTHENTICATED_PROOF_PENDING']);
 f.post();const result=await finalizeRules(f.options);
 assert.equal(result.verified,true);assert.equal(f.journal.rules.state,'RULES_VERIFIED');
});
test('invalid evidence, manual confirmation, stale backup and changed Hosting prevent all Rules writes',async()=>{
 for(const fault of ['preflight','staleBackup','hosting']){
  const f=fixture();f.setFault(fault);
  await assert.rejects(applyRules(f.options));assert.equal(f.writes.length,0);
 }
 const f=fixture();f.approval.rulesCutover.originals.isolatedFieldsAndIdsRestored=false;
 await assert.rejects(applyRules(f.options),/RULES_ORIGINAL_DATA_RESTORE_REVIEW_REQUIRED/);
 assert.equal(f.writes.length,0);
});
test('candidate corruption and changed document fingerprints prevent active release PATCH',async()=>{
 for(const fault of ['wrongSource','changedOriginals']){
  const f=fixture();f.setFault(fault);
  await assert.rejects(applyRules(f.options));assert.deepEqual(f.writes.map(x=>x.method),['POST']);
 }
});
test('lost create response is not repeated; unknown journal remains unresolved',async()=>{
 const f=fixture();f.setFault('lostCreate');await assert.rejects(applyRules(f.options),/LOST_CREATE/);
 const out=await reconcileRules(f.options);assert.equal(out.state,'UNKNOWN_RULESET_CREATION_REVIEW_REQUIRED');
 await assert.rejects(applyRules(f.options),/RECONCILE_REQUIRED/);
 assert.equal(f.writes.length,1);
});
test('lost PATCH response reconciles by live source and then requires post-cutover proof',async()=>{
 const f=fixture();f.setFault('lostPatch');await assert.rejects(applyRules(f.options),/LOST_PATCH/);
 f.setFault('');const out=await reconcileRules(f.options);
 assert.equal(out.state,'AUTHENTICATED_PROOF_PENDING');assert.equal(f.writes.length,2);
 await assert.rejects(finalizeRules(f.options),/RULES_PENDING_PROOF_REQUIRED/);
 f.post();assert.equal((await finalizeRules(f.options)).verified,true);
});
test('post-cutover proof failure or original data drift cannot mark Rules verified',async()=>{
 const f=fixture();await applyRules(f.options);f.post();
 f.approval.rulesCutover.authenticatedPostCutover.partnerDenial='FAIL';
 await assert.rejects(finalizeRules(f.options),/VERIFIED_RULES_CUTOVER/);
 f.post();f.setData('e'.repeat(64));
 await assert.rejects(finalizeRules(f.options),/ORIGINALS_CHANGED_AFTER_RULES/);
 assert.equal(f.journal.rules.state,'AUTHENTICATED_PROOF_PENDING');
});
test('explicit rollback restores original Rules only when all dependent releases are unchanged',async()=>{
 const f=fixture();await applyRules(f.options);f.post();
 Object.assign(f.approval.rulesCutover,{approvedForRulesRollback:true,rollbackReviewSha256:'b'.repeat(64)});
 const opts={...f.options,manual:'CONFIRM_NICO_RULES_ROLLBACK '+rulesPlanHash};
 f.journal.done.push({name:'test'});await assert.rejects(rollbackRules(opts),/DEPENDENCY_REVIEW/);f.journal.done.pop();
 f.setFault('hosting');await assert.rejects(rollbackRules(opts),/HOSTING_BASELINE_CHANGED/);
 f.setFault('');const out=await rollbackRules(opts);
 assert.equal(out.state,'ROLLED_BACK');assert.equal(f.writes.at(-1).body.release.rulesetName,liveRuleset);
});
test('unknown concurrent release never triggers recovery write',async()=>{
 const f=fixture();f.setFault('lostPatch');await assert.rejects(applyRules(f.options));f.setFault('');
 f.setActive('projects/sales-management-cc116/rulesets/other');
 assert.equal((await reconcileRules(f.options)).state,'UNKNOWN_CONCURRENT_RELEASE');
 assert.equal(f.writes.length,2);
});

test('solo owner requires an actual independent report bound to the exact reviewed head and plan',()=>{
 const head='f'.repeat(40),plan='a'.repeat(64);
 const pr={head:{sha:head},user:{login:'Keikei-p'}};
 const report={schema:'nico-independent-release-review-v1',reviewer:'Muse',repository:'Keikei-p/-',pr:834,
  reviewedHead:head,candidate:lock.candidate,candidateRulesBlob,functionsPlanSha256:plan,rulesPlanHash,
  result:'PASS',independentOfImplementation:true,blockingFindings:[],reviewedAt:new Date().toISOString(),
  checks:ok('rulesReleaseRecovery','functionStagesRecovery','compatibilityAndOldClients','financeBoundary','backupRestore','costEvidence','releaseGateIntegrity'),evidenceSha256:'e'.repeat(64)};
 const options=(row=report)=>{
  const reportBytes=Buffer.from(JSON.stringify(row));
  return {reviews:[],pr,reportBytes,approval:{functionsPlanSha256:plan,rulesCutover:{soloOwnerIndependentReview:{
   mode:'owner-accepted-independent-audit',ownerAccepted:true,reviewer:'Muse',reviewedHead:head,
   reportSha256:createHash('sha256').update(reportBytes).digest('hex')}}}};
 };
 assert.equal(verifyIndependentReview(options()),'OWNER_ACCEPTED_INDEPENDENT_AUDIT');
 for(const wrong of [{...report,reviewedHead:'0'.repeat(40)},{...report,reviewer:'ChatGPT'},{...report,blockingFindings:['missing proof']},
  {...report,result:'FAIL'},{...report,checks:{...report.checks,financeBoundary:'UNVERIFIED'}},{...report,independentOfImplementation:false}]){
  assert.throws(()=>verifyIndependentReview(options(wrong)),/INDEPENDENT_AUDIT_REPORT_INVALID/);
 }
 const missing=options();delete missing.reportBytes;
 assert.throws(()=>verifyIndependentReview(missing),/EXACT_INDEPENDENT_REVIEW_REQUIRED/);
 const tampered=options();tampered.reportBytes=Buffer.from('altered');
 assert.throws(()=>verifyIndependentReview(tampered),/EXACT_INDEPENDENT_REVIEW_REQUIRED/);
 const rejected=options();rejected.reviews=[{state:'CHANGES_REQUESTED',commit_id:head,user:{login:'reviewer'}}];
 assert.throws(()=>verifyIndependentReview(rejected),/INDEPENDENT_REVIEW_CHANGES_REQUESTED/);
 const ownerOnly={reviews:[{state:'APPROVED',commit_id:head,user:{login:'Keikei-p',type:'User'},author_association:'OWNER'}],pr,approval:{}};
 assert.throws(()=>verifyIndependentReview(ownerOnly),/EXACT_INDEPENDENT_REVIEW_REQUIRED/);
 assert.equal(verifyIndependentReview({...ownerOnly,reviews:[{state:'APPROVED',commit_id:head,user:{login:'independent-human',type:'User'},author_association:'COLLABORATOR'}]}),'GITHUB_INDEPENDENT_APPROVAL');
});
