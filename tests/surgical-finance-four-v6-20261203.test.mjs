import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {gunzipSync} from "node:zlib";
import {tmpdir} from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {ASSET,EXACT_PREVIOUS_VERSION,EXACT_PREVIOUS_SHA256,EXACT_CANDIDATE_SHA256,EXACT_FILE_COUNT,reviewedCandidateBytes,hostingGzip,validateManifest,uploadReviewedFourDiagnostic,releasePlanHash} from "../tools/hosting/surgical-finance-four-v6-20261203.mjs";
const sha=b=>createHash("sha256").update(b).digest("hex");
const hash=b=>sha(hostingGzip(b));
async function oldFixture(){
 const ref="19b197affaae588d9364212cafd78a5d6ab596ba";
 const pins={
  "finance-boundary-check.html":"7fa664efb17f6d3337e9403498aa8c0857b35be5",
  "staging/finance-diagnostic-v2/build-candidate.mjs":"40d2101329d9765a4cad8ecaaa2d14d12ba806be",
  "staging/finance-diagnostic-v3/build-strict.mjs":"eed2ef36c3301460b02f7bd0c2f12db5bc790f9f",
  "staging/finance-diagnostic-v4/build-session-safe.mjs":"554c9c4bdc78dd055ac8bfc5ef32c2ebabdb7f4f",
  "staging/finance-diagnostic-v5/build-finance-alert.mjs":"0507d1af69d6b5e4911e9da92a810a17865ac4f6"
 };
 const root=mkdtempSync(path.join(tmpdir(),"nico-finance-test-"));
 try{
  for(const [name,blob] of Object.entries(pins)){
   const b=execFileSync("git",["show",ref+":"+name],{maxBuffer:1024*1024});
   assert.equal(createHash("sha1").update("blob "+b.length+"\0").update(b).digest("hex"),blob);
   const dest=path.join(root,name);mkdirSync(path.dirname(dest),{recursive:true});writeFileSync(dest,b);
  }
  const {financeAlertFour}=await import(pathToFileURL(path.join(root,"staging/finance-diagnostic-v5/build-finance-alert.mjs")));
  const bytes=Buffer.from(financeAlertFour(),"utf8");assert.equal(sha(bytes),EXACT_PREVIOUS_SHA256);return bytes;
 }finally{rmSync(root,{recursive:true,force:true});}
}
const old=await oldFixture();
const candidate=readFileSync(new URL("../staging/finance-diagnostic-v6/finance-boundary-four.html",import.meta.url));
const entries=["/index.html","/partner-workspace.html","/partner-counts.html","/partner-invite.html","/service-worker.js","/unrelated.js","/finance-boundary-check.html","/finance-partner-boundary-check.html",ASSET,...Array.from({length:24},(_,i)=>"/mock-preserved-"+i+".js")].map((path,i)=>({path,hash:path===ASSET?hash(old):String(i).padStart(64,"a")}));
function fake(files=entries,version=EXACT_PREVIOUS_VERSION){
 const calls=[];
 const request=async(method,url)=>{calls.push(method);if(method!=="GET")throw Error("MOCK_NO_WRITE");
 if(url.endsWith("/releases?pageSize=1"))return {releases:[{version:{name:version}}]};
 if(url.endsWith("/"+version))return {name:version,status:"FINALIZED",config:{rewrites:[]}};
 if(url.includes("/files?"))return {files};throw Error("MOCK_UNKNOWN_URL");};
 return {calls,request};
}
test("exact two reviewed blobs and dry-run GET only",async()=>{
 assert.equal(sha(old),EXACT_PREVIOUS_SHA256);
 assert.equal(sha(candidate),EXACT_CANDIDATE_SHA256);
 assert.equal(entries.length,EXACT_FILE_COUNT);
 const f=fake();const r=await uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request:f.request,log:()=>{}});
 assert.equal(r.released,false);assert.equal(r.originalCount,entries.length);assert.deepEqual(f.calls,["GET","GET","GET","GET"]);
});
test("one replaced asset and every other hash preserved",()=>{
 const {original,next}=validateManifest(entries,new Map([[ASSET,hash(candidate)]]),entries.length,hash(old));
 assert.equal(next.size,original.size);assert.notEqual(next.get(ASSET),original.get(ASSET));
 for(const [p,h] of original)if(p!==ASSET)assert.equal(next.get(p),h);
});
test("changed version, altered previous hash, missing required page or unreviewed candidate fail before any write",async()=>{
 for(const [f,asset,pattern] of [[fake(entries,"sites/nico-factory/versions/different"),candidate,/LIVE_BASELINE_CHANGED/],[fake(entries.map(x=>x.path===ASSET?{...x,hash:"f".repeat(64)}:x)),candidate,/LIVE_DIAGNOSTIC_NOT_EXACT_PREVIOUS_BYTES/],[fake(entries.map(x=>x.path==="/partner-workspace.html"?{...x,path:"/replacement-not-allowed.html"}:x)),candidate,/LIVE_REQUIRED_ASSETS_UNVERIFIED/],[fake(),Buffer.concat([candidate,Buffer.from(" ")]),/INVALID_READ_ONLY_DIAGNOSTIC_ASSET/]]){
 await assert.rejects(uploadReviewedFourDiagnostic({assetBytes:asset,originalBytes:old,request:f.request,release:true,log:()=>{}}),pattern);
 assert(f.calls.every(x=>x==="GET"));
 }
});

function releaseFake(mode="ok"){
 const calls=[],created="sites/nico-factory/versions/mock_new";
 const config={rewrites:[],headers:[{glob:"**",headers:[{key:"X-Test",value:"keep"}]}]};
 let expected={},latestReads=0,released=false,manifestReads=0;
 const request=async(method,url,body,type)=>{
  calls.push({method,url,body,type});
  if(method==="GET"&&url.endsWith("/releases?pageSize=1")){
   latestReads++;
   return {releases:[{version:{name:mode==="concurrent"&&latestReads===3?
    "sites/nico-factory/versions/other":released?created:EXACT_PREVIOUS_VERSION}}]};
  }
  if(method==="GET"&&url.endsWith("/"+EXACT_PREVIOUS_VERSION))
   return {name:EXACT_PREVIOUS_VERSION,status:"FINALIZED",config,fileCount:entries.length};
  if(method==="GET"&&url.includes("/"+EXACT_PREVIOUS_VERSION+"/files?"))return {files:entries};
  if(method==="POST"&&url.endsWith("/sites/nico-factory/versions")){
   assert.deepEqual(body,{config});
   return {name:created,status:"CREATED"};
  }
  if(method==="POST"&&url.endsWith("/"+created+":populateFiles")){
   expected=body.files;
   return {uploadRequiredHashes:[mode==="old-blob-missing"?entries[0].hash:hash(candidate)],
    uploadUrl:mode==="wrong-upload-host"?"https://untrusted.invalid/upload/"+created+"/files":
     "https://upload-firebasehosting.googleapis.com/upload/"+(mode==="wrong-upload-url"?"sites/nico-factory/versions/other":created)+(mode==="missing-files-suffix"?"":"/files")+(mode==="upload-query"?"?unexpected=1":"")};
  }
  if(method==="POST"&&url.startsWith("https://upload-firebasehosting.googleapis.com/upload/")){
   assert.equal(url,"https://upload-firebasehosting.googleapis.com/upload/"+created+"/files/"+hash(candidate));
   assert.equal(type,"application/octet-stream");
   assert.deepEqual(body,hostingGzip(candidate));
   return {};
  }
  if(method==="PATCH"&&url.includes("/"+created+"?")){
   assert.deepEqual(body,{status:"FINALIZED"});
   return {name:created,status:"FINALIZED",config,fileCount:entries.length};
  }
  if(method==="GET"&&url.includes("/"+created+"/files?")){
   const files=Object.entries(expected).map(([path,hash])=>({path,hash}));
   manifestReads++;
   if(mode==="hash-mismatch"||(mode==="post-hash-mismatch"&&manifestReads===2))files.find(f=>f.path==="/index.html").hash="e".repeat(64);
   return {files};
  }
  if(method==="GET"&&url.endsWith("/"+created))
   return {name:created,status:"FINALIZED",config:mode==="config-mismatch"?{}:config};
  if(method==="POST"&&url.includes("/sites/nico-factory/releases?versionName=")){
   released=true;
   return {name:"mock_release",version:{name:created}};
  }
  throw Error("UNEXPECTED_MOCK_REQUEST");
 };
 return {request,calls,get expected(){return expected}};
}
const reviewedPlan=(await uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request:releaseFake().request,log:()=>{}})).planHash;
assert.match(reviewedPlan,/^[0-9a-f]{64}$/);
test("mock full release replaces exactly one path and preserves all other hashes and config",async()=>{
 const f=releaseFake();
 const result=await uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request:f.request,release:true,expectedPlanHash:reviewedPlan,log:()=>{}});
 assert.equal(result.released,true);
 assert.equal(Object.keys(f.expected).length,entries.length);
 assert.equal(f.expected[ASSET],hash(candidate));
 for(const entry of entries)if(entry.path!==ASSET)assert.equal(f.expected[entry.path],entry.hash);
 assert.equal(f.calls.filter(c=>c.method==="POST"&&c.url.includes("/releases?versionName=")).length,1);
 assert.equal(f.calls.filter(c=>c.url.startsWith("https://upload-firebasehosting.googleapis.com/")).length,1);
});
test("mock release refuses changed final hash, config, live version or unavailable original asset before release",async()=>{
 for(const [mode,pattern] of [["hash-mismatch",/FINAL_ASSET_HASH_MISMATCH/],["config-mismatch",/FINAL_VERSION_CONFIG_UNVERIFIED/],["concurrent",/LIVE_CHANGED_BEFORE_RELEASE/],["old-blob-missing",/OLD_LIVE_BLOB_NOT_REUSABLE/],["wrong-upload-url",/UNTRUSTED_UPLOAD_URL/]]){
  const f=releaseFake(mode);
  await assert.rejects(uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request:f.request,release:true,expectedPlanHash:reviewedPlan,log:()=>{}}),pattern);
  assert.equal(f.calls.some(c=>c.method==="POST"&&c.url.includes("/releases?versionName=")),false);
 }
});

test("post-release manifest mismatch is detected, never reported as success",async()=>{
 const f=releaseFake("post-hash-mismatch");
 await assert.rejects(uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request:f.request,release:true,expectedPlanHash:reviewedPlan,log:()=>{}}),/POST_RELEASE_MANIFEST_MISMATCH/);
 assert.equal(f.calls.filter(c=>c.method==="POST"&&c.url.includes("/releases?versionName=")).length,1);
});

test("reviewed live gzip is reproduced exactly and both assets roundtrip",()=>{
 assert.equal(sha(old),EXACT_PREVIOUS_SHA256);
 assert.equal(sha(candidate),EXACT_CANDIDATE_SHA256);
 for(const bytes of [old,candidate]){
  const gz=hostingGzip(bytes);
  assert.equal(gz[9],3);
  assert.equal(gz.readUInt32LE(4),0);
  assert.deepEqual(gunzipSync(gz),bytes);
 }
});
test("read-only dry run rejects a concurrent live release",async()=>{
 const f=fake();let reads=0;
 const request=async(method,url)=>{
  if(url.endsWith("/releases?pageSize=1")&&++reads===2)
   return {releases:[{version:{name:"sites/nico-factory/versions/other"}}]};
  return f.request(method,url);
 };
 await assert.rejects(uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request,log:()=>{}}),/LIVE_CHANGED_DURING_DRY_RUN/);
 assert(f.calls.every(x=>x==="GET"));
});

test("official upload endpoint binds site, version, files suffix and hash; rejects malformed endpoints",async()=>{
 for(const mode of ["wrong-upload-url","wrong-upload-host","missing-files-suffix","upload-query"]){
  const f=releaseFake(mode);
  await assert.rejects(uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request:f.request,release:true,expectedPlanHash:reviewedPlan,log:()=>{}}),/UNTRUSTED_UPLOAD_URL/);
  assert.equal(f.calls.some(c=>c.url.startsWith("https://upload-firebasehosting.googleapis.com/")||c.url.startsWith("https://untrusted.invalid/")),false);
  assert.equal(f.calls.some(c=>c.method==="POST"&&c.url.includes("/releases?versionName=")),false);
 }
});

test("release without exact preflight plan or with stale plan stops before POST",async()=>{
 for(const expectedPlanHash of ["","a".repeat(64)]){
  const f=releaseFake();
  await assert.rejects(uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:old,request:f.request,release:true,expectedPlanHash,log:()=>{}}),/RELEASE_PLAN_HASH_MISMATCH/);
  assert(f.calls.every(x=>x.method==="GET"));
 }
});
test("plan binds old/new content, version, config and complete preserved manifest; order independent",()=>{
 const original=new Map(entries.map(x=>[x.path,x.hash]));
 const args={sourceName:EXACT_PREVIOUS_VERSION,original,config:{headers:[],rewrites:[]},oldHash:hash(old),newHash:hash(candidate)};
 const fingerprint=releasePlanHash(args);
 assert.equal(fingerprint,releasePlanHash({...args,original:new Map([...original].reverse()),config:{rewrites:[],headers:[]}}));
 for(const changed of [{sourceName:"sites/nico-factory/versions/other"},{config:{headers:[{glob:"**"}]}},{newHash:"b".repeat(64)},{oldHash:"c".repeat(64)},{original:new Map([...original].map(([k,v])=>[k,k==="/index.html"?"e".repeat(64):v]))}]){
  assert.notEqual(fingerprint,releasePlanHash({...args,...changed}));
 }
});
test("unreviewed historical HTML rejected before any request",async()=>{
 const f=fake();
 await assert.rejects(uploadReviewedFourDiagnostic({assetBytes:candidate,originalBytes:Buffer.concat([old,Buffer.from(" ")]),request:f.request,log:()=>{}}),/OLD_DIAGNOSTIC_BLOB_UNREVIEWED/);
 assert.equal(f.calls.length,0);
});

test("Windows CRLF checkout reproduces exact reviewed LF bytes and upload hash",()=>{
 const windows=Buffer.from(candidate.toString("utf8").replace(/\n/g,"\r\n"),"utf8");
 assert.notEqual(sha(windows),EXACT_CANDIDATE_SHA256);
 assert.deepEqual(reviewedCandidateBytes(windows),candidate);
 assert.deepEqual(reviewedCandidateBytes(candidate),candidate);
 assert.equal(sha(reviewedCandidateBytes(windows)),EXACT_CANDIDATE_SHA256);
 assert.equal(hash(reviewedCandidateBytes(windows)),hash(candidate));
});
test("reject every non-EOL change, mixed line endings, BOM and invalid UTF8",()=>{
 const text=candidate.toString("utf8");
 for(const bytes of [
  Buffer.concat([candidate,Buffer.from(" ")]),
  Buffer.from(text.replace(/\n/,"\r\n")),
  Buffer.concat([Buffer.from([0xef,0xbb,0xbf]),candidate]),
  Buffer.concat([candidate,Buffer.from([0xff])]),
  Buffer.from(text.replace(/\n/g,"\r\n").replace("STALE_AUTH_PROBE","ALTERED_PROBE"))
 ]){
  assert.throws(()=>reviewedCandidateBytes(bytes),/CANDIDATE_SHA256_MISMATCH/);
 }
});
