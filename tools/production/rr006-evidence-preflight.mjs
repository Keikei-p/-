// Optional advisory tool: isolated from current RR006 runner and approval gates.
// Run: node tools/production/rr006-evidence-preflight.mjs --self-test
// Run: node tools/production/rr006-evidence-preflight.mjs /absolute/private-input.json
// Input: {statusFile, independentFile, designFile, receiptFile, expected:
// {codeRevision, reviewPr, reviewedFiles, independentSha256, designSha256,
// receipt:{sha256, inventorySha256, revision, checkpointAt}}}
// One-shot: --one-shot /absolute/private-input.json (offline), --live-preview (GET only).
// Add runner:{repo,boundFile,approvalId,reviewFile,billingFile,previousBusinessId} and
// expected.runtimeReviewSha256, expected.billingSha256 from original runtime pins.
// Input paths must be absolute. Copy exact raw originals, not reserialized JSON.
// No network, deployment, journal changes, authorization or secret output.
import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readLatestStatus, previewNextRelease } from './rr006-release-assist.mjs';
import { describeNextWork } from './rr006-next-work-readonly.mjs';

function inspectBatch(next,status,expected,docs) {
  const issues=[];
  const add=(where,code)=>issues.push({where,code});
  const isHash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
  const isCommit=x=>typeof x==="string"&&/^[a-f0-9]{40}$/.test(x);
  const eq=(where,key,actual,wanted)=>{if(actual!==wanted)add(where,"MISMATCH_"+key);};
  const candidate="243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72";
  const plan="5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f";
  const binding="a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c";
  const fixedMain="628dc40bd39433cc6462292e1da65826191f06d3";
  const validNext=next?.action==="PREPARE_NEXT_STAGE"||next?.action==="PREPARE_FINAL_HOSTING_REVIEW";
  if(!validNext)add("status",next?.action||"INVALID_STATUS");
  if(status?.attemptBindingSha256!==binding)add("status","MISMATCH_BINDING");
  expected=expected&&typeof expected==="object"?expected:{};
  docs=docs&&typeof docs==="object"?docs:{};
  if(!isCommit(expected.codeRevision))add("expected","INVALID_CODE_REVISION");
  if(!Number.isInteger(expected.reviewPr)||expected.reviewPr<=0)add("expected","INVALID_REVIEW_PR");
  function original(name,pin) {
    if(!isHash(pin))add(name,"MISSING_OR_INVALID_EXPECTED_SHA256");
    const item=docs[name];
    if(!item||item.error){add(name,item?.error==="INVALID_JSON"?"INVALID_JSON":"MISSING_OR_UNREADABLE");return null;}
    if(isHash(pin))eq(name,"SHA256",item.sha256,pin);
    if(!item.value||typeof item.value!=="object"||Array.isArray(item.value)){add(name,"INVALID_OBJECT");return null;}
    return item.value;
  }
  const independent=original("independent",expected.independentSha256);
  if(independent){
    const w="independent";
    eq(w,"SCHEMA",independent.schema,"nico-rr006-independent-review-v1");
    eq(w,"PR",independent.pr,expected.reviewPr);
    eq(w,"HEAD",independent.reviewedHead,expected.codeRevision);
    eq(w,"CANDIDATE",independent.candidate,candidate);
    eq(w,"PLAN",independent.planHash,plan);
    eq(w,"BINDING",independent.attemptBindingSha256,binding);
    eq(w,"REVIEWER",independent.reviewer,"Muse");
    eq(w,"INDEPENDENCE",independent.independentOfImplementation,true);
    eq(w,"RESULT",independent.result,"PASS");
    if(!Array.isArray(independent.blockingFindings)||independent.blockingFindings.length!==0)add(w,"BLOCKING_FINDINGS_OR_MISSING");
    if(!Array.isArray(expected.reviewedFiles)||expected.reviewedFiles.length===0||expected.reviewedFiles.some(x=>typeof x!=="string"||!x)||new Set(expected.reviewedFiles).size!==expected.reviewedFiles.length)add("expected","INVALID_REVIEWED_FILES");
    else if(!Array.isArray(independent.reviewedFiles)||JSON.stringify([...independent.reviewedFiles].sort())!==JSON.stringify([...expected.reviewedFiles].sort()))add(w,"MISMATCH_REVIEWED_FILES");
  }
  const design=original("design",expected.designSha256);
  if(design){
    const w="design";
    eq(w,"SCHEMA",design.schema,"nico-rr006-common-recovery-design-review-v1");
    eq(w,"REVIEWER",design.reviewer,"Muse");
    eq(w,"INDEPENDENCE",design.independentOfImplementation,true);
    eq(w,"RESULT",design.result,"PASS");
    if(!Array.isArray(design.blockingFindings)||design.blockingFindings.length!==0)add(w,"BLOCKING_FINDINGS_OR_MISSING");
    eq(w,"HEAD",design.scope?.codeRevision,expected.codeRevision);
    eq(w,"MAIN",design.scope?.fixedMain,fixedMain);
    eq(w,"PLAN",design.scope?.planHash,plan);
    eq(w,"BINDING",design.scope?.binding,binding);
    eq(w,"STAGES",JSON.stringify(design.scope?.stages),JSON.stringify([2,3,4,5,6,7,8,9,10,11]));
    for(const name of ["fixedMainCompatibility","oneCas","noRedeploy","authorization","stageScope","cost","originalProtection"])
      if(design.checks?.[name]!=="PASS")add(w,"CHECK_"+name);
  }
  if(validNext&&next.receipt){
    const w="receipt", e=expected.receipt??{};
    const receipt=original(w,e.sha256);
    if(!isHash(e.inventorySha256))add("expected","INVALID_RECEIPT_INVENTORY");
    if(typeof e.revision!=="string"||!e.revision)add("expected","INVALID_RECEIPT_REVISION");
    const checkpoint=typeof e.checkpointAt==="string"?Date.parse(e.checkpointAt):NaN;
    if(!Number.isFinite(checkpoint))add("expected","INVALID_CHECKPOINT_TIME");
    if(receipt){
      eq(w,"STAGE",receipt.stage,next.receipt.stage);
      eq(w,"MODE",receipt.mode,"authenticated-production");
      eq(w,"CANDIDATE",receipt.candidate,candidate);
      eq(w,"PLAN",receipt.planHash,plan);
      eq(w,"REVISION",receipt.revision,e.revision);
      eq(w,"INVENTORY",receipt.inventorySha256,e.inventorySha256);
      eq(w,"ACTOR",receipt.actorVerified,true);
      if(!isHash(receipt.evidenceSha256))add(w,"INVALID_EVIDENCE_SHA256");
      const observed=typeof receipt.observedAt==="string"?Date.parse(receipt.observedAt):NaN;
      if(!Number.isFinite(observed)||!Number.isFinite(checkpoint)||observed<=checkpoint)add(w,"OBSERVATION_NOT_AFTER_CHECKPOINT");
      if(!Array.isArray(next.receipt.checks)||next.receipt.checks.length===0)add(w,"MISSING_CHECKLIST");
      else for(const name of next.receipt.checks)if(receipt.checks?.[name]!=="PASS")add(w,"CHECK_"+name);
    }
  }
  return {kind:"ADVISORY_ONLY",scopePreflight:issues.length?"FINDINGS":"NO_LISTED_MISMATCH",nextAction:next?.action??"UNKNOWN",stage:next?.stage??null,issues,releaseAuthorized:false,writes:0,notes:["No authentication, signature, cloud state, cost, age, manual approval or full review verification is performed.","Expected pins must come independently from existing authorized records; this output is not an approval or a new gate."]};
}

function selfTest() {
  const plan="5cbfc6ecbb74440fe913c51ae6033ce46cb410b133cbc072060599f3dfdb652f",binding="a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",candidate="243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72",head="7ac4558a1392c4f1d552723671f6de7ed45348ba",sha="a".repeat(64);
  const base=()=>({next:{action:"PREPARE_NEXT_STAGE",stage:3,receipt:{stage:2,checks:["existingLogin","selfRead","partnerCountRead","financeBoundary","ownerTabRead"]}},status:{attemptBindingSha256:binding},expected:{codeRevision:head,reviewPr:853,independentSha256:sha,designSha256:sha,reviewedFiles:["x","y"],receipt:{sha256:sha,inventorySha256:sha,revision:"fixture",checkpointAt:"2026-12-15T02:25:48Z"}},docs:{independent:{sha256:sha,value:{schema:"nico-rr006-independent-review-v1",pr:853,reviewedHead:head,candidate,planHash:plan,attemptBindingSha256:binding,reviewer:"Muse",independentOfImplementation:true,result:"PASS",blockingFindings:[],reviewedFiles:["y","x"]}},design:{sha256:sha,value:{schema:"nico-rr006-common-recovery-design-review-v1",reviewer:"Muse",independentOfImplementation:true,result:"PASS",blockingFindings:[],scope:{codeRevision:head,fixedMain:"628dc40bd39433cc6462292e1da65826191f06d3",planHash:plan,binding,stages:[2,3,4,5,6,7,8,9,10,11]},checks:Object.fromEntries(["fixedMainCompatibility","oneCas","noRedeploy","authorization","stageScope","cost","originalProtection"].map(x=>[x,"PASS"]))}},receipt:{sha256:sha,value:{stage:2,mode:"authenticated-production",candidate,planHash:plan,revision:"fixture",inventorySha256:sha,actorVerified:true,evidenceSha256:sha,observedAt:"2026-12-15T03:38:34Z",checks:Object.fromEntries(["existingLogin","selfRead","partnerCountRead","financeBoundary","ownerTabRead"].map(x=>[x,"PASS"]))}}}});
  const cases=[
    ["valid fixture",()=>{},[]],
    ["old audit PR",a=>a.docs.independent.value.pr=849,["MISMATCH_PR"]],
    ["old head",a=>a.docs.independent.value.reviewedHead="b".repeat(40),["MISMATCH_HEAD"]],
    ["wrong byte hash",a=>a.docs.independent.sha256="b".repeat(64),["MISMATCH_SHA256"]],
    ["wrong file set",a=>a.docs.independent.value.reviewedFiles=["x"],["MISMATCH_REVIEWED_FILES"]],
    ["nonindependent",a=>a.docs.independent.value.independentOfImplementation=false,["MISMATCH_INDEPENDENCE"]],
    ["blocking",a=>a.docs.independent.value.blockingFindings=["x"],["BLOCKING_FINDINGS_OR_MISSING"]],
    ["design wrong binding",a=>a.docs.design.value.scope.binding="b".repeat(64),["MISMATCH_BINDING"]],
    ["design failed",a=>a.docs.design.value.checks.oneCas="FAIL",["CHECK_oneCas"]],
    ["receipt wrong stage",a=>a.docs.receipt.value.stage=1,["MISMATCH_STAGE"]],
    ["receipt stale",a=>a.docs.receipt.value.observedAt="2026-12-15T01:00:00Z",["OBSERVATION_NOT_AFTER_CHECKPOINT"]],
    ["finance boundary absent",a=>delete a.docs.receipt.value.checks.financeBoundary,["CHECK_financeBoundary"]],
    ["pending claim",a=>a.next={action:"RECONCILE_EXISTING_CLAIM"},["RECONCILE_EXISTING_CLAIM"]],
    ["invalid status",a=>a.status.attemptBindingSha256="x",["MISMATCH_BINDING"]],
    ["multiple missing",a=>{delete a.docs.independent;delete a.docs.design;delete a.docs.receipt;},["MISSING_OR_UNREADABLE","MISSING_OR_UNREADABLE","MISSING_OR_UNREADABLE"]],
    ["malformed json",a=>a.docs.design={error:"INVALID_JSON"},["INVALID_JSON"]],
    ["missing expected hash",a=>delete a.expected.independentSha256,["MISSING_OR_INVALID_EXPECTED_SHA256"]],
    ["wrong actor",a=>a.docs.receipt.value.actorVerified=false,["MISMATCH_ACTOR"]],
    ["wrong review target and receipt",a=>{a.docs.independent.value.pr=849;a.docs.receipt.value.stage=1;},["MISMATCH_PR","MISMATCH_STAGE"]]
  ];
  for(const [name,mutate,want] of cases){
    const a=base();mutate(a);const r=inspectBatch(a.next,a.status,a.expected,a.docs);
    if(JSON.stringify(r.issues.map(x=>x.code))!==JSON.stringify(want)||r.releaseAuthorized!==false||r.writes!==0)throw Error("SELFTEST_FAILED "+name+" "+JSON.stringify(r.issues));
  }
  return {tests:cases.length,passed:cases.length,failed:0,scope:"synthetic pure-function fixtures",releaseAuthorized:false,writes:0};
}

function readOriginal(path) {
  try {
    if(typeof path!=='string'||!isAbsolute(path)||!statSync(path).isFile()||statSync(path).size>1024*1024) return {error:'UNREADABLE'};
    const bytes=readFileSync(path);
    if(bytes.length>1024*1024)return {error:'UNREADABLE'};
    let value;
    try{value=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));}catch{return {error:'INVALID_JSON'};}
    return {sha256:createHash('sha256').update(bytes).digest('hex'),value};
  }catch{return {error:'UNREADABLE'};}
}

// The execution checkout is separate from this advisory branch. Never run its
// apply operation here. Reject dirty/hidden index entries and wrong commit.
function checkoutMatches(repo,expectedHead){
  if(typeof repo!=='string'||!isAbsolute(repo)||typeof expectedHead!=='string'||!/^[a-f0-9]{40}$/.test(expectedHead))return false;
  try{
    const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',timeout:15000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','ignore']}).trimEnd();
    const entries=git('ls-files','-v','-z').split('\0');
    return resolve(git('rev-parse','--show-toplevel'))===resolve(repo)&&git('rev-parse','HEAD')===expectedHead&&
      git('status','--porcelain','--untracked-files=all','--ignored')===''&&entries.pop()===''&&entries.length>0&&entries.every(x=>x.startsWith('H '));
  }catch{return false;}
}

function planAction(next,report,preview,checks){
  const output={stage:next?.stage??null,completed:checks?.completed??null,action:next?.action??"RECHECK_STATUS",findings:[],nextWork:[],operatorAction:"NONE_IDENTIFIED",releaseAuthorized:false,writes:0};
  if(next?.action==="RECONCILE_EXISTING_CLAIM"){
    output.nextWork=["Read existing claim and operation; reconcile using the existing approved recovery procedure.","Do not retry deployment or reset the journal."];
    output.operatorAction="ONLY_IF_EXISTING_RECOVERY_REQUIRES_APPROVAL";
    return output;
  }
  if(next?.action==="STOP_RULES_NOT_VERIFIED"||next?.action==="CHECK_EXISTING_HOSTING_STATE"||next?.action==="RECHECK_STATUS"){
    output.nextWork=["Use the existing read-only status and corresponding approved verification procedure. No apply preview."];
    return output;
  }
  if(!report||report.releaseAuthorized!==false||report.writes!==0||!Array.isArray(report.issues)){
    output.findings.push({where:"preflight",code:"ADVISORY_REPORT_REQUIRED"});return output;
  }
  output.findings.push(...report.issues);
  if(!checks?.runtimeReviewMatches)output.findings.push({where:"runtimeReview",code:"ORIGINAL_PR849_REVIEW_PIN_MISMATCH"});
  if(!checks?.billingMatches)output.findings.push({where:"billing",code:"EXISTING_BILLING_PIN_MISMATCH"});
  if(!checks?.checkoutMatches)output.findings.push({where:"checkout",code:"REVIEWED_CLEAN_CHECKOUT_REQUIRED"});
  if(output.findings.length){
    output.nextWork=["Resolve listed mismatches together using existing originals; do not reissue unchanged evidence."];
    return output;
  }
  if(next?.action==="PREPARE_FINAL_HOSTING_REVIEW"){
    output.nextWork=["Use existing final inventory verification and separate Hosting approval/workflow."];
    output.operatorAction="EXISTING_HOSTING_MANUAL_GATE";
    return output;
  }
  if(next?.action!=="PREPARE_NEXT_STAGE"||preview?.readyToReview!==true||preview.releaseAuthorized!==false||preview.writes!==0||preview.stage!==next.stage||!Array.isArray(preview.argv)){
    output.findings.push({where:"preview",code:preview?.reason??"EXISTING_PREVIEW_UNAVAILABLE"});return output;
  }
  output.nextWork=["Existing runner must revalidate live state, approvals, exact checkout, costs and generation before executing.","After successful deployment verify actual revision and save the authenticated business receipt; repeat this read-only preparation for the next stage."];
  output.operatorAction="EXISTING_STAGE_CONFIRMATION_REQUIRED";
  output.commandPreview={argv:preview.argv,workingDirectory:preview.workingDirectory,manualConfirmation:preview.manualConfirmation};
  return output;
}

function actionSelfTest(){
 const next={action:"PREPARE_NEXT_STAGE",stage:3},report={releaseAuthorized:false,writes:0,issues:[]},preview={readyToReview:true,releaseAuthorized:false,writes:0,stage:3,argv:["node","runner"],workingDirectory:"fixture",manualConfirmation:"fixture"},checks={completed:2,runtimeReviewMatches:true,billingMatches:true,checkoutMatches:true};
 const cases=[
 ["normal",{},true,"EXISTING_STAGE_CONFIRMATION_REQUIRED"],
 ["wrong runtime original",{checks:{...checks,runtimeReviewMatches:false}},false,"NONE_IDENTIFIED"],
 ["wrong billing",{checks:{...checks,billingMatches:false}},false,"NONE_IDENTIFIED"],
 ["dirty checkout",{checks:{...checks,checkoutMatches:false}},false,"NONE_IDENTIFIED"],
 ["multiple findings",{report:{...report,issues:[{where:"design",code:"MISMATCH_HEAD"}]},checks:{...checks,billingMatches:false}},false,"NONE_IDENTIFIED"],
 ["pending claim",{next:{action:"RECONCILE_EXISTING_CLAIM"}},false,"ONLY_IF_EXISTING_RECOVERY_REQUIRES_APPROVAL"],
 ["rules blocker",{next:{action:"STOP_RULES_NOT_VERIFIED"}},false,"NONE_IDENTIFIED"],
 ["hosting blocker",{next:{action:"CHECK_EXISTING_HOSTING_STATE"}},false,"NONE_IDENTIFIED"],
 ["invalid status",{next:{action:"RECHECK_STATUS"}},false,"NONE_IDENTIFIED"],
 ["final hosting",{next:{action:"PREPARE_FINAL_HOSTING_REVIEW"}},false,"EXISTING_HOSTING_MANUAL_GATE"],
 ["wrong stage preview",{preview:{...preview,stage:4}},false,"NONE_IDENTIFIED"],
 ["forged authorization",{preview:{...preview,releaseAuthorized:true}},false,"NONE_IDENTIFIED"],
 ["missing report",{report:null},false,"NONE_IDENTIFIED"]
 ];
 for(const [name,p,command,actor] of cases){
  const a={next,report,preview,checks,...p},r=planAction(a.next,a.report,a.preview,a.checks);
  if(!!r.commandPreview!==command||r.operatorAction!==actor||r.releaseAuthorized!==false||r.writes!==0)throw Error("ACTION_SELFTEST_FAILED "+name);
  if(name==="multiple findings"&&r.findings.length!==2)throw Error("BATCH_FAILED");
 }
 return {tests:cases.length,passed:cases.length,failed:0,scope:"synthetic action planning",releaseAuthorized:false,writes:0};
}

function oneShot(input,live){
  const expected=input.expected??{}, runner=input.runner??{};
  const checkout=checkoutMatches(runner.repo,expected.codeRevision);
  // The PR853 adoption review is NOT the runtime PR849 fresh-attempt review.
  // Both hashes are supplied from independent existing pins, not self-derived.
  const runtime=readOriginal(runner.reviewFile),billing=readOriginal(runner.billingFile);
  const pinMatches=(doc,pin)=>typeof pin==='string'&&/^[a-f0-9]{64}$/.test(pin)&&!doc.error&&doc.sha256===pin;
  const checks={checkoutMatches:checkout,runtimeReviewMatches:pinMatches(runtime,expected.runtimeReviewSha256),billingMatches:pinMatches(billing,expected.billingSha256)};
  let status;
  if(live){
    if(!checkout)return {action:'CHECKOUT_REQUIRED',findings:[{where:'checkout',code:'REVIEWED_CLEAN_CHECKOUT_REQUIRED'}],releaseAuthorized:false,writes:0};
    // GET-only existing runner; never executes a generated command.
    status=readLatestStatus(runner);
    if(!checkoutMatches(runner.repo,expected.codeRevision))return {action:'CHECKOUT_CHANGED',findings:[{where:'checkout',code:'REVIEWED_CLEAN_CHECKOUT_REQUIRED'}],releaseAuthorized:false,writes:0};
  }else status=readOriginal(input.statusFile).value;
  checks.completed=status?.completed??null;
  const next=describeNextWork(status);
  const docs={independent:readOriginal(input.independentFile),design:readOriginal(input.designFile),receipt:readOriginal(input.receiptFile)};
  const report=inspectBatch(next,status,expected,docs);
  const preview=previewNextRelease(status,runner);
  const result=planAction(next,report,preview,checks);
  result.statusSource=live?'EXISTING_GET_ONLY_RUNNER':'LOCAL_STATUS_NOT_LIVE';
  result.notes=['Advisory only. No execution, auto-approval or new release gate.','Runtime review and billing hashes must be pinned by existing authorized records; local hashes alone prove no authority.','Actual runner must validate authorization and live generation. Never execute a stale preview.'];
  // An offline snapshot is useful to diagnose, but cannot emit an apply command.
  if(!live&&result.commandPreview){delete result.commandPreview;result.nextWork.unshift('Obtain current GET-only status before preparing any apply command.');}
  return result;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{
    if(process.argv.length===3&&process.argv[2]==='--self-test'){
      console.log(JSON.stringify({evidence:selfTest(),action:actionSelfTest()}));
    }else if(process.argv.length===4&&['--one-shot','--live-preview'].includes(process.argv[2])){
      const input=readOriginal(process.argv[3]).value;
      if(!input||typeof input!=='object'||Array.isArray(input))throw Error('INPUT_REQUIRED');
      const result=oneShot(input,process.argv[2]==='--live-preview');
      console.log(JSON.stringify(result,null,2));
      if(result.findings.length)process.exitCode=2;
    }else{
      if(process.argv.length!==3)throw Error('INPUT_REQUIRED');
      const input=readOriginal(process.argv[2]).value;
      if(!input||typeof input!=='object'||Array.isArray(input))throw Error('INPUT_REQUIRED');
      const status=readOriginal(input.statusFile).value;
      const next=describeNextWork(status);
      const docs={independent:readOriginal(input.independentFile),design:readOriginal(input.designFile),receipt:readOriginal(input.receiptFile)};
      const result=inspectBatch(next,status,input.expected,docs);
      console.log(JSON.stringify(result,null,2));
      if(result.issues.length)process.exitCode=2;
    }
  }catch{console.error('PREFLIGHT_INPUT_OR_SELFTEST_FAILED');process.exitCode=1;}
}
export {inspectBatch,selfTest,planAction,actionSelfTest};
