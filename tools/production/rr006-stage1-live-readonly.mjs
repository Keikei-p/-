// RR006 read-only preliminary evidence check. Not a release or independent approval.
// Reuse the approved implementation-audit candidate byte-for-byte; do not change it.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {homedir,tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
const pin=Object.freeze({
 binding:'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c',
 generation:'1796920703540824',
 claim:'c1e4db98-c189-4475-85b0-41920caaf7d9',
 journal:'209b9fa64c2e10571f91a6c777829c0671122c656d7c6778dad5a594fcd52c2b',
 logging:'e7afee32e8fe67ab03d9e344734bb79e440fc953236b4db2d9268698846cca23',
 config:'cabc54fc55cb83d2b7398f85dc01544d82d950011bf62b59adbf6ecaec7559c1',
 ruleset:'projects/sales-management-cc116/rulesets/7d89a63e-e545-4345-b235-5fd8af3ab6de',
 rulesTime:'2026-12-10T16:00:27.243476Z',
});
const logPins=Object.freeze({
 sha256:'8bba9b45cb08d3a52f760469f94dc240fc62259fb7344872385a3baf8a9c34bc',
 sourceId:'679bb2b3-141c-489d-be3e-ee2426d6c952-129',
 imageId:'679bb2b3-141c-489d-be3e-ee2426d6c952-157',
 sourceLineSha256:'b09b7ff917c7a722037b37338116674340dfe21cad74d02acfdd54f9420ab0c8',
 imageLineSha256:'8602eedf2ad85fae70ff257506691abc251301e957f6dcebaaa9e5280e3eb937',
});
const blobs=Object.freeze({
 'tools/production/verify-rr006-stage1-records.mjs':'19073a1a603d8a1278ac5ef073f3d14ee7d09d95',
 'tools/hosting/nico-release-003.mjs':'ee92e5cfd900289a369ee17cfcf49c699c701225',
 'tools/hosting/nico-release-003-lock.json':'8ed5e8890c5fcbaa086fcffc225ae0e46db63ba5',
});
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const fp=v=>sha(JSON.stringify(canonical(v)));
function check(ok,msg){if(!ok)throw Error(msg)}
const project='sales-management-cc116';
const storage='https://storage.googleapis.com/storage/v1/b/gcf-v2-sources-904932511564-asia-northeast1/o/'+encodeURIComponent('nico-release-control/rr006-20261210.json');
const permitted=new Set(['storage.googleapis.com','cloudfunctions.googleapis.com','run.googleapis.com','cloudbuild.googleapis.com','artifactregistry.googleapis.com','firebaserules.googleapis.com','firebasehosting.googleapis.com']);
function readLocal(){
 const dir=join(homedir(),'.rr006-stage1-evidence-LjGJdH');
 const c=JSON.parse(readFileSync(join(dir,'collection.json')));
 const raw=readFileSync(join(dir,'journal.json')), lr=readFileSync(join(dir,'logging-response.json')), logs=readFileSync(join(dir,'supplemental-logs.json'));
 const state=JSON.parse(raw),j=state.journal;
 check(c.schema==='rr006-stage1-collection-v1'&&c.binding===pin.binding&&c.generation===pin.generation&&c.claimId===pin.claim&&c.journalSha256===pin.journal&&c.loggingResponseSha256===pin.logging&&c.releaseAuthorized===false&&c.productionWrites===0&&c.deploys===0&&sha(raw)===c.journalRawSha256&&sha(lr)===pin.logging&&sha(logs)===logPins.sha256&&fp(c.logPins)===fp(logPins),'LOCAL_EVIDENCE_PIN_MISMATCH');
 check(state.schema==='nico-rr006-working-journal-v1'&&state.binding===pin.binding&&state.phase==='running'&&state.claim?.id===pin.claim&&state.claim?.operation==='functions-apply'&&fp(j)===pin.journal&&j.done?.length===0&&j.pending?.index===0&&j.pending?.direction==='apply'&&j.pending?.name==='getPartnerPublishedTabs'&&j.pending.configSha256===pin.config&&j.rules?.state==='RULES_VERIFIED'&&j.rules.appliedRuleset===pin.ruleset&&j.rules.appliedUpdateTime===pin.rulesTime,'JOURNAL_PIN_MISMATCH');
 const reply=JSON.parse(lr), entries=JSON.parse(logs);
 check(Array.isArray(reply.entries)&&reply.entries.length===2&&!reply.nextPageToken&&Array.isArray(entries)&&entries.length===2&&entries.every(e=>reply.entries.some(x=>fp(x)===fp(e))),'LOG_RESPONSE_MISMATCH');
 return {raw,logs,baseline:{protectedConfigSha256:pin.config,inventory:j.inventory,ruleset:pin.ruleset,rulesUpdateTime:pin.rulesTime}};
}
async function main(){
 check(process.argv.length===3&&process.argv[2]==='--verify','VERIFY_ARGUMENT_REQUIRED');
 const {raw,logs,baseline}=readLocal();
 console.log('LOCAL_EVIDENCE=PASS');
 const dir=mkdtempSync(join(tmpdir(),'rr006-live-readonly-'));
 for(const [path,blob] of Object.entries(blobs)){
  const b64=execFileSync('gh',['api','--hostname','github.com','repos/Keikei-p/-/git/blobs/'+blob,'--jq','.content'],{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
  const b=Buffer.from(b64,'base64');
  const got=createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
  check(got===blob,'DEPENDENCY_BLOB_MISMATCH');
  const dest=join(dir,path);mkdirSync(join(dest,'..'),{recursive:true,mode:0o700});writeFileSync(dest,b,{flag:'wx',mode:0o600});
 }
 const {verifyRr006StageOneRecords}=await import(pathToFileURL(join(dir,'tools/production/verify-rr006-stage1-records.mjs')).href);
 console.log('AUDITED_DEPENDENCIES=PASS');
 const token=execFileSync('gcloud',['auth','print-access-token','--quiet'],{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']}).trim();
 check(token.length>30&&/^[A-Za-z0-9._~+\/-]+=*$/.test(token),'AUTH_UNAVAILABLE');
 function get(url){
  const u=new URL(url);check(u.protocol==='https:'&&permitted.has(u.hostname)&&!u.username&&!u.password&&!u.port&&!u.hash,'READ_DESTINATION_DENIED');
  const cfg=['header = '+JSON.stringify('Authorization: Bearer '+token),'header = '+JSON.stringify('x-goog-user-project: '+project)].join('\n')+'\n';
  const r=execFileSync('curl',['-q','--silent','--show-error','--proto','=https','--max-redirs','0','--connect-timeout','15','--max-time','60','--max-filesize','8388608','--request','GET','--write-out','\n%{http_code}','--config','-',url],{input:cfg,timeout:65000,maxBuffer:8388612,stdio:['pipe','pipe','pipe']});
  check(r.length>4&&r[r.length-4]===10,'READ_STATUS_INVALID');
  const status=r.subarray(-3).toString('ascii');check(/^\d{3}$/.test(status),'READ_STATUS_INVALID');check(status==='200','READ_FAILED_'+status);
  return r.subarray(0,-4);
 }
 function meta(){const m=JSON.parse(get(storage));check(m.bucket==='gcf-v2-sources-904932511564-asia-northeast1'&&m.name==='nico-release-control/rr006-20261210.json'&&String(m.generation)===pin.generation,'LIVE_JOURNAL_CHANGED');}
 meta();check(sha(get(storage+'?alt=media&generation='+pin.generation))===sha(raw),'LIVE_JOURNAL_BYTES_CHANGED');
 console.log('LIVE_JOURNAL=PASS');
 const result=await verifyRr006StageOneRecords({accessToken:token,baseline,logEvidence:logs,logPins,fetchImpl:async(url,opts)=>{check(opts?.method==='GET'&&opts.redirect==='error','NON_GET_DENIED');const bytes=get(url);return {status:200,redirected:false,json:async()=>JSON.parse(bytes)};}});
 meta();
 check(result.state==='EVIDENCE_MATCHED'&&result.releaseAuthorized===false,'VERIFIER_RESULT_INVALID');
 console.log(JSON.stringify({state:result.state,stage:1,liveStateSha256:result.liveStateSha256,independentApproval:false,releaseAuthorized:false,productionWrites:0,deploys:0}));
}
main().catch(e=>{const m=e?.message??'';console.error('STOP: '+(/^[A-Z0-9_ ]{1,100}$/.test(m)?m:'READ_OR_LOCAL_FAILURE'));process.exitCode=1;});
