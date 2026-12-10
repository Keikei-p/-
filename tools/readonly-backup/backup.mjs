#!/usr/bin/env node
/**
 * Manual, local-only Firestore REST inventory. NEVER schedules, deploys,
 * writes Firestore data, uploads archives, or makes public backups.
 * Uses only GET documents:list and POST documents:listCollectionIds.
 * The latter is a read-only Firestore method despite HTTP POST.
 */
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createHash,createCipheriv,createDecipheriv,randomBytes,scryptSync} from "node:crypto";

export const PROJECT="sales-management-cc116";
const ROOT="projects/"+PROJECT+"/databases/(default)/documents";
const MAGIC=Buffer.from("SALEBKP1");
const REPO_ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");

export function canonical(value){
  if(value===null || typeof value==="string" || typeof value==="boolean")return JSON.stringify(value);
  if(typeof value==="number" && Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
  if(value && typeof value==="object"){
    return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+canonical(value[key])).join(",")+"}";
  }
  throw Error("Invalid snapshot JSON");
}
const hash=(x)=>createHash("sha256").update(x).digest("hex");

function safeApiPath(resource){
  if(!resource.startsWith(ROOT))throw Error("Unexpected Firestore resource");
  return resource.split("/").map(encodeURIComponent).join("/");
}
// Optional point-in-time read only: use one exact millisecond UTC timestamp
// across every page and descendant. Restrict to the normal one-hour window;
// no PITR configuration change or fallback to a current-time read.
function validReadTime(value){
  return typeof value==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)&&
    Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
}
function recentReadTime(value){
  return validReadTime(value)&&Date.now()-Date.parse(value)>=0&&Date.now()-Date.parse(value)<3600000;
}
export function validateSafeCall(method,uri,body){
  const u=new URL(uri);
  if(u.origin!=="https://firestore.googleapis.com" ||
    !u.pathname.startsWith("/v1/projects/"+PROJECT+"/databases/(default)/documents") ||
    u.username || u.password || u.hash)return false;
  if(method==="GET"){
    if(u.pathname.includes(":") || body!==undefined)return false;
    if([...u.searchParams.keys()].some(k=>!["pageSize","pageToken","showMissing","readTime"].includes(k)))return false;
    if(u.searchParams.has("readTime")&&(u.searchParams.getAll("readTime").length!==1||!recentReadTime(u.searchParams.get("readTime"))))return false;
    return true;
  }
  if(method==="POST" && u.pathname.endsWith(":listCollectionIds") &&
    u.search==="" && body && typeof body==="object" && !Array.isArray(body) &&
    Object.keys(body).every(k=>["pageSize","pageToken","readTime"].includes(k))&&
    (!Object.hasOwn(body,"readTime")||recentReadTime(body.readTime)))return true;
  return false;
}
function assertSafe(method,uri,body){
  if(!validateSafeCall(method,uri,body))throw Error("Blocked non-read-only Firestore request");
}
function pageTokenSeen(seen,token){
  if(!token)return;
  if(seen.has(token))throw Error("Duplicate API page token");
  seen.add(token);
}
/**
 * Walks all collection IDs and documents, including descendants of a missing
 * parent document (showMissing=true). No credentials or network in this helper.
 * GET/POST response format is the official Firestore REST v1 JSON wire format.
 */
export async function collect(getJson,{maxDocuments=10000,readTime}={}){
  if(readTime!==undefined&&!recentReadTime(readTime))throw Error("Invalid or expired readTime");
  if(!Number.isSafeInteger(maxDocuments) || maxDocuments<1 || maxDocuments>50000)
    throw Error("Invalid maximum documents");
  const documents=[];
  const seenPaths=new Set();
  let references=0,requests=0;
  async function request(method,url,body){
    assertSafe(method,url,body);
    requests++;
    if(requests>maxDocuments*8+400)throw Error("Too many API requests. Backup incomplete");
    return getJson(method,url,body);
  }
  async function collectionIds(parent){
    const ids=new Set(),seen=new Set();
    let pageToken="";
    do{
      const url="https://firestore.googleapis.com/v1/"+safeApiPath(parent)+":listCollectionIds";
      const payload={pageSize:100,...(readTime===undefined?{}:{readTime})};
      if(pageToken)payload.pageToken=pageToken;
      const page=await request("POST",url,payload);
      if(!page || !Array.isArray(page.collectionIds??[]))throw Error("Invalid collection listing");
      for(const id of page.collectionIds??[]){
        if(typeof id!=="string" || !id || id.includes("/"))throw Error("Invalid collection ID");
        ids.add(id);
      }
      pageToken=page.nextPageToken||"";
      pageTokenSeen(seen,pageToken);
    }while(pageToken);
    return [...ids].sort();
  }
  async function walk(parent){
    for(const id of await collectionIds(parent)){
      const prefix=parent+"/"+id+"/";
      const seen=new Set();
      let pageToken="";
      do{
        const url=new URL("https://firestore.googleapis.com/v1/"+safeApiPath(parent)+"/"+encodeURIComponent(id));
        url.searchParams.set("pageSize","100");
        url.searchParams.set("showMissing","true");
        if(readTime!==undefined)url.searchParams.set("readTime",readTime);
        if(pageToken)url.searchParams.set("pageToken",pageToken);
        const page=await request("GET",url.toString());
        if(!page || !Array.isArray(page.documents??[]))throw Error("Invalid document listing");
        for(const doc of page.documents??[]){
          if(typeof doc.name!=="string" || !doc.name.startsWith(prefix) ||
            doc.name.slice(prefix.length).includes("/") || doc.name===prefix)
            throw Error("Invalid document path in Firestore response");
          references++;
          if(references>maxDocuments*3+500)throw Error("Too many document references. Backup incomplete");
          if(seenPaths.has(doc.name))throw Error("Repeated Firestore path");
          seenPaths.add(doc.name);
          const exists=doc.createTime!==undefined || doc.updateTime!==undefined || doc.fields!==undefined;
          if(exists){
            if(!doc.createTime || !doc.updateTime || typeof(doc.fields??{})!=="object")
              throw Error("Invalid Firestore document fields or times");
            if(documents.length>=maxDocuments)throw Error("Document read budget exceeded. Backup incomplete");
            // Keep original Firestore REST wire values (integers as strings,
            // timestamps, bytes, GeoPoints and references are preserved).
            documents.push({
              path:doc.name.slice(ROOT.length+1),
              value:{
                fields:doc.fields??{},
                createTime:doc.createTime,
                updateTime:doc.updateTime
              }
            });
          }
          // Traverse even a missing parent, whose children may still exist.
          await walk(doc.name);
        }
        pageToken=page.nextPageToken||"";
        pageTokenSeen(seen,pageToken);
      }while(pageToken);
    }
  }
  await walk(ROOT);
  if(documents.length===0)throw Error("No documents found; refusing an empty backup");
  documents.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {projectId:PROJECT,format:"firestore-rest-typed-v1",documents,
    ...(readTime===undefined?{}:{readTime})};
}
export function fingerprint(snapshot){
  if(!snapshot || snapshot.projectId!==PROJECT ||
    snapshot.format!=="firestore-rest-typed-v1" || !Array.isArray(snapshot.documents))
    throw Error("Unknown archive project or format");
  const paths=new Set();
  for(const doc of snapshot.documents){
    if(typeof doc.path!=="string" || paths.has(doc.path) ||
      !doc.value || typeof doc.value!=="object")throw Error("Invalid or duplicate document");
    paths.add(doc.path);
  }
  return hash(canonical(snapshot.documents.slice().sort((a,b)=>a.path.localeCompare(b.path))));
}
// Match only evidence supported by the existing daily-record transaction
// in index.html. This is not actor authorization: the current client Rules
// do not require an atomic audit match. Missing/ambiguous evidence stays open.
const correctionFields=["memberNameSnapshot","teamId","teamNameSnapshot","workLocation",
  "results","totalCount","totalRevenue","reportStatus"];
const recordMutable=new Set([...correctionFields,"reportedAt","updatedByUid","updatedAt"]);
const recordCreateFields=new Set([...recordMutable,"companyId","uid","date","createdByUid","createdAt"]);
const correctionKeys=["companyId","recordId","recordUid","recordDate","changedByUid","changedByName","before","after","createdAt"].sort();
const textValue=(fields,key)=>typeof fields?.[key]?.stringValue==="string"?fields[key].stringValue:null;
const timeValue=(fields,key)=>typeof fields?.[key]?.timestampValue==="string"?fields[key].timestampValue:null;
const exactKeys=(obj,keys)=>obj&&typeof obj==="object"&&!Array.isArray(obj)&&canonical(Object.keys(obj).sort())===canonical([...keys].sort());
const validTime=(value)=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)&&Number.isFinite(Date.parse(value));
const inWindow=(time,before,after)=>validTime(time)&&Date.parse(time)>Date.parse(before.readTime)&&Date.parse(time)<=Date.parse(after.readTime);
const sameValue=(a,b)=>a!==undefined&&b!==undefined&&canonical(a)===canonical(b);
const fieldMap=(row)=>row?.value?.fields;
function recordIdentity(fields){
  const cid=textValue(fields,"companyId"),uid=textValue(fields,"uid"),date=textValue(fields,"date");
  return cid&&uid&&date&&/^\d{4}-\d{2}-\d{2}$/.test(date)?JSON.stringify([cid,uid,date]):null;
}
function correctionProjection(fields){
  if(!fields||!correctionFields.every(key=>Object.hasOwn(fields,key)))return null;
  return Object.fromEntries(correctionFields.map(key=>[key,fields[key]]));
}
function sameCommit(row,stamp,before,after){
  return inWindow(stamp,before,after)&&row?.value?.updateTime===stamp;
}
function candidateRecordCreate(row,identityCounts,before,after){
  const f=fieldMap(row),identity=recordIdentity(f);
  if(!identity||identityCounts.get(identity)!==1||!exactKeys(f,recordCreateFields))return false;
  const [cid,uid,date]=JSON.parse(identity);
  const stamp=timeValue(f,"createdAt"),actor=textValue(f,"createdByUid");
  return row.path==="records/"+cid+"_"+uid+"_"+date&&!!actor&&
    actor===textValue(f,"updatedByUid")&&stamp===row.value.createTime&&
    stamp===timeValue(f,"updatedAt")&&stamp===timeValue(f,"reportedAt")&&sameCommit(row,stamp,before,after);
}
function correctionMatches(old,row,audit,before,after){
  const a=fieldMap(old),b=fieldMap(row),c=fieldMap(audit);
  if(!a||!b||!exactKeys(c,correctionKeys)||!recordIdentity(a)||recordIdentity(a)!==recordIdentity(b)||
    !old.value.createTime||old.value.createTime!==row.value.createTime)return false;
  // All fields outside the existing writer's update scope must remain exact.
  for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
    if(!recordMutable.has(key)&&(!Object.hasOwn(a,key)||!Object.hasOwn(b,key)||!sameValue(a[key],b[key])))return false;
  }
  const actor=textValue(b,"updatedByUid"),stamp=timeValue(b,"updatedAt");
  if(!actor||!sameCommit(row,stamp,before,after)||stamp!==timeValue(b,"reportedAt")||
    stamp!==timeValue(c,"createdAt")||audit.value.createTime!==stamp||!sameCommit(audit,stamp,before,after)||
    textValue(c,"recordId")!==row.path.slice("records/".length)||
    textValue(c,"companyId")!==textValue(b,"companyId")||textValue(c,"recordUid")!==textValue(b,"uid")||
    textValue(c,"recordDate")!==textValue(b,"date")||textValue(c,"changedByUid")!==actor)return false;
  const prev=correctionProjection(a),next=correctionProjection(b);
  return !!prev&&!!next&&sameValue(c.before?.mapValue?.fields,prev)&&sameValue(c.after?.mapValue?.fields,next);
}
function classifyBusinessDelta(before,after){
  const old=new Map(before.documents.map(row=>[row.path,row]));
  const next=new Map(after.documents.map(row=>[row.path,row]));
  const identities=new Map();
  for(const row of after.documents){
    if(!/^records\/[^/]+$/.test(row.path))continue;
    const key=recordIdentity(fieldMap(row));if(key)identities.set(key,(identities.get(key)??0)+1);
  }
  const addedAudits=after.documents.filter(row=>/^recordCorrections\/[^/]+$/.test(row.path)&&!old.has(row.path));
  const auditsByRecord=new Map();
  for(const row of addedAudits){
    const key=textValue(fieldMap(row),"recordId");
    if(key){const list=auditsByRecord.get(key)??[];list.push(row);auditsByRecord.set(key,list);}
  }
  const matched=new Set();
  let newRecordShapeMatches=0,correctionEvidenceMatches=0,unexplainedChanges=0,removedDocuments=0;
  for(const row of after.documents){
    const prev=old.get(row.path);
    if(prev&&canonical(prev.value)===canonical(row.value))continue;
    if(/^records\/[^/]+$/.test(row.path)){
      if(!prev&&candidateRecordCreate(row,identities,before,after)){newRecordShapeMatches++;continue;}
      if(prev&&identities.get(recordIdentity(fieldMap(row)))===1){
        const audits=auditsByRecord.get(row.path.slice("records/".length))??[];
        if(audits.length===1&&correctionMatches(prev,row,audits[0],before,after)){
          correctionEvidenceMatches++;matched.add(audits[0].path);continue;
        }
      }
    }
    // Count audit documents after matching all records; record order is irrelevant.
    if(!(!prev&&/^recordCorrections\/[^/]+$/.test(row.path)))unexplainedChanges++;
  }
  for(const row of addedAudits)if(!matched.has(row.path))unexplainedChanges++;
  for(const row of before.documents)if(!next.has(row.path))removedDocuments++;
  return {newRecordShapeMatches,correctionEvidenceMatches,matchedNewAuditDocuments:matched.size,
    unexplainedChanges,removedDocuments,actorAuthorizationVerified:false,
    scope:"self-company-record-shape-and-single-correction-evidence-only"};
}
// Independent, conservative reconciliation of the three documents written by
// the fixed workspace service. Legacy quick reports and unknown audit schemas
// are never inferred or combined with the staff-entry ledger.
const partnerCategories=["NURO","SBMNP","YMMNP","YM純新規","SB光・AIR","ウォーター","つばさ・HTB","太陽光・蓄電池AP","U-NEXT"];
const partnerIdPattern=/^[A-Za-z0-9_-]{1,128}$/;
const partnerEntryPath=/^companies\/([^/]+)\/partnerWorkEntries\/([^/]+)$/;
const partnerAuditPath=/^companies\/([^/]+)\/partnerWorkAudits\/([^/]+)$/;
const partnerSummaryPath=/^companies\/([^/]+)\/partnerWorkCountDays\/([^/]+)\/reports\/([^/]+)$/;
const numberValue=v=>{
  const n=v?.integerValue!==undefined&&/^\d+$/.test(v.integerValue)?Number(v.integerValue):v?.doubleValue;
  return Number.isSafeInteger(n)&&n>=0?n:null;
};
function countMap(field,limit,required){
  const map=field?.mapValue?.fields??(field?.mapValue?{}:null);
  if(!map||typeof map!=="object"||Array.isArray(map)||Object.keys(map).length>1000||
    required&&!exactKeys(map,required))return null;
  const result=new Map();
  for(const [key,value] of Object.entries(map)){
    const n=numberValue(value);
    if(n===null||n>limit||["__proto__","prototype","constructor"].includes(key))return null;
    result.set(key,n);
  }
  return result;
}
const mapTotal=map=>[...map.values()].reduce((sum,n)=>sum+n,0);
const equalCounts=(a,b)=>!!a&&!!b&&[...new Set([...a.keys(),...b.keys()])].every(k=>(a.get(k)??0)===(b.get(k)??0));
function partnerLedgers(f,aggregate=false){
  if(!f)return null;
  const legacy=countMap(f.counts,aggregate?2000000:9999,partnerCategories);
  const individualPresent=Object.hasOwn(f,"ownerProductCounts")||Object.hasOwn(f,"ownerProductTotalCount");
  const individual=individualPresent?countMap(f.ownerProductCounts,aggregate?Number.MAX_SAFE_INTEGER:9999):new Map();
  if(!legacy||!individual||mapTotal(legacy)!==numberValue(f.totalCount)||
    individualPresent&&mapTotal(individual)!==numberValue(f.ownerProductTotalCount)||
    [...individual.keys()].some(id=>!(/^[A-Za-z0-9_:-]{1,200}$/.test(id))||
      id.startsWith("legacyPartnerSku:")||id.startsWith("partnerPrivate:")))return null;
  // The private ledger is deliberately separate from the shared daily total.
  const privatePresent=Object.hasOwn(f,"privateCounts")||Object.hasOwn(f,"privateTotalCount");
  const privateCounts=privatePresent?countMap(f.privateCounts,9999):new Map();
  if(!privateCounts||privatePresent&&mapTotal(privateCounts)!==numberValue(f.privateTotalCount))return null;
  const splitPresent=Object.hasOwn(f,"sbBreakdown");
  const split=splitPresent?countMap(f.sbBreakdown,aggregate?2000000:9999,["SB光","SB AIR","旧未分類"]):
    new Map([["SB光",0],["SB AIR",0],["旧未分類",legacy.get("SB光・AIR")]]);
  if(!split||mapTotal(split)!==legacy.get("SB光・AIR"))return null;
  return {legacy,individual,privateCounts,split};
}
function partnerIdentity(row){
  const f=fieldMap(row),p=partnerEntryPath.exec(row.path);
  const cid=textValue(f,"companyId"),hub=textValue(f,"hubCompanyId"),staff=textValue(f,"staffId"),date=textValue(f,"date");
  if(!p||![cid,hub,staff].every(id=>partnerIdPattern.test(id??""))||cid===hub||
    !/^\d{4}-\d{2}-\d{2}$/.test(date??"")||p[1]!==cid||p[2]!==date+"__"+staff)return null;
  return {cid,hub,staff,date,summary:"companies/"+hub+"/partnerWorkCountDays/"+date+"/reports/"+cid};
}
function matchesDailySummary(snapshot,path){
  const p=partnerSummaryPath.exec(path),summary=snapshot.get(path),f=fieldMap(summary);
  if(!p||!f||textValue(f,"source")!=="staff-entries-v1"||
    textValue(f,"hubCompanyId")!==p[1]||textValue(f,"date")!==p[2]||textValue(f,"partnerCompanyId")!==p[3])return false;
  const actual=partnerLedgers(f,true);
  if(!actual)return false;
  const totals={legacy:new Map(),individual:new Map(),split:new Map()};
  let entries=0;
  for(const row of snapshot.values()){
    const entry=partnerEntryPath.exec(row.path);
    if(!entry||entry[1]!==p[3])continue;
    const fields=fieldMap(row);
    if(textValue(fields,"date")!==p[2]&&!entry[2].startsWith(p[2]+"__"))continue;
    const identity=partnerIdentity(row),ledger=partnerLedgers(fields);
    if(!identity||identity.summary!==path||!ledger||++entries>200)return false;
    for(const key of Object.keys(totals))for(const [id,n] of ledger[key]){
      const value=(totals[key].get(id)??0)+n;
      if(!Number.isSafeInteger(value))return false;
      totals[key].set(id,value);
    }
  }
  return entries>0&&Object.keys(totals).every(key=>equalCounts(totals[key],actual[key]));
}
function partnerTransactionMatches(old,row,audit,summary,before,after){
  const id=partnerIdentity(row),f=fieldMap(row),a=fieldMap(audit),prior=fieldMap(old);
  if(!id||!a||!summary||!partnerLedgers(f)||old&&!partnerLedgers(prior))return false;
  const version=numberValue(f.version),previousVersion=old?numberValue(prior.version):0;
  const stamp=timeValue(f,"updatedAt"),actor=textValue(f,"updatedByUid");
  if(previousVersion===null||version!==previousVersion+1||version>999||!actor||
    !sameCommit(row,stamp,before,after)||!sameCommit(audit,stamp,before,after)||
    !sameCommit(summary,stamp,before,after)||timeValue(fieldMap(summary),"updatedAt")!==stamp||
    audit.value.createTime!==stamp||timeValue(a,"createdAt")!==stamp||
    audit.path!=="companies/"+id.cid+"/partnerWorkAudits/"+id.date+"__"+id.staff+"__v"+version||
    (old?old.value.createTime!==row.value.createTime:row.value.createTime!==stamp))return false;
  // Only the newer full audit schema is matched. Older Owner audit formats
  // and multiple version changes remain unresolved rather than guessed.
  const fields=["companyId","hubCompanyId","staffId","date","counts","totalCount","version",
    "privateCounts","privateTotalCount","staffNameSnapshot","teamIdSnapshot","workLocation","updatedByUid","updatedAt"];
  if(!fields.every(key=>sameValue(f[key],a[key])))return false;
  if(!equalCounts(countMap(a.previousCounts,9999,partnerCategories),old?partnerLedgers(prior).legacy:new Map())||
    !equalCounts(countMap(a.previousPrivateCounts,9999),old?partnerLedgers(prior).privateCounts:new Map()))return false;
  const current=partnerLedgers(f),previous=old?partnerLedgers(prior):null;
  const individualTracked=Object.hasOwn(f,"ownerProductCounts")||Object.hasOwn(prior??{},"ownerProductCounts");
  if(individualTracked&&(!sameValue(a.ownerProductCounts,f.ownerProductCounts)||
    !sameValue(a.ownerProductTotalCount,f.ownerProductTotalCount)||
    !equalCounts(countMap(a.previousOwnerProductCounts,9999),previous?.individual??new Map())))return false;
  if(Object.hasOwn(f,"sbBreakdown")||Object.hasOwn(prior??{},"sbBreakdown")){
    if(!equalCounts(countMap(a.sbBreakdown,9999),current.split)||
      !equalCounts(countMap(a.previousSbBreakdown,9999),previous?.split??new Map()))return false;
  }
  if(old){
    const mutable=new Set(["counts","totalCount","privateCounts","privateTotalCount","ownerProductCounts","ownerProductTotalCount",
      "sbBreakdown","version","updatedByUid","updatedAt","workLocation"]);
    for(const key of new Set([...Object.keys(prior),...Object.keys(f)]))
      if(!mutable.has(key)&&!sameValue(prior[key],f[key]))return false;
    if(Object.hasOwn(prior,"ownerProductCounts")&&!Object.hasOwn(f,"ownerProductCounts"))return false;
  }
  return true;
}
function classifyPartnerDelta(before,after){
  const old=new Map(before.documents.map(row=>[row.path,row])),next=new Map(after.documents.map(row=>[row.path,row]));
  const changed=row=>!old.has(row.path)||canonical(old.get(row.path).value)!==canonical(row.value);
  const entries=after.documents.filter(row=>partnerEntryPath.test(row.path)&&changed(row));
  const matched=new Set(),groups=new Map();
  for(const row of entries){
    const id=partnerIdentity(row);
    if(id){const list=groups.get(id.summary)??[];list.push(row);groups.set(id.summary,list);}
  }
  let matchedTransactions=0,aggregateMismatches=0;
  for(const [path,rows] of groups){
    const summary=next.get(path);
    if(!summary||!changed(summary)||!matchesDailySummary(next,path)||
      (old.has(path)?!matchesDailySummary(old,path):rows.some(row=>old.has(row.path)))){
      aggregateMismatches++;continue;
    }
    // Multiple operations in one group need a complete version chain.
    if(rows.length!==1)continue;
    const row=rows[0],id=partnerIdentity(row),version=numberValue(fieldMap(row).version);
    const auditPath="companies/"+id.cid+"/partnerWorkAudits/"+id.date+"__"+id.staff+"__v"+version;
    const audit=next.get(auditPath);
    if(!audit||old.has(auditPath)||!partnerTransactionMatches(old.get(row.path),row,audit,summary,before,after))continue;
    matchedTransactions++;matched.add(row.path);matched.add(auditPath);matched.add(path);
  }
  const relevant=path=>partnerEntryPath.test(path)||partnerAuditPath.test(path)||partnerSummaryPath.test(path);
  const unexplainedChanges=after.documents.filter(row=>relevant(row.path)&&changed(row)&&!matched.has(row.path)).length;
  const removedDocuments=before.documents.filter(row=>relevant(row.path)&&!next.has(row.path)).length;
  return {matchedTransactions,matchedDocuments:matched.size,aggregateMismatches,unexplainedChanges,removedDocuments,
    scope:"single-workspace-transaction-and-separate-ledger-sums-only",actorAuthorizationVerified:false,
    crossLedgerSemanticOverlapVerified:false,rankingOutputVerified:false};
}
// Read-only evidence for the independent review. A difference is never
// automatically an authorized business write. No paths/fields/amounts leave
// this function. In particular, do not replace the existing Rules equality gate.
export function compareBusinessWindow(before,after){
  const beforeHash=fingerprint(before),afterHash=fingerprint(after);
  if(!validReadTime(before.readTime)||!validReadTime(after.readTime)||
    Date.parse(before.readTime)>=Date.parse(after.readTime))throw Error("Invalid business snapshot window");
  const a=new Map(before.documents.map(doc=>[doc.path,canonical(doc.value)]));
  const b=new Map(after.documents.map(doc=>[doc.path,canonical(doc.value)]));
  let added=0,removed=0,changed=0,unchanged=0;
  for(const [path,value] of a){
    if(!b.has(path))removed++;
    else if(b.get(path)!==value)changed++;
    else unchanged++;
  }
  for(const path of b.keys())if(!a.has(path))added++;
  return {state:beforeHash===afterHash?"NO_OBSERVED_DELTA":"DELTA_REQUIRES_INDEPENDENT_REVIEW",
    beforeReadTime:before.readTime,afterReadTime:after.readTime,beforeHash,afterHash,
    beforeDocuments:a.size,afterDocuments:b.size,added,removed,changed,unchanged,
    classification:classifyBusinessDelta(before,after),
    partnerClassification:classifyPartnerDelta(before,after),
    releaseAuthorized:false,authorizedBusinessWritesVerified:false,productionDocumentWrites:0};
}
/**
 * Offline inventory report; no PII, raw document path, monetary amount or
 * individual hash is ever included in the returned summary.
 *
 * The only input is a decrypted *local* archive. This is NOT an independent
 * proof of production completeness or restorability.
 */
// Firestore REST stores integer fields as decimal strings, not JS floats.
// Never invent a missing totalCount or silently treat it as zero.
function typedNonnegativeCount(field,label){
  if(field===undefined)return null;
  let value;
  if(typeof field?.integerValue==="string" && /^\d+$/.test(field.integerValue)){
    value=Number(field.integerValue);
  }else if(typeof field?.doubleValue==="number"){
    value=field.doubleValue;
  }else{
    throw Error("Invalid "+label+"; audit cannot prove counts");
  }
  if(!Number.isSafeInteger(value)||value<0)
    throw Error("Invalid "+label+"; unsafe count precision");
  return value;
}
function savedUnitCount(doc){
  return typedNonnegativeCount(doc?.value?.fields?.totalCount,"saved record totalCount");
}
// Independent check using only stored, typed Firestore results. Unknown legacy
// shapes are reported as unverifiable, NEVER silently treated as zero.
function resultsUnitCount(doc){
  const field=doc?.value?.fields?.results;
  if(field===undefined)return null;
  let rows;
  if(field?.mapValue && typeof field.mapValue==="object" && !Array.isArray(field.mapValue)){
    const entries=field.mapValue.fields??{};
    if(!entries || typeof entries!=="object" || Array.isArray(entries))return null;
    rows=Object.values(entries);
  }else if(field?.arrayValue && typeof field.arrayValue==="object" && !Array.isArray(field.arrayValue)){
    rows=field.arrayValue.values??[];
    if(!Array.isArray(rows))return null;
  }else return null;
  let units=0;
  for(const row of rows){
    const values=row?.mapValue?.fields;
    if(!values || typeof values!=="object" || Array.isArray(values))return null;
    const count=typedNonnegativeCount(values.count,"stored results count");
    if(count===null)return null;
    units+=count;
    if(!Number.isSafeInteger(units))throw Error("Results count total exceeds safe integer precision");
  }
  return units;
}

export function auditSummary(snapshot){
  const allDigest=fingerprint(snapshot);
  const counts=Object.fromEntries([
    "records","recordCorrections","teams","products","goals",
    "revenueGoals","users","companies","members","invitations","other"
  ].map(key=>[key,0]));
  const paths=[];
  const registeredUnits={savedTotalCount:0,verifiedFields:0,missingFields:0,
    independentResultChecks:0,matchedResultTotals:0,mismatchedResultTotals:0,
    resultsMissingOrUnverifiable:0,resultsDerivedTotalCount:0};
  for(const item of snapshot.documents){
    const parts=item.path.split("/");
    if(parts.length<2 || parts.length%2!==0 ||
       parts.some(part=>!part || part==="." || part===".."))
      throw Error("Malformed document path in archive");
    const root=parts[0];
    const group=(root==="companies" && parts.length===4 && parts[2]==="members")
      ?"members":(parts.length===2 && Object.hasOwn(counts,root) && root!=="members" && root!=="other"
        ?root:"other");
    counts[group]++;
    if(group==="records"){
      const n=savedUnitCount(item);
      if(n===null)registeredUnits.missingFields++;
      else{
        registeredUnits.verifiedFields++;
        registeredUnits.savedTotalCount+=n;
        if(!Number.isSafeInteger(registeredUnits.savedTotalCount))
          throw Error("Record count total exceeds safe integer precision");
      }
      const derived=resultsUnitCount(item);
      if(derived===null)registeredUnits.resultsMissingOrUnverifiable++;
      else{
        registeredUnits.resultsDerivedTotalCount+=derived;
        if(!Number.isSafeInteger(registeredUnits.resultsDerivedTotalCount))
          throw Error("Derived results count exceeds safe integer precision");
        if(n!==null){
          registeredUnits.independentResultChecks++;
          if(derived===n)registeredUnits.matchedResultTotals++;
          else registeredUnits.mismatchedResultTotals++;
        }
      }
    }
    paths.push(item.path);
  }
  return {
    projectId:PROJECT,
    databaseId:"(default)",
    totalDocuments:snapshot.documents.length,
    groupCounts:counts,
    // This is only the sum of stored totalCount fields, not a
    // product-by-product reconciliation or proof that backup is complete.
    registeredUnits,
    pathDigest:hash(canonical(paths.sort())),
    contentsDigest:allDigest
  };
}

function requirePassphrase(){
  const pass=process.env.SALES_BACKUP_PASSPHRASE;
  if(!pass || pass.length<20)throw Error("SALES_BACKUP_PASSPHRASE needs at least 20 characters");
  return pass;
}
export function seal(data,passphrase){
  const salt=randomBytes(16),iv=randomBytes(12),key=scryptSync(passphrase,salt,32);
  const cipher=createCipheriv("aes-256-gcm",key,iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(data),"utf8"),cipher.final()]);
  return Buffer.concat([MAGIC,salt,iv,cipher.getAuthTag(),ciphertext]);
}
export function unseal(payload,passphrase){
  if(payload.length<=52 || !payload.subarray(0,8).equals(MAGIC))throw Error("Invalid encrypted archive format");
  const salt=payload.subarray(8,24),iv=payload.subarray(24,36),tag=payload.subarray(36,52);
  const decipher=createDecipheriv("aes-256-gcm",scryptSync(passphrase,salt,32),iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(payload.subarray(52)),decipher.final()]).toString("utf8"));
}
function archiveFile(file){
  return unseal(fs.readFileSync(file),requirePassphrase());
}
function safeOutput(dest){
  if(!dest || !path.isAbsolute(dest))throw Error("Backup output must be an absolute local path");
  if(!dest.endsWith(".salesbak"))throw Error("Output must end with .salesbak");
  const rel=path.relative(REPO_ROOT,path.resolve(dest));
  if(rel==="" || (!rel.startsWith(".."+path.sep) && rel!==".." && !path.isAbsolute(rel)))
    throw Error("Never store backups inside the GitHub repository");
  if(fs.existsSync(dest))throw Error("Refusing to overwrite existing backup");
}
function argValue(args,flag){
  const i=args.indexOf(flag);
  return i<0?null:args[i+1]??null;
}
async function main(args){
  const command=args[0];
  if(command==="verify"){
    const file=argValue(args,"--file");
    if(!file)throw Error("Specify --file");
    const snap=archiveFile(file);
    console.log("Archive authenticity: PASS (AES-256-GCM)");
    console.log("Project:",snap.projectId,"Documents:",snap.documents?.length);
    console.log("SHA-256:",fingerprint(snap));
    return;
  }
  if(command==="audit"){
    const file=argValue(args,"--file");
    if(!file)throw Error("Specify --file");
    const summary=auditSummary(archiveFile(file));
    console.log("OFFLINE INVENTORY (encrypted local archive only)");
    console.log("Project:",summary.projectId,"Database:",summary.databaseId);
    console.log("Total documents:",summary.totalDocuments);
    for(const [category,count] of Object.entries(summary.groupCounts))
      console.log(category+":",count);
    console.log("Stored totalCount sum (only readable record fields):",summary.registeredUnits.savedTotalCount);
    console.log("Records with totalCount:",summary.registeredUnits.verifiedFields);
    console.log("Records without totalCount:",summary.registeredUnits.missingFields);
    console.log("Records cross-checked against results:",summary.registeredUnits.independentResultChecks);
    console.log("Records matching stored results:",summary.registeredUnits.matchedResultTotals);
    console.log("Records with results mismatch:",summary.registeredUnits.mismatchedResultTotals);
    console.log("Records without verifiable results:",summary.registeredUnits.resultsMissingOrUnverifiable);
    console.log("Independent results count sum (verifiable rows only):",summary.registeredUnits.resultsDerivedTotalCount);
    if(summary.registeredUnits.missingFields || summary.registeredUnits.resultsMissingOrUnverifiable)
      console.log("WARNING: not every record has both independently verifiable counts");
    if(summary.registeredUnits.mismatchedResultTotals)
      throw Error("BLOCK: offline archive contains inconsistent saved and results counts");
    console.log("All document IDs SHA-256:",summary.pathDigest);
    console.log("All document contents SHA-256:",summary.contentsDigest);
    console.log("NOT VERIFIED: live production completeness, Firebase Auth, backup restore or point-in-time consistency");
    return;
  }
  if(command==="compare"){
    const before=argValue(args,"--before"),after=argValue(args,"--after");
    if(!before||!after)throw Error("Specify --before and --after");
    const a=archiveFile(before),b=archiveFile(after);
    const fa=fingerprint(a),fb=fingerprint(b);
    console.log("Before documents:",a.documents.length,"After documents:",b.documents.length);
    console.log("SHA-256 match:",fa===fb?"YES":"NO");
    if(fa!==fb)throw Error("BLOCK: supplied backups do not match");
    console.log("PASS: supplied backups match; live database completeness is NOT proven");
    return;
  }
  if(command!=="backup")throw Error("Use: backup, verify, audit or compare");
  if(argValue(args,"--project")!==PROJECT ||
    argValue(args,"--confirm")!=="READ_ONLY_LOCAL_BACKUP")
    throw Error("Explicit project and confirmation required; nothing executed");
  const output=argValue(args,"--out");
  safeOutput(output);
  const max=Number(argValue(args,"--max-documents")??"10000");
  if(!Number.isSafeInteger(max)||max<1||max>50000)throw Error("Invalid document limit");
  const pass=requirePassphrase();
  const creds=process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if(!creds || !fs.existsSync(creds))throw Error("Local Google credentials file not found");
  const credential=JSON.parse(fs.readFileSync(creds,"utf8"));
  if(credential.project_id!==PROJECT)throw Error("Credentials belong to another project");
  // Deliberately import after all local safety checks. No call to Firebase
  // Admin write APIs, Cloud Storage, import, deploy or rules endpoints.
  const {GoogleAuth}=await import("google-auth-library");
  const auth=new GoogleAuth({projectId:PROJECT,scopes:["https://www.googleapis.com/auth/datastore"]});
  const getJson=async(method,url,body)=>{
    const response=await auth.request({
      url,method,...(body?{data:body}:{}),
      timeout:30000
    });
    return response.data;
  };
  const snapshot=await collect(getJson,{maxDocuments:max});
  const digest=fingerprint(snapshot);
  const encrypted=seal(snapshot,pass);
  fs.writeFileSync(output,encrypted,{flag:"wx",mode:0o600});
  try{
    const verified=archiveFile(output);
    if(fingerprint(verified)!==digest)throw Error("Archive verification failure");
  }catch(err){fs.rmSync(output,{force:true});throw err;}
  console.log("PASS: local encrypted read-only archive created and verified");
  console.log("Project:",PROJECT,"Documents:",snapshot.documents.length,"SHA-256:",digest);
  console.log("IMPORTANT: this is not an atomic point-in-time snapshot or tested restore");
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main(process.argv.slice(2)).catch(err=>{
    // Never print credential paths, API response bodies, PII or individual docs.
    const safe=err.message.startsWith("BLOCK") ||
      /^(Backup output|Output must|Never store|Refusing|Specify|Use:|Explicit|Invalid|Local Google|Credentials|No documents|Document read budget|Too many)/.test(err.message);
    console.error("BLOCK:",safe?err.message:"Read-only backup failed. Inspect local credentials, permissions, or network privately.");
    process.exitCode=1;
  });
}
