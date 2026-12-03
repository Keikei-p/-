#!/usr/bin/env node
/**
 * Reviewed single-page v6 finance diagnostic release. NO automatic deployment.
 * All current live asset hashes and config must survive unchanged except the
 * existing /finance-boundary-four.html. No Firestore/Auth/Functions access.
 * Dry-run requires GET only. Release requires separate operator confirmation,
 * the exact dry-run plan hash and existing ADC, never a read-only token.
 */
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {gzipSync,gunzipSync} from "node:zlib";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import path from "node:path";

export const SITE="nico-factory", PROJECT="sales-management-cc116";
export const ASSET="/finance-boundary-four.html";
const BASE="https://firebasehosting.googleapis.com/v1beta1";
const allowedVersion=/^sites\/nico-factory\/versions\/[A-Za-z0-9_-]+$/;
export const EXACT_PREVIOUS_VERSION="sites/nico-factory/versions/7638be9460860931";
// Exact historical generator AND live public bytes independently matched in CI 47014548154.
export const EXACT_PREVIOUS_SHA256="5962674f3515f8e4cb8aebb0230439e3e051b1cb3bb98a79741527102516f5b0";
export const EXACT_CANDIDATE_SHA256="bebf426882ccedf2a5e17d410277466e050ac7bfbdcba357e1911facc4f76249";
export const EXACT_FILE_COUNT=33;
const sha256=b=>createHash("sha256").update(b).digest("hex");
/** Windows Git may check out the reviewed LF HTML as CRLF. Only its exact
 * canonical LF bytes may be uploaded. Do not ignore any other byte change,
 * including whitespace, BOM, encoding errors or unexpected line endings. */
export function reviewedCandidateBytes(bytes){
 if(!Buffer.isBuffer(bytes))throw Error("CANDIDATE_BYTES_REQUIRED");
 if(sha256(bytes)===EXACT_CANDIDATE_SHA256)return bytes;
 const text=bytes.toString("utf8");
 const normalized=Buffer.from(text.replace(/\r\n/g,"\n"),"utf8");
 if(!Buffer.from(text,"utf8").equals(bytes)||!text.includes("\r\n")||
    !Buffer.from(normalized.toString("utf8").replace(/\n/g,"\r\n"),"utf8").equals(bytes)||
    sha256(normalized)!==EXACT_CANDIDATE_SHA256)
   throw Error("CANDIDATE_SHA256_MISMATCH");
 return normalized;
}
const canonical=value=>Array.isArray(value)?value.map(canonical):
 value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
export function releasePlanHash({sourceName,original,config,oldHash,newHash}){
 return sha256(JSON.stringify(canonical({sourceName,config,oldHash,newHash,
  oldPublicSha256:EXACT_PREVIOUS_SHA256,candidateSha256:EXACT_CANDIDATE_SHA256,
  manifest:[...original].sort(([a],[b])=>a<b?-1:a>b?1:0)})));
}
export function hostingGzip(bytes){
 const gz=gzipSync(bytes,{level:6,mtime:0});
 if(gz.length<18||gz[0]!==31||gz[1]!==139||gz[2]!==8||gz[3]!==0||
    gz.readUInt32LE(4)!==0)throw Error("UNEXPECTED_GZIP_HEADER");
 gz[9]=3;
 if(!gunzipSync(gz).equals(bytes))throw Error("GZIP_ROUNDTRIP_FAILED");
 return gz;
}

export function validateManifest(oldFiles, additions, expectedCount,reviewedOldHash) {
 if(!Array.isArray(oldFiles)||!Number.isSafeInteger(expectedCount)||expectedCount<1||
   oldFiles.length!==expectedCount)throw Error("SOURCE_FILE_COUNT_MISMATCH");
 const original=new Map();
 for(const f of oldFiles){
  if(typeof f.path!=="string"||!f.path.startsWith("/")||
     typeof f.hash!=="string"||!/^[0-9a-f]{64}$/i.test(f.hash)||
     original.has(f.path))throw Error("INVALID_SOURCE_MANIFEST");
  original.set(f.path,f.hash.toLowerCase());
 }
 if(!original.has("/index.html"))throw Error("LIVE_INDEX_MISSING");
 if(!original.has(ASSET))throw Error("LIVE_DIAGNOSTIC_MISSING");
 if(typeof reviewedOldHash!=="string"||
    !/^[0-9a-f]{64}$/.test(reviewedOldHash)||
    original.get(ASSET)!==reviewedOldHash)
   throw Error("LIVE_DIAGNOSTIC_NOT_EXACT_PREVIOUS_BYTES");
 if(!(additions instanceof Map)||additions.size!==1||
    !additions.has(ASSET)||!/^[0-9a-f]{64}$/.test(additions.get(ASSET)))
   throw Error("ONLY_ONE_EXISTING_DIAGNOSTIC_REPLACEMENT_ALLOWED");
 const next=new Map(original);
 for(const [k,v] of additions)next.set(k,v);
 if(next.get(ASSET)===original.get(ASSET))throw Error("DIAGNOSTIC_UNCHANGED");
 for(const [k,v] of original)if(k!==ASSET&&next.get(k)!==v)
   throw Error("NON_DIAGNOSTIC_FILE_MODIFIED");
 if(next.size!==expectedCount)throw Error("UNEXPECTED_FILE_COUNT");
 return {original,next};
}

export async function uploadReviewedFourDiagnostic({
  assetBytes,originalBytes,request,release=false,expectedPlanHash="",log=console.log
}){
 if(!Buffer.isBuffer(originalBytes)||sha256(originalBytes)!==EXACT_PREVIOUS_SHA256)
   throw Error("OLD_DIAGNOSTIC_BLOB_UNREVIEWED");
 const oldHash=sha256(hostingGzip(originalBytes));
 if(!Buffer.isBuffer(assetBytes)||sha256(assetBytes)!==EXACT_CANDIDATE_SHA256||
   !assetBytes.toString("utf8").includes("STALE_AUTH_PROBE")||
   !assetBytes.toString("utf8").includes("FINANCE_COLLECTIONS")||
   !assetBytes.toString("utf8").includes("4項目拒否確認")||
   !assetBytes.toString("utf8").includes("getIdToken(true)")||
   !assetBytes.toString("utf8").includes("mask.fieldPaths")||
   !assetBytes.toString("utf8").includes("getPartnerWorkspace")||
   !assetBytes.toString("utf8").includes("initializeAuth(app,{persistence:browserSessionPersistence})")||
   !assetBytes.toString("utf8").includes("signInWithEmailAndPassword(auth,email,password)")||
   /submitPartnerWorkspaceCounts|setDoc\(|updateDoc\(|deleteDoc\(/.test(assetBytes.toString("utf8")))
   throw Error("INVALID_READ_ONLY_DIAGNOSTIC_ASSET");
 const gz=hostingGzip(assetBytes);
 const hash=createHash("sha256").update(gz).digest("hex");
 const url=s=>BASE+s;
 const latest=async()=>{
  const response=await request("GET",url("/sites/"+SITE+"/releases?pageSize=1"));
  const releases=response.releases;
  if(!Array.isArray(releases)||releases.length!==1||
     !allowedVersion.test(releases[0]?.version?.name))
   throw Error("LIVE_HOSTING_RELEASE_NOT_VERIFIABLE");
  return releases[0].version.name;
 };
 const sourceName=await latest();
 // Refuse any concurrent, manual or new unrelated Hosting release.
 // Never accept a changed Hosting version. validateManifest below also pins the exact
 // reviewed old diagnostic gzip hash AND copies every other live asset hash
 // unchanged, while latest() is checked before both create and release.
 if(sourceName!==EXACT_PREVIOUS_VERSION)throw Error("LIVE_BASELINE_CHANGED");
 const source=await request("GET",url("/"+sourceName));
 if(source.status!=="FINALIZED"||source.name!==sourceName||
    !source.config||typeof source.config!=="object")throw Error("BAD_LIVE_VERSION");
 // Hosting may omit fileCount for verified prior releases. Use complete
 // paginated file list, and require all four existing canonical app pages.
 const countKnown=source.fileCount!==undefined&&source.fileCount!==null&&
   source.fileCount!=="";
 const count=countKnown?Number(source.fileCount):null;
 if(countKnown&&(!Number.isSafeInteger(count)||count<1))
   throw Error("INVALID_LIVE_FILE_COUNT");
 const files=[];let pageToken="";const pageTokens=new Set();
 do{
  if(pageTokens.has(pageToken))throw Error("SOURCE_FILE_PAGE_LOOP");
  pageTokens.add(pageToken);
  const qs=new URLSearchParams({pageSize:"1000"});
  if(pageToken)qs.set("pageToken",pageToken);
  const page=await request("GET",url("/"+sourceName+"/files?"+qs));
  if(!Array.isArray(page.files))throw Error("SOURCE_FILE_LIST_UNAVAILABLE");
  files.push(...page.files);
  pageToken=page.nextPageToken||"";
  if(files.length>30000)throw Error("TOO_MANY_LIVE_ASSETS");
 }while(pageToken);
 // An independently approved Hosting release may have added assets.
 // Copy EVERY current live path/hash, not a stale fixed count of 12.
 // Never create or delete any path other than replacing the reviewed page.
 if(files.length!==EXACT_FILE_COUNT)
   throw Error("LIVE_FILE_COUNT_CHANGED");
 if(["/index.html","/partner-workspace.html","/partner-invite.html","/partner-counts.html","/finance-boundary-check.html","/finance-partner-boundary-check.html",ASSET]
      .some(required=>!files.some(item=>item.path===required)))
   throw Error("LIVE_REQUIRED_ASSETS_UNVERIFIED");
 if(countKnown&&files.length!==count)throw Error("SOURCE_FILE_COUNT_MISMATCH");
 const {next,original}=validateManifest(files,new Map([[ASSET,hash]]),files.length,oldHash);
 const planHash=releasePlanHash({sourceName,original,config:source.config,oldHash,newHash:hash});
 log("Verified live version and original files: "+sourceName+" / "+original.size);
 log("Only replaced path: "+ASSET+" (all other live assets unchanged)");
 if(!release){
  if(await latest()!==sourceName)throw Error("LIVE_CHANGED_DURING_DRY_RUN");
  return {released:false,sourceName,originalCount:original.size,newHash:hash,oldHash,planHash};
 }
 if(expectedPlanHash!==planHash)throw Error("RELEASE_PLAN_HASH_MISMATCH");
 if(await latest()!==sourceName)throw Error("LIVE_CHANGED_BEFORE_CREATE");
 const created=await request("POST",url("/sites/"+SITE+"/versions"),{config:source.config});
 if(!allowedVersion.test(created?.name)||created.status!=="CREATED")
  throw Error("UNEXPECTED_NEW_VERSION");
 const entries=[...next.entries()];
 let uploadUrl=null,needed=new Set();
 for(let i=0;i<entries.length;i+=800){
  const resp=await request("POST",url("/"+created.name+":populateFiles"),
   {files:Object.fromEntries(entries.slice(i,i+800))});
  // Hosting omits uploadRequiredHashes when every asset hash is already stored
  // (e.g. after a prior finalized-but-unreleased attempt). It is optional.
  if(resp===null||typeof resp!=="object"||
     (resp.uploadRequiredHashes!==undefined&&
      !Array.isArray(resp.uploadRequiredHashes)))
   throw Error("BAD_POPULATE_RESULT");
  for(const h of (resp.uploadRequiredHashes??[])){
   if(typeof h!=="string"||!/^[0-9a-f]{64}$/i.test(h))
    throw Error("BAD_REQUIRED_UPLOAD_HASH");
   needed.add(h.toLowerCase());
  }
  if(resp.uploadUrl){ if(uploadUrl&&uploadUrl!==resp.uploadUrl)throw Error("UPLOAD_URL_MISMATCH");uploadUrl=resp.uploadUrl; }
 }
 if([...needed].some(h=>h!==hash)||needed.size>1)throw Error("OLD_LIVE_BLOB_NOT_REUSABLE: abort");
 if(needed.has(hash)){
  if(typeof uploadUrl!=="string"||uploadUrl!=="https://upload-firebasehosting.googleapis.com/upload/"+created.name+"/files")
   throw Error("UNTRUSTED_UPLOAD_URL");
  await request("POST",uploadUrl+"/"+hash,gz,"application/octet-stream");
 }
 const finalized=await request("PATCH",url("/"+created.name+"?update_mask=status"),{status:"FINALIZED"});
 if(finalized?.status!=="FINALIZED"||finalized.name!==created.name)
  throw Error("FINAL_VERSION_NOT_CONFIRMED");
 if(JSON.stringify(finalized.config)!==JSON.stringify(source.config))
  throw Error("LIVE_HOSTING_CONFIG_CHANGED");
 // The Hosting API's version.fileCount can temporarily disagree with the
 // visible final file manifest. Never publish based on metadata alone:
 // fetch every finalized path and hash, and enforce exact full equality.
 const finalFiles=[];
 let finalPageToken="";
 const finalTokens=new Set();
 do{
  if(finalTokens.has(finalPageToken))throw Error("FINAL_FILE_PAGE_LOOP");
  finalTokens.add(finalPageToken);
  const qs=new URLSearchParams({pageSize:"1000"});
  if(finalPageToken)qs.set("pageToken",finalPageToken);
  const response=await request("GET",url("/"+created.name+"/files?"+qs));
  if(!Array.isArray(response.files))throw Error("FINAL_FILE_LIST_UNAVAILABLE");
  finalFiles.push(...response.files);
  if(finalFiles.length>30000)throw Error("FINAL_TOO_MANY_FILES");
  finalPageToken=response.nextPageToken||"";
 }while(finalPageToken);
 const finalMap=new Map();
 for(const file of finalFiles){
  if(typeof file.path!=="string"||typeof file.hash!=="string"||
     !/^[0-9a-f]{64}$/i.test(file.hash)||finalMap.has(file.path))
    throw Error("FINAL_INVALID_FILE_MANIFEST");
  finalMap.set(file.path,file.hash.toLowerCase());
 }
 if(finalMap.size!==next.size)
  throw Error("FINAL_ASSET_COUNT_MISMATCH expected="+next.size+
    " api="+String(finalized.fileCount??"unreported")+
    " enumerated="+finalMap.size);
 for(const [filePath,expectedHash] of next)
  if(finalMap.get(filePath)!==expectedHash)
   throw Error("FINAL_ASSET_HASH_MISMATCH for "+filePath);
 if(Number(finalized.fileCount)!==next.size)
  log("Metadata count differs; safely validated all "+next.size+
   " finalized file paths and hashes individually");
 // Only the previously confirmed on-site configuration is permitted.
 const finalRead=await request("GET",url("/"+created.name));
 if(finalRead?.status!=="FINALIZED"||finalRead.name!==created.name||
    JSON.stringify(finalRead.config)!==JSON.stringify(source.config))
  throw Error("FINAL_VERSION_CONFIG_UNVERIFIED");
 // Most important guard: no one may have replaced live since this run began.
 if(await latest()!==sourceName)throw Error("LIVE_CHANGED_BEFORE_RELEASE");
 const released=await request("POST",url("/sites/"+SITE+"/releases?versionName="+
  encodeURIComponent(created.name)),{});
 if(released?.version?.name!==created.name)throw Error("LIVE_RELEASE_NOT_CONFIRMED");
 if(await latest()!==created.name)throw Error("POST_RELEASE_VERSION_UNVERIFIED");
 const published=await request("GET",url("/"+created.name));
 if(published?.name!==created.name||published.status!=="FINALIZED"||
    JSON.stringify(published.config)!==JSON.stringify(source.config))
   throw Error("POST_RELEASE_CONFIG_UNVERIFIED");
 const postMap=new Map(),postTokens=new Set();
 let postToken="";
 do{
  if(postTokens.has(postToken))throw Error("POST_RELEASE_PAGE_LOOP");
  postTokens.add(postToken);
  const qs=new URLSearchParams({pageSize:"1000"});
  if(postToken)qs.set("pageToken",postToken);
  const page=await request("GET",url("/"+created.name+"/files?"+qs));
  if(!Array.isArray(page.files))throw Error("POST_RELEASE_FILES_UNVERIFIED");
  for(const entry of page.files){
   if(typeof entry.path!=="string"||typeof entry.hash!=="string"||
      postMap.has(entry.path)||!/^[0-9a-f]{64}$/i.test(entry.hash))
    throw Error("POST_RELEASE_MANIFEST_INVALID");
   postMap.set(entry.path,entry.hash.toLowerCase());
  }
  if(postMap.size>next.size)throw Error("POST_RELEASE_COUNT_MISMATCH");
  postToken=page.nextPageToken||"";
 }while(postToken);
 if(postMap.size!==next.size||[...next].some(([p,h])=>postMap.get(p)!==h))
   throw Error("POST_RELEASE_MANIFEST_MISMATCH");
 log("Released reviewed single-path four-finance diagnostic only: "+created.name);
 return {released:true,sourceName,releaseName:released.name,newVersion:created.name,originalCount:original.size,planHash,newHash:hash,oldHash};
}

async function run(){
 // argv[0] is the Node binary and argv[1] is this script path.
 // Treat only user supplied flags as arguments (the live release previously
 // stopped at dry-run because it incorrectly rejected these two).
 const args=process.argv.slice(2);
 if(args.length!==1||!["--dry-run","--release"].includes(args[0]))throw Error("EXPLICIT_MODE_REQUIRED");
 const release=args[0]==="--release";
 const expectedPlanHash=process.env.NICO_FINANCE_FOUR_PLAN_HASH||"";
 if(release&&(process.env.NICO_FINANCE_DIAGNOSTIC_RELEASE_CONFIRMATION!=="CONFIRM_REPLACE_FOUR_DIAGNOSTIC_ONLY_20261203"||!/^[0-9a-f]{64}$/.test(expectedPlanHash)))
  throw Error("RELEASE_CONFIRMATION_AND_PLAN_REQUIRED");
 // A short-lived operator token is accepted for GET-only dry-run, never release.
 const readOnlyToken=process.env.NICO_READONLY_TOKEN;
 if(release&&readOnlyToken)throw Error("READ_ONLY_TOKEN_RELEASE_BLOCKED");
 let credential;
 if(!readOnlyToken){
  if(!process.env.GOOGLE_APPLICATION_CREDENTIALS)
   throw Error("GOOGLE_APPLICATION_CREDENTIALS_REQUIRED");
  const require=createRequire(new URL("../../functions/package.json",import.meta.url));
  const {applicationDefault}=require("firebase-admin/app");
  credential=applicationDefault();
 }
 const request=async(method,url,body=null,type="application/json")=>{
  if(!(url.startsWith(BASE+"/sites/"+SITE+"/")||
        url.startsWith("https://upload-firebasehosting.googleapis.com/upload/sites/"+SITE+"/versions/")))
   throw Error("UNAPPROVED_HOSTING_ENDPOINT");
  if(!release&&method!=="GET")throw Error("DRY_RUN_WRITE_BLOCKED");
  const access_token=readOnlyToken||(await credential.getAccessToken()).access_token;
  const headers={Authorization:"Bearer "+access_token};
  if(readOnlyToken)headers["x-goog-user-project"]=PROJECT;
  if(body!==null)headers["Content-Type"]=type;
  const opts={method,headers,redirect:"error",signal:AbortSignal.timeout(60000)};
  if(body!==null)opts.body=type==="application/octet-stream"?body:JSON.stringify(body);
  const result=await fetch(url,opts);
  if(!result.ok)throw Error("HOSTING_API_FAILURE "+method+" HTTP "+result.status);
  const txt=await result.text();
  return txt?JSON.parse(txt):{};
 };
 const checkedOut=readFileSync(new URL("../../staging/finance-diagnostic-v6/finance-boundary-four.html",import.meta.url));
 const asset=reviewedCandidateBytes(checkedOut);
 console.log("CANDIDATE_CHECKOUT_SHA256="+sha256(checkedOut));
 console.log("CANDIDATE_CANONICAL_SHA256="+sha256(asset));
 console.log("CANDIDATE_EOL="+(asset.equals(checkedOut)?"EXACT":"CRLF_TO_REVIEWED_LF"));
 // Public bytes are accepted only if they match the independently reconstructed
 // historical generator hash. Never pin arbitrary current live content.
 const oldPage=await fetch("https://"+SITE+".web.app"+ASSET,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(25000)});
 if(oldPage.status!==200)throw Error("LIVE_PUBLIC_DIAGNOSTIC_HTTP");
 const archive=Buffer.from(await oldPage.arrayBuffer());
 if(sha256(archive)!==EXACT_PREVIOUS_SHA256)throw Error("LIVE_PUBLIC_DIAGNOSTIC_BYTES_MISMATCH");
 const output=await uploadReviewedFourDiagnostic({
   assetBytes:asset,originalBytes:archive,request,release,expectedPlanHash
 });
 if(output.released){
  let verified=false;
  for(let i=0;i<5;i++){
   try{
    const page=await fetch("https://"+SITE+".web.app"+ASSET+"?verify="+i,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(25000)});
    if(page.status===200&&Buffer.from(await page.arrayBuffer()).equals(asset)){verified=true;break;}
   }catch{}
   if(i<4)await new Promise(resolve=>setTimeout(resolve,1000));
  }
  if(!verified)throw Error("POST_DEPLOY_DIAGNOSTIC_PAGE_UNVERIFIED: "+output.newVersion);
  for(const route of ["/","/partner-workspace.html","/partner-invite.html","/partner-counts.html","/finance-boundary-check.html","/finance-partner-boundary-check.html"]){
   const page=await fetch("https://"+SITE+".web.app"+route,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(25000)});
   if(page.status!==200)throw Error("POST_DEPLOY_EXISTING_ROUTE_UNVERIFIED: "+route);
   await page.body?.cancel();
  }
  const live=await request("GET",BASE+"/sites/"+SITE+"/releases?pageSize=1");
  if(live?.releases?.length!==1||live.releases[0]?.version?.name!==output.newVersion)throw Error("POST_DEPLOY_CONCURRENT_RELEASE");
  console.log("POST_DEPLOY_HTTP_OK "+ASSET);
 }
 console.log(JSON.stringify({outcome:output.released?"RELEASED_AND_VERIFIED":"DRY_RUN_OK",oldVersion:output.sourceName,newVersion:output.newVersion??null,keptOriginalFiles:output.originalCount,planHash:output.planHash,oldGzipHash:output.oldHash,newGzipHash:output.newHash}));
 console.log("FIRESTORE_WRITES=0 / AUTH_CHANGES=0 / FUNCTIONS_DEPLOYED=0");
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 run().catch(e=>{console.error("STOP "+e.message);process.exitCode=1;});
}
