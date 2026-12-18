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
