// Read-only metadata inventory. Never fetch backup payloads or write Firestore.
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import path from "node:path";
const PROJECT="sales-management-cc116";
const DATABASE="projects/"+PROJECT+"/databases/(default)";
const ENDPOINT="https://firestore.googleapis.com/v1/projects/"+PROJECT+"/locations/-/backups";
const IAM_AUDIT_POLICY="https://cloudresourcemanager.googleapis.com/v1/projects/"+PROJECT+":getIamPolicy?fields=auditConfigs";
const TTL_FIELDS="https://firestore.googleapis.com/v1/"+DATABASE+"/collectionGroups/-/fields?"+
 new URLSearchParams({filter:"ttlConfig:*",pageSize:"100",fields:"fields(ttlConfig(state)),nextPageToken"});
const AUDIT_LOGS="https://logging.googleapis.com/v2/entries:list?fields=entries(protoPayload(methodName)),nextPageToken";
const WRITE_METHODS=["BatchWrite","Commit","CreateDocument","DeleteDocument","UpdateDocument","Write"];

/** A bounded, read-only source check. No identities or document contents are printed. */
export async function inspectWriteAuditSource({request=fetch,getToken,now=Date.now}){
 const token=await getToken();
 if(typeof token!=="string"||!token.trim()||/\s/.test(token))throw Error("STOP_NO_WRITE_AUDIT_IDENTITY");
 const observedAt=new Date(now()).toISOString();
 const since=new Date(Date.parse(observedAt)-3600000).toISOString();
 async function read(url,method,operation,body){
  const response=await request(url,{method,redirect:"error",signal:AbortSignal.timeout(30000),headers:{
   Authorization:"Bearer "+token,"x-goog-user-project":PROJECT,...(body?{"Content-Type":"application/json"}:{})
  },...(body?{body:JSON.stringify(body)}:{})});
  if(!response.ok){
   // Only classify known provider error reasons; never print response bodies.
   const error=await response.json().catch(()=>({}));
   const reasons=Array.isArray(error?.error?.details)?error.error.details.map(d=>d?.reason):[];
   const message=typeof error?.error?.message==="string"?error.error.message:"";
   const known=["USER_PROJECT_DENIED","SERVICE_DISABLED","SERVICE_NOT_ENABLED","QUOTA_EXCEEDED","RATE_LIMIT_EXCEEDED","ACCESS_TOKEN_SCOPE_INSUFFICIENT","CONSUMER_INVALID","BILLING_DISABLED"];
   const reason=known.find(x=>reasons.includes(x))||
    (/quota project|user project|user credentials/i.test(message)?"QUOTA_PROJECT":
    /field selection|field mask|invalid field/i.test(message)?"FIELD_MASK":
    /filter|syntax|parse/i.test(message)?"FILTER":"UNCLASSIFIED");
   throw Error("STOP_WRITE_AUDIT_"+operation+"_HTTP_"+response.status+"_"+reason);
  }
  const result=await response.json();
  if(!result||typeof result!=="object"||Array.isArray(result))throw Error("STOP_WRITE_AUDIT_MALFORMED_RESPONSE");
  return result;
 }
 const allowedMethods=["v1","v1beta1"].flatMap(version=>WRITE_METHODS.map(method=>
  "google.firestore."+version+".Firestore."+method));
 const auditFilter=[
  'logName="projects/'+PROJECT+'/logs/cloudaudit.googleapis.com%2Fdata_access"',
  'protoPayload.serviceName="firestore.googleapis.com"',
  'timestamp>="'+since+'"',
  'timestamp<="'+observedAt+'"',
  '(NOT protoPayload.status.code:* OR protoPayload.status.code=0)',
  '('+allowedMethods.map(method=>'protoPayload.methodName="'+method+'"').join(" OR ")+')'
 ].join(" AND ");
 const sample = (predicate,operation) => read(AUDIT_LOGS,"POST",operation,{
  resourceNames:["projects/"+PROJECT],filter:auditFilter+" AND ("+predicate+")",
  orderBy:"timestamp desc",pageSize:30
 });
 // Sequential, bounded requests. On any failure stop without more API calls.
 const policy=await read(IAM_AUDIT_POLICY,"POST","PROJECT_POLICY",{});
 const ttl=await read(TTL_FIELDS,"GET","TTL_FIELDS");
 const firebase=await sample("protoPayload.authenticationInfo.thirdPartyPrincipal:*","THIRD_PARTY_SAMPLE");
 const server=await sample('NOT protoPayload.authenticationInfo.thirdPartyPrincipal:* AND protoPayload.authenticationInfo.principalEmail=~"[.]gserviceaccount[.]com$"',"SERVICE_ACCOUNT_SAMPLE");
 const configs=policy.auditConfigs??[],ttlFields=ttl.fields??[];
 if(!Array.isArray(configs)||!Array.isArray(ttlFields))throw Error("STOP_WRITE_AUDIT_MALFORMED_RESPONSE");
 const projectWriteConfigs=configs.filter(config=>["allServices","firestore.googleapis.com"].includes(config?.service))
  .flatMap(config=>{
   if(!Array.isArray(config.auditLogConfigs))throw Error("STOP_WRITE_AUDIT_MALFORMED_RESPONSE");
   return config.auditLogConfigs.filter(log=>log?.logType==="DATA_WRITE");
  });
 const exemptions=projectWriteConfigs.map(log=>log.exemptedMembers??[]);
 if(exemptions.some(exemption=>!Array.isArray(exemption)))throw Error("STOP_WRITE_AUDIT_MALFORMED_RESPONSE");
 function summarize(page){
  const entries=page.entries??[];
  if(!Array.isArray(entries))throw Error("STOP_WRITE_AUDIT_MALFORMED_RESPONSE");
  const methodNames=entries.map(entry=>entry?.protoPayload?.methodName);
  if(methodNames.some(method=>!allowedMethods.includes(method)))throw Error("STOP_WRITE_AUDIT_UNEXPECTED_METHOD");
  return {matchesInFirstPage:entries.length,methods:[...new Set(methodNames)].sort(),hasMorePages:Boolean(page.nextPageToken)};
 }
 return {observedAt,lookbackMinutes:60,projectDataWriteConfigured:projectWriteConfigs.length>0,
  projectDataWriteHasExemptions:exemptions.some(exemption=>exemption.length>0),inheritedPolicyVerified:false,
  ttlFieldsInFirstPage:ttlFields.length,ttlHasMorePages:Boolean(ttl.nextPageToken),
  logSampleScope:"project",thirdPartyIdentitySample:summarize(firebase),serviceAccountSample:summarize(server),
  actorAndBusinessAuthorizationVerified:false,completeCommitCoverageVerified:false,
  readyForRelease:false};
}

export function summarizeBackups(body){
 if(!body||typeof body!=="object"||!Array.isArray(body.backups||[]))
  throw Error("STOP_BACKUP_RESPONSE_MALFORMED");
 if(!Array.isArray(body.unreachable||[]))
  throw Error("STOP_BACKUP_UNREACHABLE_RESPONSE");
 const all=(body.backups||[]).filter(b=>b?.database===DATABASE);
 const ready=all.filter(b=>b.state==="READY"&&
  typeof b.snapshotTime==="string"&&!Number.isNaN(Date.parse(b.snapshotTime)));
 if((body.unreachable||[]).length>0)
  throw Error("STOP_BACKUP_LOCATIONS_UNREACHABLE");
 if(body.nextPageToken)throw Error("STOP_BACKUP_INVENTORY_INCOMPLETE");
 const now=Date.now(),hour=3600000;
 const isSafeInt=x=>typeof x==="string"&&/^\d+$/.test(x)&&
  Number.isSafeInteger(Number(x))&&Number(x)>0;
 const hasStats=b=>b.stats!==undefined&&b.stats!==null;
 const validStats=b=>hasStats(b)&&isSafeInt(b.stats.documentCount)&&
  isSafeInt(b.stats.sizeBytes);
 const recent=ready.filter(b=>{
  const snapshot=Date.parse(b.snapshotTime),expiry=Date.parse(b.expireTime);
  return Number.isFinite(snapshot)&&Number.isFinite(expiry)&&
   snapshot<=now&&now-snapshot<=48*hour&&expiry>now+24*hour;
 });
 const underBudget=b=>validStats(b)&&Number(b.stats.documentCount)<=10000&&
  Number(b.stats.sizeBytes)<=32*1024*1024;
 return Object.freeze({managedBackupsFound:all.length,readyBackups:ready.length,
  latestReadySnapshot:ready.map(b=>b.snapshotTime).sort().at(-1)||null,
  readyMissingStats:ready.filter(b=>!hasStats(b)).length,
  readyMalformedStats:ready.filter(b=>hasStats(b)&&!validStats(b)).length,
  readyWithValidStats:ready.filter(validStats).length,
  recentReadyWithin48hAndExpiryBuffer:recent.length,
  recentReadyWithValidStats:recent.filter(validStats).length,
  recentReadyWithinAuditBudget:recent.filter(underBudget).length,
  // The metadata summary does not check source UID, IAM or restore payload.
  actualRestoreVerified:false,allFirestoreDocumentsAudited:false});
}
export async function inspect({request=fetch,getToken}={}){
 if(!getToken){
  const require=createRequire(new URL("../../functions/package.json",import.meta.url));
  const {applicationDefault}=require("firebase-admin/app");
  getToken=async()=>(await applicationDefault().getAccessToken()).access_token;
 }
 const token=await getToken();
 if(!token||typeof token!=="string")throw Error("STOP_NO_BACKUP_AUDIT_IDENTITY");
 const r=await request(ENDPOINT,{
  method:"GET",redirect:"error",headers:{Authorization:"Bearer "+token}
 });
 if(!r.ok)throw Error("STOP_BACKUP_LIST_HTTP_"+r.status);
 const body=await r.json();
 // Fail closed on incomplete or partially unreachable backup inventories.
 summarizeBackups(body);
 const now=Date.now(),hour=3600000;
 const validName=name=>typeof name==="string"&&
  /^projects\/sales-management-cc116\/locations\/[a-z0-9-]+\/backups\/[A-Za-z0-9_-]+$/.test(name);
 const candidates=body.backups.filter(b=>b.database===DATABASE&&b.state==="READY"&&
  (b.stats===undefined||b.stats===null)&&validName(b.name)&&
  typeof b.databaseUid==="string"&&b.databaseUid.length>0&&
  Number.isFinite(Date.parse(b.snapshotTime))&&
  Date.parse(b.snapshotTime)<=now&&now-Date.parse(b.snapshotTime)<=48*hour&&
  Date.parse(b.expireTime)>now+24*hour)
  .sort((a,b)=>Date.parse(b.snapshotTime)-Date.parse(a.snapshotTime)).slice(0,2);
 let recovered=0,denied=0;
 for(const candidate of candidates){
  // Metadata GET only; never access document content or restoration endpoints.
  const detailResponse=await request("https://firestore.googleapis.com/v1/"+candidate.name,{
   method:"GET",redirect:"error",headers:{Authorization:"Bearer "+token}
  });
  if(!detailResponse.ok){denied++;continue;}
  const detail=await detailResponse.json();
  if(detail?.name!==candidate.name||detail?.database!==candidate.database||
    detail?.databaseUid!==candidate.databaseUid||
    detail?.state!=="READY"||detail?.snapshotTime!==candidate.snapshotTime||
    detail?.expireTime!==candidate.expireTime)
   throw Error("STOP_BACKUP_DETAIL_MISMATCH");
  if(detail.stats!==undefined&&detail.stats!==null){
   candidate.stats=detail.stats;recovered++;
  }
 }
 return Object.freeze({...summarizeBackups(body),
  detailGetsAttempted:candidates.length,detailStatsRecovered:recovered,
  detailGetsDenied:denied});
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const summary=await inspect();
  console.log("NICO_FIRESTORE_MANAGED_BACKUP_READ_ONLY "+JSON.stringify(summary));
  if(summary.readyBackups===0){
   console.error("STOP_NO_READY_MANAGED_BACKUP; other backup formats not checked");
   process.exitCode=2;
  }
 }catch(e){
  const code=e?.message||"";
  console.error(/^STOP_[A-Z0-9_]+$/.test(code)?code:"STOP_BACKUP_AUDIT_UNVERIFIED");
  process.exitCode=2;
 }
}
