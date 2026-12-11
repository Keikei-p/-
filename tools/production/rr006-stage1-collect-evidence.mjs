// RR006 Stage 1 evidence collection ONLY. No deployment, GCS writes, approval, or checkpoint.
// Logging entries:list is an official read-only POST. All Storage requests are GET.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,writeFileSync,chmodSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
const pins={
  "project": "sales-management-cc116",
  "bucket": "gcf-v2-sources-904932511564-asia-northeast1",
  "journalObject": "nico-release-control/rr006-20261210.json",
  "generation": "1796920703540824",
  "binding": "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c",
  "journalHash": "209b9fa64c2e10571f91a6c777829c0671122c656d7c6778dad5a594fcd52c2b",
  "configHash": "cabc54fc55cb83d2b7398f85dc01544d82d950011bf62b59adbf6ecaec7559c1",
  "build": "679bb2b3-141c-489d-be3e-ee2426d6c952",
  "source": "getPartnerPublishedTabs/function-source.zip",
  "sourceGeneration": "1796920703136014",
  "image": "sha256:b363ce3b344aad0d8681a6aea5a78a3f8ea8dde70524e1081c6b27d1ca99790a",
  "start": "2026-12-10T16:38:24.795667857Z",
  "end": "2026-12-10T16:39:02.724957Z"
};
function need(ok,reason){if(!ok)throw Error(reason)}
function nanos(t){const m=typeof t==="string"&&/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(t);need(m&&Number.isFinite(Date.parse(m[1]+"Z")),"INVALID_TIME");return BigInt(Date.parse(m[1]+"Z"))*1000000n+BigInt((m[2]??"").padEnd(9,"0"))}
function selectEntries(reply){
 need(Array.isArray(reply?.entries)&&reply.entries.length===2&&!reply.nextPageToken,"LOG_COUNT_OR_PAGINATION");
 const a=reply.entries.find(e=>typeof e?.insertId==="string"&&/^[-\w]+129$/.test(e.insertId));
 const b=reply.entries.find(e=>typeof e?.insertId==="string"&&/^[-\w]+157$/.test(e.insertId));
 need(a&&b&&a.insertId!==b.insertId,"LOG_ID_MISMATCH");
 for(const e of [a,b]){
  const labels=e.resource?.labels,line=e.textPayload??e.jsonPayload?.message;
  need(e.resource?.type==="build"&&labels?.project_id===pins.project&&labels?.build_id===pins.build&&e.logName?.startsWith("projects/"+pins.project+"/logs/"),"LOG_ORIGIN_MISMATCH");
  need(typeof line==="string"&&!/[\r\n\u0000]/.test(line)&&nanos(e.timestamp)>=nanos(pins.start)&&nanos(e.timestamp)<=nanos(pins.end),"LOG_LINE_OR_TIME_MISMATCH");
 }
 const source=a.textPayload??a.jsonPayload.message,image=b.textPayload??b.jsonPayload.message;
 need(source.includes(pins.bucket+"/"+pins.source)&&new RegExp("(?<!\\d)"+pins.sourceGeneration+"(?!\\d)").test(source)&&new RegExp(pins.image+"(?![a-fA-F0-9])").test(image),"LOG_CONTENT_MISMATCH");
 return [a,b];
}
function checkJournal(state,fp){
 const j=state?.journal,p=j?.pending;
 need(state?.schema==="nico-rr006-working-journal-v1"&&state.binding===pins.binding&&state.phase==="running"&&state.claim?.operation==="functions-apply"&&/^[0-9a-f-]{36}$/.test(state.claim?.id??"")&&j?.attemptBindingSha256===pins.binding&&fp(j)===pins.journalHash&&j.done?.length===0&&j.rules?.state==="RULES_VERIFIED"&&p?.name==="getPartnerPublishedTabs"&&p.index===0&&p.direction==="apply"&&p.configSha256===pins.configHash,"JOURNAL_CHANGED_OR_UNVERIFIED");
 return {claimId:state.claim.id,journalSha256:pins.journalHash};
}
const sha=b=>createHash('sha256').update(b).digest('hex');
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(!v||typeof v!=='object')return v;return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));}
const fingerprint=v=>sha(JSON.stringify(canonical(v)));
let phase='ARGUMENTS';
function step(name){phase=name;console.log('CHECK: '+name)}
function safeError(e){
 if(/^[A-Z][A-Z0-9_]{2,100}$/.test(e?.message??''))return e.message;
 if(Number.isInteger(e?.status)&&e.status>=0&&e.status<=255)return 'PROCESS_EXIT_'+e.status;
 const code=e?.code??e?.cause?.code;
 if(['ENOENT','EACCES','EPERM','ENOSPC','ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENETUNREACH','EAI_AGAIN','ENOBUFS','ERR_CHILD_PROCESS_STDIO_MAXBUFFER','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'].includes(code))return code;
 if(e?.name==='SyntaxError')return 'INVALID_JSON';
 if(e?.name==='TimeoutError')return 'TIMEOUT';
 return 'UNCLASSIFIED_FAILURE';
}
async function main(){
 need(process.argv.length===3&&process.argv[2]==='--collect','COLLECT_ARGUMENT_REQUIRED');
 step('AUTH');
 const token=execFileSync('gcloud',['auth','print-access-token','--quiet'],{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','ignore']}).trim();
 need(token.length>30&&/^[A-Za-z0-9._~+\/-]+=*$/.test(token),'AUTH_UNAVAILABLE');
 const metaUrl='https://storage.googleapis.com/storage/v1/b/'+pins.bucket+'/o/'+encodeURIComponent(pins.journalObject);
 const loggingUrl='https://logging.googleapis.com/v2/entries:list';
 const allowed=new Set([metaUrl,metaUrl+'?alt=media&generation='+pins.generation,loggingUrl]);
 async function read(url,body){
  need(allowed.has(url)&&((url===loggingUrl)===(body!==undefined)),'UNAPPROVED_REQUEST');
  // Use the existing Cloud Shell curl transport, without passing tokens in argv.
  // No redirects, retries, insecure TLS, or external destinations.
  const config=['header = '+JSON.stringify('Authorization: Bearer '+token),
    'header = '+JSON.stringify('x-goog-user-project: '+pins.project),
    ...(body===undefined?[]:['header = "Content-Type: application/json"','data-binary = '+JSON.stringify(JSON.stringify(body))])].join('\n')+'\n';
  const raw=execFileSync('curl',['-q','--silent','--show-error','--proto','=https','--max-redirs','0','--connect-timeout','15','--max-time','60','--max-filesize','1048576','--request',body===undefined?'GET':'POST','--write-out','\n%{http_code}','--config','-',url],{input:config,timeout:65000,maxBuffer:1048580,stdio:['pipe','pipe','pipe']});
  need(raw.length>4&&raw[raw.length-4]===10,'INVALID_HTTP_STATUS');
  const status=raw.subarray(-3).toString('ascii');
  need(/^\d{3}$/.test(status),'INVALID_HTTP_STATUS');
  need(status==='200','READ_FAILED_'+status);
  const bytes=raw.subarray(0,-4);need(bytes.length>0&&bytes.length<=1048576,'RESPONSE_SIZE');return bytes;
 }
 step('JOURNAL_METADATA');
 const meta=JSON.parse(await read(metaUrl));
 need(meta.bucket===pins.bucket&&meta.name===pins.journalObject&&String(meta.generation)===pins.generation,'JOURNAL_GENERATION_CHANGED');
 step('JOURNAL_CONTENT');
 const journalRaw=await read(metaUrl+'?alt=media&generation='+pins.generation);
 step('JOURNAL_VALIDATE');
 const journal=checkJournal(JSON.parse(journalRaw),fingerprint);
 const filter=['resource.type="build"','resource.labels.build_id="'+pins.build+'"','timestamp >= "'+pins.start+'"','timestamp <= "'+pins.end+'"','(insertId =~ "129$" OR insertId =~ "157$")'].join(' AND ');
 step('LOGGING_READ');
 const responseRaw=await read(loggingUrl,{resourceNames:['projects/'+pins.project],filter,pageSize:100});
 step('LOGGING_VALIDATE');
 const entries=selectEntries(JSON.parse(responseRaw));
 step('JOURNAL_RECHECK');
 const end=JSON.parse(await read(metaUrl));need(end.bucket===pins.bucket&&end.name===pins.journalObject&&String(end.generation)===pins.generation,'JOURNAL_CHANGED_DURING_READ');
 const logEvidence=Buffer.from(JSON.stringify(entries));
 const line=e=>e.textPayload??e.jsonPayload.message;
 const report={schema:'rr006-stage1-collection-v1',capturedAt:new Date().toISOString(),binding:pins.binding,generation:pins.generation,...journal,loggingResponseSha256:sha(responseRaw),journalRawSha256:sha(journalRaw),logPins:{sha256:sha(logEvidence),sourceId:entries[0].insertId,imageId:entries[1].insertId,sourceLineSha256:sha(line(entries[0])),imageLineSha256:sha(line(entries[1]))},releaseAuthorized:false,productionWrites:0,deploys:0};
 step('LOCAL_SAVE');
 const dir=mkdtempSync(join(homedir(),'.rr006-stage1-evidence-'));chmodSync(dir,0o700);
 for(const [name,bytes] of [['logging-response.json',responseRaw],['supplemental-logs.json',logEvidence],['journal.json',journalRaw],['collection.json',Buffer.from(JSON.stringify(report,null,2))]])writeFileSync(join(dir,name),bytes,{flag:'wx',mode:0o600});
 console.log(JSON.stringify({...report,localPrivateDirectory:dir}));
}
main().catch(e=>{console.error('STOP: '+phase+' '+safeError(e));process.exitCode=1;});
