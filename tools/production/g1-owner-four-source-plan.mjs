/** G1 source-only request construction and ordered execution core.
 * Not a standalone production operator: the independent approval verifier,
 * verified source archive reader and authenticated transport must be supplied
 * by the existing manual release gate. No CLI entry point or credentials.
 */
import {PROJECT,REGION,PREFIX,TARGETS,verifyProgress} from './g1-owner-four-metadata-guard.mjs';
import {CANDIDATE} from './g1-owner-four-review.mjs';
function stop(code){throw Error("STOP_G1_APPLY_"+code)}
function sourceRef(s){if(!s||typeof s.bucket!=="string"||!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(s.bucket)||typeof s.object!=="string"||!s.object||s.object.length>1024||/[\x00-\x1f]/.test(s.object)||typeof s.generation!=="string"||!/^[1-9][0-9]*$/.test(s.generation))stop("SOURCE_REF");return {bucket:s.bucket,object:s.object,generation:s.generation}}
export function buildSourcePatch(name,source){if(!TARGETS.includes(name))stop("TARGET_SCOPE");return {url:"https://cloudfunctions.googleapis.com/v2/"+PREFIX+name+"?updateMask=buildConfig.source",method:"PATCH",body:{name:PREFIX+name,buildConfig:{source:{storageSource:sourceRef(source)}}}}}
export function operationPath(name){if(typeof name!=="string"||!new RegExp("^projects/"+PROJECT+"/locations/"+REGION+"/operations/[A-Za-z0-9_.-]+$").test(name))stop("OPERATION_IDENTITY");return "https://cloudfunctions.googleapis.com/v2/"+name}
async function runApprovedSequence({baseline,source,transport,checkProgress,verifyArchive,authorize,plan,now=Date.now}){
 if(typeof checkProgress!=="function"||typeof verifyArchive!=="function"||typeof authorize!=="function")stop("GATES_REQUIRED");
 if(!plan||plan.candidate!==CANDIDATE||typeof plan.planHash!=="string"||!/^[0-9a-f]{64}$/.test(plan.planHash)||!Number.isFinite(plan.expiresAt)||plan.expiresAt<=now()||plan.expiresAt-now()>3600000||!Number.isFinite(plan.estimatedAdditionalCostJpy)||plan.estimatedAdditionalCostJpy<0||plan.estimatedAdditionalCostJpy>500)stop("PLAN_OR_COST");
 const fixed=sourceRef(source),expected=Object.fromEntries(TARGETS.map(n=>[n,fixed]));
 if(JSON.stringify(sourceRef(plan.source))!==JSON.stringify(fixed))stop("PLAN_SOURCE");
 const completed=[];
 for(const name of TARGETS){
  if(now()>=plan.expiresAt)stop("APPROVAL_EXPIRED");
  checkProgress(baseline,await transport.getInventory(),expected,[...completed]);
  await verifyArchive(fixed);
  if(await authorize(plan,name)!==true)stop("EXTERNAL_APPROVAL");
  if(now()>=plan.expiresAt)stop("APPROVAL_EXPIRED");
  // No retry of an ambiguous write. An exception stops all following writes.
  await transport.patchSource(name,fixed);
  completed.push(name);
  checkProgress(baseline,await transport.getInventory(),expected,[...completed]);
 }
 return {updated:completed,metadataVerified:true,realAccountE2EVerified:false,releaseComplete:false};
}
export async function executeG1SourcePlan(options){
 return runApprovedSequence({...options,checkProgress:verifyProgress});
}
