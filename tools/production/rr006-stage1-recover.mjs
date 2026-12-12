// Explicit recovery entrypoint; never called by a workflow or ordinary deploy.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fingerprint,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {freshReleaseCoordinator,functionTransport,readCompatibleHostingEvidence,validateFreshApproval,validateHandoffApproval} from './nico-release-003-functions.mjs';
import {stageOnePins,validateStageOneRecovery} from './rr006-stage1-handoff.mjs';

const git=(...args)=>execFileSync('git',args,{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
const gh=endpoint=>JSON.parse(execFileSync('gh',['api',endpoint],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
function ownerApproval(id){
 check(/^\d+$/.test(id??''),'OWNER_ISSUE_APPROVAL_REQUIRED');
 const comment=gh('repos/Keikei-p/-/issues/comments/'+id);
 check(comment.user?.login==='Keikei-p'&&comment.issue_url==='https://api.github.com/repos/Keikei-p/-/issues/832',
 'OWNER_ISSUE_APPROVAL_REQUIRED');
 return JSON.parse(comment.body.trim());
}
function reviewedCheckout(release,handoff){
 const p=stageOnePins,head=git('rev-parse','HEAD');
 check(resolve(git('rev-parse','--show-toplevel'))===resolve(fileURLToPath(new URL('../../',import.meta.url)))&&
  git('status','--porcelain','--untracked-files=no')===''&&head===handoff.stageOneRecovery?.codeRevision&&
  release.rulesCutover?.reviewedMainSha===p.fixedMain&&git('rev-parse','origin/main')===p.fixedMain&&
  gh('repos/Keikei-p/-/git/ref/heads/main').object?.sha===p.fixedMain&&
  ['https://github.com/Keikei-p/-.git','https://github.com/Keikei-p/-','git@github.com:Keikei-p/-.git'].includes(git('remote','get-url','origin')),
 'STAGE1_REVIEWED_CHECKOUT_REQUIRED');
 git('merge-base','--is-ancestor',p.fixedMain,head);
 const prior=gh('repos/Keikei-p/-/pulls/849'),recovery=gh('repos/Keikei-p/-/pulls/851');
 check(prior.merged===true&&prior.merge_commit_sha===p.fixedMain&&
  git('rev-parse',p.fixedMain+'^{tree}')===gh('repos/Keikei-p/-/git/commits/'+prior.head.sha).tree?.sha&&
  recovery.head?.sha===head&&recovery.base?.sha===p.fixedMain&&recovery.base?.ref==='main'&&
  recovery.head?.repo?.full_name==='Keikei-p/-','STAGE1_REVIEWED_PR_REQUIRED');
 const allowed=new Set(['tools/production/nico-release-003-functions.mjs','tools/production/verify-flag-source-generation-recovery.mjs',
  'tools/production/verify-rr006-stage1-records.mjs','tools/production/rr006-stage1-handoff.mjs',
  'tools/production/rr006-stage1-recover.mjs','tests/nico-flag-source-generation-recovery.test.mjs',
  'tests/nico-rr006-stage1-records.test.mjs','tests/nico-rr006-stage1-handoff.test.mjs',
  'docs/NICO_RR006_FLAG_SOURCE_RECOVERY.md','docs/RR006_STAGE1_RECOVERY_AUDIT.md']);
 check(git('diff','--name-only',p.fixedMain,head).split('\n').every(path=>allowed.has(path)),
 'STAGE1_CHECKOUT_SCOPE_CHANGED');
 for(const pr of [prior,recovery]){
  const reviews=gh('repos/Keikei-p/-/pulls/'+pr.number+'/reviews?per_page=100');
  check(Array.isArray(reviews)&&reviews.length<100,'INDEPENDENT_REVIEW_INCOMPLETE');
  const latest=new Map();
  for(const row of reviews)if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(row.state))latest.set(row.user?.login,row);
  check(![...latest.values()].some(row=>row.state==='CHANGES_REQUESTED'&&row.commit_id===pr.head.sha),
   'INDEPENDENT_REVIEW_CHANGES_REQUESTED');
 }
 return prior;
}
async function main(){
 const [mode,releaseId,handoffId,evidenceDir]=process.argv.slice(2);
 check(['--verify','--execute'].includes(mode)&&process.argv.length===6,'STAGE1_RECOVERY_ARGUMENTS');
 const release=ownerApproval(releaseId),handoff=ownerApproval(handoffId);
 const reviewedPr=reviewedCheckout(release,handoff);
 const bytes=name=>readFileSync(resolve(evidenceDir,name));
 const evidence={journal:bytes('journal-current.json'),collection:bytes('collection.json'),
  loggingResponse:bytes('logging-response.json'),supplementalLogs:bytes('supplemental-logs.json'),
  archiveComparison:bytes('archive-comparison.json'),audit:bytes('adoption-review.json'),
  costOriginal:bytes('cost-original.json'),costReview:bytes('cost-review.json'),billing:bytes('billing.csv')};
 const token=execFileSync(process.platform==='win32'?'gcloud.cmd':'gcloud',
  ['auth','print-access-token','--quiet'],{encoding:'utf8',shell:process.platform==='win32',stdio:['ignore','pipe','ignore']}).trim();
 const transport=functionTransport(token,false,mode==='--execute');
 const allowedOrigins=new Set(['https://artifactregistry.googleapis.com','https://firebasehosting.googleapis.com']);
 const request=async(method,address,body,raw)=>{
  const url=new URL(address);
  if(!allowedOrigins.has(url.origin))return transport(method,address,body,raw);
  check(method==='GET'&&body===undefined&&!raw&&!url.username&&!url.password&&!url.hash,'STAGE1_GET_ONLY');
  const response=await fetch(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(25000),
   headers:{Authorization:'Bearer '+token,'x-goog-user-project':'sales-management-cc116'}});
  check(response.status===200&&!response.redirected,'STAGE1_GET_FAILED');return response.json();
 };
 const {bundle,initialJournal,reportBytes,billingBytes}=await readCompatibleHostingEvidence(request,release);
 const authorization={reviewedPr,reportBytes,billingBytes};
 validateFreshApproval({...authorization,approval:release,bundle,journal:initialJournal});
 check(fingerprint(release.costJpy)===stageOnePins.costPlan,'STAGE1_COST_PLAN_CHANGED');
 const coordinator=freshReleaseCoordinator(request,bundle,initialJournal),held=await coordinator.read();
 validateFreshApproval({...authorization,approval:release,bundle,journal:held.state.journal});
 validateHandoffApproval(handoff,{binding:held.state.binding,generation:held.generation,claimId:held.state.claim?.id,
  operation:held.state.claim?.operation,journalSha256:fingerprint(held.state.journal)});
 validateStageOneRecovery({approval:handoff,evidence,generation:held.generation,claimId:held.state.claim?.id,bundle,journal:held.state.journal});
 if(mode==='--verify'){
  console.log(JSON.stringify({state:'APPROVAL_AND_EVIDENCE_VERIFIED',releaseAuthorized:false,productionWrites:0,deploys:0}));return;
 }
 const result=await coordinator.handoff({generation:held.generation,claimId:held.state.claim.id,
  manual:process.env.NICO_COMPATIBLE_CONFIRMATION,readVerifiedApproval:async()=>ownerApproval(handoffId),stageOneEvidence:evidence});
 const readback=await coordinator.read();
 check(readback.generation===result.generation&&readback.state.phase==='idle'&&readback.state.claim===null&&
  readback.state.journal.done.length===1&&!readback.state.journal.pending&&
  fingerprint(readback.state)===fingerprint(result.state),'STAGE1_CAS_READBACK_REQUIRED');
 console.log(JSON.stringify({state:'STAGE1_CHECKPOINT_VERIFIED',generation:readback.generation,completed:1,
  productionDocumentWrites:0,deploys:0}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{
 console.error('STOP STAGE1_RECOVERY_UNVERIFIED; inspect current generation before any retry');process.exitCode=1;
});
