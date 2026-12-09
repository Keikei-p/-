import assert from 'node:assert/strict';
import test from 'node:test';
import {inspectWriteAuditSource} from '../tools/production/inspect-firestore-backups-readonly.mjs';

const fixtureToken = 'test-token-for-mocked-audit-reader';
const clock = () => Date.parse('2026-12-08T09:00:00Z');
const firestoreMethod = 'google.firestore.v1.Firestore.Commit';
const reply = (body,status=200) => ({ok:status===200,status,json:async()=>body});

test('audit-source scopes and masks every request and never issues a readiness verdict', async()=>{
 const seen=[];
 const request = async (url,options) => {
  seen.push([url,options]);
  assert.equal(options.headers.Authorization,'Bearer '+fixtureToken);
  assert.equal(options.headers['x-goog-user-project'],'sales-management-cc116');
  assert.equal(options.redirect,'error');
  const target = new URL(url);
  if(target.hostname==='cloudresourcemanager.googleapis.com'){
   assert.equal(options.method,'POST');
   assert.equal(target.pathname,'/v1/projects/sales-management-cc116:getIamPolicy');
   assert.equal(target.searchParams.get('fields'),'auditConfigs');
   return reply({auditConfigs:[{service:'allServices',auditLogConfigs:[
    {logType:'DATA_WRITE',exemptedMembers:['user:fixture@example.invalid']}
   ]}]});
  }
  if(target.hostname==='firestore.googleapis.com'){
   assert.equal(options.method,'GET');
   assert.equal(target.pathname,'/v1/projects/sales-management-cc116/databases/(default)/collectionGroups/-/fields');
   assert.equal(target.searchParams.get('filter'),'ttlConfig:*');
   assert.equal(target.searchParams.get('fields'),'fields(ttlConfig(state)),nextPageToken');
   return reply({fields:[{ttlConfig:{state:'ACTIVE'}}],nextPageToken:'fixture-page'});
  }
  assert.equal(target.hostname,'logging.googleapis.com');
  assert.equal(target.pathname,'/v2/entries:list');
  assert.equal(target.searchParams.get('fields'),'entries(protoPayload(methodName)),nextPageToken');
  assert.equal(options.method,'POST');
  const {resourceNames,filter,pageSize,orderBy}=JSON.parse(options.body);
  assert.deepEqual(resourceNames,['projects/sales-management-cc116']);
  assert.equal(pageSize,30);
  assert.equal(orderBy,'timestamp desc');
  assert.ok(filter.includes('timestamp>="2026-12-08T08:00:00.000Z"'));
  assert.ok(filter.includes('timestamp<="2026-12-08T09:00:00.000Z"'));
  assert.ok(filter.includes('protoPayload.status.code=0'));
  assert.ok(filter.includes('google.firestore.v1.Firestore.Write'));
  if(filter.includes('principalEmail=~')){
   assert.ok(filter.includes('NOT protoPayload.authenticationInfo.thirdPartyPrincipal:*'));
   assert.ok(filter.endsWith('(NOT protoPayload.authenticationInfo.thirdPartyPrincipal:* AND protoPayload.authenticationInfo.principalEmail=~"[.]gserviceaccount[.]com$")'));
   return reply({nextPageToken:'fixture-unseen-page'});
  }
  assert.ok(filter.endsWith('(protoPayload.authenticationInfo.thirdPartyPrincipal:*)'));
  return reply({entries:[{protoPayload:{methodName:firestoreMethod,authenticationInfo:{principalEmail:'fixture@example.invalid'}}}]});
 };
 const result=await inspectWriteAuditSource({request,getToken:()=>fixtureToken,now:clock});
 assert.equal(seen.length,4);
 assert.equal(result.projectDataWriteConfigured,true);
 assert.equal(result.projectDataWriteHasExemptions,true);
 assert.equal(result.inheritedPolicyVerified,false);
 assert.equal(result.ttlFieldsInFirstPage,1);
 assert.equal(result.ttlHasMorePages,true);
 assert.deepEqual(result.thirdPartyIdentitySample,{matchesInFirstPage:1,methods:[firestoreMethod],hasMorePages:false});
 assert.deepEqual(result.serviceAccountSample,{matchesInFirstPage:0,methods:[],hasMorePages:true});
 assert.equal(result.actorAndBusinessAuthorizationVerified,false);
 assert.equal(result.completeCommitCoverageVerified,false);
 assert.equal(result.readyForRelease,false);
 assert.ok(!JSON.stringify(result).includes('fixture@example.invalid'));
});

test('absent project policy or logs remain unverified, even when requests succeed', async()=>{
 const result=await inspectWriteAuditSource({request:async()=>reply({}),getToken:()=>fixtureToken,now:clock});
 assert.equal(result.projectDataWriteConfigured,false);
 assert.equal(result.inheritedPolicyVerified,false);
 assert.equal(result.thirdPartyIdentitySample.matchesInFirstPage,0);
 assert.equal(result.completeCommitCoverageVerified,false);
});

test('missing authority, denied reads, and unexpected write methods fail safely', async()=>{
 let calls=0;
 await assert.rejects(inspectWriteAuditSource({request:async()=>{calls++;},getToken:()=>''}),
  /STOP_NO_WRITE_AUDIT_IDENTITY/);
 assert.equal(calls,0);
 await assert.rejects(inspectWriteAuditSource({request:async url=>
  url.includes('cloudresourcemanager')?reply({},403):reply({}),getToken:()=>fixtureToken,now:clock}),
  /STOP_WRITE_AUDIT_PROJECT_POLICY_HTTP_403/);
 await assert.rejects(inspectWriteAuditSource({request:async url=>
  url.includes('logging.googleapis.com')?reply({entries:[{protoPayload:{methodName:'Unexpected'}}]}):reply({}),
  getToken:()=>fixtureToken,now:clock}),/STOP_WRITE_AUDIT_UNEXPECTED_METHOD/);
});

test('service-account search HTTP 400 remains a failure, never readiness', async()=>{
 await assert.rejects(inspectWriteAuditSource({request:async (url,options)=>{
  if(url.includes('logging.googleapis.com')&&JSON.parse(options.body).filter.includes('principalEmail=~'))return reply({},400);
  return reply({});
 },getToken:()=>fixtureToken,now:clock}),/STOP_WRITE_AUDIT_SERVICE_ACCOUNT_SAMPLE_HTTP_400/);
});

test('quota failures stop sequentially and expose only fixed classifications', async()=>{
 const calls=[];
 await assert.rejects(inspectWriteAuditSource({getToken:()=>fixtureToken,now:clock,request:async(url)=>{
  calls.push(new URL(url).hostname);
  if(url.includes('logging.googleapis.com'))return reply({error:{message:'private fixture@example.invalid',details:[{reason:'RATE_LIMIT_EXCEEDED'}]}},429);
  return reply({});
 }}),err=>err.message==='STOP_WRITE_AUDIT_THIRD_PARTY_SAMPLE_HTTP_429_RATE_LIMIT_EXCEEDED');
 assert.deepEqual(calls,['cloudresourcemanager.googleapis.com','firestore.googleapis.com','logging.googleapis.com']);
});
test('quota-project error is classified without exposing provider body and stops before logging', async()=>{
 const calls=[];
 await assert.rejects(inspectWriteAuditSource({getToken:()=>fixtureToken,now:clock,request:async(url)=>{
  calls.push(new URL(url).hostname);
  return url.includes('firestore.googleapis.com')?reply({error:{message:'user credentials require a quota project; fixture@example.invalid'}},400):reply({});
 }}),err=>err.message==='STOP_WRITE_AUDIT_TTL_FIELDS_HTTP_400_QUOTA_PROJECT');
 assert.deepEqual(calls,['cloudresourcemanager.googleapis.com','firestore.googleapis.com']);
});
