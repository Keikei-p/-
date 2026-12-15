import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {lock,readOwnerFunctionsApproval,readHistoricalOwnerHandoff} from '../tools/production/nico-release-003-functions.mjs';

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
