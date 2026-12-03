#!/usr/bin/env node
/** Exact current finance Rules plan and recovery inspection. GET ONLY.
 * No release/create/delete operations, including during recovery.
 * A positive plan is not an authorization or a real-account proof.
 */
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import path from "node:path";
import {originalRules,proposeSecondaryFinanceFence,ORIGINAL_BLOB} from "../../security/secondary-finance-read-fence.mjs";

export const PROJECT="sales-management-cc116";
export const BASELINE=ORIGINAL_BLOB;
export const CANDIDATE="9eca5c49957d370bbf092b9783dfa0e97f1a735a";
const root="https://firebaserules.googleapis.com/v1/";
const releaseName="projects/"+PROJECT+"/releases/cloud.firestore";
const rulesetPattern=/^projects\/sales-management-cc116\/rulesets\/[A-Za-z0-9_-]{1,200}$/;
const fail=code=>{throw Error("STOP_FINANCE_RULES_PLAN_"+code)};
export const gitBlob=s=>createHash("sha1").update("blob "+Buffer.byteLength(s,"utf8")+"\0").update(s,"utf8").digest("hex");
const digest=s=>createHash("sha256").update(s).digest("hex");
export function reviewedSources(){
 // Windows checkout may use CRLF. No arbitrary normalization of live Rules.
 const baseline=originalRules().replace(/\r\n/g,"\n");
 if(gitBlob(baseline)!==BASELINE)fail("BASELINE_SOURCE");
 const candidate=proposeSecondaryFinanceFence(baseline);
 if(gitBlob(candidate)!==CANDIDATE)fail("CANDIDATE_SOURCE");
 return {baseline,candidate};
}
export async function inspectRules({request}={}){
 if(typeof request!=="function")fail("READ_TRANSPORT");
 const read=async name=>{
  if(name!==releaseName&&!rulesetPattern.test(name))fail("ENDPOINT");
  return request("GET",root+name);
 };
 const active=async()=>{
  const release=await read(releaseName);
  if(release?.name!==releaseName||!rulesetPattern.test(release?.rulesetName||""))fail("RELEASE_ID");
  return release.rulesetName;
 };
 const source=async name=>{
  if(!rulesetPattern.test(name||""))fail("RULESET_ID");
  const ruleset=await read(name);
  const files=ruleset?.source?.files;
  if(ruleset?.name!==name||!Array.isArray(files)||files.length!==1||
     files[0]?.name!=="firestore.rules"||typeof files[0]?.content!=="string")fail("RULESET_SOURCE");
  return gitBlob(files[0].content);
 };
 const starting=await active();
 const blob=await source(starting);
 if(await active()!==starting)fail("RELEASE_MOVED");
 if(![BASELINE,CANDIDATE].includes(blob))fail("LIVE_SOURCE_UNREVIEWED");
 return Object.freeze({rulesetName:starting,blob});
}
export async function buildCutoverPlan({request}={}){
 reviewedSources();
 const live=await inspectRules({request});
 if(live.blob!==BASELINE)fail("BASELINE_NOT_ACTIVE");
 const plan={project:PROJECT,releaseName,baselineRuleset:live.rulesetName,baselineBlob:BASELINE,candidateBlob:CANDIDATE};
 return Object.freeze({...plan,planHash:digest(JSON.stringify(plan)),mode:"READ_ONLY",productionWrites:0,safeToApply:false});
}
export async function inspectRecovery({request,plan,appliedRuleset}={}){
 reviewedSources();
 if(!plan||!rulesetPattern.test(plan.baselineRuleset||"")||
    plan.project!==PROJECT||plan.releaseName!==releaseName||
    plan.baselineBlob!==BASELINE||plan.candidateBlob!==CANDIDATE||
    !rulesetPattern.test(appliedRuleset||"")||appliedRuleset===plan.baselineRuleset)
  fail("RECOVERY_PLAN");
 const exact={project:PROJECT,releaseName,baselineRuleset:plan.baselineRuleset,baselineBlob:BASELINE,candidateBlob:CANDIDATE};
 if(plan.planHash!==digest(JSON.stringify(exact)))fail("PLAN_HASH");
 // Only a GET inspection. The operator must independently record the actual
 // newly created Ruleset before apply. An untrusted ID is never a write target.
 const live=await inspectRules({request});
 const old=await request("GET",root+plan.baselineRuleset);
 if(old?.name!==plan.baselineRuleset||old?.source?.files?.length!==1||
    old.source.files[0]?.name!=="firestore.rules"||typeof old.source.files[0]?.content!=="string"||
    gitBlob(old.source.files[0].content)!==BASELINE)fail("ROLLBACK_SOURCE");
 const final=await inspectRules({request});
 if(final.rulesetName!==live.rulesetName||final.blob!==live.blob)fail("RECOVERY_RACE");
 const outcome=live.rulesetName===plan.baselineRuleset&&live.blob===BASELINE?"BASELINE_STILL_ACTIVE":
  live.rulesetName===appliedRuleset&&live.blob===CANDIDATE?"REVIEW_ROLLBACK_TO_ORIGINAL_RULESET":"STOP_CONCURRENT_OR_UNKNOWN_RELEASE";
 return Object.freeze({outcome,mode:"READ_ONLY",productionWrites:0,rollbackRuleset:plan.baselineRuleset,
  currentRuleset:live.rulesetName,safeToRollback:false,safeToApply:false});
}
async function run(){
 if(process.argv.slice(2).join(" ")!=="--dry-run")fail("DRY_RUN_ONLY");
 const token=process.env.NICO_READONLY_TOKEN;
 if(!token||token.length<30)fail("EXISTING_READ_TOKEN_REQUIRED");
 const result=await buildCutoverPlan({request:async(method,url)=>{
  if(method!=="GET"||!url.startsWith(root))fail("GET_ONLY");
  const name=url.slice(root.length);
  if(name!==releaseName&&!rulesetPattern.test(name))fail("ENDPOINT");
  const response=await fetch(url,{method:"GET",redirect:"error",cache:"no-store",
   headers:{Authorization:"Bearer "+token,"x-goog-user-project":PROJECT},signal:AbortSignal.timeout(25000)});
  if(!response.ok)fail("HTTP_"+response.status);
  return response.json();
 }});
 console.log("NICO_FINANCE_RULES_PLAN "+JSON.stringify(result));
 console.log("RULES_WRITES=0 / FIRESTORE_WRITES=0 / DEPLOYS=0");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 run().catch(error=>{console.error(/^STOP_FINANCE_RULES_PLAN_[A-Z0-9_]+$/.test(error.message)?error.message:"STOP_FINANCE_RULES_PLAN_UNVERIFIED");process.exitCode=1;});
}
