import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {test} from 'node:test';
import {readOwnerFunctionsApproval} from '../tools/production/nico-release-003-functions.mjs';
const binding='a'.repeat(64), id='123', bucket='gcf-v2-sources-904932511564-asia-northeast1';
const schema='nico-rr006-private-owner-approval-v1', mode='owner-accepted-functions-only-v1';
function setup(kind){
 const body=kind==='release'?{approvedForHosting:false,independentReview:'NOT_PERFORMED',recoveryCompatibility:{},
  releaseReadiness:{freshAttemptReview:{mode,ownerAccepted:true,attemptBindingSha256:binding}}}:
  {attemptBindingSha256:binding,stageRecovery:{mode}};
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
