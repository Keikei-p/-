// Optional GET-only operator aid. Run OUTSIDE the fixed recovery checkout:
// node rr006-stage4-11-receipt-readonly.mjs <absolute reviewed checkout> <existing Owner release comment ID>
// No approval creation, journal writes, apply invocation or fabricated business receipt.
import {execFileSync} from 'node:child_process';
import {realpathSync} from 'node:fs';
import {isAbsolute,resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const HEAD='ba777d2205dd00c57a30b0d26226e43ec658741f';
const PLAN='5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f';
const BIND='a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c';
const ISSUE='https://api.github.com/repos/Keikei-p/-/issues/832';
const REPO='repos/Keikei-p/-';
const legacy=['legacySaveAfterCompatibility','legacyCorrectionAfterCompatibility','compatibleReadersAndRankings'];
const idPattern=/^[1-9][0-9]*$/;
const check=(ok,code)=>{if(!ok)throw Error(code);};
const result=(action,details={})=>({action,...details,releaseAuthorized:false,writes:0});
const owner=c=>c?.user?.login==='Keikei-p'&&c.user.id===313776214&&c.issue_url===ISSUE&&idPattern.test(String(c.id));
const shaPattern=/^[a-f0-9]{64}$/;

// The actual production checkBusiness is injected, not reimplemented.
// Only exact authenticated Owner issue comments are candidates.
export function selectExistingReceipt(comments,expected,checkBusiness){
 check(Array.isArray(comments)&&typeof checkBusiness==='function'&&expected?.planHash===PLAN&&
  Number.isInteger(expected.stage)&&expected.stage>=3&&expected.stage<=11&&
  typeof expected.revision==='string'&&expected.revision.length>0&&
  shaPattern.test(expected.inventorySha256??'')&&Number.isFinite(Date.parse(expected.checkpointAt)),
 'RECEIPT_EXPECTATION_INVALID');
 const accepted=new Map();
 for(const c of comments){
  if(!owner(c)||typeof c.body!=='string')continue;
  let receipt;
  try{receipt=JSON.parse(c.body.trim());}catch{continue;}
  if(receipt?.stage!==expected.stage)continue;
  try{checkBusiness(receipt,expected);}catch(e){
   if(e?.message!=='PREVIOUS_STAGE_AUTHENTICATED_BUSINESS_EVIDENCE_REQUIRED')throw e;
   continue;
  }
  if(expected.stage===9&&!legacy.every(k=>receipt.checks?.[k]==='PASS'))continue;
  // Identical text duplicates are safe to select deterministically; distinct
  // passing receipts are left to the operator, not silently chosen.
  const body=c.body.trim(),id=String(c.id),prior=accepted.get(body);
  if(!prior||BigInt(id)>BigInt(prior))accepted.set(body,id);
 }
 if(accepted.size===0)return result('AUTHENTICATED_RECEIPT_REQUIRED',{stage:expected.stage});
 if(accepted.size>1)return result('MULTIPLE_VALID_RECEIPTS_REVIEW',{stage:expected.stage,commentIds:[...accepted.values()]});
 return result('EXISTING_RECEIPT_FOUND',{stage:expected.stage,commentId:[...accepted.values()][0]});
}

export function checkpointExpectation(held,bundle,fingerprint){
 const s=held?.state,j=s?.journal,n=j?.done?.length;
 check(bundle?.planHash===PLAN&&j?.planHash===PLAN&&s?.binding===BIND&&j?.attemptBindingSha256===BIND&&
  typeof held.generation==='string'&&idPattern.test(held.generation),'CHECKPOINT_BINDING_INVALID');
 if(s.phase!=='idle'||s.claim!==null||j.pending)return result('RECONCILE_EXISTING_CLAIM');
 if(j.rules?.state!=='RULES_VERIFIED'||j.hosting)return result('STOP_RULES_OR_HOSTING');
 if(!Number.isInteger(n)||n<3||n>11)return result('OUTSIDE_STAGE4_11_SCOPE',{completed:n});
 if(!Array.isArray(j.attemptedStages)||j.attemptedStages.some(x=>x.direction==='rollback'||(x.direction==='apply'&&x.stage===n+1)))
  return result('STOP_ATTEMPT_HISTORY');
 if((n>=10)!==(j.individualWriterExposed===true))return result('STOP_WRITER_EXPOSURE');
 const expected={planHash:PLAN,stage:n,revision:j.done[n-1]?.proof?.revision,
  checkpointAt:j.checkpointAt,inventorySha256:fingerprint(j.inventory)};
 check(typeof expected.revision==='string'&&expected.revision.length>0&&Number.isFinite(Date.parse(expected.checkpointAt))&&
  shaPattern.test(expected.inventorySha256),'CHECKPOINT_RECEIPT_FIELDS_INVALID');
 return result('CHECK_RECEIPT',{expected,generation:held.generation,nextStage:n===11?null:n+1,
  nextFunction:n===11?null:bundle.plan.stages[n].name.split('/').at(-1)});
}

// Optional early check of all six combined stages' immutable source and rollback
// archives. No live journal or Stage 3 receipt is needed. Cache only within one
// invocation, by exact bucket/object/generation AND digest. Never create objects.
// The production runner still revalidates the selected stage just before PATCH.
export async function inspectUpcomingArchives(bundle,request,sha256){
 const bucket='gcf-v2-sources-904932511564-asia-northeast1';
 const prefix='https://storage.googleapis.com/storage/v1/b/'+bucket;
 check(bundle?.planHash===PLAN&&bundle.plan?.stages?.length===11,'ARCHIVE_PLAN_SCOPE_INVALID');
 const items=[],unique=new Map();
 for(let stage=4;stage<=9;stage++){
  const step=bundle.plan.stages[stage-1];
  check(step.kind==='combined','ARCHIVE_STAGE_KIND_INVALID');
  for(const direction of ['forward','reverse']){
   const pin=step[direction],source=pin?.source;
   check(source?.bucket===bucket&&typeof source.object==='string'&&source.object.length>0&&
    !Array.from(source.object).some(ch=>ch.codePointAt(0)<32||ch.codePointAt(0)===127)&&typeof source.generation==='string'&&idPattern.test(source.generation)&&
    shaPattern.test(pin.sha256??''),'ARCHIVE_PIN_INVALID');
   const key=JSON.stringify([source.bucket,source.object,source.generation]);
   check(!unique.has(key)||unique.get(key).sha256===pin.sha256,'ARCHIVE_PIN_DIGEST_CONFLICT');
   unique.set(key,pin);items.push({stage,direction,key});
  }
 }
 const info=await request('GET',prefix);
 check(String(info.projectNumber)==='904932511564'&&info.iamConfiguration?.publicAccessPrevention==='enforced'&&
  info.iamConfiguration?.uniformBucketLevelAccess?.enabled===true,'PRIVATE_STORAGE_UNVERIFIED');
 const outcomes=new Map();
 for(const [key,pin] of unique){
  const {object,generation}=pin.source;
  const address=prefix+'/o/'+encodeURIComponent(object)+'?generation='+generation;
  let code='VERIFIED';
  try{
   const m=await request('GET',address);
   if(m?.bucket!==bucket||m.name!==object||String(m.generation)!==generation||
    !Number.isSafeInteger(Number(m.size))||Number(m.size)<=0||Number(m.size)>=20*1024*1024) code='METADATA_MISMATCH';
   else{
    const bytes=await request('GET',address+'&alt=media',undefined,true);
    if(!Buffer.isBuffer(bytes)||bytes.length!==Number(m.size)||sha256(bytes)!==pin.sha256)code='BYTES_MISMATCH';
   }
  }catch(e){
   // Report each independently pinned archive once; no automatic retry.
   code=/^FUNCTION_API_GET_[0-9]{3}$/.test(e?.message??'')?e.message:'READ_UNVERIFIED';
  }
  outcomes.set(key,code);
 }
 const stages=items.map(({stage,direction,key})=>({stage,direction,result:outcomes.get(key)}));
 return result(stages.every(x=>x.result==='VERIFIED')?'ARCHIVES_VERIFIED':'ARCHIVE_FINDINGS',
  {stages,uniqueArchives:unique.size,scope:'fixed archive availability and bytes only',fullDeploymentPreflight:false});
}

// Advisory baseline inspection before the existing runner acquires a claim.
// Uses the exact pinned production validators for Rules, patch shape and
// source lineage. Runtime/inventory reads mirror the runner; never submit PATCH.
export async function inspectStageBaseline({held,bundle,approval,authorization,request,fingerprint,validators}){
 const next=checkpointExpectation(held,bundle,fingerprint);
 if(next.action!=='CHECK_RECEIPT'||next.nextStage===null)return next;
 const j=held.state.journal,stage=next.nextStage,step=bundle.plan.stages[stage-1];
 const {lock,patchFor,verifyActivationRules,matchesApprovedSource,rulesPlanHash}=validators;
 const findings=[];
 const add=(code,target)=>findings.push({code,...(target?{target:target.split('/').at(-1)}:{})});
 const get=(url)=>request('GET',url);
 const fp=fingerprint;
 const names=lock.functionNames;
 const inventoryUrl='https://cloudfunctions.googleapis.com/v2/projects/'+lock.project+'/locations/-/functions?pageSize=100';
 const loadInventory=async()=>{
  const response=await get(inventoryUrl),rows=response?.functions;
  check(Array.isArray(rows)&&!response.nextPageToken&&!response.unreachable?.length&&
   rows.every(x=>typeof x?.name==='string'),'INCOMPLETE_FUNCTION_INVENTORY');
  const map=new Map(rows.map(x=>[x.name,x]));
  check(rows.length===names.length&&map.size===names.length&&names.every(n=>map.has(n)),'FUNCTION_INVENTORY_CHANGED');
  return map;
 };
 const compare=map=>{
  check(j.inventory&&Object.keys(j.inventory).length===names.length&&names.every(n=>shaPattern.test(j.inventory[n]??'')),'CHECKPOINT_INVENTORY_INVALID');
  return names.filter(n=>fp(map.get(n))!==j.inventory[n]);
 };
 const rules=async()=>{
  check(j.rules.rulesPlanHash===rulesPlanHash&&j.rules.functionsPlanSha256===bundle.planHash&&
   j.rules.appliedRuleset===approval.rulesCutover?.appliedRuleset&&
   j.rules.proofSha256===approval.rulesCutover?.authenticatedPostCutover?.evidenceSha256&&
   shaPattern.test(j.rules.proofSha256??''),'RULES_OPERATOR_VERIFIED_CHECKPOINT_REQUIRED');
  await verifyActivationRules(request,approval.rulesCutover,j.rules);
 };
 const runtime=async fn=>{
  const svc=fn?.serviceConfig?.service,revision=fn?.serviceConfig?.revision;
  check(typeof svc==='string'&&[lock.project,String(lock.number)].some(project=>
   svc.startsWith('projects/'+project+'/locations/'+lock.region+'/services/')&&
   /^[a-z0-9-]+$/.test(svc.split('/').at(-1))&&svc.split('/').length===6),'INVALID_RUN_SERVICE');
  check(typeof revision==='string'&&/^[a-z0-9-]+$/.test(revision)&&fn.state==='ACTIVE','FUNCTION_REVISION_UNVERIFIED');
  const url='https://run.googleapis.com/v2/'+svc,service=await get(url);
  const traffic=(service.trafficStatuses??[]).filter(row=>Number(row.percent)>0);
  check(!service.reconciling&&service.latestReadyRevision?.endsWith('/revisions/'+revision)&&
   traffic.length===1&&Number(traffic[0].percent)===100&&
   (traffic[0].revision===revision||traffic[0].revision?.endsWith('/revisions/'+revision)||
    (!traffic[0].revision&&traffic[0].type==='TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST')),'FUNCTION_TRAFFIC_UNVERIFIED');
  const running=await get(url+'/revisions/'+revision),image=running.containers?.[0]?.image;
  check(typeof image==='string'&&/@sha256:[a-f0-9]{64}$/.test(image),'RUN_IMAGE_DIGEST_UNVERIFIED');
  return {revision,image,build:fn.buildConfig.build,trafficPercent:100};
 };
 const observe=async(fn,target)=>{
  try{return await fn();}catch(e){add(/^[A-Z0-9_]{1,100}$/.test(e?.message??'')?e.message:'BASELINE_READ_UNVERIFIED',target);}
 };
 const current=await observe(loadInventory);
 await observe(rules);
 if(current){
  const drift=await observe(()=>compare(current));
  if(drift)for(const name of drift)add('FUNCTION_INVENTORY_CHANGED_SINCE_CHECKPOINT',name);
  const prior=current.get(step.name);
  if(!step.reverse?.flags||!Object.entries(step.reverse.flags).every(([key,value])=>
   (prior?.serviceConfig?.environmentVariables?.[key]??null)===value))add('FLAG_STAGE_BASELINE_CHANGED',step.name);
  await observe(()=>patchFor(step,prior,step.forward),step.name);
  // Do not return the PATCH body: it may contain existing environment values.
  await observe(()=>runtime(prior),step.name);
  if(stage>=10){
   for(const [i,sourceStep] of bundle.plan.stages.slice(5,9).entries()){
    const fn=current.get(sourceStep.name),flags={...sourceStep.forward.flags};
    if(stage===11&&sourceStep.name.endsWith('/submitPartnerWorkspaceCounts'))
     flags.NICO_PARTNER_INDIVIDUAL_COUNT_MUTATION_ENABLED='enabled';
    if(!matchesApprovedSource({fn,expected:sourceStep.forward,target:sourceStep.name,sourceStage:i+6,journal:j,authorization})||
     !Object.entries(flags).every(([key,value])=>fn?.serviceConfig?.environmentVariables?.[key]===value))
     add('COMPATIBLE_ACTIVATION_SOURCE_OR_FLAGS_UNVERIFIED',sourceStep.name);
    await observe(async()=>{
     const saved=j.done.findLast(x=>x.name===sourceStep.name.split('/').at(-1));
     check(saved?.proof&&fp(await runtime(fn))===fp(saved.proof),'COMPATIBLE_ACTIVATION_RUNTIME_UNVERIFIED');
    },sourceStep.name);
   }
  }
  await observe(rules);
  const after=await observe(loadInventory);
  if(after){
   const drift=await observe(()=>compare(after));
   if(drift)for(const name of drift)add('FUNCTION_INVENTORY_CHANGED_BEFORE_PATCH',name);
  }
 }
 return result(findings.length?'BASELINE_FINDINGS':'BASELINE_OBSERVED',{stage,target:step.name.split('/').at(-1),findings,
  generation:held.generation,scope:'read-only pre-claim inventory, Rules, target flags, runtime and writer activation only',
  archiveAvailabilityChecked:false,fullDeploymentPreflight:false});
}

// Return one actionable next step from authenticated checks. Advisory only;
// no new release condition and never interpret an observation as completion.
export function operatorNextAction(next,selected,baseline=null){
 if(next?.action!=='CHECK_RECEIPT')return result(next?.action==='RECONCILE_EXISTING_CLAIM'?'RESUME_EXISTING_CLAIM':'STOP_AND_INSPECT',{
  reason:next?.action??'STATUS_UNVERIFIED',reuseExistingEvidence:true,repeatDeploy:false});
 if(baseline&&baseline.action!=='BASELINE_OBSERVED')return result('RESOLVE_BASELINE_FINDINGS',{reason:baseline.action,repeatDeploy:false});
 if(selected?.action==='MULTIPLE_VALID_RECEIPTS_REVIEW')return result('SELECT_EXISTING_RECEIPT',{commentIds:selected.commentIds,repeatBusinessTest:false});
 if(selected?.action==='AUTHENTICATED_RECEIPT_REQUIRED')return result('CAPTURE_MISSING_BUSINESS_RECEIPT',{stage:next.expected.stage});
 if(selected?.action!=='EXISTING_RECEIPT_FOUND'||!idPattern.test(selected.commentId??'')||selected.stage!==next.expected.stage)
  return result('STOP_AND_INSPECT',{reason:'RECEIPT_UNVERIFIED',repeatDeploy:false});
 if(next.nextStage===null)return result('PREPARE_EXISTING_FINAL_HOSTING_GATE',{receiptId:selected.commentId,repeatBusinessTest:false});
 return result('USE_EXISTING_STAGE_RUNNER',{stage:next.nextStage,name:next.nextFunction,receiptId:selected.commentId,generation:next.generation,
  confirmation:'CONFIRM_NICO_FUNCTION_STAGE '+next.nextStage+' '+next.nextFunction+' '+PLAN,repeatBusinessTest:false});
}

async function main(){
 const [repoArg,approvalId,mode]=process.argv.slice(2);
 check((process.argv.length===4||process.argv.length===5&&['--archives','--baseline'].includes(mode))&&isAbsolute(repoArg??'')&&idPattern.test(approvalId??''),'REVIEWED_REPO_AND_EXISTING_APPROVAL_ID_REQUIRED');
 const root=realpathSync(repoArg);
 const env={...process.env,GIT_OPTIONAL_LOCKS:'0'};
 for(const k of Object.keys(env))if(/^(NODE_OPTIONS|NODE_PATH|GIT_(?!OPTIONAL_LOCKS$).*|GH_HOST)$/i.test(k))delete env[k];
 const cmd=(exe,args,extra={})=>execFileSync(exe,args,{cwd:root,env,encoding:'utf8',timeout:90000,maxBuffer:64*1024*1024,windowsHide:true,stdio:['ignore','pipe','ignore'],...extra}).trim();
 const git=(...args)=>cmd('git',['-c','core.fsmonitor=false',...args]);
 const gh=endpoint=>JSON.parse(cmd('gh',['api',endpoint]));
 // Before importing any repository code, require the exact reviewed tree.
 check(git('rev-parse','HEAD')===HEAD&&resolve(git('rev-parse','--show-toplevel'))===resolve(root)&&
  git('status','--porcelain','--untracked-files=all','--ignored')==='','REVIEWED_CLEAN_CHECKOUT_REQUIRED');
 const entries=git('ls-files','-v','-z').split('\0');
 check(entries.pop()===''&&entries.length>0&&entries.every(x=>x.startsWith('H ')),'HIDDEN_INDEX_ENTRIES');
 const load=rel=>import(pathToFileURL(join(root,rel)).href);
 const f=await load('tools/production/nico-release-003-functions.mjs');
 const h=await load('tools/hosting/nico-release-003.mjs');
 const c=await load('tools/production/rr006-recovery-checkout.mjs');
 const token=cmd(process.platform==='win32'?'gcloud.cmd':'gcloud',['auth','application-default','print-access-token','--quiet'],{shell:process.platform==='win32'});
 check(token.length>30&&!/\s/.test(token),'OPERATOR_ADC_REQUIRED');
 const transport=f.functionTransport(token,false,false);
 const request=(method,...args)=>{check(method==='GET','WRITE_BLOCKED');return transport(method,...args);};
 const readOwner=id=>gh(REPO+'/issues/comments/'+id);
 const approval=await f.readOwnerFunctionsApproval(readOwner(approvalId),approvalId,BIND,'release',request);
 check(approval.recoveryCompatibility?.codeRevision===HEAD,'RELEASE_PIN_NOT_CURRENT_HEAD');
 const reviewedPr=c.validateRecoveryCheckout({root,policy:approval.recoveryCompatibility,releaseApproval:approval,git,gh});
 const {bundle,initialJournal,reportBytes,billingBytes,recoveryDesignBytes}=await f.readCompatibleHostingEvidence(request,approval);
 h.bindOwnerBudget(approval,initialJournal,gh);
 const auth={approval,bundle,reportBytes,billingBytes,recoveryDesignBytes,reviewedPr};
 if(mode==='--archives'){
  f.validateFreshApproval({...auth,journal:initialJournal});
  console.log(JSON.stringify(await inspectUpcomingArchives(bundle,request,h.sha256)));
  return;
 }
 const coordinator=f.freshReleaseCoordinator(request,bundle,initialJournal);
 const held=await coordinator.read();
 f.validateFreshApproval({...auth,journal:held.state.journal});
 const next=checkpointExpectation(held,bundle,h.fingerprint);
 if(next.action!=='CHECK_RECEIPT'){console.log(JSON.stringify({...next,nextAction:operatorNextAction(next)}));return;}
 const lineageAuthorities=await f.readRecoveryLineageAuthorities(held.state.journal,approval,id=>f.readOwnerFunctionsApproval(readOwner(id),id,BIND,'handoff',request));
 const baseline=mode==='--baseline'?await inspectStageBaseline({held,bundle,approval,authorization:{...auth,lineageAuthorities},request,fingerprint:h.fingerprint,validators:f}):null;
 // The exact existing issue, all pages, never POST. No comment bodies printed.
 const pages=JSON.parse(cmd('gh',['api',REPO+'/issues/832/comments?per_page=100','--paginate','--slurp']));
 check(Array.isArray(pages)&&pages.every(Array.isArray),'ISSUE_COMMENTS_INCOMPLETE');
 let selected=selectExistingReceipt(pages.flat(),next.expected,f.checkBusiness);
 if(selected.action==='EXISTING_RECEIPT_FOUND'){
  const id=selected.commentId,original=pages.flat().find(x=>String(x.id)===id),fresh=readOwner(id);
  check(original?.body===fresh.body&&String(fresh.id)===id,'RECEIPT_CHANGED_STOP');
  selected=selectExistingReceipt([fresh],next.expected,f.checkBusiness);
 }
 const after=await coordinator.read();
 check(after.generation===held.generation&&h.fingerprint(after.state)===h.fingerprint(held.state),'JOURNAL_MOVED_STOP');
 console.log(JSON.stringify({...selected,generation:next.generation,checkpoint:next.expected,nextStage:next.nextStage,
  nextFunction:next.nextFunction,existingReleaseCommentId:approvalId,...(baseline?{baseline}:{}),nextAction:operatorNextAction(next,selected,baseline),fullDeploymentPreflight:false}));
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
 main().catch(e=>{console.error('STOP '+(/^[A-Z0-9_]{1,100}$/.test(e?.message??'')?e.message:'READ_ONLY_PREFLIGHT_UNVERIFIED'));process.exitCode=1;});
