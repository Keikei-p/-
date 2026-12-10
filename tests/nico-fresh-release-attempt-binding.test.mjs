import assert from 'node:assert/strict';
import test from 'node:test';
import {bindFreshAttempt,checkRulesWindow,executeStep,inspectFreshFunctionsBaseline,lock,stagesFor} from '../tools/production/nico-release-003-functions.mjs';
import {fingerprint} from '../tools/hosting/nico-release-003.mjs';

function fixture(){
 const sourcePackages=Object.fromEntries(lock.packages.map(p=>[p.name,{bucket:lock.bucket,object:'fixture/'+p.name+'.zip',generation:p.generation}]));
 const plan={schema:'rules-first-combined-v1',project:lock.project,candidate:lock.candidate,sourcePackages,before:{fixture:'baseline'},stages:stagesFor(sourcePackages)};
 const bundle={plan,planHash:fingerprint(plan)};
 const journal={planHash:bundle.planHash,done:[],inventory:structuredClone(plan.before)};
 const identity={attempt:'rr006-20261210',nonce:'12345678-1234-4123-8123-123456789abc',createdAt:'2026-12-01T00:00:00Z'};
 return {bundle,journal,identity};
}
test('fresh attempt binds exact plans and baseline without altering source journal',()=>{
 const {bundle,journal,identity}=fixture();
 const copy=structuredClone(journal);
 const bound=bindFreshAttempt(bundle,journal,identity);
 assert.deepEqual(journal,copy);
 assert.equal(bound.attemptBinding.functionsPlanSha256,bundle.planHash);
 assert.equal(bound.attemptBinding.baselineInventorySha256,fingerprint(bundle.plan.before));
 assert.equal(bound.attemptBindingSha256,fingerprint(bound.attemptBinding));
 assert.notEqual(bindFreshAttempt(bundle,journal,{...identity,nonce:'22345678-1234-4123-8123-123456789abc'}).attemptBindingSha256,bound.attemptBindingSha256);
});
test('old, started, rolled-back, pending or modified journals cannot be rebound',()=>{
 const {bundle,journal,identity}=fixture();
 for(const bad of [{...journal,rules:{state:'ROLLED_BACK'}},{...journal,pending:{}},{...journal,inventory:{}},{...journal,attemptBinding:{}},{...journal,done:[{name:'getPartnerPublishedTabs'}]}]){
  assert.throws(()=>bindFreshAttempt(bundle,bad,identity));
 }
 assert.throws(()=>bindFreshAttempt(bundle,journal,{...identity,attempt:'rr005-retry-20261205'}));
 assert.throws(()=>bindFreshAttempt(bundle,journal,{...identity,nonce:'invalid'}));
});
test('binding never authorizes release and tampering stops before network',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 let calls=0;
 const request=async()=>{calls++;throw Error('unexpected network');};
 await assert.rejects(checkRulesWindow({request,bundle,journal:bound,approval:{}}),/FRESH_ATTEMPT_REVIEW_NOT_CONNECTED/);
 await assert.rejects(executeStep({request,bundle,journal:bound,direction:'apply',manual:'CONFIRM_NICO_FUNCTION_STAGE 1 getPartnerPublishedTabs '+bundle.planHash,approval:{}}),/FRESH_ATTEMPT_REVIEW_NOT_CONNECTED/);
 const tampered=structuredClone(bound);tampered.attemptBinding.nonce='22345678-1234-4123-8123-123456789abc';
 await assert.rejects(checkRulesWindow({request,bundle,journal:tampered}),/FRESH_ATTEMPT_BINDING_MISMATCH/);
 assert.equal(calls,0);
});

test('read-only baseline checks all live Functions and rejects inventory drift',async()=>{
 const {bundle,journal,identity}=fixture();
 const functions=lock.functionNames.map(name=>({name, state:'ACTIVE'}));
 bundle.plan.before=Object.fromEntries(functions.map(fn=>[fn.name,fingerprint(fn)]));
 bundle.planHash=fingerprint(bundle.plan);
 journal.planHash=bundle.planHash;
 journal.inventory=structuredClone(bundle.plan.before);
 const bound=bindFreshAttempt(bundle,journal,identity);
 const before=structuredClone(bound);
 const request=async(method,url)=>{
  assert.equal(method,'GET');
  assert.equal(url,`https://cloudfunctions.googleapis.com/v2/projects/${lock.project}/locations/-/functions?pageSize=100`);
  return {functions};
 };
 const result=await inspectFreshFunctionsBaseline({request,bundle,journal:bound});
 assert.equal(result.functionsCount,24);
 assert.equal(result.liveInventorySha256,fingerprint(bundle.plan.before));
 assert.deepEqual(bound,before);
 functions[0].state='FAILED';
 await assert.rejects(inspectFreshFunctionsBaseline({request,bundle,journal:bound}),/FUNCTION_BASELINE_CHANGED/);
});

test('read-only baseline rejects a missing binding or pending operation before network',async()=>{
 const {bundle,journal,identity}=fixture();
 const bound=bindFreshAttempt(bundle,journal,identity);
 const request=async()=>assert.fail('unexpected request');
 for(const invalid of [journal,{...bound,pending:null},{...bound,rules:null}]){
  await assert.rejects(inspectFreshFunctionsBaseline({request,bundle,journal:invalid}),/FRESH_UNSTARTED_ATTEMPT_REQUIRED/);
 }
});
