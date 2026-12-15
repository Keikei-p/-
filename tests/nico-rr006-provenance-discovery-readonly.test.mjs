import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverBuildProvenance,discoverAvailableBuildProvenance} from '../tools/production/rr006-provenance-discovery-readonly.mjs';
const image='asia-northeast1-docker.pkg.dev/sales-management-cc116/gcf-artifacts/example@sha256:'+'a'.repeat(64);
const row={name:'projects/sales-management-cc116/occurrences/example',kind:'BUILD',resourceUri:'https://'+image,build:{}};
const safe=r=>{assert.equal(r.releaseAuthorized,false);assert.equal(r.writes,0);assert.equal(r.signatureVerified,false);assert.equal(r.residualRiskCleared,false);};
test('exact digest discovery cannot authorize or clear risk even if a BUILD occurrence exists',async()=>{
 for(const [response,state] of [[{},'NO_BUILD_OCCURRENCE_FOUND'],[{occurrences:[row]},'CANDIDATES_REQUIRE_CRYPTOGRAPHIC_AND_SOURCE_VERIFICATION'],[{occurrences:[{...row,resourceUri:'wrong'}]},'METADATA_SCOPE_MISMATCH'],[{occurrences:[row,row]},'DUPLICATE_OCCURRENCE_STOP'],[{occurrences:'wrong'},'INVALID_METADATA_RESPONSE']]){
  const r=await discoverBuildProvenance({image,request:async(method,url)=>{assert.equal(method,'GET');const u=new URL(url);assert.equal(u.hostname,'containeranalysis.googleapis.com');assert.equal(u.searchParams.get('filter'),'kind="BUILD" AND resourceUrl="https://'+image+'"');return response;}});
  assert.equal(r.state,state);safe(r);
 }
});
test('reject tags and other project before network; distinguish denied and incomplete results',async()=>{
 for(const bad of [image.replace(/@sha256:.+$/,':latest'),image.replace('sales-management-cc116','other')]){
  await assert.rejects(discoverBuildProvenance({image:bad,request:()=>assert.fail('network')}),/EXACT_IMMUTABLE_IMAGE_REQUIRED/);
 }
 const denied=await discoverBuildProvenance({image,request:async()=>{throw Object.assign(Error('denied'),{status:403});}});assert.equal(denied.state,'METADATA_READ_UNAVAILABLE');assert.equal(denied.httpStatus,403);safe(denied);
 const incomplete=await discoverBuildProvenance({image,request:async()=>({nextPageToken:'repeat'})});assert.equal(incomplete.state,'INCOMPLETE_METADATA_PAGINATION');safe(incomplete);
});

test('regional fallback uses only the exact digest and never treats partial results as proof of absence',async()=>{
 const urls=[];const regional={...row,name:'projects/sales-management-cc116/locations/asia-northeast1/occurrences/example',envelope:{payload:'example',signatures:[{keyid:'untrusted-test-key',sig:'example'}]}};
 const r=await discoverAvailableBuildProvenance({image,request:async(method,url)=>{
  assert.equal(method,'GET');const u=new URL(url);urls.push(u.pathname);
  assert.equal(u.searchParams.get('filter'),'kind="BUILD" AND resourceUrl="https://'+image+'"');
  return urls.length===1?{}:{occurrences:[regional]};
 }});
 assert.equal(r.state,'CANDIDATES_REQUIRE_CRYPTOGRAPHIC_AND_SOURCE_VERIFICATION');
 assert.deepEqual(r.checkedScopes,['global','asia-northeast1']);
 assert.equal(r.candidates[0].hasSignedEnvelope,true);safe(r);
 assert.deepEqual(urls,['/v1/projects/sales-management-cc116/occurrences','/v1/projects/sales-management-cc116/locations/asia-northeast1/occurrences']);
 const partial=await discoverAvailableBuildProvenance({image,request:async(method,url)=>url.includes('/locations/')?{}:{unreachable:['asia-northeast1']}});
 assert.equal(partial.state,'PROVENANCE_DISCOVERY_INCOMPLETE');safe(partial);
 const absent=await discoverAvailableBuildProvenance({image,request:async()=>({})});assert.equal(absent.state,'NO_BUILD_OCCURRENCE_FOUND');safe(absent);
 let calls=0;const found=await discoverAvailableBuildProvenance({image,request:async()=>{calls++;return {occurrences:[row]};}});
 assert.equal(calls,1);assert.equal(found.state,'CANDIDATES_REQUIRE_CRYPTOGRAPHIC_AND_SOURCE_VERIFICATION');safe(found);
});
