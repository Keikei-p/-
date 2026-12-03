import test from "node:test";
import assert from "node:assert/strict";
import {reviewedSources,buildCutoverPlan,inspectRecovery,BASELINE,CANDIDATE,gitBlob} from "../tools/production/finance-rules-cutover-plan-20261203.mjs";
const root="https://firebaserules.googleapis.com/v1/";
const release="projects/sales-management-cc116/releases/cloud.firestore";
const prefix="projects/sales-management-cc116/rulesets/";
const baseline=prefix+"old-reviewed",applied=prefix+"new-reviewed",other=prefix+"other-operator";
const sources=reviewedSources();
function fixture(){
 let live=baseline;
 let override=null;
 let reads=0;
 const calls=[];
 const rules=new Map([[baseline,sources.baseline],[applied,sources.candidate],[other,sources.candidate]]);
 const request=async(method,url)=>{
  calls.push({method,url});
  assert.equal(method,"GET");
  assert.ok(url.startsWith(root));
  const name=url.slice(root.length);
  if(name===release){
   reads++;
   return {name:release,rulesetName:override?.(reads)??live};
  }
  assert.ok(rules.has(name),"unrecognized API route");
  return {name,source:{files:[{name:"firestore.rules",content:rules.get(name)}]}};
 };
 return {request,calls,rules,setLive:v=>live=v,setOverride:v=>override=v};
}
test("reviewed source and generated candidate exactly match the pinned blobs",()=>{
 assert.equal(gitBlob(sources.baseline),BASELINE);
 assert.equal(gitBlob(sources.candidate),CANDIDATE);
});
test("cutover plan is GET-only, binds exact rollback ID and never authorizes apply",async()=>{
 const f=fixture(),p=await buildCutoverPlan(f);
 assert.equal(p.baselineRuleset,baseline);
 assert.equal(p.baselineBlob,BASELINE);
 assert.equal(p.candidateBlob,CANDIDATE);
 assert.match(p.planHash,/^[a-f0-9]{64}$/);
 assert.equal(p.safeToApply,false);
 assert.equal(p.productionWrites,0);
 assert.equal(f.calls.length,3);
});
test("reject unknown live bytes rather than normalizing or accepting similar sources",async()=>{
 const f=fixture();f.rules.set(baseline,sources.baseline+"\n");
 await assert.rejects(buildCutoverPlan(f),/LIVE_SOURCE_UNREVIEWED/);
});
test("reject already active candidate or concurrent release while planning",async()=>{
 const a=fixture();a.setLive(applied);
 await assert.rejects(buildCutoverPlan(a),/BASELINE_NOT_ACTIVE/);
 const b=fixture();b.setOverride(n=>n===1?baseline:applied);
 await assert.rejects(buildCutoverPlan(b),/RELEASE_MOVED/);
});
test("rollback inspection recognizes exact self-applied candidate without authorizing writes",async()=>{
 const f=fixture(),plan=await buildCutoverPlan(f);
 f.setLive(applied);
 const x=await inspectRecovery({...f,plan,appliedRuleset:applied});
 assert.equal(x.outcome,"REVIEW_ROLLBACK_TO_ORIGINAL_RULESET");
 assert.equal(x.rollbackRuleset,baseline);
 assert.equal(x.safeToRollback,false);
 assert.equal(x.productionWrites,0);
});
test("no-op if baseline is still active; never touch another operator's release",async()=>{
 const f=fixture(),plan=await buildCutoverPlan(f);
 assert.equal((await inspectRecovery({...f,plan,appliedRuleset:applied})).outcome,"BASELINE_STILL_ACTIVE");
 f.setLive(other);
 assert.equal((await inspectRecovery({...f,plan,appliedRuleset:applied})).outcome,"STOP_CONCURRENT_OR_UNKNOWN_RELEASE");
});
test("reject missing or altered rollback source and tampered plan",async()=>{
 const f=fixture(),plan=await buildCutoverPlan(f);
 f.setLive(applied);f.rules.set(baseline,"changed");
 await assert.rejects(inspectRecovery({...f,plan,appliedRuleset:applied}),/ROLLBACK_SOURCE/);
 await assert.rejects(inspectRecovery({...f,plan:{...plan,planHash:"0".repeat(64)},appliedRuleset:applied}),/PLAN_HASH/);
});
test("reject recovery race between initial and final inspections",async()=>{
 const f=fixture(),plan=await buildCutoverPlan(f);
 f.setLive(applied);
 f.setOverride(n=>n<=4?applied:other);
 await assert.rejects(inspectRecovery({...f,plan,appliedRuleset:applied}),/RECOVERY_RACE/);
});
test("reject foreign project or invalid release schema without querying it",async()=>{
 const calls=[];
 await assert.rejects(buildCutoverPlan({request:async(m,u)=>{calls.push(u);return {name:release,rulesetName:"projects/foreign/rulesets/x"}}}),/RELEASE_ID/);
 assert.deepEqual(calls,[root+release]);
});
