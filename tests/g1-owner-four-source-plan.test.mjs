import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {PREFIX,NAMES,TARGETS,verifyProgress} from '../tools/production/g1-owner-four-metadata-guard.mjs';
import {CANDIDATE} from '../tools/production/g1-owner-four-review.mjs';
import {buildSourcePatch,operationPath,executeG1SourcePlan,sourcePlanHash} from '../tools/production/g1-owner-four-source-plan.mjs';

const clone=x=>JSON.parse(JSON.stringify(x));
const canon=v=>Array.isArray(v)?v.map(canon):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])):v;
const digest=v=>createHash('sha256').update(JSON.stringify(canon(v))).digest('hex');
function fixture(){
 const source={bucket:'nico-test-bucket',object:'candidate.zip',generation:'456'};
 const baseline={functions:NAMES.map(n=>({name:PREFIX+n,state:'ACTIVE',environment:'GEN_2',labels:{'firebase-functions-codebase':'ranking-owner-approvals'},updateTime:'old',buildConfig:{runtime:'nodejs22',entryPoint:n,source:{storageSource:{...source,generation:'123'}}},serviceConfig:{revision:n+'-old',maxInstanceCount:2,maxInstanceRequestConcurrency:10,environmentVariables:{NICO_OWNER_PRODUCT_VISIBILITY_ENABLED:'enabled',NICO_OWNER_SKU_MAPPING_ENABLED:'enabled'}}}))};
 const state=clone(baseline),writes=[];
 const baselineHash=digest([...baseline.functions].sort((a,b)=>a.name.localeCompare(b.name)));
 const review={candidate:CANDIDATE,metadataAndPackageVerified:true,safeToApply:false,baselineHash,planHash:'a'.repeat(64)};
 const plan={candidate:CANDIDATE,reviewHash:review.planHash,baselineHash,archiveSha256:'b'.repeat(64),source,expiresAt:2000,estimatedAdditionalCostJpy:100};
 const resign=()=>{plan.planHash=sourcePlanHash(plan)};resign();
 const transport={getInventory:async()=>clone(state),patchSource:async(n,s)=>{
  writes.push(n);const f=state.functions.find(x=>x.name===PREFIX+n);
  f.buildConfig.source.storageSource=clone(s);f.updateTime='new';f.serviceConfig.revision=n+'-new';
 }};
 const opts={baseline,review,plan,source,transport,authorize:async()=>true,verifyArchive:async()=>true,now:()=>1000};
 return {opts,state,writes,resign};
}
test('exact source-only PATCH and fixed operation identity',()=>{
 const {opts}=fixture(),req=buildSourcePatch(TARGETS[0],opts.source);
 assert.equal(req.method,'PATCH');assert.ok(req.url.endsWith('?updateMask=buildConfig.source'));
 assert.deepEqual(Object.keys(req.body),['name','buildConfig']);
 assert.deepEqual(Object.keys(req.body.buildConfig),['source']);
 assert.throws(()=>buildSourcePatch('getVerifiedJointCountRanking',opts.source),/TARGET_SCOPE/);
 assert.throws(()=>buildSourcePatch(TARGETS[0],{...opts.source,generation:'0'}),/SOURCE_REF/);
 assert.throws(()=>operationPath('operations/unscoped'),/OPERATION_IDENTITY/);
 assert.ok(operationPath('projects/sales-management-cc116/locations/asia-northeast1/operations/example').endsWith('/operations/example'));
});
test('four sequential source-only changes preserve other twenty',async()=>{
 const f=fixture();const r=await executeG1SourcePlan(f.opts);
 assert.deepEqual(f.writes,TARGETS);assert.equal(r.metadataVerified,true);assert.equal(r.releaseComplete,false);
});
test('authorization denied and unverified archive stop before first write',async()=>{
 for(const field of ['authorize','verifyArchive']){
  const f=fixture();f.opts[field]=async()=>false;
  await assert.rejects(()=>executeG1SourcePlan(f.opts));assert.equal(f.writes.length,0);
 }
});
test('cost above 500 JPY and expired plan stop',async()=>{
 for(const update of [p=>p.estimatedAdditionalCostJpy=501,p=>p.expiresAt=999]){
  const f=fixture();update(f.opts.plan);f.resign();
  await assert.rejects(()=>executeG1SourcePlan(f.opts),/PLAN_OR_COST/);assert.equal(f.writes.length,0);
 }
});
test('review, archive hash, baseline and source tampering are rejected',async()=>{
 for(const update of [f=>f.opts.plan.reviewHash='z'.repeat(64),f=>f.opts.plan.archiveSha256='bad',f=>f.opts.baseline.functions[0].updateTime='tampered',f=>f.opts.source={...f.opts.source,generation:'999'}]){
  const f=fixture();update(f);f.resign();
  await assert.rejects(()=>executeG1SourcePlan(f.opts));assert.equal(f.writes.length,0);
 }
});
test('unrelated drift stops subsequent writes',async()=>{
 const f=fixture(),patch=f.opts.transport.patchSource;
 f.opts.transport.patchSource=async(n,s)=>{await patch(n,s);f.state.functions.at(-1).updateTime='drift'};
 await assert.rejects(()=>executeG1SourcePlan(f.opts),/NON_TARGET_DRIFT/);assert.equal(f.writes.length,1);
});
test('ambiguous patch failure never retries',async()=>{
 const f=fixture();f.opts.transport.patchSource=async(n)=>{f.writes.push(n);throw Error('ambiguous')};
 await assert.rejects(()=>executeG1SourcePlan(f.opts),/ambiguous/);assert.equal(f.writes.length,1);
});
test('progress cannot skip ahead',()=>{
 const f=fixture(),expected=Object.fromEntries(TARGETS.map(n=>[n,f.opts.source]));
 assert.throws(()=>verifyProgress(f.opts.baseline,f.state,expected,[TARGETS[1]]),/PROGRESS_SCOPE/);
});
