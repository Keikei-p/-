import test from 'node:test';
import assert from 'node:assert/strict';
import {createG1ReadTransport,verifyG1Package,collectG1Review,PACKAGE_BLOBS} from '../tools/production/g1-owner-four-review.mjs';
import {PREFIX,TARGETS} from '../tools/production/g1-owner-four-metadata-guard.mjs';
function fixture(body,status=200,token='test-token'){
 const calls=[];
 const transport=createG1ReadTransport({tokenProvider:async()=>token,fetchImpl:async(url,options)=>{
  calls.push({url,options});return {status,text:async()=>JSON.stringify(body)};
 },timeout:()=>undefined});
 return {calls,transport};
}
test('full inventory and fixed GET-only request',async()=>{
 const f=fixture({functions:Array(24).fill({})});
 assert.equal((await f.transport.getInventory()).functions.length,24);
 assert.equal(f.calls[0].options.method,'GET');
 assert.equal(f.calls[0].options.redirect,'error');
 assert.equal(f.calls[0].options.headers['x-goog-user-project'],'sales-management-cc116');
 assert.equal(f.calls[0].url,'https://cloudfunctions.googleapis.com/v2/'+PREFIX.slice(0,-1)+'?pageSize=1000');
 assert.deepEqual(Object.keys(f.transport).sort(),['getFunction','getInventory']);
});
test('only four reviewed names allowed before HTTP',async()=>{
 const f=fixture({name:PREFIX+TARGETS[0]});
 assert.equal((await f.transport.getFunction(TARGETS[0])).name,PREFIX+TARGETS[0]);
 await assert.rejects(()=>f.transport.getFunction('getVerifiedJointCountRanking'),/TARGET_SCOPE/);
 assert.equal(f.calls.length,1);
});
test('reject pagination, incomplete rows, mismatched identity and failed HTTP',async()=>{
 for(const body of [{functions:Array(24).fill({}),nextPageToken:'next'},{functions:Array(23).fill({})}]){
  await assert.rejects(()=>fixture(body).transport.getInventory(),/INVENTORY_INCOMPLETE/);
 }
 await assert.rejects(()=>fixture({name:PREFIX+TARGETS[1]}).transport.getFunction(TARGETS[0]),/TARGET_IDENTITY/);
 await assert.rejects(()=>fixture({},403).transport.getInventory(),/HTTP_403/);
});
test('invalid authorization stops before HTTP',async()=>{
 const f=fixture({},200,'');
 await assert.rejects(()=>f.transport.getInventory(),/AUTH/);
 assert.equal(f.calls.length,0);
});
test('package includes exactly reviewed 33 pinned paths and rejects substituted content',()=>{
 assert.equal(Object.keys(PACKAGE_BLOBS).length,33);
 assert.throws(()=>verifyG1Package(new Map()),/PACKAGE_SCOPE/);
 const fake=new Map(Object.keys(PACKAGE_BLOBS).map(p=>[p,Buffer.from('not reviewed')]));
 assert.throws(()=>verifyG1Package(fake),/PACKAGE_BYTES/);
});
test('candidate bytes rejected before any cloud requests',async()=>{
 let calls=0;
 await assert.rejects(()=>collectG1Review({candidateFiles:new Map(),transport:{getInventory:async()=>{calls++}}}),/PACKAGE_SCOPE/);
 assert.equal(calls,0);
});
