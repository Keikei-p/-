#!/usr/bin/env node
/**
 * Read-only automatic finance-boundary evidence. No sign-in, token minting,
 * financial document reads, Auth changes, deployments or approval generation.
 * Reuses the reviewed workspace scope checks, not the authenticated actor.
 * Output is structural evidence, NEVER an authenticated production receipt.
 */
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {fileURLToPath} from "node:url";
import path from "node:path";
import {makeWorkspaceIdentity} from "../../functions-partner-workspace/workspace-identity.cjs";

export const PROJECT="sales-management-cc116";
export const BASELINE_BLOB="6d3f165791188394d473417414e34208cd56bae6";
export const CANDIDATE_BLOB="9eca5c49957d370bbf092b9783dfa0e97f1a735a";
export const IDENTITY_BLOB="e06305c7dd151a3e5bab93a394396754fd25088e";
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const RULESET=/^projects\/sales-management-cc116\/rulesets\/[A-Za-z0-9_-]+$/;
const MAX_READS=1000;
const LIMITS={users:200,companies:100,partnerWorkspaceContexts:50};
const FIELDS=Object.freeze({
 users:["uid","companyId","active","companyRole","role","accessKind","memberType","canViewRevenue","canViewUnitPrice","teamId","authKind","email"],
 companies:["companyKind","active","ownerUid","masterUid","hubCompanyId"],
 members:["uid","companyId","active","companyRole","role","accessKind","memberType","canViewRevenue","canViewUnitPrice","teamId","authKind"],
 partnerWorkspaceContexts:["uid","kind","active","primaryCompanyId","partnerCompanyId","hubCompanyId","role","teamId","emailLower"],
 partnerRelations:["active","countSharingApproved","hubCompanyId","partnerCompanyId"]
});
const stop=code=>{throw Error("NICO_AUTO_"+code);};
const check=(ok,code)=>{if(!ok)stop(code);};
const own=(x,k)=>Object.hasOwn(x??{},k);
const validId=x=>typeof x==="string"&&ID.test(x);
export const gitBlob=s=>createHash("sha1").update("blob "+Buffer.byteLength(s)+"\0").update(s).digest("hex");
export function ruleVersion(source){
 const blob=gitBlob(source);
 return blob===BASELINE_BLOB?"reviewed-baseline":blob===CANDIDATE_BLOB?"reviewed-candidate":"unknown";
}
const activeLegacy=x=>x!=null&&(!own(x,"active")||x.active===true);
const getDefault=(x,k,v)=>own(x,k)?x[k]:v;
const internalTypes=["internal","direct","member","managed"];

// Exact reviewed sameCompany/isCompanyMember predicate, for metadata evidence
// only. A synthetic emulator remains the executable Rules proof. No claim
// about current client tokens, SDK reads, network, other endpoints or caches.
export function legacyMembership({user,member,company,companyId}){
 return activeLegacy(user)&&activeLegacy(member)&&company!=null&&
  user.companyId===companyId&&getDefault(company,"companyKind","internal")==="internal"&&
  getDefault(user,"accessKind","internal")==="internal"&&
  getDefault(member,"accessKind","internal")==="internal"&&
  internalTypes.includes(getDefault(user,"memberType","internal"))&&
  internalTypes.includes(getDefault(member,"memberType","internal"));
}
export function contextFence(context){
 return context!=null&&getDefault(context,"active",true)!==false;
}
export function rawMembershipExpectation({version,user,member,company,companyId,context}){
 if(!["reviewed-baseline","reviewed-candidate"].includes(version))return "UNKNOWN";
 if(version==="reviewed-candidate"&&contextFence(context))return "DENY_EXPECTED";
 return legacyMembership({user,member,company,companyId})?"READ_PATH_POSSIBLE":"DENY_EXPECTED";
}

// No write methods, arbitrary collection reads or credential collections.
// Only masked identity reads; all results remain inside the process.
export function makeMetadataReader(db,tx){
 check(tx&&typeof tx.getAll==="function"&&typeof tx.get==="function","READ_ONLY_SNAPSHOT_REQUIRED");
 let reserved=0;
 const charge=n=>{check(Number.isSafeInteger(n)&&reserved+n<=MAX_READS,"READ_CAP");reserved+=n;};
 const fieldKey=p=>{
  const a=p.split("/");
  check(a.every(validId),"IDENTIFIER");
  if(a.length===2&&["users","companies","partnerWorkspaceContexts","partnerRelations"].includes(a[0]))return a[0];
  if(a.length===4&&a[0]==="companies"&&a[2]==="members")return "members";
  stop("PATH_NOT_ALLOWED");
 };
 const get=async p=>{
  const key=fieldKey(p);charge(1);
  const [s]=await tx.getAll(db.doc(p),{fieldMask:[...FIELDS[key]]});
  return s.exists?s.data():null;
 };
 const list=async name=>{
  check(own(LIMITS,name),"LIST_NOT_ALLOWED");
  const cap=LIMITS[name];charge(cap+1);
  const snap=await tx.get(db.collection(name).select(...FIELDS[name]).limit(cap+1));
  check(snap.size<=cap,"SCAN_CAP");
  return new Map(snap.docs.map(s=>{
   check(validId(s.id),"IDENTIFIER");
   return [s.id,s.data()];
  }));
 };
 return Object.freeze({get,list,reserved:()=>reserved});
}

// The actual reviewed scope() implementation receives a narrow read adapter.
// No actor(), custom token, code-session token or user impersonation is used.
export function scopedDb(reader){
 const doc=p=>Object.freeze({
  get:async()=>{const d=await reader.get(p);return {exists:d!==null,data:()=>d??undefined};},
  collection:n=>collection(p+"/"+n)
 });
 const collection=p=>Object.freeze({doc:id=>doc(p+"/"+id)});
 return Object.freeze({collection});
}
class ScopeDenied extends Error{constructor(code){super("SCOPE_REJECTED");this.code=code;}}
const isAuthMetadataValid=(a,u,uid)=>a?.uid===uid&&a.disabled===false&&a.emailVerified===true&&
 typeof a.email==="string"&&a.email.includes("@")&&
 (typeof u.email!=="string"||u.email.trim().toLowerCase()===a.email.trim().toLowerCase());

export async function collectEvidence({reader,authService,version}){
 check(["reviewed-baseline","reviewed-candidate"].includes(version),"UNREVIEWED_RULES");
 const [users,companies,contexts]=await Promise.all(["users","companies","partnerWorkspaceContexts"].map(n=>reader.list(n)));
 const identity=makeWorkspaceIdentity({db:scopedDb(reader),getAuth:()=>{stop("AUTH_ACTOR_NOT_ALLOWED");},HttpsError:ScopeDenied});
 const flags={ownerScopePresent:false,directPartnerScopePresent:false,secondaryPartnerScopePresent:false,
  ownerFinanceExpectationBlocked:false,partnerRawReadPathPossible:false,unclassifiedIdentityPresent:false,
  inactiveContextNeedsReview:false};
 const verifiedHubs=new Set(),partnerHubs=new Set();
 const eligible=async(uid,u,workspace,expected)=>{
  if(u.authKind==="partner_code_shared"){flags.unclassifiedIdentityPresent=true;return false;}
  let a;
  try{a=await authService.getUser(uid);}catch{flags.unclassifiedIdentityPresent=true;return false;}
  if(!isAuthMetadataValid(a,u,uid)){flags.unclassifiedIdentityPresent=true;return false;}
  try{
   const s=await identity.scope(uid,null,workspace);
   if(s.kind!==expected){flags.unclassifiedIdentityPresent=true;return false;}
   if(expected==="partner"){
    const hub=companies.get(s.hubId);
    if(!hub||hub.companyKind==="partner"||hub.active===false){flags.unclassifiedIdentityPresent=true;return false;}
    partnerHubs.add(s.hubId);
   }else verifiedHubs.add(s.cid);
   return true;
  }catch(e){
   if(e instanceof ScopeDenied){flags.unclassifiedIdentityPresent=true;return false;}
   throw e;
  }
 };
 // Every stored context that would trigger the candidate fence is considered,
 // including malformed flags. Explicit false alone is inactive in the Rules.
 for(const [uid,ctx] of contexts){
  if(!contextFence(ctx))continue;
  const u=users.get(uid);
  if(!u||ctx.active!==true||ctx.kind!=="partner_secondary"||ctx.uid!==uid||
     !validId(ctx.primaryCompanyId)||!validId(ctx.partnerCompanyId)||
     u.companyId!==ctx.primaryCompanyId){
   flags.unclassifiedIdentityPresent=true;continue;
  }
  const c=companies.get(u.companyId);
  const m=await reader.get("companies/"+u.companyId+"/members/"+uid);
  const expectation=rawMembershipExpectation({version,user:u,member:m,company:c,companyId:u.companyId,context:ctx});
  if(expectation==="READ_PATH_POSSIBLE")flags.partnerRawReadPathPossible=true;
  if(u.active===false||m?.active===false){flags.inactiveContextNeedsReview=true;continue;}
  if(await eligible(uid,u,ctx.partnerCompanyId,"partner"))flags.secondaryPartnerScopePresent=true;
 }
 for(const [uid,u] of users){
  if(!validId(u.companyId)){if(u.active!==false)flags.unclassifiedIdentityPresent=true;continue;}
  const c=companies.get(u.companyId),ctx=contexts.get(uid)??null;
  if(u.active===false)continue;
  const m=await reader.get("companies/"+u.companyId+"/members/"+uid);
  if(!c||!m){flags.unclassifiedIdentityPresent=true;continue;}
  const partnerMarked=c.companyKind==="partner"||u.accessKind==="partner"||u.memberType==="cooperator"||
   m.accessKind==="partner"||m.memberType==="cooperator";
  const ownerMarked=u.companyRole==="owner"||m.companyRole==="owner"||c.ownerUid===uid||c.masterUid===uid;
  if(!partnerMarked&&!ownerMarked)continue;
  const expectation=rawMembershipExpectation({version,user:u,member:m,company:c,companyId:u.companyId,context:ctx});
  if(partnerMarked){
   if(expectation==="READ_PATH_POSSIBLE")flags.partnerRawReadPathPossible=true;
   if(c?.companyKind!=="partner"||contextFence(ctx)){flags.unclassifiedIdentityPresent=true;continue;}
   if(await eligible(uid,u,"","partner"))flags.directPartnerScopePresent=true;
  }else if(c?.companyKind!=="partner"){
   if(contextFence(ctx)||expectation!=="READ_PATH_POSSIBLE"){flags.ownerFinanceExpectationBlocked=true;continue;}
   if(await eligible(uid,u,"","hub"))flags.ownerScopePresent=true;
  }
 }
 const hasPartner=flags.directPartnerScopePresent||flags.secondaryPartnerScopePresent;
 const allPartnerHubsHaveVerifiedOwner=hasPartner&&[...partnerHubs].every(h=>verifiedHubs.has(h));
 const metadataComplete=flags.ownerScopePresent&&allPartnerHubsHaveVerifiedOwner&&
  !flags.ownerFinanceExpectationBlocked&&!flags.partnerRawReadPathPossible&&
  !flags.unclassifiedIdentityPresent&&!flags.inactiveContextNeedsReview;
 return Object.freeze({
  mode:"AUTOMATED_READ_ONLY_METADATA_EVIDENCE",
  rulesVersion:version,...flags,allPartnerHubsHaveVerifiedOwner,
  metadataEvidence:metadataComplete?"PASS":"HOLD",
  // These are deliberately NEVER asserted by this tool.
  realAccountGetListDenialProven:false,realCountReadProven:false,
  realOwnerLoginProven:false,normalSaveProven:false,
  productionFunctionsParityProven:false,hostingParityProven:false,
  substituteForAuthenticatedApproval:false,releaseReady:false,
  originalFinancialDocumentsRead:0,productionWrites:0,deploys:0
 });
}

export async function liveRules(credential){
 const {access_token:token}=await credential.getAccessToken();
 check(typeof token==="string"&&token.length>30&&!/\s/.test(token),"ADC_REQUIRED");
 const get=async p=>{
  const res=await fetch("https://firebaserules.googleapis.com/v1/"+p,{
   method:"GET",redirect:"error",signal:AbortSignal.timeout(20000),
   headers:{Authorization:"Bearer "+token,"x-goog-user-project":PROJECT}});
  check(res.ok,"RULES_READ_FAILED");return res.json();
 };
 const release=await get("projects/"+PROJECT+"/releases/cloud.firestore");
 check(RULESET.test(release.rulesetName??""),"RULESET_NAME");
 const data=await get(release.rulesetName);
 const files=data.source?.files;
 check(Array.isArray(files)&&files.length===1&&typeof files[0].content==="string","RULES_SOURCE");
 return {name:release.rulesetName,updated:release.updateTime,version:ruleVersion(files[0].content)};
}
export function openReadOnlyEnvironment(){
 check(process.env.NICO_AUTO_FINANCE_MODE==="READ_ONLY"&&process.env.FIREBASE_PROJECT_ID===PROJECT,"EXPLICIT_READ_GATE");
 check(!process.env.FIRESTORE_EMULATOR_HOST&&!process.env.FIREBASE_AUTH_EMULATOR_HOST,"EMULATOR_ENVIRONMENT");
 const root=new URL("../../",import.meta.url);
 check(JSON.parse(readFileSync(new URL(".firebaserc",root),"utf8")).projects.default===PROJECT,"PROJECT");
 check(gitBlob(readFileSync(new URL("functions-partner-workspace/workspace-identity.cjs",root),"utf8"))===IDENTITY_BLOB,"IDENTITY_SOURCE_CHANGED");
 const require=createRequire(new URL("functions/package.json",root));
 const {initializeApp,applicationDefault}=require("firebase-admin/app");
 const {getFirestore}=require("firebase-admin/firestore");
 const {getAuth}=require("firebase-admin/auth");
 const credential=applicationDefault();
 const app=initializeApp({projectId:PROJECT,credential});
 return {credential,db:getFirestore(app),auth:getAuth(app)};
}
export async function auditMetadata({credential,db,auth}){
 const before=await liveRules(credential);
 check(before.version!=="unknown","UNREVIEWED_RULES");
 const report=await db.runTransaction(tx=>collectEvidence({reader:makeMetadataReader(db,tx),
  authService:{getUser:uid=>auth.getUser(uid)},version:before.version}),{readOnly:true});
 const after=await liveRules(credential);
 check(before.name===after.name&&before.updated===after.updated&&before.version===after.version,"RULES_CHANGED_DURING_AUDIT");
 return Object.freeze({...report,observedAt:new Date().toISOString()});
}
async function main(){
 check(process.argv.length===3&&process.argv[2]==="--read-only","EXPLICIT_READ_GATE");
 const report=await auditMetadata(openReadOnlyEnvironment());
 console.log("NICO_AUTO_EVIDENCE "+JSON.stringify(report));
 console.log("RELEASE_READY=NO; AUTHENTICATED_PROOF_GATE_UNCHANGED");
 if(report.metadataEvidence!=="PASS")process.exitCode=2;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 main().catch(e=>{
  console.error(/^NICO_AUTO_[A-Z_]+$/.test(e?.message??"")?e.message:"NICO_AUTO_UNVERIFIED");
  console.log("RELEASE_READY=NO");process.exitCode=1;
 });
}
