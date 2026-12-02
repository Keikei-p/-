/** G1 source-only request construction and ordered execution core.
 * Not a standalone production operator: the independent approval verifier,
 * verified source archive reader and authenticated transport must be supplied
 * by the existing manual release gate. No CLI entry point or credentials.
 */
import {createHash} from 'node:crypto';
import {PROJECT,REGION,PREFIX,TARGETS,verifyProgress} from './g1-owner-four-metadata-guard.mjs';
import {CANDIDATE,createG1ReadTransport} from './g1-owner-four-review.mjs';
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
  if(await verifyArchive(fixed,plan.archiveSha256)!==true)stop('ARCHIVE_UNVERIFIED');
  if(await authorize(plan,name)!==true)stop("EXTERNAL_APPROVAL");
  if(now()>=plan.expiresAt)stop("APPROVAL_EXPIRED");
  // No retry of an ambiguous write. An exception stops all following writes.
  await transport.patchSource(name,fixed);
  completed.push(name);
  checkProgress(baseline,await transport.getInventory(),expected,[...completed]);
 }
 return {updated:completed,metadataVerified:true,realAccountE2EVerified:false,releaseComplete:false};
}
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v}
const hash=v=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex');
export function sourcePlanHash(plan){const {planHash,...fields}=plan;return hash(fields)}
export async function executeG1SourcePlan(options){
 const {plan,baseline,review}=options??{};
 if(!plan||!review||review.candidate!==CANDIDATE||review.metadataAndPackageVerified!==true||review.safeToApply!==false||!Array.isArray(baseline?.functions)||!(/^[0-9a-f]{64}$/.test(plan.archiveSha256??''))||!(/^[0-9a-f]{64}$/.test(review.planHash??''))||plan.reviewHash!==review.planHash||plan.planHash!==sourcePlanHash(plan))stop('REVIEW_BINDING');
 const actualBaseline=hash([...baseline.functions].sort((a,b)=>a.name.localeCompare(b.name)));
 if(plan.baselineHash!==actualBaseline||review.baselineHash!==actualBaseline)stop('BASELINE_BINDING');
 return runApprovedSequence({...options,checkProgress:verifyProgress});
}

/** Actual API transport. Requires the existing authorized operator's token
 * provider. Never sends tokens to arbitrary URLs or retries a PATCH.
 * Staging/upload is deliberately external to this source-only transport.
 */
export function createG1SourceTransport({
 tokenProvider,fetchImpl=globalThis.fetch,
 sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms)),
 timeout=()=>AbortSignal.timeout(30000),pollLimit=300
}={}){
 if(typeof tokenProvider!=='function'||typeof fetchImpl!=='function'||
    !Number.isInteger(pollLimit)||pollLimit<1||pollLimit>300)stop('TRANSPORT_REQUIRED');
 async function request(url,method='GET',body){
  const parsed=new URL(url);
  if(parsed.protocol!=='https:'||parsed.username||parsed.password||parsed.port||
    !['cloudfunctions.googleapis.com','storage.googleapis.com'].includes(parsed.hostname))stop('ENDPOINT');
  const token=await tokenProvider();
  if(typeof token!=='string'||!token||/[\r\n]/.test(token))stop('AUTH');
  const headers={Authorization:'Bearer '+token,'x-goog-user-project':PROJECT};
  if(body!==undefined)headers['Content-Type']='application/json';
  const res=await fetchImpl(url,{method,redirect:'error',cache:'no-store',headers,
    body:body===undefined?undefined:JSON.stringify(body),signal:timeout()});
  if(res.status!==200)stop('HTTP_'+res.status);
  return res;
 }
 async function json(url,method,body){
  const r=await request(url,method,body);
  const text=await r.text();
  if(text.length>4000000)stop('RESPONSE_SIZE');
  try{return JSON.parse(text)}catch{stop('RESPONSE_JSON')}
 }
 const reader=createG1ReadTransport({tokenProvider,fetchImpl,timeout});
 return Object.freeze({
  getInventory:reader.getInventory,
  getFunction:reader.getFunction,
  async verifyArchive(source,expectedHash){
   const s=sourceRef(source);
   if(!/^[0-9a-f]{64}$/.test(expectedHash??''))stop('ARCHIVE_DIGEST');
   const url='https://storage.googleapis.com/storage/v1/b/'+encodeURIComponent(s.bucket)+'/o/'+encodeURIComponent(s.object)+'?alt=media&generation='+s.generation;
   const res=await request(url);
   if(res.headers.get('x-goog-generation')&&res.headers.get('x-goog-generation')!==s.generation)stop('ARCHIVE_GENERATION');
   const reader=res.body?.getReader();
   if(!reader)stop('ARCHIVE_BODY');
   const h=createHash('sha256');let size=0;
   try{
    for(;;){const {done,value}=await reader.read();if(done)break;
     size+=value.byteLength;if(size>64000000)stop('ARCHIVE_SIZE');h.update(value)}
   }finally{await reader.cancel()}
   if(size<22||h.digest('hex')!==expectedHash)stop('ARCHIVE_BYTES');
   return true;
  },
  async patchSource(name,source){
   const req=buildSourcePatch(name,source);
   // An ambiguous network error is intentionally propagated without retry.
   const first=await json(req.url,req.method,req.body);
   const path=operationPath(first.name);
   let op=first;
   for(let n=0;n<=pollLimit;n++){
    if(op.name!==first.name)stop('OPERATION_IDENTITY');
    if(op.error)stop('OPERATION_FAILED');
    if(op.done===true){
     if(op.response?.name!==PREFIX+name)stop('OPERATION_RESPONSE');
     return {name,done:true};
    }
    if(n===pollLimit)stop('OPERATION_TIMEOUT');
    await sleep(2000);
    op=await json(path);
   }
  }
 });
}
