// Targeted synthetic-only regression for unset and configured revenue goals.
// No real documents, credentials or production endpoint may be used.
import {test,before,after,beforeEach} from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import {collection,doc,getDocFromServer,getDocsFromServer,query,where,setDoc} from "firebase/firestore";
import {proposeSecondaryFinanceFence} from "../security/secondary-finance-read-fence.mjs";

const project="demo-sales-revenue-goal-fence";
const host=process.env.FIRESTORE_EMULATOR_HOST||"";
if(!/^(?:127[.]0[.]0[.]1|localhost):[0-9]{2,5}$/.test(host)||
 process.env.GOOGLE_APPLICATION_CREDENTIALS||process.env.FIREBASE_SERVICE_ACCOUNT_JSON||
 process.env.GCLOUD_PROJECT!==project||process.env.FIREBASE_PROJECT_ID!==project)
 throw Error("DEMO_ONLY");
const rules=proposeSecondaryFinanceFence();
const bytes=Buffer.from(rules,"utf8");
const blob=createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
assert.equal(blob,"9eca5c49957d370bbf092b9783dfa0e97f1a735a",
 "must match exact #831 candidate 243bf9cb Rules blob");
let env;
const hub="fixture-hub",partner="fixture-partner";
const users={
 owner:{companyId:hub,companyRole:"owner",role:"leader"},
 direct:{companyId:partner,companyRole:"owner",role:"leader",accessKind:"partner"},
 secondary:{companyId:hub,companyRole:"member",role:"leader"},
 stopped:{companyId:hub,companyRole:"member",role:"leader",active:false}
};
const profile=(uid,v)=>({uid,active:true,teamId:"team-a",canViewRevenue:true,
 canViewUnitPrice:true,...v});
before(async()=>{env=await initializeTestEnvironment({projectId:project,firestore:{rules}})});
beforeEach(async()=>{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  await setDoc(doc(db,"companies",hub),{ownerUid:"owner",masterUid:"owner",companyKind:"internal",active:true});
  await setDoc(doc(db,"companies",partner),{ownerUid:"direct",masterUid:"direct",companyKind:"partner",hubCompanyId:hub,active:true});
  for(const [uid,v] of Object.entries(users)){
   const data=profile(uid,v);
   await setDoc(doc(db,"users",uid),data);
   await setDoc(doc(db,"companies",v.companyId,"members",uid),data);
  }
  for(const uid of ["secondary","stopped"]){
   await setDoc(doc(db,"partnerWorkspaceContexts",uid),{uid,kind:"partner_secondary",active:true,
    primaryCompanyId:hub,partnerCompanyId:partner,hubCompanyId:hub,role:"owner"});
  }
 });
});
after(async()=>{await env?.cleanup()});
const dbFor=uid=>env.authenticatedContext(uid,{email:uid+"@example.test",email_verified:true}).firestore();
const target=(db,id)=>doc(db,"revenueGoals",id);
const list=(db,cid=hub)=>query(collection(db,"revenueGoals"),where("companyId","==",cid));
async function denied(p){
 await assert.rejects(p,error=>error?.code==="permission-denied");
}
async function saveGoal(id,cid,value){
 await env.withSecurityRulesDisabled(ctx=>setDoc(target(ctx.firestore(),id),{
  companyId:cid,teamId:"team-a",month:"2026-12",targetRevenue:value
 }));
}
test("unset revenue goals: owner empty query succeeds, direct and active secondary cannot GET or LIST",async()=>{
 assert.equal((await getDocsFromServer(list(dbFor("owner")))).empty,true);
 for(const uid of ["direct","secondary","stopped"]){
  const db=dbFor(uid);
  await denied(getDocFromServer(target(db,"unset-hub-team-month")));
  await denied(getDocsFromServer(list(db)));
  await denied(getDocsFromServer(collection(db,"revenueGoals")));
 }
});
test("configured or zero target: owner retains values and partner cannot read",async()=>{
 for(const [id,value] of [["configured",500000],["zero",0]]){
  await saveGoal(id,hub,value);
  assert.equal((await getDocFromServer(target(dbFor("owner"),id))).data().targetRevenue,value);
  for(const uid of ["direct","secondary","stopped"])
   await denied(getDocFromServer(target(dbFor(uid),id)));
 }
 assert.equal((await getDocsFromServer(list(dbFor("owner")))).size,2);
 for(const uid of ["direct","secondary","stopped"])
  await denied(getDocsFromServer(list(dbFor(uid))));
});
test("direct partner cannot read its own company money goals, including zero and absent",async()=>{
 await saveGoal("partner-zero",partner,0);
 const db=dbFor("direct");
 await denied(getDocFromServer(target(db,"partner-zero")));
 await denied(getDocFromServer(target(db,"partner-unset")));
 await denied(getDocsFromServer(list(db,partner)));
});
test("secondary cannot bypass with team filters, old revenue grant or malformed active flag",async()=>{
 await saveGoal("old-primary",hub,1234);
 const db=dbFor("secondary");
 for(const active of [true,null,"false"]){
  await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),"partnerWorkspaceContexts","secondary"),{active},{merge:true}));
  await denied(getDocFromServer(target(db,"old-primary")));
  await denied(getDocsFromServer(query(list(db),where("teamId","==","team-a"))));
 }
});
test("inactive secondary context restores legitimate primary grants without changing source document",async()=>{
 await saveGoal("old-primary",hub,1234);
 await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),"partnerWorkspaceContexts","secondary"),{active:false},{merge:true}));
 const db=dbFor("secondary");
 assert.equal((await getDocFromServer(target(db,"old-primary"))).data().targetRevenue,1234);
 assert.equal((await getDocsFromServer(query(list(db),where("teamId","==","team-a")))).size,1);
});
