import test from "node:test";
import assert from "node:assert/strict";
import {reviewedSources,buildCutoverPlan,inspectRecovery,rehearseCutover,BASELINE,CANDIDATE,gitBlob} from "../tools/production/finance-rules-cutover-plan-20261203.mjs";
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

async function rehearsal(){
 const f=fixture(),plan=await buildCutoverPlan(f);
 const actions=[];
 let post={checkedAgainst:"synthetic-only",ownerFinanceAllowed:true,partnerFinanceDenied:true,
  partnerCountViewAllowed:true,independentIdentitiesVerified:true,officialSafeInputAndCorrection:true};
 const pre={checkedAgainst:"synthetic-only",independentReview:true,manualApproval:true,exclusiveReleaseWindow:true,
  officialSafeInputAndCorrection:true,oldPwaAndDevicesVerified:true,independentIdentitiesVerified:true,
  secondaryDispositionReviewed:true,revenueGoalDispositionReviewed:true,ownerFinanceAllowed:true,
  partnerCountViewAllowed:true,costApproved:true};
 let inventory="a".repeat(64),backupTime="2026-12-03T00:00:00Z",lostResponse=false;
 let afterPost=null,createSource=sources.candidate;
 const request=async(method,url,body)=>{
  if(method==="GET")return f.request(method,url);
  actions.push({method,url,body});
  if(method==="POST"){
   assert.equal(url,root+"projects/sales-management-cc116/rulesets");
   assert.equal(body.source.files[0].content,sources.candidate);
   f.rules.set(applied,createSource);return {name:applied};
  }
  assert.equal(method,"PATCH");assert.equal(url,root+release);
  assert.equal(body.updateMask,"rulesetName");
  assert.equal(body.release.name,release);
  f.setLive(body.release.rulesetName);
  if(lostResponse&&body.release.rulesetName===applied)throw Error("lost response");
  return {name:release,rulesetName:body.release.rulesetName};
 };
 return {f,actions,pre,post,setInventory:v=>inventory=v,setBackup:v=>backupTime=v,
  setLostResponse:v=>lostResponse=v,setAfterPost:v=>afterPost=v,setCreatedSource:v=>createSource=v,
  args:{request,plan,mode:"SYNTHETIC_ONLY",preflight:async()=>pre,
   postflight:async()=>{afterPost?.();return post},inventory:async()=>inventory,
   backup:async()=>({readyBackups:1,latestReadySnapshot:backupTime,isolatedRestoreVerified:true}),
   now:()=>Date.parse("2026-12-03T02:00:00Z")}};
}
test("synthetic cutover creates reviewed source, switches one release, verifies and preserves baseline",async()=>{
 const t=await rehearsal(),x=await rehearseCutover(t.args);
 assert.equal(x.outcome,"SYNTHETIC_SWITCH_VERIFIED");
 assert.equal(x.safeToApply,false);assert.equal(x.productionWrites,0);
 assert.deepEqual(t.actions.map(a=>a.method),["POST","PATCH"]);
 assert.equal(t.f.rules.get(baseline),sources.baseline);
});
test("absent approval, device evidence, or fresh backup prevents all mutation",async()=>{
 for(const key of ["manualApproval","oldPwaAndDevicesVerified","independentIdentitiesVerified","revenueGoalDispositionReviewed"]){
  const t=await rehearsal();t.pre[key]=false;
  await assert.rejects(rehearseCutover(t.args),/PRECONDITIONS/);assert.equal(t.actions.length,0);
 }
 const t=await rehearsal();t.setBackup("2026-11-01T00:00:00Z");
 await assert.rejects(rehearseCutover(t.args),/BACKUP_OR_RESTORE/);assert.equal(t.actions.length,0);
});
test("candidate source mismatch never changes live release",async()=>{
 const t=await rehearsal();t.setCreatedSource(sources.baseline);
 await assert.rejects(rehearseCutover(t.args),/CREATED_SOURCE/);
 assert.deepEqual(t.actions.map(a=>a.method),["POST"]);
});
test("post-switch failed finance proof restores original release and reports rollback not success",async()=>{
 const t=await rehearsal();t.post.partnerFinanceDenied=false;
 const x=await rehearseCutover(t.args);
 assert.equal(x.outcome,"SYNTHETIC_ROLLBACK_VERIFIED");
 assert.equal(t.actions.at(-1).body.release.rulesetName,baseline);
});
test("lost PATCH response is reconciled before rollback, never blind retry",async()=>{
 const t=await rehearsal();t.setLostResponse(true);
 const x=await rehearseCutover(t.args);
 assert.equal(x.outcome,"SYNTHETIC_ROLLBACK_VERIFIED");
 assert.deepEqual(t.actions.map(a=>a.method),["POST","PATCH","PATCH"]);
 assert.equal(t.actions.at(-1).body.release.rulesetName,baseline);
});
test("other operator's release is not overwritten",async()=>{
 const t=await rehearsal();t.setAfterPost(()=>{t.f.setLive(other);t.post.ownerFinanceAllowed=false});
 await assert.rejects(rehearseCutover(t.args),/CONCURRENT_RELEASE_MANUAL_REVIEW/);
 assert.deepEqual(t.actions.map(a=>a.method),["POST","PATCH"]);
});
test("inventory change after switch rolls back Rules only",async()=>{
 const t=await rehearsal();t.setAfterPost(()=>t.setInventory("b".repeat(64)));
 const x=await rehearseCutover(t.args);
 assert.equal(x.outcome,"SYNTHETIC_ROLLBACK_VERIFIED");
 assert.match(x.failure,/INVENTORY_CHANGED_AFTER_APPLY/);
 assert.equal(t.actions.at(-1).body.release.rulesetName,baseline);
});
test("real mode is forbidden",async()=>{
 const t=await rehearsal();
 await assert.rejects(rehearseCutover({...t.args,mode:"production-live"}),/SYNTHETIC_ONLY/);
 assert.equal(t.actions.length,0);
});
