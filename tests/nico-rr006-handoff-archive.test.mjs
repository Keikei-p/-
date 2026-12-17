import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lock,readOwnerFunctionsApproval,readHistoricalOwnerHandoff,readOwnerHostingHandoff} from '../tools/production/nico-release-003-functions.mjs';

const binding='a'.repeat(64),id='12345',originalGeneration='1234567890123456',backupGeneration='1234567890123457';
const approval={attemptBindingSha256:binding,independentReview:'PASS',operation:'functions-apply',previousOperatorStopped:true,
  stageRecovery:{schema:'nico-rr006-stage-recovery-authorization-v1'}};
const original=Buffer.from(JSON.stringify(approval)+'\n');
const digest=createHash('sha256').update(original).digest('hex');
const pin={schema:'nico-rr006-private-owner-approval-v1',binding,kind:'handoff',generation:originalGeneration,sha256:digest};
const comment={id:Number(id),user:{login:'Keikei-p',id:313776214},issue_url:'https://api.github.com/repos/Keikei-p/-/issues/832',body:JSON.stringify(pin)};
const object='nico-release-control/rr006-20261210/evidence/'+binding+'/approval-handoff';
const backup=object+'-history/'+id+'/'+originalGeneration+'/'+digest;
function fixture({failure='FUNCTION_API_GET_404',badMetadata=false,badBytes=false,originalAvailable=false}={}){
  const calls=[];
  const request=async(method,address,body,raw)=>{
    assert.equal(method,'GET');assert.equal(body,undefined);
    const u=new URL(address);calls.push(address);
    if(!u.pathname.includes('/o/'))return {projectNumber:lock.number,iamConfiguration:{publicAccessPrevention:'enforced',uniformBucketLevelAccess:{enabled:true}}};
    const name=decodeURIComponent(u.pathname.split('/o/')[1]);
    if(name===object){
      assert.equal(u.searchParams.get('generation'),originalGeneration);
      if(!originalAvailable)throw new Error(failure);
      return raw?original:{bucket:lock.bucket,name,generation:originalGeneration,size:original.length};
    }
    assert.equal(name,backup);
    if(raw){assert.equal(u.searchParams.get('generation'),backupGeneration);return badBytes?Buffer.alloc(original.length,120):original;}
    return {bucket:lock.bucket,name,generation:backupGeneration,size:original.length,
      metadata:{originalGeneration:badMetadata?'1':originalGeneration,originalSha256:digest,ownerCommentId:id}};
  };
  return {request,calls};
}
test('historical exact original remains preferred',async()=>{
  const f=fixture({originalAvailable:true});
  assert.deepEqual(await readHistoricalOwnerHandoff(comment,id,binding,f.request),approval);
  assert.equal(f.calls.some(x=>decodeURIComponent(x).includes('-history/')),false);
});
test('missing historical generation reads only exact content-addressed private backup',async()=>{
  const f=fixture();
  assert.deepEqual(await readHistoricalOwnerHandoff(comment,id,binding,f.request),approval);
  assert.equal(f.calls.filter(x=>decodeURIComponent(x).includes('-history/')).length,3);
});
test('current handoff and permission errors never use backup',async()=>{
  for(const [fn,f,error] of [
    [request=>readOwnerFunctionsApproval(comment,id,binding,'handoff',request),fixture(),/FUNCTION_API_GET_404/],
    [request=>readHistoricalOwnerHandoff(comment,id,binding,request),fixture({failure:'FUNCTION_API_GET_403'}),/FUNCTION_API_GET_403/]]){
    await assert.rejects(fn(f.request),error);
    assert.equal(f.calls.some(x=>decodeURIComponent(x).includes('-history/')),false);
  }
});
test('backup metadata, byte hash and Owner identity fail closed',async()=>{
  await assert.rejects(readHistoricalOwnerHandoff(comment,id,binding,fixture({badMetadata:true}).request),/HISTORICAL_HANDOFF_ARCHIVE_METADATA_MISMATCH/);
  await assert.rejects(readHistoricalOwnerHandoff(comment,id,binding,fixture({badBytes:true}).request),/COMPATIBLE_HOSTING_EVIDENCE_HASH_MISMATCH/);
  const f=fixture();
  await assert.rejects(readHistoricalOwnerHandoff({...comment,user:{login:'other',id:1}},id,binding,f.request),/OWNER_ISSUE_APPROVAL_REQUIRED/);
  assert.equal(f.calls.length,0);
});

const hostingExpected={binding,generation:'2234567890123456',claimId:'12345678-1234-1234-1234-123456789012',
  operation:'hosting-apply',journalSha256:'b'.repeat(64)};
const hostingObject='nico-release-control/rr006-20261210/evidence/'+binding+'/approval-hosting-handoff';
function hostingFixture(change={},options={}){
  const a={schema:'nico-rr006-hosting-handoff-v1',attemptBindingSha256:binding,generation:hostingExpected.generation,
    claimId:hostingExpected.claimId,operation:hostingExpected.operation,journalSha256:hostingExpected.journalSha256,
    previousOperatorStopped:true,independentReview:'PASS',evidenceSha256:'c'.repeat(64),reviewedAt:new Date().toISOString(),...change};
  const bytes=Buffer.from(JSON.stringify(a)+'\n'),hash=createHash('sha256').update(bytes).digest('hex');
  const c={...comment,body:JSON.stringify({...pin,sha256:hash})},calls=[];
  const request=async(method,address,body,raw)=>{
    assert.equal(method,'GET');assert.equal(body,undefined);
    const u=new URL(address);calls.push(address);
    if(!u.pathname.includes('/o/'))return {projectNumber:lock.number,iamConfiguration:{publicAccessPrevention:'enforced',uniformBucketLevelAccess:{enabled:true}}};
    assert.equal(decodeURIComponent(u.pathname.split('/o/')[1]),hostingObject);
    assert.equal(u.searchParams.get('generation'),originalGeneration);
    if(options.missing)throw Error('FUNCTION_API_GET_404');
    return raw?(options.badBytes?Buffer.alloc(bytes.length):bytes):
      {bucket:lock.bucket,name:hostingObject,generation:originalGeneration,size:bytes.length};
  };
  return {a,c,request,calls};
}
test('private Hosting pre-intent handoff uses separate exact-generation object and binds current claim',async()=>{
  const f=hostingFixture();
  assert.deepEqual(await readOwnerHostingHandoff(f.c,id,binding,f.request,hostingExpected),f.a);
  assert.equal(f.calls.length,3);
  assert.ok(f.calls.every(x=>!decodeURIComponent(x).includes('-history/')));
});
for(const [name,change] of [
  ['wrong schema',{schema:'nico-rr006-stage-recovery-authorization-v1'}],
  ['Functions operation',{operation:'functions-apply'}],
  ['rollback operation',{operation:'hosting-rollback'}],
  ['wrong binding',{attemptBindingSha256:'d'.repeat(64)}],
  ['stale generation',{generation:'1'}],
  ['wrong claim',{claimId:'87654321-1234-1234-1234-123456789012'}],
  ['wrong journal',{journalSha256:'d'.repeat(64)}],
  ['no stop confirmation',{previousOperatorStopped:false}],
  ['not reviewed',{independentReview:'NOT_PERFORMED'}],
  ['risk exception',{ownerRiskAccepted:true}],
  ['extra stage recovery',{stageRecovery:{mode:'owner'}}],
  ['bad evidence',{evidenceSha256:'bad'}],
  ['expired review',{reviewedAt:'2000-01-01T00:00:00Z'}],
  ['future review',{reviewedAt:'2999-01-01T00:00:00Z'}]
])test('private Hosting handoff rejects '+name,async()=>{
  const f=hostingFixture(change);
  await assert.rejects(readOwnerHostingHandoff(f.c,id,binding,f.request,hostingExpected),
    /PRIVATE_HOSTING_HANDOFF_SCOPE_MISMATCH|RELEASE_HANDOFF_APPROVAL_MISMATCH/);
});
test('private Hosting handoff refuses inline, foreign Owner, missing generation and hash mismatch',async()=>{
  const f=hostingFixture();
  await assert.rejects(readOwnerHostingHandoff({...f.c,body:JSON.stringify(f.a)},id,binding,f.request,hostingExpected),/PRIVATE_HOSTING_HANDOFF_PIN_REQUIRED/);
  await assert.rejects(readOwnerHostingHandoff({...f.c,user:{login:'other',id:1}},id,binding,f.request,hostingExpected),/OWNER_ISSUE_APPROVAL_REQUIRED/);
  assert.equal(f.calls.length,0);
  for(const [opts,error] of [[{missing:true},/FUNCTION_API_GET_404/],[{badBytes:true},/COMPATIBLE_HOSTING_EVIDENCE_HASH_MISMATCH/]]){
    const bad=hostingFixture({},opts);
    await assert.rejects(readOwnerHostingHandoff(bad.c,id,binding,bad.request,hostingExpected),error);
    assert.ok(bad.calls.every(x=>!decodeURIComponent(x).includes('-history/')));
  }
});
test('private Hosting handoff requires explicit expected operation, generation and binding before reads',()=>{
  const f=hostingFixture();
  for(const expected of [undefined,{...hostingExpected,operation:'functions-apply'},{...hostingExpected,generation:'0'},{...hostingExpected,binding:'d'.repeat(64)}])
    assert.throws(()=>readOwnerHostingHandoff(f.c,id,binding,f.request,expected),/HOSTING_HANDOFF_EXPECTATION_REQUIRED/);
  assert.equal(f.calls.length,0);
});
