import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {BASELINE_BLOB,IDENTITY_BLOB,gitBlob,ruleVersion,contextFence,
 rawMembershipExpectation,collectEvidence,makeMetadataReader} from "../tools/production/nico-auto-finance-evidence.mjs";

function fixture({secondary=false,version="reviewed-candidate"}={}){
 const docs=new Map();
 const put=(p,d)=>docs.set(p,d);
 const user=(uid,cid,kind="internal",role="owner")=>({uid,companyId:cid,
  active:true,companyRole:role,role:role==="owner"?"leader":"member",
  accessKind:kind,memberType:kind==="partner"?"cooperator":"internal",
  canViewRevenue:kind!=="partner",canViewUnitPrice:kind!=="partner",
  teamId:role==="owner"?null:"team",email:uid+"@example.test"});
 put("companies/hub",{companyKind:"internal",active:true,ownerUid:"owner",masterUid:"owner"});
 put("companies/partner",{companyKind:"partner",active:true,ownerUid:"partnerOwner",masterUid:"partnerOwner",hubCompanyId:"hub"});
 put("partnerRelations/partner",{active:true,countSharingApproved:true,hubCompanyId:"hub",partnerCompanyId:"partner"});
 for(const [uid,cid,kind] of [["owner","hub","internal"],["partnerOwner","partner","partner"]]){
  const u=user(uid,cid,kind);
  put("users/"+uid,u);put("companies/"+cid+"/members/"+uid,{...u});
 }
 if(secondary){
  const u=user("dual","hub","internal","member");
  put("users/dual",u);put("companies/hub/members/dual",{...u});
  put("companies/partner/members/dual",user("dual","partner","partner","member"));
  put("partnerWorkspaceContexts/dual",{uid:"dual",active:true,kind:"partner_secondary",
   primaryCompanyId:"hub",partnerCompanyId:"partner",hubCompanyId:"hub",role:"member",
   teamId:"team",emailLower:"dual@example.test"});
 }
 const reader={
  list:async n=>new Map([...docs].filter(([p])=>p.split("/").length===2&&p.startsWith(n+"/")).map(([p,d])=>[p.split("/")[1],d])),
  get:async p=>docs.get(p)??null
 };
 const authService={getUser:async uid=>({uid,email:uid+"@example.test",disabled:false,emailVerified:true})};
 return {docs,reader,authService,version,run:()=>collectEvidence({reader,authService,version})};
}
test("pins reviewed baseline and workspace identity source",()=>{
 const root=new URL("../",import.meta.url);
 const rules=readFileSync(new URL("firestore.rules",root),"utf8");
 assert.equal(gitBlob(rules),BASELINE_BLOB);
 assert.equal(ruleVersion(rules),"reviewed-baseline");
 assert.equal(ruleVersion(rules+" "),"unknown");
 assert.equal(gitBlob(readFileSync(new URL("functions-partner-workspace/workspace-identity.cjs",root),"utf8")),IDENTITY_BLOB);
});
test("direct partner and linked hub owner pass metadata, NEVER actual token or release gates",async()=>{
 const report=await fixture().run();
 assert.equal(report.metadataEvidence,"PASS");
 assert.equal(report.directPartnerScopePresent,true);
 assert.equal(report.allPartnerHubsHaveVerifiedOwner,true);
 for(const k of ["realAccountGetListDenialProven","realCountReadProven","realOwnerLoginProven",
  "normalSaveProven","productionFunctionsParityProven","hostingParityProven",
  "substituteForAuthenticatedApproval","releaseReady"])assert.equal(report[k],false);
 assert.equal(report.originalFinancialDocumentsRead,0);
 assert.equal(report.productionWrites,0);
 assert.doesNotMatch(JSON.stringify(report),/@example|partnerOwner|\"dual\"/);
});
test("candidate fences an active secondary context but baseline must warn",async()=>{
 const before=await fixture({secondary:true,version:"reviewed-baseline"}).run();
 assert.equal(before.partnerRawReadPathPossible,true);
 assert.equal(before.metadataEvidence,"HOLD");
 const after=await fixture({secondary:true}).run();
 assert.equal(after.secondaryPartnerScopePresent,true);
 assert.equal(after.partnerRawReadPathPossible,false);
 assert.equal(after.metadataEvidence,"PASS");
});
test("missing or malformed active field is fenced but never identity proof",async()=>{
 for(const ctx of [{},{active:null},{active:"false"},{active:0}]){
  assert.equal(contextFence(ctx),true);
  const f=fixture();f.docs.set("partnerWorkspaceContexts/partnerOwner",ctx);
  assert.equal((await f.run()).metadataEvidence,"HOLD");
 }
 assert.equal(contextFence({active:false}),false);
});
test("stopped primary membership remains HOLD, never reactivated",async()=>{
 const f=fixture({secondary:true});
 f.docs.get("users/dual").active=false;
 f.docs.get("companies/hub/members/dual").active=false;
 const r=await f.run();
 assert.equal(r.inactiveContextNeedsReview,true);
 assert.equal(r.metadataEvidence,"HOLD");
});
test("disabled or unverified auth is not actual count eligibility",async()=>{
 for(const a of [{disabled:true},{emailVerified:false},{email:"different@example.test"}]){
  const f=fixture();
  const get=f.authService.getUser;
  f.authService.getUser=async uid=>({...await get(uid),...(uid==="partnerOwner"?a:{})});
  assert.equal((await f.run()).metadataEvidence,"HOLD");
 }
});
test("missing relation or mismatched member marker remains HOLD",async()=>{
 for(const change of [f=>f.docs.delete("partnerRelations/partner"),
  f=>f.docs.get("companies/partner/members/partnerOwner").canViewRevenue=true,
  f=>f.docs.get("partnerRelations/partner").hubCompanyId="other"]){
  const f=fixture();change(f);
  assert.equal((await f.run()).metadataEvidence,"HOLD");
 }
});
test("owner cannot be counted as independent when only unrelated hub owner remains",async()=>{
 const f=fixture();
 f.docs.get("companies/partner").hubCompanyId="other";
 f.docs.get("partnerRelations/partner").hubCompanyId="other";
 f.docs.set("companies/other",{companyKind:"internal",active:true,ownerUid:"absent"});
 const r=await f.run();
 assert.equal(r.allPartnerHubsHaveVerifiedOwner,false);
 assert.equal(r.metadataEvidence,"HOLD");
});
test("active owner secondary context cannot hide owner finance interruption",async()=>{
 const f=fixture();
 f.docs.set("partnerWorkspaceContexts/owner",{uid:"owner",active:true,kind:"partner_secondary",
  primaryCompanyId:"hub",partnerCompanyId:"partner",hubCompanyId:"hub",role:"member",teamId:"team"});
 const r=await f.run();
 assert.equal(r.ownerFinanceExpectationBlocked,true);
 assert.equal(r.metadataEvidence,"HOLD");
});
test("explicit null active and marker fields do not receive legacy defaults",()=>{
 const a={version:"reviewed-baseline",user:{companyId:"hub"},member:{},company:{},companyId:"hub"};
 assert.equal(rawMembershipExpectation(a),"READ_PATH_POSSIBLE");
 assert.equal(rawMembershipExpectation({...a,user:{companyId:"hub",active:null}}),"DENY_EXPECTED");
 assert.equal(rawMembershipExpectation({...a,member:{accessKind:null}}),"DENY_EXPECTED");
 assert.equal(rawMembershipExpectation({...a,version:"unreviewed"}),"UNKNOWN");
});
test("unknown Rules stops before identity scan",async()=>{
 const f=fixture({version:"unknown"});
 await assert.rejects(f.run(),/UNREVIEWED_RULES/);
});
test("metadata adapter denies finance, credentials, arbitrary collections and over-cap scans",async()=>{
 let calls=0;
 const db={doc:p=>p,collection:n=>({select:(...fields)=>({limit:cap=>({n,fields,cap})})})};
 const tx={getAll:async(p,options)=>{calls++;assert.ok(options.fieldMask.length);return [{exists:false}]},
  get:async q=>{calls++;return {size:q.cap,docs:[]}}};
 const reader=makeMetadataReader(db,tx);
 for(const p of ["records/x","products/x","revenueGoals/x","recordCorrections/x","partnerCodeCredentials/x","companies/x/members/y/extra"]){
  await assert.rejects(reader.get(p),/PATH_NOT_ALLOWED/);
 }
 await assert.rejects(reader.list("records"),/LIST_NOT_ALLOWED/);
 assert.equal(calls,0);
 await reader.get("companies/hub/members/owner");assert.equal(calls,1);
 await assert.rejects(reader.list("users"),/SCAN_CAP/);
 assert.equal(calls,2);
});
test("metadata adapter caps repeated reads and requires read snapshot",async()=>{
 const db={doc:p=>p};
 const tx={get:async()=>{},getAll:async()=>[{exists:false}]};
 assert.throws(()=>makeMetadataReader(db,null),/READ_ONLY_SNAPSHOT_REQUIRED/);
 const reader=makeMetadataReader(db,tx);
 for(let i=0;i<1000;i++)await reader.get("users/x");
 await assert.rejects(reader.get("users/x"),/READ_CAP/);
});
