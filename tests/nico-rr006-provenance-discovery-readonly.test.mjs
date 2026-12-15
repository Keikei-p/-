import test from 'node:test';
import assert from 'node:assert/strict';
import {discoverBuildProvenance} from '../tools/production/rr006-provenance-discovery-readonly.mjs';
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
