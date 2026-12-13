// Explicit recovery; later Functions use only the separately reviewed checkout.
// The existing manual main-only Hosting execution gate is preserved.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync,realpathSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {fingerprint,sha256,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {freshReleaseCoordinator,functionTransport,readCompatibleHostingEvidence,validateFreshApproval,validateHandoffApproval} from './nico-release-003-functions.mjs';
import {validateCommonRecovery} from './rr006-stage-handoff.mjs';
import {collectStageDossier} from './rr006-stage-collect.mjs';
import {observeRr006StageEvidence} from './rr006-stage-evidence.mjs';
import {validateRecoveryCheckout} from './rr006-recovery-checkout.mjs';
const root=realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
const gh=p=>JSON.parse(execFileSync('gh',['api',p],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
const git=(...args)=>execFileSync('git',['-c','safe.directory='+root,...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
function owner(id){
 check(/^[1-9]\d*$/.test(id??''),'OWNER_ISSUE_APPROVAL_REQUIRED');
 const c=gh('repos/Keikei-p/-/issues/comments/'+id);
 check(c.user?.login==='Keikei-p'&&c.issue_url==='https://api.github.com/repos/Keikei-p/-/issues/832','OWNER_ISSUE_APPROVAL_REQUIRED');
 return JSON.parse(c.body.trim());
}
function checkout(release,handoff){
 check(handoff.stageRecovery?.codeRevision===release.recoveryCompatibility?.codeRevision&&
  handoff.stageRecovery?.designReviewSha256===release.recoveryCompatibility?.designReviewSha256,
  'COMMON_RECOVERY_COMPATIBILITY_REQUIRED');
 return validateRecoveryCheckout({root,policy:release.recoveryCompatibility,releaseApproval:release,git,gh});
}
async function main(){
 const [mode,releaseId,extra,out]=process.argv.slice(2);
 const collect=['--collect','--observe'].includes(mode);
 check(collect?mode==='--collect'&&process.argv.length===5||mode==='--observe'&&process.argv.length===5:
  ['--verify','--execute'].includes(mode)&&process.argv.length===6,'COMMON_RECOVERY_ARGUMENTS');
 const release=owner(releaseId),handoff=collect?null:owner(extra),dir=resolve(collect?extra:out);
 const token=execFileSync(process.platform==='win32'?'gcloud.cmd':'gcloud',['auth','application-default','print-access-token','--quiet'],
  {encoding:'utf8',shell:process.platform==='win32',stdio:['ignore','pipe','ignore']}).trim();
 const transport=functionTransport(token,false,mode==='--execute'),captured=[];
 const request=async(method,address,body,raw)=>{
  check(method==='GET'&&body===undefined,'COMMON_RECOVERY_GET_ONLY');
  const u=new URL(address);
  if(!['https://artifactregistry.googleapis.com','https://firebasehosting.googleapis.com'].includes(u.origin))return transport(method,address,body,raw);
  check(!u.username&&!u.password&&!u.hash&&!raw,'COMMON_RECOVERY_GET_ONLY');
  const res=await fetch(u,{method:'GET',redirect:'error',signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token,'x-goog-user-project':'sales-management-cc116'}});
  check(res.status===200&&!res.redirected,'COMMON_RECOVERY_GET_FAILED');return res.json();
 };
 const {bundle,initialJournal,reportBytes,billingBytes,recoveryDesignBytes}=await readCompatibleHostingEvidence(request,release);
 const reviewedPr=collect?gh('repos/Keikei-p/-/pulls/849'):checkout(release,handoff);
 const authorization={reviewedPr,reportBytes,billingBytes,recoveryDesignBytes};
 validateFreshApproval({...authorization,approval:release,bundle,journal:initialJournal});
 const coordinator=freshReleaseCoordinator((method,...args)=>method==='GET'?request(method,...args):transport(method,...args),bundle,initialJournal),held=await coordinator.read();
 validateFreshApproval({...authorization,approval:release,bundle,journal:held.state.journal});
 const context={generation:held.generation,claimId:held.state.claim?.id};
 if(collect){
  check(held.state.phase==='running'&&held.state.claim?.operation==='functions-apply','COMMON_RECOVERY_PENDING_CLAIM_REQUIRED');
  const traced=async(...args)=>{const value=await request(...args);captured.push({method:args[0],url:args[1],bytes:!!args[3],value:Buffer.isBuffer(value)?{base64:value.toString('base64')}:value});return value;};
  if(mode==='--collect'){
   check(!existsSync(dir),'COMMON_RECOVERY_NEW_PRIVATE_DIRECTORY_REQUIRED');
   const logRequest=async({buildId,createTime,finishTime})=>{
    const filter='resource.type="build" AND resource.labels.project_id="sales-management-cc116" AND resource.labels.build_id="'+buildId+'" AND timestamp>="'+createTime+'" AND timestamp<="'+finishTime+'"';
    const entries=[],seen=new Set();let pageToken;
    for(let page=0;page<20;page++){
    const res=await fetch('https://logging.googleapis.com/v2/entries:list',{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
     headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','x-goog-user-project':'sales-management-cc116'},body:JSON.stringify({resourceNames:['projects/sales-management-cc116'],filter,pageSize:1000,orderBy:'timestamp asc',...(pageToken?{pageToken}:{})})});
    const bytes=Buffer.from(await res.arrayBuffer());
    captured.push({method:'POST_READ_ONLY',url:'https://logging.googleapis.com/v2/entries:list',status:res.status,rawBase64:bytes.toString('base64')});
    check(res.status===200&&!res.redirected,'COMMON_RECOVERY_LOG_READ_FAILED_'+res.status);
    const response=JSON.parse(bytes);check(response.entries===undefined||Array.isArray(response.entries),'COMMON_RECOVERY_LOG_READ_INVALID');
    entries.push(...(response.entries??[]));check(entries.length<=20000,'COMMON_RECOVERY_LOGS_INCOMPLETE');
    if(!response.nextPageToken)return {entries};
    check(typeof response.nextPageToken==='string'&&!seen.has(response.nextPageToken),'COMMON_RECOVERY_LOGS_INCOMPLETE');
    seen.add(response.nextPageToken);pageToken=response.nextPageToken;
    }throw Error('COMMON_RECOVERY_LOGS_INCOMPLETE');
   };
   mkdirSync(dir,{recursive:true,mode:0o700});
   let result;
   try{result=await collectStageDossier({request:traced,logRequest,bundle,journal:held.state.journal,context});}
   catch(error){writeFileSync(join(dir,'collection-failed-responses.json'),JSON.stringify(captured),{flag:'wx',mode:0o600});throw error;}
   const after=await coordinator.read();check(after.generation===held.generation&&fingerprint(after.state)===fingerprint(held.state),'COMMON_RECOVERY_JOURNAL_MOVED');
   for(const [name,bytes]of Object.entries(result.files))writeFileSync(join(dir,name),bytes,{flag:'wx',mode:0o600});
   writeFileSync(join(dir,'journal-observed.json'),JSON.stringify(held));
   writeFileSync(join(dir,'official-responses.json'),JSON.stringify(captured));
   console.log(JSON.stringify({state:'DOSSIER_COLLECTED_NOT_AUTHORIZED',stage:result.dossier.stage,dossierSha256:fingerprint(result.dossier),provenancePolicy:result.dossier.provenancePolicy,releaseAuthorized:false,journalWrites:0,deploys:0}));return;
  }
  const dossier=JSON.parse(readFileSync(join(dir,'dossier.json')));
  const observed=await observeRr006StageEvidence({request:traced,bundle,journal:held.state.journal,context,dossier,
   evidence:{supplementalLogs:existsSync(join(dir,'supplemental-logs.json'))?readFileSync(join(dir,'supplemental-logs.json')):undefined}});
  const after=await coordinator.read();check(after.generation===held.generation&&fingerprint(after.state)===fingerprint(held.state),'COMMON_RECOVERY_JOURNAL_MOVED');
  writeFileSync(join(dir,'observation-responses.json'),JSON.stringify(captured));
  writeFileSync(join(dir,'observation-result.json'),JSON.stringify(observed));
  const {inventory,...summary}=observed;console.log(JSON.stringify({...summary,journalWrites:0,deploys:0}));return;
 }
 const bytes=name=>readFileSync(join(dir,name));
 check(Buffer.isBuffer(recoveryDesignBytes)&&recoveryDesignBytes.equals(bytes('design-review.json')),
  'COMMON_RECOVERY_PINNED_DESIGN_REQUIRED');
 const evidence={dossier:JSON.parse(bytes('dossier.json')),designAuditBytes:recoveryDesignBytes,ownerCommentId:extra,
  auditBytes:existsSync(join(dir,'stage-review.json'))?bytes('stage-review.json'):undefined,
  supplementalLogs:existsSync(join(dir,'supplemental-logs.json'))?bytes('supplemental-logs.json'):undefined,
  releaseApproval:release,reviewedPr,costReviewBytes:reportBytes,billingBytes};
 const args={bundle,journal:held.state.journal,approval:handoff,...context,evidence};
 validateHandoffApproval(handoff,{binding:held.state.binding,...context,operation:held.state.claim?.operation,journalSha256:fingerprint(held.state.journal)});
 validateCommonRecovery(args);
 if(mode==='--verify'){console.log(JSON.stringify({state:'RECOVERY_AUTHORIZATION_VERIFIED',releaseAuthorized:false,journalWrites:0,deploys:0}));return;}
 const result=await coordinator.handoff({...context,manual:process.env.NICO_COMPATIBLE_CONFIRMATION,
  readVerifiedApproval:async()=>owner(extra),stageEvidence:evidence});
 const after=await coordinator.read();
 check(after.generation===result.generation&&after.state.phase==='idle'&&after.state.claim===null&&
  after.state.journal.done.length===held.state.journal.done.length+1&&!after.state.journal.pending&&
  fingerprint(after.state)===fingerprint(result.state),'COMMON_RECOVERY_CAS_READBACK_REQUIRED');
 console.log(JSON.stringify({state:'STAGE_CHECKPOINT_VERIFIED',completed:after.state.journal.done.length,generation:after.generation,deploys:0,productionDocumentWrites:0}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(error=>{
 const code=/^[A-Z][A-Z0-9_]{1,100}$/.test(error?.message??'')?error.message:'COMMON_RECOVERY_UNVERIFIED';
 console.error('STOP '+code+'; inspect current generation before any retry');process.exitCode=1;
});
