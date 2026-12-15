// Offline preview only; never executes a command, authenticates a user or writes a journal.
// Reuses the fixed RR006 checklist. Do not add this helper to the current release gate.
// CLI: node rr006-release-assist.mjs /absolute/status.json /absolute/inputs.json
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isAbsolute,win32,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {describeNextWork} from './rr006-next-work-readonly.mjs';
function prepareInvocation(next,status,inputs) {
  const blocked=(reason)=>({readyToReview:false,reason,releaseAuthorized:false,writes:0});
  if(next?.action!=="PREPARE_NEXT_STAGE"||next.releaseAuthorized!==false||next.writes!==0)return blocked(next?.action||"INVALID_NEXT_WORK");
  if(!status||status.phase!=="idle"||status.pending!==null||status.claimId!==null||status.operation!==null||status.rules!=="RULES_VERIFIED"||status.hosting!==null||next.stage!==status.completed+1||!Number.isInteger(next.stage)||next.stage<1||next.stage>11||typeof status.generation!=="string"||!/^[1-9]\d*$/.test(status.generation))return blocked("STATUS_NOT_IDLE_OR_STAGE_MISMATCH");
  if(!inputs||typeof inputs!=="object"||Array.isArray(inputs))return blocked("INPUTS_REQUIRED");
  const paths=["repo","boundFile","reviewFile","billingFile"];
  if(paths.some(k=>!absolutePath(inputs[k])))return blocked("ABSOLUTE_LOCAL_PATHS_REQUIRED");
  const commentId=v=>typeof v==="string"&&/^[1-9]\d*$/.test(v);
  if(!commentId(inputs.approvalId))return blocked("EXISTING_APPROVAL_COMMENT_REQUIRED");
  if(status.completed>0&&!commentId(inputs.previousBusinessId))return blocked("EXISTING_PREVIOUS_BUSINESS_COMMENT_REQUIRED");
  if(status.completed===0&&inputs.previousBusinessId!=null)return blocked("UNEXPECTED_PREVIOUS_BUSINESS_COMMENT");
  const planHash="5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f";
  const pin="628dc40bd39433cc6462292e1da65826191f06d3";
  const runner="tools/production/nico-release-003-functions.mjs";
  const argv=["node",runner,"compatible","functions-apply",inputs.boundFile,inputs.approvalId,inputs.reviewFile,inputs.billingFile,status.generation,...(status.completed>0?[inputs.previousBusinessId]:[])];
  const windows=windowsPath(inputs.repo),quote=v=>"'"+v.replace(/'/g,windows?"''":"'\\''")+"'";
  const command=(windows?'& ':'')+argv.map(quote).join(" ");
  const statusCommand=windows?'Use --status with timeoutMs=90000':
    ["timeout","--kill-after=5s","90s","node",runner,"compatible","status",inputs.boundFile].map(quote).join(" ");
  return {readyToReview:true,releaseAuthorized:false,writes:0,stage:next.stage,name:next.name,kind:next.kind,requiredReceipt:next.receipt,expectedMain:pin,workingDirectory:inputs.repo,statusCommand,manualConfirmation:"CONFIRM_NICO_FUNCTION_STAGE "+next.stage+" "+next.name+" "+planHash,command,argv,notes:["Use the existing clean recovery checkout whose HEAD equals releaseApproval.recoveryCompatibility.codeRevision; expectedMain is only the immutable main anchor, not the checkout target.","Keep local origin/main and GitHub main at expectedMain. Do not switch, merge, reset or move main; the runner rechecks the exact recovery PR and allowed diff.","Re-read status immediately before invoking; if generation changes, discard this preview.","The confirmation must be supplied by the authorized operator; this helper never sets it.","The existing runner independently validates approval, evidence, live state, cost and CAS; this preview is not authorization."]};
}
export function previewNextRelease(status,inputs) {
  return prepareInvocation(describeNextWork(status),status,inputs);
}
function absolutePath(value){return typeof value==='string'&&(isAbsolute(value)||win32.isAbsolute(value))&&!/[\x00-\x1f\x7f]/.test(value);}
const windowsPath=value=>/^[A-Za-z]:[\\/]|^\\\\/.test(value);
// GET-only status command from the existing runner. Never invokes apply,
// sets confirmation variables, manufactures receipts or retries a failure.
export function readLatestStatus(inputs,execute=execFileSync){
  if(!absolutePath(inputs?.repo)||!absolutePath(inputs?.boundFile))throw Error('ABSOLUTE_LOCAL_PATHS_REQUIRED');
  const runner=(windowsPath(inputs.repo)?win32.join:join)(inputs.repo,'tools','production','nico-release-003-functions.mjs');
  const text=execute(process.execPath,[runner,'compatible','status',inputs.boundFile],{
    cwd:inputs.repo,encoding:'utf8',timeout:90000,maxBuffer:1024*1024,
    windowsHide:true,stdio:['ignore','pipe','pipe']});
  const status=JSON.parse(text);
  if(describeNextWork(status).action==='RECHECK_STATUS')throw Error('UNVERIFIED_STATUS');
  return status;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try {
    const read=p=>JSON.parse(readFileSync(p,'utf8'));
    const live=process.argv[2]==='--status';
    if(process.argv.length!==4)throw Error('TWO_JSON_FILES_OR_STATUS_INPUTS_REQUIRED');
    const inputs=read(process.argv[3]);
    const status=live?readLatestStatus(inputs):read(process.argv[2]);
    const result=previewNextRelease(status,inputs);
    if(live)result.observedStatus=status;
    console.log(JSON.stringify(result,null,2));
    if(!result.readyToReview)process.exitCode=2;
  } catch { console.error('STOP: INVALID_PREVIEW_INPUT');process.exitCode=1; }
}
