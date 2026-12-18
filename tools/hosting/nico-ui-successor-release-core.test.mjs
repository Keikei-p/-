import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {PIN,PLAN_SHA,fingerprint,validateSnapshot,executeCore} from './nico-ui-successor-release-core.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(){
  const raw=Buffer.from('new candidate fixture');
  const zip=gzipSync(raw,{level:9});zip[9]=255;
  const files=Object.fromEntries(Array.from({length:56},(_,i)=>['/asset'+i,sha('asset'+i)]));files['/index.html']=sha('old');
  const config={rewrites:[{glob:'/v1/owner-visible-counts',function:'getVerifiedJointCountRanking',functionRegion:'asia-northeast1'}]};
  const pin={...PIN,configSha256:fingerprint(config),originalManifestSha256:fingerprint(files),nextManifestSha256:fingerprint({...files,'/index.html':sha(zip)}),newIndexRawSha256:sha(raw),newIndexGzipSha256:sha(zip)};
  const planSha=fingerprint(pin), proof={candidate:pin.candidate,planSha256:planSha,ownerVerified:true,approvedForRelease:true,recurringCostAdded:false,independentReviewVerified:true,realCandidateAccountQAVerified:true,budgetVerified:true,functionsAndRulesVerified:true,ownerApprovalSha256:sha('owner'),reviewSha256:sha('review'),accountQASha256:sha('qa'),costSha256:sha('cost'),functionsRulesSha256:sha('functionsRules')};
  const snap={release:{name:pin.baselineRelease,version:{name:pin.rollbackVersion}},version:{name:pin.rollbackVersion,status:'FINALIZED',config},files};
  const calls=[], checkpoints=[];let claimed=false, next, finalConfig;
  const name='sites/nico-factory/versions/aaaaaaaaaaaaaaaa';
  const hosting={
    readSnapshot:async()=>structuredClone(snap),
    verifyPublicBefore:async()=>true,
    createVersion:async({config})=>{calls.push('CREATE');finalConfig=config;return {name,status:'CREATED'}},
    populateFiles:async(v,f)=>{assert.equal(v,name);calls.push('POPULATE');next=f;return {uploadRequiredHashes:[pin.newIndexGzipSha256],uploadUrl:'https://upload-firebasehosting.googleapis.com/upload/'+name+'/files'}},
    uploadIndex:async(v,h,bytes)=>{assert.equal(v,name);assert.equal(h,sha(bytes));calls.push('UPLOAD_INDEX')},
    finalizeVersion:async v=>{assert.equal(v,name);calls.push('FINALIZE')},
    readVersion:async v=>({version:{name:v,status:'FINALIZED',config:finalConfig},files:next}),
    publishVersion:async v=>{calls.push('PUBLISH');return {version:{name:v}}},
    verifyPublicAfter:async()=>true
  };
  const journal={claimOnce:async()=>{if(claimed)return false;claimed=true;return true},checkpoint:async s=>{checkpoints.push(s.phase);return true}};
  const deps={hosting,journal,verifyEvidence:async()=>proof,raw};
  return {pin,planSha,proof,snap,calls,checkpoints,deps,name,run:()=>executeCore(pin,planSha,deps)};
}
test('real recorded plan fingerprint matches exact receipt',()=>assert.equal(fingerprint(PIN),PLAN_SHA));
test('success only replaces index; exactly one publish and durable phases',async()=>{
  const f=fixture();const p=validateSnapshot(f.pin,f.snap,f.deps.raw);
  assert.equal(Object.keys(p.files).length,57);
  assert.deepEqual(Object.keys(p.files).filter(k=>p.files[k]!==f.snap.files[k]),['/index.html']);
  const result=await f.run();assert.equal(result.released,f.name);assert.equal(result.rollback,f.pin.rollbackVersion);
  assert.deepEqual(f.calls,['CREATE','POPULATE','UPLOAD_INDEX','FINALIZE','PUBLISH']);
  assert.deepEqual(f.checkpoints,['BEFORE_CREATE','CREATED','FINALIZED_NOT_LIVE','BEFORE_PUBLISH','PUBLISH_RESPONSE_RECEIVED','VERIFIED_LIVE']);
  await assert.rejects(f.run(),/CLAIM_UNAVAILABLE/);assert.equal(f.calls.filter(x=>x==='PUBLISH').length,1);
});
for(const [label,key,value] of [['owner','ownerVerified',false],['approval','approvedForRelease',false],['candidate real QA','realCandidateAccountQAVerified',false],['budget','budgetVerified',false],['independent review','independentReviewVerified',false],['functions/rules','functionsAndRulesVerified',false],['old plan','planSha256','a'.repeat(64)]])test('reject missing '+label+' before mutation',async()=>{const f=fixture();f.proof[key]=value;await assert.rejects(f.run());assert.deepEqual(f.calls,[])});
test('reject changed asset before any write',async()=>{const f=fixture();f.snap.files['/asset1']='a'.repeat(64);await assert.rejects(f.run(),/ORIGINAL_MANIFEST_CHANGED/);assert.deepEqual(f.calls,[])});
test('reject changed config before any write',async()=>{const f=fixture();f.snap.version.config.rewrites=[];await assert.rejects(f.run(),/CONFIG_CHANGED/);assert.deepEqual(f.calls,[])});
test('reject unapproved candidate bytes',async()=>{const f=fixture();f.deps.raw=Buffer.from('other');await assert.rejects(f.run(),/CANDIDATE_BYTES_MISMATCH/);assert.deepEqual(f.calls,[])});
test('reject stale baseline',async()=>{const f=fixture();f.snap.release.name='changed';await assert.rejects(f.run(),/BASELINE_RELEASE_CHANGED/);assert.deepEqual(f.calls,[])});
test('stop before publish if finalized files mismatch',async()=>{const f=fixture();const read=f.deps.hosting.readVersion;f.deps.hosting.readVersion=async n=>{const s=await read(n);s.files={...s.files,'/asset1':'b'.repeat(64)};return s};await assert.rejects(f.run(),/FINALIZED_VERSION_MISMATCH/);assert.ok(!f.calls.includes('PUBLISH'))});
test('unexpected old blob upload is refused',async()=>{const f=fixture();f.deps.hosting.populateFiles=async()=>({uploadRequiredHashes:['b'.repeat(64)]});await assert.rejects(f.run(),/UNEXPECTED_UPLOAD_REQUIRED/);assert.ok(!f.calls.includes('PUBLISH'))});
test('release drift after finalization stops publish',async()=>{const f=fixture();const finalize=f.deps.hosting.finalizeVersion;f.deps.hosting.finalizeVersion=async v=>{await finalize(v);f.snap.release.name='changed'};await assert.rejects(f.run(),/BASELINE_RELEASE_CHANGED/);assert.ok(!f.calls.includes('PUBLISH'))});
test('ambiguous publish response keeps claim; no retry',async()=>{const f=fixture();f.deps.hosting.publishVersion=async()=>{f.calls.push('PUBLISH');throw Error('network ambiguous')};await assert.rejects(f.run(),/network ambiguous/);await assert.rejects(f.run(),/CLAIM_UNAVAILABLE/);assert.equal(f.calls.filter(x=>x==='PUBLISH').length,1)});
test('postcheck failure does not claim success or retry',async()=>{const f=fixture();f.deps.hosting.verifyPublicAfter=async()=>false;await assert.rejects(f.run(),/PUBLISH_POSTCHECK_FAILED/);assert.ok(!f.checkpoints.includes('VERIFIED_LIVE'));await assert.rejects(f.run(),/CLAIM_UNAVAILABLE/)});
test('journal checkpoint failure stops before create',async()=>{const f=fixture();f.deps.journal.checkpoint=async()=>false;await assert.rejects(f.run(),/DURABLE_CHECKPOINT_FAILED/);assert.deepEqual(f.calls,[])});

test('changed evidence after claim cannot publish',async()=>{const f=fixture();let n=0;f.deps.verifyEvidence=async()=>({...f.proof,ownerApprovalSha256: n++ ? sha('changed') : f.proof.ownerApprovalSha256});await assert.rejects(f.run(),/APPROVAL_EVIDENCE_CHANGED/);assert.ok(!f.calls.includes('PUBLISH'))});

import {createHostingAdapter} from './nico-ui-successor-hosting-adapter.mjs';
function transportFixture({writeEnabled=true}={}){
  const f=fixture(), calls=[];
  let tokenReads=0, live=f.pin.rollbackVersion, release=f.pin.baselineRelease, phase='INITIAL', stored;
  const expected=validateSnapshot(f.pin,f.snap,f.deps.raw);
  const name=f.name, endpoint='https://firebasehosting.googleapis.com/v1beta1/';
  const base='sites/nico-factory';
  const token='test-fixture-token-not-a-real-credential-0000';
  const response=(v,status=200)=>new Response(JSON.stringify(v),{status});
  const fetchImpl=async(url,o)=>{
    calls.push({url,method:o.method,redirect:o.redirect});
    assert.equal(o.redirect,'error');
    if(url.startsWith(endpoint)||url.startsWith('https://upload-firebasehosting.googleapis.com/')){
      assert.equal(o.headers.Authorization,'Bearer '+token);assert.equal(o.headers['x-goog-user-project'],f.pin.project);
    }else{assert.equal(o.headers.Authorization,undefined);return response({},401)}
    if(url===endpoint+base+'/releases?pageSize=1')return response({releases:[{name:release,version:{name:live}}]});
    if(url===endpoint+f.pin.rollbackVersion)return response(f.snap.version);
    if(url===endpoint+name)return response({name,status:phase==='FINALIZED'?'FINALIZED':'CREATED',config:expected.config});
    if(url===endpoint+f.pin.rollbackVersion+'/files?pageSize=1000'||url===endpoint+name+'/files?pageSize=1000'){
      const files=url.includes(name+'/files')?stored:f.snap.files;
      return response({files:Object.entries(files).map(([path,hash])=>({path,hash,status:'ACTIVE'}))});
    }
    if(url===endpoint+base+'/versions'&&o.method==='POST'){phase='CREATED';assert.deepEqual(JSON.parse(o.body).config,expected.config);return response({name,status:'CREATED'})}
    if(url===endpoint+name+':populateFiles'&&o.method==='POST'){stored=JSON.parse(o.body).files;return response({uploadRequiredHashes:[f.pin.newIndexGzipSha256],uploadUrl:'https://upload-firebasehosting.googleapis.com/upload/'+name+'/files'})}
    if(url==='https://upload-firebasehosting.googleapis.com/upload/'+name+'/files/'+f.pin.newIndexGzipSha256){assert.equal(sha(o.body),f.pin.newIndexGzipSha256);return response({})}
    if(url===endpoint+name+'?updateMask=status'&&o.method==='PATCH'){phase='FINALIZED';return response({name,status:'FINALIZED'})}
    if(url===endpoint+base+'/releases?versionName='+encodeURIComponent(name)&&o.method==='POST'){live=name;release=base+'/releases/1234';return response({version:{name}})}
    throw Error('UNEXPECTED_FIXTURE_REQUEST');
  };
  const adapter=createHostingAdapter({pin:f.pin,planSha:f.planSha,writeEnabled,fetchImpl,getToken:async()=>{tokenReads++;return token}});
  return {...f,adapter,expected,calls,tokenReads:()=>tokenReads,drift:()=>{release=base+'/releases/9999'}};
}
const labels=f=>({nico_ui_plan:f.planSha.slice(0,63)});
test('adapter defaults to no writes or token reads on rejected write',async()=>{const f=transportFixture({writeEnabled:false});await assert.rejects(f.adapter.createVersion({config:f.expected.config,labels:labels(f)}),/WRITE_DISABLED/);assert.equal(f.tokenReads(),0);assert.deepEqual(f.calls,[])});
test('adapter reads exact 57 files without writes',async()=>{const f=transportFixture();const snap=await f.adapter.readSnapshot();assert.equal(fingerprint(snap.files),f.pin.originalManifestSha256);assert.ok(f.calls.every(c=>c.method==='GET'))});
test('adapter refuses other version before network',async()=>{const f=transportFixture();await assert.rejects(f.adapter.readVersion('sites/other/versions/aaaaaaaaaaaaaaaa'),/VERSION_SCOPE/);assert.deepEqual(f.calls,[])});
test('adapter refuses changed config and labels',async()=>{const f=transportFixture();await assert.rejects(f.adapter.createVersion({config:{},labels:labels(f)}),/CREATE_SCOPE/);await assert.rejects(f.adapter.createVersion({config:f.expected.config,labels:{}}),/CREATE_SCOPE/);assert.deepEqual(f.calls,[])});
test('adapter exact mock write sequence, upload and publish once',async()=>{const f=transportFixture();const a=f.adapter;await a.createVersion({config:f.expected.config,labels:labels(f)});await a.populateFiles(f.name,f.expected.files);await a.uploadIndex(f.name,f.pin.newIndexGzipSha256,f.expected.gzip);await a.finalizeVersion(f.name);assert.equal((await a.publishVersion(f.name)).version.name,f.name);await assert.rejects(a.publishVersion(f.name),/PUBLISH_SCOPE/);assert.equal(f.calls.filter(c=>c.method==='POST'&&c.url.includes('/releases?versionName=')).length,1)});
test('adapter rejects noncandidate upload and early publish',async()=>{const f=transportFixture();const a=f.adapter;await a.createVersion({config:f.expected.config,labels:labels(f)});await a.populateFiles(f.name,f.expected.files);await assert.rejects(a.uploadIndex(f.name,f.pin.newIndexGzipSha256,Buffer.from('wrong')),/UPLOAD_SCOPE/);await assert.rejects(a.publishVersion(f.name),/PUBLISH_SCOPE/);assert.ok(!f.calls.some(c=>c.url.includes('upload-firebasehosting')))});
test('adapter blocks stale release before publish',async()=>{const f=transportFixture();const a=f.adapter;await a.createVersion({config:f.expected.config,labels:labels(f)});await a.populateFiles(f.name,f.expected.files);await a.uploadIndex(f.name,f.pin.newIndexGzipSha256,f.expected.gzip);await a.finalizeVersion(f.name);f.drift();await assert.rejects(a.publishVersion(f.name),/PUBLISH_BASELINE_CHANGED/);assert.ok(!f.calls.some(c=>c.method==='POST'&&c.url.includes('/releases?versionName=')))});
test('public check sends no ADC token and fails wrong content',async()=>{const f=transportFixture();await assert.rejects(f.adapter.verifyPublicBefore(f.pin),/PUBLIC_BYTES_MISMATCH/);assert.equal(f.tokenReads(),0)});

import {createJournalAdapter,classifyRecovery} from './nico-ui-successor-journal-adapter.mjs';
function journalFixture(){
  const f=fixture();let current=null,serial=100,failRead=false,failAfterWrite=false;
  const versions=new Map(),calls=[];
  const bucket='gcf-v2-sources-904932511564-asia-northeast1',object='nico-release-control/ui-successor/'+f.planSha+'.json';
  const fetchImpl=async(url,o)=>{
    const u=new URL(url);calls.push({method:o.method,url});
    assert.equal(o.redirect,'error');assert.equal(u.origin,'https://storage.googleapis.com');
    const response=(v,status=200)=>new Response(JSON.stringify(v),{status});
    if(o.method==='POST'){
      assert.equal(u.searchParams.get('name'),object);
      const expected=u.searchParams.get('ifGenerationMatch');
      if(expected!==(current??'0'))return response({},412);
      current=String(++serial);versions.set(current,Buffer.from(o.body));
      if(failAfterWrite){failAfterWrite=false;throw Error('ambiguous journal response')}
      return response({bucket,name:object,generation:current});
    }
    assert.equal(decodeURIComponent(u.pathname.split('/o/')[1]),object);
    if(u.searchParams.get('alt')==='media'){
      if(failRead)return response({},500);
      const bytes=versions.get(u.searchParams.get('generation'));
      return bytes?new Response(bytes):response({},404);
    }
    return current?response({bucket,name:object,generation:current}):response({},404);
  };
  const make=(writeEnabled=true)=>createJournalAdapter({pin:f.pin,planSha:f.planSha,writeEnabled,fetchImpl,getToken:async()=> 'mock-token-for-tests-only-not-credential-0123456',newId:()=> '12345678-1234-1234-1234-123456789abc'});
  const event=(phase,version=null)=>({planSha:f.planSha,phase,version,rollbackVersion:f.pin.rollbackVersion});
  return {...f,make,event,calls,failRead:()=>{failRead=true},failAfterWrite:()=>{failAfterWrite=true},externalChange:()=>{current=String(++serial)}};
}
test('journal readonly mode rejects writes before network',async()=>{const f=journalFixture();const j=f.make(false);assert.equal(await j.observe(),null);const before=f.calls.length;await assert.rejects(j.claimOnce(f.planSha,f.proof.ownerApprovalSha256),/JOURNAL_WRITE_DISABLED/);assert.equal(f.calls.length,before)});
test('journal create-only claim survives adapter restart and rejects second operator',async()=>{const f=journalFixture(),a=f.make(),b=f.make();assert.equal(await a.claimOnce(f.planSha,f.proof.ownerApprovalSha256),true);assert.equal(await b.claimOnce(f.planSha,f.proof.ownerApprovalSha256),false);const r=await b.observe();assert.equal(r.state.phase,'CLAIMED');assert.equal(classifyRecovery(r,f.snap.release,f.pin),'BASELINE_LIVE_HOLD_CLAIM_NO_RETRY')});
test('journal checkpoints durable in order with generation CAS',async()=>{const f=journalFixture(),j=f.make();await j.claimOnce(f.planSha,f.proof.ownerApprovalSha256);for(const [phase,v] of [['BEFORE_CREATE',null],['CREATED',f.name],['FINALIZED_NOT_LIVE',f.name],['BEFORE_PUBLISH',f.name],['PUBLISH_RESPONSE_RECEIVED',f.name],['VERIFIED_LIVE',f.name]])assert.equal(await j.checkpoint(f.event(phase,v)),true);const r=await f.make(false).observe();assert.equal(r.state.sequence,6);assert.equal(classifyRecovery(r,{version:{name:f.name}},f.pin),'ALREADY_VERIFIED');assert.equal(f.calls.filter(c=>c.method==='POST').length,7)});
test('journal rejects invalid phase and version changes',async()=>{const f=journalFixture(),j=f.make();await j.claimOnce(f.planSha,f.proof.ownerApprovalSha256);await assert.rejects(j.checkpoint(f.event('CREATED',f.name)),/CHECKPOINT_SEQUENCE/);await j.checkpoint(f.event('BEFORE_CREATE'));await j.checkpoint(f.event('CREATED',f.name));await assert.rejects(j.checkpoint(f.event('FINALIZED_NOT_LIVE','sites/nico-factory/versions/bbbbbbbbbbbbbbbb')),/CHECKPOINT_VERSION_CHANGED/)});
test('journal CAS conflict prevents further mutation',async()=>{const f=journalFixture(),j=f.make();await j.claimOnce(f.planSha,f.proof.ownerApprovalSha256);f.externalChange();assert.equal(await j.checkpoint(f.event('BEFORE_CREATE')),false);await assert.rejects(j.checkpoint(f.event('BEFORE_CREATE')),/CHECKPOINT_SEQUENCE/)});
test('journal ambiguous create never retries or adopts claim',async()=>{const f=journalFixture(),j=f.make();f.failAfterWrite();await assert.rejects(j.claimOnce(f.planSha,f.proof.ownerApprovalSha256),/ambiguous/);assert.equal(await j.claimOnce(f.planSha,f.proof.ownerApprovalSha256),false);assert.equal(await f.make().claimOnce(f.planSha,f.proof.ownerApprovalSha256),false)});
test('journal readback failure holds claim',async()=>{const f=journalFixture(),j=f.make();f.failRead();await assert.rejects(j.claimOnce(f.planSha,f.proof.ownerApprovalSha256),/JOURNAL_READ_500/);assert.equal(await j.claimOnce(f.planSha,f.proof.ownerApprovalSha256),false)});
test('core with durable journal never repeats ambiguous publish',async()=>{const f=journalFixture();f.deps.journal=f.make();f.deps.hosting.publishVersion=async()=>{f.calls.push('PUBLISH');throw Error('ambiguous')};await assert.rejects(f.run(),/ambiguous/);const record=await f.make(false).observe();assert.equal(record.state.phase,'BEFORE_PUBLISH');assert.equal(classifyRecovery(record,{version:{name:f.name}},f.pin),'LIVE_CANDIDATE_REQUIRES_POSTCHECK');f.deps.journal=f.make();await assert.rejects(f.run(),/CLAIM_UNAVAILABLE/);assert.equal(f.calls.filter(x=>x==='PUBLISH').length,1)});

import {createEvidenceVerifier} from './nico-ui-successor-evidence-verifier.mjs';
function evidenceFixture(){
  const runnerHead='a'.repeat(40),ownerId=123,stamp='2026-12-18T05:00:00Z',approved='2026-12-18T05:10:00Z',expires='2026-12-18T06:00:00Z';
  const pass=keys=>Object.fromEntries(keys.map(k=>[k,'PASS']));
  const common=kind=>({schema:'nico-ui-successor-'+kind+'-v1',candidate:PIN.candidate,planSha256:PLAN_SHA,runnerHead,observedAt:stamp,result:'PASS'});
  const docs={
    review:{...common('review'),reviewer:'Muse',independentOfImplementation:true,blockingFindings:[],checks:pass(['releaseCore','hostingScope','journalCAS','evidenceValidation','recovery','noUnauthorizedWrite'])},
    accountQA:{...common('accountQA'),realAccounts:true,candidateRawSha256:PIN.newIndexRawSha256,environment:'ISOLATED_CANDIDATE_REAL_AUTH',productionBusinessWrites:0,checks:pass(['ownerLogin','partnerLogin','distinctAccounts','sharedDashboard','sharedEntry','partnerCountRead','financeBoundary','roleBoundary','existingHistoryPreserved'])},
    cost:{...common('cost'),billingVerified:true,recurringCostAdded:false,validUntil:expires,incurredJpy:100,remainingWithRollbackJpy:200,billingEvidenceSha256:sha('fixture-billing')},
    functionsRules:{...common('functionsRules'),liveReadOnlyVerified:true,previousOperatorsStopped:true,functionsUnchanged:true,rulesUnchanged:true,baselineRelease:PIN.baselineRelease,completedFunctionStages:11,liveInventorySha256:sha('fixture-inventory'),rulesEvidenceSha256:sha('fixture-rules')}
  };
  const approval={schema:'nico-ui-successor-owner-approval-v1',candidate:PIN.candidate,planSha256:PLAN_SHA,runnerHead,approvedForRelease:true,recurringCostAdded:false,approvedCeilingJpy:300,approvedAt:approved,expiresAt:expires};
  function make({changeApproval=x=>x,changeComment=x=>x,changeBytes=x=>x,now=()=>Date.parse('2026-12-18T05:20:00Z')}={}){
    const bytes=Object.fromEntries(Object.entries(docs).map(([k,v])=>[k,Buffer.from(JSON.stringify(v))]));
    const evidence=Object.fromEntries(Object.entries(bytes).map(([k,v])=>[k,{object:'nico-release-control/ui-successor/evidence/'+PLAN_SHA+'/'+k+'.json',generation:'100',sha256:sha(v)}]));
    const body=JSON.stringify(changeApproval({...approval,evidence}));
    const c={id:ownerId,user:{login:'Keikei-p',type:'User'},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832',created_at:approved,body};
    return createEvidenceVerifier({runnerHead,ownerCommentId:ownerId,ownerBodySha256:sha(body),readOwnerComment:async()=>changeComment(c),readPrivateEvidence:async ref=>changeBytes(bytes[ref.object.split('/').at(-1).replace('.json','')]),now});
  }
  return {docs,make};
}
test('exact new human-authorized approval and four pinned mock evidence documents accepted',async()=>{const f=evidenceFixture(),p=await f.make()();assert.equal(p.ownerVerified,true);assert.equal(p.realCandidateAccountQAVerified,true);assert.equal(p.planSha256,PLAN_SHA)});
test('approval rejects wrong author, old comment and edited body',async()=>{const f=evidenceFixture();for(const changeComment of [c=>({...c,user:{login:'other',type:'User'}}),c=>({...c,id:124}),c=>({...c,body:c.body+' '})])await assert.rejects(f.make({changeComment})(),/OWNER_COMMENT_UNVERIFIED/)});
test('approval rejects wrong candidate or runner',async()=>{const f=evidenceFixture();for(const changeApproval of [a=>({...a,candidate:'b'.repeat(40)}),a=>({...a,runnerHead:'b'.repeat(40)}),a=>({...a,approvedForRelease:false})])await assert.rejects(f.make({changeApproval})(),/NEW_OWNER_APPROVAL_REQUIRED/)});
test('approval rejects expired or future authority',async()=>{const f=evidenceFixture();for(const stamp of ['2026-12-18T06:01:00Z','2026-12-18T05:01:00Z'])await assert.rejects(f.make({now:()=>Date.parse(stamp)})(),/APPROVAL_EXPIRED_OR_FUTURE/)});
test('approval rejects changed private bytes and out of scope object',async()=>{const f=evidenceFixture();await assert.rejects(f.make({changeBytes:b=>Buffer.concat([b,Buffer.from(' ')])})(),/EVIDENCE_HASH_MISMATCH/);await assert.rejects(f.make({changeApproval:a=>({...a,evidence:{...a.evidence,review:{...a.evidence.review,object:'old-release.json'}}})})(),/EVIDENCE_PIN_INVALID/)});
test('approval cannot substitute mock accounts or hide missing finance check',async()=>{const f=evidenceFixture();f.docs.accountQA.realAccounts=false;await assert.rejects(f.make()(),/REAL_CANDIDATE_QA_REQUIRED/);f.docs.accountQA.realAccounts=true;delete f.docs.accountQA.checks.financeBoundary;await assert.rejects(f.make()(),/REAL_CANDIDATE_QA_REQUIRED/)});
test('approval rejects prior preflight audit as final release review',async()=>{const f=evidenceFixture();f.docs.review.schema='nico-rr006-cloud-preflight-review-v1';await assert.rejects(f.make()(),/EVIDENCE_BINDING_MISMATCH review/)});
test('approval rejects cost exceeding ceiling or stale billing',async()=>{const f=evidenceFixture();f.docs.cost.remainingWithRollbackJpy=201;await assert.rejects(f.make()(),/COST_EVIDENCE_INVALID/);f.docs.cost.remainingWithRollbackJpy=200;f.docs.cost.validUntil='2026-12-18T05:15:00Z';await assert.rejects(f.make()(),/COST_EVIDENCE_INVALID/)});
test('approval rejects changed live functions or rules',async()=>{const f=evidenceFixture();f.docs.functionsRules.rulesUnchanged=false;await assert.rejects(f.make()(),/FUNCTIONS_RULES_EVIDENCE_INVALID/)});
test('approval rejects future or mismatched evidence even with matching byte hash',async()=>{const f=evidenceFixture();f.docs.accountQA.observedAt='2026-12-18T05:11:00Z';await assert.rejects(f.make()(),/EVIDENCE_BINDING_MISMATCH accountQA/);f.docs.accountQA.observedAt='2026-12-18T05:00:00Z';f.docs.accountQA.runnerHead='b'.repeat(40);await assert.rejects(f.make()(),/EVIDENCE_BINDING_MISMATCH accountQA/)});

import {validateManualContext,validateLegacyJournal,createScopedReaders,materializeCandidate,runIntegratedSuccessor} from './nico-ui-successor-integrated-runner.mjs';
const manual=()=>({event:'workflow_dispatch',ref:'refs/heads/main',actor:'Keikei-p',triggeringActor:'Keikei-p',repository:'Keikei-p/-',mainSha:'b'.repeat(40),checkedOutSha:'b'.repeat(40),runnerHead:'a'.repeat(40),confirmation:'VERIFY_NICO_UI_SUCCESSOR '+PLAN_SHA,mode:'verify',ownerCommentId:123,ownerBodySha256:'c'.repeat(64)});
const legacy=()=>({schema:'nico-rr006-working-journal-v1',phase:'idle',claim:null,binding:'a'.repeat(64),hostingDispatch:{status:'claimed'},journal:{attemptBindingSha256:'a'.repeat(64),rules:{state:'RULES_VERIFIED'},done:Array(11).fill({}),hosting:{released:PIN.rollbackVersion,planHash:'ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e'}}});
test('integrated manual guard rejects wrong branch, actor, event, checkout, mode and confirmation',()=>{
  assert.doesNotThrow(()=>validateManualContext(manual()));
  for(const v of [{ref:'refs/heads/other'},{event:'push'},{actor:'other'},{triggeringActor:'other'},{checkedOutSha:'c'.repeat(40)},{mode:'publish'},{confirmation:'wrong'},{ownerCommentId:0}])assert.throws(()=>validateManualContext({...manual(),...v}));
  assert.doesNotThrow(()=>validateManualContext({...manual(),mode:'publish',confirmation:'PUBLISH_NICO_UI_SUCCESSOR '+PLAN_SHA}));
});
test('integrated context rejects invalid invocation before credential or network access',async()=>{let calls=0;const unexpected=async()=>{calls++;throw Error('unexpected')};await assert.rejects(runIntegratedSuccessor({context:{...manual(),event:'push'},fetchImpl:unexpected,getGithubToken:unexpected,getCloudToken:unexpected}),/TRUSTED_MANUAL_MAIN_REQUIRED/);assert.equal(calls,0)});
test('integrated legacy guard refuses active claim, unfinished stages or old release drift',()=>{
  assert.doesNotThrow(()=>validateLegacyJournal(legacy()));
  const s=legacy();s.phase='running';assert.throws(()=>validateLegacyJournal(s),/LEGACY_OPERATION_ACTIVE_OR_INVALID/);
  const t=legacy();t.journal.done.pop();assert.throws(()=>validateLegacyJournal(t),/LEGACY_RELEASE_NOT_SETTLED/);
  const u=legacy();u.hostingDispatch.status='reserved';assert.throws(()=>validateLegacyJournal(u),/LEGACY_DISPATCH_NOT_SETTLED/);
  const v=legacy();v.journal.hosting.released='other';assert.throws(()=>validateLegacyJournal(v),/LEGACY_RELEASE_NOT_SETTLED/);
});
test('integrated candidate rejects wrong git blob even when declared hash matches',()=>{
  assert.throws(()=>materializeCandidate({sha:'other',encoding:'base64',content:'YQ=='}),/CANDIDATE_BLOB_INVALID/);
  assert.throws(()=>materializeCandidate({sha:'5288053bcb26b93768ba3130c00d2bb2118eabf5',encoding:'base64',content:'YQ=='}),/CANDIDATE_GIT_HASH_MISMATCH/);
});
function readerFixture(){
  const calls=[],ctx=manual(),bucket='gcf-v2-sources-904932511564-asia-northeast1',old='nico-release-control/rr006-20261210.json';
  let drift=false,wrongMain=false,wrongBytes=false,metaReadsAfterDrift=0;
  const object='nico-release-control/ui-successor/evidence/'+PLAN_SHA+'/review.json',bytes=Buffer.from('{"fixture":true}');
  const fetchImpl=async(url,o)=>{
    calls.push({url,method:o.method,headers:o.headers});assert.equal(o.method,'GET');assert.equal(o.redirect,'error');
    const response=x=>new Response(JSON.stringify(x));
    if(url.startsWith('https://api.github.com/')){
      assert.equal(o.headers.Authorization,'Bearer github-fixture-token-not-a-secret');
      if(url.endsWith('/pulls/864'))return response({merged:true,head:{sha:ctx.runnerHead},merge_commit_sha:ctx.mainSha,base:{ref:'main'}});
      if(url.endsWith('/git/ref/heads/main'))return response({object:{sha:wrongMain?'d'.repeat(40):ctx.mainSha}});
      if(url.endsWith('/pulls/862'))return response({head:{sha:PIN.candidate}});
      if(url.endsWith('/issues/comments/123'))return response({id:123});
      throw Error('unexpected github fixture');
    }
    assert.equal(o.headers.Authorization,'Bearer cloud-fixture-token-not-a-secret');assert.equal(o.headers['x-goog-user-project'],PIN.project);
    const u=new URL(url),name=decodeURIComponent(u.pathname.split('/o/')[1]);assert.equal(u.origin,'https://storage.googleapis.com');
    if(name===old){
      if(u.searchParams.get('alt')==='media')return response(legacy());
      return response({bucket,name,generation:drift&&++metaReadsAfterDrift>1?'101':'100'});
    }
    assert.equal(name,object);
    if(u.searchParams.get('alt')==='media')return new Response(wrongBytes?Buffer.from('altered'):bytes);
    return response({bucket,name,generation:'100',size:String(bytes.length)});
  };
  return {ctx,calls,ref:{object,generation:'100',sha256:sha(bytes)},bytes,drift:()=>{drift=true},wrongMain:()=>{wrongMain=true},wrongBytes:()=>{wrongBytes=true},readers:createScopedReaders({fetchImpl,getGithubToken:async()=> 'github-fixture-token-not-a-secret',getCloudToken:async()=> 'cloud-fixture-token-not-a-secret'})};
}
test('integrated readers verify merged runner, candidate and scoped approval GET',async()=>{const f=readerFixture();await f.readers.verifyMergedRunner(f.ctx);assert.equal((await f.readers.readOwnerComment(123)).id,123);assert.ok(f.calls.every(c=>c.method==='GET'));f.wrongMain();await assert.rejects(f.readers.verifyMergedRunner(f.ctx),/RUNNER_OR_CANDIDATE_CHANGED/)});
test('integrated private evidence reader binds exact generation and hash',async()=>{const f=readerFixture();assert.deepEqual(await f.readers.readPrivateEvidence(f.ref),f.bytes);await assert.rejects(f.readers.readPrivateEvidence({...f.ref,object:'wrong'}),/PRIVATE_EVIDENCE_SCOPE/);f.wrongBytes();await assert.rejects(f.readers.readPrivateEvidence(f.ref),/PRIVATE_EVIDENCE_READBACK_MISMATCH/)});
test('integrated legacy reader stops on generation drift',async()=>{const f=readerFixture();assert.equal(await f.readers.readLegacy(),'100');f.drift();await assert.rejects(f.readers.readLegacy(),/LEGACY_GENERATION_CHANGED/)});
test('approval requires stopped external operator evidence',async()=>{const f=evidenceFixture();f.docs.functionsRules.previousOperatorsStopped=false;await assert.rejects(f.make()(),/FUNCTIONS_RULES_EVIDENCE_INVALID/)});
