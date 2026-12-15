import {randomUUID} from 'node:crypto';
// Explicit recovery; later Functions use only the separately reviewed checkout.
// The existing manual main-only Hosting execution gate is preserved.
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync,realpathSync,lstatSync,openSync,closeSync,fsyncSync,linkSync,unlinkSync,readdirSync} from 'node:fs';
import {resolve,join,dirname,isAbsolute,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {bindOwnerBudget,fingerprint,sha256,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {freshReleaseCoordinator,functionTransport,readCompatibleHostingEvidence,readOwnerFunctionsApproval,validateFreshApproval,validateHandoffApproval} from './nico-release-003-functions.mjs';
import {validateCommonRecovery} from './rr006-stage-handoff.mjs';
import {collectStageDossier} from './rr006-stage-collect.mjs';
import {observeRr006StageEvidence} from './rr006-stage-evidence.mjs';
import {validateRecoveryCheckout,cleanRecoveryTree} from './rr006-recovery-checkout.mjs';
const root=realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
// Insert only a separately authenticated manifest digest in a reviewed revision.
// No environment value or response from gh can authorize its own executable.
const reviewedManifestSha256='b68eea2d7bd0cccf14e255cc03d7ab1916d72b193f306bb45ebfb9d181494adc';
// Draft alternate host profile: activation still requires the separately reviewed
// revision and the exact authenticated Owner release manifest. No host discovery,
// environment-provided digest, or fallback from a failed executable check.
const homeManifestSha256='a28a4fb1042233df04bed7672f3e837eb4da8c9428dcb22334c1f3e846d76b83';
const windowsPowerShell=Object.freeze({
 path:'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
 sha256:'95ce2acbc6cd9d7f4a22759d39a8d40fc2a53ceeecf068ef856849f0d2076961',
});
function matchesExecutableHash(pin,digest){
 return digest===pin.sha256||(pin===windowsPowerShell&&digest==='9785001b0dcf755eddb8af294a373c0b87b2498660f724e76c4d53f9c217c7a3');
}
const windowsGitCoreSha256='9bf8ee81d79f38a11eaf7799499a634c46a718e009a4a9b2b20b115804643302';
const windowsSdkSha256='f2c139111eb3fbee0a39dd0aef132930bd626a065ee09f14ec51b40c1c119869';
const sdkExecutableExtensions=new Set(['.py','.pyd','.exe','.dll','.zip','.pth']);
const toolProfiles=Object.freeze({
 [reviewedManifestSha256]:Object.freeze({gitCore:Object.freeze(['ucrt64','bin','git.exe']),gitCoreSha256:windowsGitCoreSha256,sdkSha256:windowsSdkSha256}),
 [homeManifestSha256]:Object.freeze({gitCore:Object.freeze(['mingw64','bin','git.exe']),gitCoreSha256:'1a0043555d254618f2d56c936c3d9a1fbfb878bc878416a133c346bc7835eda9',sdkSha256:windowsSdkSha256})
});
export function reviewedToolProfile(digest,expected){
 check(typeof digest==='string'&&Object.hasOwn(toolProfiles,digest)&&(expected===undefined||digest===expected),'REVIEWED_COMMAND_MANIFEST_REQUIRED');
 return toolProfiles[digest];
}
export function validatedManifest(raw,expected){
 const pins=JSON.parse(raw??'null');
 check(pins&&typeof pins==='object'&&!Array.isArray(pins),'REVIEWED_COMMAND_MANIFEST_REQUIRED');
 const profile=reviewedToolProfile(fingerprint(pins),expected);
 for(const key of ['git','gh','gcloud']){
  verifyExecutable(pins[key]);
  if(pins[key].script)verifyExecutable(pins[key].script);
 }
 if(process.platform==='win32'){
  verifyExecutable({path:join(dirname(dirname(pins.git.path)),...profile.gitCore),sha256:profile.gitCoreSha256});
  const sdk=dirname(dirname(pins.gcloud.script?.path??''));
  check(pins.gcloud.script?.path===join(sdk,'lib','gcloud.py')&&pins.gcloud.path===join(sdk,'platform','bundledpython','python.exe'),'TRUSTED_SDK_ENTRY_POINT_REQUIRED');
  check(sdkDependencyFingerprint(sdk)===profile.sdkSha256,'TRUSTED_SDK_MISMATCH');
 }
 return pins;
}
export function verifyExecutable(pin){
 check(pin&&typeof pin.path==='string'&&isAbsolute(pin.path)&&/^[a-f0-9]{64}$/.test(pin.sha256??''),'TRUSTED_EXECUTABLE_PIN_REQUIRED');
 let path=resolve(pin.path);
 for(let p=path;;p=dirname(p)){
  check(!lstatSync(p).isSymbolicLink(),'TRUSTED_EXECUTABLE_REPARSE_POINT');
  if(dirname(p)===p)break;
 }
 check(lstatSync(path).isFile()&&realpathSync(path)===path&&matchesExecutableHash(pin,sha256(readFileSync(path))),'TRUSTED_EXECUTABLE_MISMATCH');
 check(!/\.(cmd|bat|ps1)$/i.test(path),'TRUSTED_EXECUTABLE_SHELL_REJECTED');
 return path;
}
export function sdkDependencyFingerprint(sdk){
 canonicalDirectory(sdk);
 const dependencies=[];
 function collect(relative){
  const directory=join(sdk,relative);
  canonicalDirectory(directory);
  for(const item of readdirSync(directory,{withFileTypes:true})){
   const member=relative+'/'+item.name;
   check(!item.isSymbolicLink(),'TRUSTED_SDK_REPARSE_POINT');
   if(item.isDirectory())collect(member);
   else if(sdkExecutableExtensions.has(extname(item.name).toLowerCase())){
    const path=join(sdk,member);
    check(item.isFile()&&realpathSync(path)===path,'TRUSTED_SDK_FILE_REQUIRED');
    dependencies.push([member,sha256(readFileSync(path))]);
   }
  }
 }
 collect('lib');
 collect('platform/bundledpython');
 dependencies.sort(([a],[b])=>a<b?-1:a>b?1:0);
 return fingerprint(dependencies);
}
let commandPins;
function command(name,args){
 commandPins??=validatedManifest(process.env.NICO_TRUSTED_COMMANDS);
 const profile=reviewedToolProfile(fingerprint(commandPins));
 const pin=commandPins?.[name],exe=verifyExecutable(pin);
 let prefix=pin.script?[verifyExecutable(pin.script)]:[];
 if(process.platform==='win32'&&name==='git'){
  verifyExecutable({path:join(dirname(dirname(exe)),...profile.gitCore),sha256:profile.gitCoreSha256});
 }
 if(process.platform==='win32'&&name==='gcloud'){
  check(prefix.length===1,'TRUSTED_SDK_ENTRY_POINT_REQUIRED');
  const sdk=dirname(dirname(prefix[0]));
  check(prefix[0]===join(sdk,'lib','gcloud.py')&&
   exe===join(sdk,'platform','bundledpython','python.exe'),'TRUSTED_SDK_ENTRY_POINT_REQUIRED');
  check(sdkDependencyFingerprint(sdk)===profile.sdkSha256,'TRUSTED_SDK_MISMATCH');
  prefix=['-I','-S','-B',...prefix];
 }
 const env={...process.env,PATH:process.platform==='win32'?'C:\\Windows\\System32':'/usr/bin:/bin',GIT_OPTIONAL_LOCKS:'0'};
 for(const key of Object.keys(env))if(/^(NODE_OPTIONS|NODE_PATH|PYTHON.*|GIT_(?!OPTIONAL_LOCKS$).*|GH_HOST|CLOUDSDK_.*)$/i.test(key))delete env[key];
 return execFileSync(exe,[...prefix,...args],{cwd:root,env,encoding:'utf8',shell:false,timeout:30000,windowsHide:true,stdio:['ignore','pipe','ignore']}).trim();
}
const gh=p=>JSON.parse(command('gh',['api',p]));
const git=(...args)=>command('git',['-c','core.fsmonitor=false','-c','safe.directory='+root,...args]);

function canonicalDirectory(dir){
 check(isAbsolute(dir)&&realpathSync(dir)===dir&&lstatSync(dir).isDirectory(),'PRIVATE_DIRECTORY_REQUIRED');
 for(let p=dir;;p=dirname(p)){
  check(!lstatSync(p).isSymbolicLink(),'PRIVATE_DIRECTORY_REQUIRED');
  if(dirname(p)===p)break;
 }
}
export function verifyEvidenceDirectory(dir){
 canonicalDirectory(dir);
 if(process.platform!=='win32'){
  const st=lstatSync(dir);
  check(st.uid===process.getuid()&&(st.mode&0o077)===0,'PRIVATE_DIRECTORY_REQUIRED');
  return;
 }
 const script=`$ErrorActionPreference='Stop'; $p='${dir.replaceAll("'","''")}';
 $owner=[System.Security.Principal.WindowsIdentity]::GetCurrent().User;
 $sids=@($owner.Value,'S-1-5-18','S-1-5-32-544')|Select-Object -Unique;
 $actual=[System.IO.Directory]::GetAccessControl($p);
 if($actual.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $owner.Value){exit 23};
 $rules=@($actual.GetAccessRules($true,$true,[System.Security.Principal.SecurityIdentifier]));
 if($rules.Count -lt 1 -or $owner.Value -notin $rules.IdentityReference.Value){exit 23};
 foreach($rule in $rules){if($rule.InheritanceFlags -ne 'ContainerInherit, ObjectInherit' -or $rule.PropagationFlags -ne 'None' -or $rule.IdentityReference.Value -notin $sids -or $rule.AccessControlType -ne 'Allow' -or $rule.FileSystemRights -ne 'FullControl'){exit 23}}`;
 const powershell=verifyExecutable(windowsPowerShell);
 try{execFileSync(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(script,'utf16le').toString('base64')],{cwd:root,shell:false,windowsHide:true,timeout:15000,env:{...process.env,PATH:'C:\\Windows\\System32',PSModulePath:'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules'},stdio:'ignore'});}catch(error){throw Error(error.status===23?'ACL_POLICY_REJECTED':'ACL_READ_FAILED');}
}
export function writeEvidenceNoClobber(dir,name,bytes){
 check(typeof name==='string'&&name.length>0&&name!=='.'&&name!=='..'&&!/[\\/:]/.test(name),'EVIDENCE_NAME_INVALID');
 check(realpathSync(dir)===resolve(dir)&&!lstatSync(dir).isSymbolicLink(),'PRIVATE_DIRECTORY_REQUIRED');
 const dest=join(dir,name),temp=join(dir,'.partial-'+process.pid+'-'+cryptoRandom());
 let fd,created=false;
 try{
  fd=openSync(temp,'wx',0o600);created=true;writeFileSync(fd,bytes);fsyncSync(fd);closeSync(fd);fd=undefined;
  // Hard-link creation is atomic and fails if destination already exists.
  // The temporary is on the same filesystem; no replace/rename fallback.
  linkSync(temp,dest);
 }finally{if(fd!==undefined)closeSync(fd);if(created&&existsSync(temp))unlinkSync(temp);}
}
function cryptoRandom(){return randomUUID();}
const required=['dossier.json','journal-observed.json','official-responses.json'];
export function publishSet(dir,kind,files){
 const hashes={};
 for(const [name,data] of Object.entries(files)){
  writeEvidenceNoClobber(dir,name,data);
  hashes[name]=sha256(data);
 }
 writeEvidenceNoClobber(dir,kind+'-complete.json',JSON.stringify({complete:true,hashes}));
}
function readFile(dir,name){
 check(/^[a-zA-Z0-9_-]+.(json|zip)$/.test(name),'INVALID_EVIDENCE_PATH');
 const path=join(dir,name);
 check(lstatSync(path).isFile()&&realpathSync(path)===path,'INVALID_EVIDENCE_PATH');
 return readFileSync(path);
}
export function readCollection(dir){
 const marker=JSON.parse(readFile(dir,'collection-complete.json'));
 check(marker.complete===true&&required.every(k=>Object.hasOwn(marker.hashes,k)),'INCOMPLETE_COLLECTION');
 const files=new Map();
 for(const [name,hash] of Object.entries(marker.hashes)){
  const data=readFile(dir,name);
  check(sha256(data)===hash,'COLLECTION_CHANGED');
  files.set(name,data);
 }
 check(files.has('supplemental-logs.json')===existsSync(join(dir,'supplemental-logs.json')),'COLLECTION_CHANGED');
 return files;
}
// A retry must use a new explicit generation. Never resume or replace partial bytes.
export function generationPath(dir,kind,id){
 check(['collection','observation'].includes(kind)&&/^[0-9a-f]{32}$/.test(id),'INVALID_EVIDENCE_GENERATION');
 return join(dir,kind+'-'+id);
}
export function reserveObservation(dir,id){
 const out=id===undefined?join(dir,'observation'):generationPath(dir,'observation',id);
 mkdirSync(out,{recursive:false,mode:0o700});
 return out;
}
function owner(id){
 check(/^[1-9]\d*$/.test(id??''),'OWNER_ISSUE_APPROVAL_REQUIRED');
 const c=gh('repos/Keikei-p/-/issues/comments/'+id);
 check(c.user?.login==='Keikei-p'&&c.issue_url==='https://api.github.com/repos/Keikei-p/-/issues/832','OWNER_ISSUE_APPROVAL_REQUIRED');
 return c;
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
 check(cleanRecoveryTree(git),'RECOVERY_CLEAN_REQUIRED');
 const releaseComment=owner(releaseId),handoffComment=collect?null:owner(extra),input=resolve(collect?extra:out);
 const generation=process.env.NICO_EVIDENCE_GENERATION;
 check(collect||generation===undefined,'UNEXPECTED_EVIDENCE_GENERATION');
 const dir=mode==='--collect'&&generation!==undefined?generationPath(input,'collection',generation):input;
 const token=command('gcloud',['auth','application-default','print-access-token','--quiet']);
 const transport=functionTransport(token,false,mode==='--execute'),captured=[];
 const readOnly=functionTransport(token,false);
 const note=JSON.parse(releaseComment.body.trim());
 const binding=note.schema==='nico-rr006-private-owner-approval-v1'?note.binding:
  note.releaseReadiness?.freshAttemptReview?.attemptBindingSha256;
 const release=await readOwnerFunctionsApproval(releaseComment,releaseId,binding,'release',readOnly);
 const handoff=collect?null:await readOwnerFunctionsApproval(handoffComment,extra,binding,'handoff',readOnly);
 check(fingerprint(release.trustedCommands)===fingerprint(commandPins),'OWNER_TRUSTED_COMMANDS_REQUIRED');
 const request=async(method,address,body,raw)=>{
  check(method==='GET'&&body===undefined,'COMMON_RECOVERY_GET_ONLY');
  const u=new URL(address);
  if(!['https://artifactregistry.googleapis.com','https://firebasehosting.googleapis.com'].includes(u.origin))return transport(method,address,body,raw);
  check(!u.username&&!u.password&&!u.hash&&!raw,'COMMON_RECOVERY_GET_ONLY');
  const res=await fetch(u,{method:'GET',redirect:'error',signal:AbortSignal.timeout(25000),headers:{Authorization:'Bearer '+token,'x-goog-user-project':'sales-management-cc116'}});
  check(res.status===200&&!res.redirected,'COMMON_RECOVERY_GET_FAILED');return res.json();
 };
 const {bundle,initialJournal,reportBytes,billingBytes,recoveryDesignBytes}=await readCompatibleHostingEvidence(request,release);
 bindOwnerBudget(release,initialJournal,gh);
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
   verifyEvidenceDirectory(dirname(dir));
   mkdirSync(dir,{recursive:false,mode:0o700});
   verifyEvidenceDirectory(dir);
   let result;
   try{result=await collectStageDossier({request:traced,logRequest,bundle,journal:held.state.journal,context});}
   catch(error){writeEvidenceNoClobber(dir,'collection-failed-responses.json',JSON.stringify(captured));throw error;}
   const after=await coordinator.read();check(after.generation===held.generation&&fingerprint(after.state)===fingerprint(held.state),'COMMON_RECOVERY_JOURNAL_MOVED');
   publishSet(dir,'collection',{...result.files,'journal-observed.json':JSON.stringify(held),'official-responses.json':JSON.stringify(captured)});
   console.log(JSON.stringify({state:'DOSSIER_COLLECTED_NOT_AUTHORIZED',stage:result.dossier.stage,dossierSha256:fingerprint(result.dossier),provenancePolicy:result.dossier.provenancePolicy,releaseAuthorized:false,journalWrites:0,deploys:0}));return;
  }
  verifyEvidenceDirectory(dir);
  const inputs=readCollection(dir);
  const dossier=JSON.parse(inputs.get('dossier.json'));
  const observationDir=reserveObservation(dir,generation);
  verifyEvidenceDirectory(observationDir);
  const observed=await observeRr006StageEvidence({request:traced,bundle,journal:held.state.journal,context,dossier,
   evidence:{supplementalLogs:inputs.get('supplemental-logs.json')}});
  publishSet(observationDir,'observation',{'observation-responses.json':JSON.stringify(captured),'observation-result.json':JSON.stringify(observed)});
  const {inventory,...summary}=observed;console.log(JSON.stringify({...summary,journalWrites:0,deploys:0}));return;
 }
 verifyEvidenceDirectory(dir);
 const inputs=readCollection(dir);
 const bytes=name=>readFile(dir,name);
 check(Buffer.isBuffer(recoveryDesignBytes)&&recoveryDesignBytes.equals(bytes('design-review.json')),
  'COMMON_RECOVERY_PINNED_DESIGN_REQUIRED');
 const evidence={dossier:JSON.parse(inputs.get('dossier.json')),designAuditBytes:recoveryDesignBytes,ownerCommentId:extra,
  auditBytes:existsSync(join(dir,'stage-review.json'))?bytes('stage-review.json'):undefined,
  supplementalLogs:inputs.get('supplemental-logs.json'),
  releaseApproval:release,reviewedPr,costReviewBytes:reportBytes,billingBytes};
 const args={bundle,journal:held.state.journal,approval:handoff,...context,evidence};
 validateHandoffApproval(handoff,{binding:held.state.binding,...context,operation:held.state.claim?.operation,journalSha256:fingerprint(held.state.journal)});
 validateCommonRecovery(args);
 if(mode==='--verify'){console.log(JSON.stringify({state:'RECOVERY_AUTHORIZATION_VERIFIED',releaseAuthorized:false,journalWrites:0,deploys:0}));return;}
 const result=await coordinator.handoff({...context,manual:process.env.NICO_COMPATIBLE_CONFIRMATION,
  readVerifiedApproval:()=>readOwnerFunctionsApproval(owner(extra),extra,binding,'handoff',readOnly),stageEvidence:evidence});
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
