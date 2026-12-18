// Only invoked by the separately approved, main-only manual workflow.
import {execFileSync} from 'node:child_process';
import {runIntegratedSuccessor,validateManualContext} from './nico-ui-successor-integrated-runner.mjs';
const e=process.env;
try{
  if(e.GITHUB_ACTIONS!=='true'||e.GITHUB_RUN_ATTEMPT!=='1')throw Error('FIRST_MANUAL_RUN_REQUIRED');
  const context={event:e.GITHUB_EVENT_NAME,ref:e.GITHUB_REF,actor:e.GITHUB_ACTOR,triggeringActor:e.GITHUB_TRIGGERING_ACTOR,repository:e.GITHUB_REPOSITORY,mainSha:e.GITHUB_SHA,checkedOutSha:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim(),runnerHead:e.NICO_RUNNER_HEAD,confirmation:e.NICO_CONFIRMATION,mode:e.NICO_MODE,ownerCommentId:Number(e.NICO_OWNER_COMMENT_ID),ownerBodySha256:e.NICO_OWNER_BODY_SHA256};
  validateManualContext(context);
  const result=await runIntegratedSuccessor({context,fetchImpl:fetch,getGithubToken:async()=>e.GH_TOKEN,getCloudToken:async()=>execFileSync('gcloud',['auth','application-default','print-access-token','--quiet'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()});
  console.log(JSON.stringify(result));
}catch(error){
  // Never print HTTP bodies, credentials, private evidence or arbitrary exceptions.
  const message=typeof error?.message==='string'&&/^[A-Z][A-Z0-9_]{2,100}(?: (?:review|accountQA|cost|functionsRules))?$/.test(error.message)?error.message:'UNVERIFIED_FAILURE';
  console.error('NICO_UI_SUCCESSOR=STOP; '+message+'; RECONCILE_NO_RETRY');
  process.exitCode=1;
}
