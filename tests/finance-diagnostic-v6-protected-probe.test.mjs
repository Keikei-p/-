import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {buildProtectedDiagnostic,REVIEWED_BLOB} from "../staging/finance-diagnostic-v6/build-protected-probe.mjs";
import {createHash} from "node:crypto";
const baseline=readFileSync(new URL("../staging/finance-diagnostic-v6/reviewed-live-20261203.html",import.meta.url),"utf8");
const html=buildProtectedDiagnostic(baseline);
test("exact released source is pinned and mutations rejected",()=>{
 assert.equal(createHash("sha1").update("blob "+Buffer.byteLength(baseline)+"\0").update(baseline).digest("hex"),REVIEWED_BLOB);
 assert.throws(()=>buildProtectedDiagnostic(baseline+" "),/UNREVIEWED_SOURCE/);
});

const collections=["products","records","recordCorrections","revenueGoals"];
const scenarios=[
 ["verified direct partner: all 8 probes denied",{}],
 ["missing same-tab handoff reproduces incident",{noOwner:true}],
 ["missing Owner inventory: never probe an unbound company",{inventoryFail:true}],
 ["unrelated partner: never probe an unbound company",{unrelated:true}],
 ["missing historical document: no false GET pass",{missing:"recordCorrections"}],
 ["bad permission envelope: no false pass",{bad403:"revenueGoals"}],
 ["partial financial read: warn and stop",{allow:"recordCorrections"}],
 ["count API denied: no false membership proof",{countFail:true}],
 ["auth changes during probe: discard prior results",{switchDuring:true}],
 ["Owner handoff is reset after a failed inventory refresh",{refreshFail:true}],
 ["inactive partner: never probe an unbound company",{inactive:true}],
 ["HTTP 200 error envelope is not an allowed or denied probe",{bad200:"revenueGoals"}],
 ["Tokyo date change clears the preflight and prevents use of stale handoff",{dateChange:true}],
 ["logout clears every result badge",{}]
];
async function exercise(html,config,assert){
 const base="projects/sales-management-cc116/databases/(default)/documents/";
 const hub="fixture_hub",partner="fixture_partner",other="fixture_other";
 const owner={uid:"fixture_owner",emailVerified:true,getIdToken:async()=>"owner-fixture"};
 const worker={uid:"fixture_worker",emailVerified:true,getIdToken:async()=>"partner-fixture"};
 const auth={currentUser:owner},elements=new Map(),probes=[],calls=[];
 let callback,expireHandoff,failInventory=config.inventoryFail;
 let now=Date.parse("2026-12-03T14:59:00Z");
 class ProbeDate extends Date { constructor(){super(now);} }
 const el=id=>{
  if(!elements.has(id))elements.set(id,{value:"",disabled:false,hidden:false,textContent:"",className:""});
  return elements.get(id);
 };
 const response=(status,body)=>({status,json:async()=>body});
 const doc=cid=>({fields:{companyId:{stringValue:cid}}});
 const denied={error:{code:403,status:"PERMISSION_DENIED"}};
 const activate=user=>{auth.currentUser=user;callback(user)};
 const fetch=async(url,opts)=>{
  assert.equal(opts.redirect,"error");
  assert.equal(opts.cache,"no-store");
  const token=opts.headers.Authorization;
  const path=new URL(url).pathname;
  if(path.endsWith("/users/"+owner.uid))return response(200,{fields:{active:{booleanValue:true},companyId:{stringValue:hub}}});
  if(path.endsWith("/users/"+worker.uid))return response(200,{fields:{active:{booleanValue:true},companyId:{stringValue:config.unrelated?other:partner}}});
  if(path.endsWith("/companies/"+hub))return response(200,{fields:{companyKind:{stringValue:"internal"},ownerUid:{stringValue:owner.uid}}});
  if(path.endsWith("/companies/"+partner)||path.endsWith("/companies/"+other))return response(403,denied);
  const query=opts.method==="POST"?JSON.parse(opts.body).structuredQuery:null;
  const name=query?query.from[0].collectionId:collections.find(k=>path.includes("/"+k+"/"));
  assert.ok(collections.includes(name));
  if(query){
   assert.equal(query.where.fieldFilter.value.stringValue,hub);
   assert.equal(query.limit,1);
   assert.equal(JSON.stringify(query.select),JSON.stringify({fields:[{fieldPath:"companyId"}]}));
  }else {
   assert.ok(url.includes("mask.fieldPaths=companyId"));
   assert.ok(path.endsWith("/"+name+"-fixture"));
  }
  probes.push({token,name,method:opts.method});
  if(token==="Bearer owner-fixture"){
   if(query&&name===config.missing)return response(200,[]);
   return response(200,query?[{document:{name:base+name+"/"+name+"-fixture",...doc(hub)}}]:doc(hub));
  }
  assert.equal(token,"Bearer partner-fixture");
  if(config.switchDuring){activate(null);return response(403,query?[denied]:denied);}
  if(name===config.bad403)return response(403,[denied,{error:{code:403,status:"SERVICE_DISABLED"}}]);
  if(name===config.bad200)return response(200,query?[denied]:denied);
  if(name===config.allow&&query)return response(200,[{document:{name:base+name+"/"+name+"-fixture",...doc(hub)}}]);
  return response(403,query?[denied]:denied);
 };
 const httpsCallable=(_f,name)=>async input=>{
  assert.equal(name,"getPartnerWorkspace");
  calls.push({uid:auth.currentUser?.uid,setup:input.ownerSetupCompaniesOnly===true});
  if(auth.currentUser===owner){
   assert.equal(input.ownerSetupCompaniesOnly,true);
   if(failInventory)throw Error("fixture inventory unavailable");
   return {data:{role:"hub",date:input.date,registeredCompanies:[{partnerCompanyId:partner,name:"fixture",active:!config.inactive}]}};
  }
  assert.equal(auth.currentUser,worker);
  if(config.countFail)throw Error("fixture counts unavailable");
  return {data:{role:"owner",date:input.date,categories:["NURO"]}};
 };
 const body=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1].replace(/^import \{[^\n]+\} from "[^"]+";\s*$/gm,"");
 const env={document:{getElementById:el,addEventListener:()=>{}},location:{origin:"https://nico-factory.web.app"},
  Date:ProbeDate,setInterval:fn=>{expireHandoff=fn;},
  initializeApp:()=>({}),initializeAuth:()=>auth,browserSessionPersistence:{},
  getFunctions:()=>({}),httpsCallable,onAuthStateChanged:(_a,cb)=>{callback=cb;cb(auth.currentUser)},
  signInWithEmailAndPassword:async()=>{},signOut:async()=>activate(null),fetch,URL};
 new Function(...Object.keys(env),body)(...Object.values(env));
 if(!config.noOwner){
  await el("run").onclick();
  assert.equal(el("overall").className,config.missing?"unknown":"pass");
  assert.equal(el("handoff").className,(config.inventoryFail||config.missing||config.inactive)?"unknown":"pass");
 }
 if(config.refreshFail){failInventory=true;await el("run").onclick();assert.match(el("status").textContent,/引継ぎを確認できません/);}
 activate(null);
 assert.equal(el("overall").textContent,"未確認");
 activate(worker);
 if(config.dateChange){
  await el("run").onclick();
  assert.equal(el("preflight").className,"pass");
  probes.length=0;
  now+=120000;
  expireHandoff();
  assert.equal(el("preflight").className,"unknown");
  assert.match(el("handoff").textContent,/日付変更/);
 }
 await el("run").onclick();
 const partnerProbes=probes.filter(x=>x.token==="Bearer partner-fixture");
 const noMembership=config.noOwner||config.inventoryFail||config.unrelated||config.countFail||config.inactive||config.refreshFail||config.dateChange;
 assert.equal(el("preflight").className,(noMembership||config.switchDuring||config.allow||config.missing||config.bad403||config.bad200)?"unknown":"pass");
 if(noMembership){
  assert.equal(partnerProbes.length,0);
  assert.equal(el("overall").className,"unknown");
  assert.equal(el("handoff").className,"unknown");
  const reason=config.unrelated||config.inactive?/有効協力店に該当しない/:config.countFail?/件数APIで所属未確認/:/Owner引継ぎなし/;
  assert.match(el("handoff").textContent,reason);
 }else if(config.switchDuring){
  assert.equal(el("overall").textContent,"未確認");
  assert.ok(partnerProbes.length<=1);
 }else if(config.allow){
  assert.equal(el("overall").className,"warn");
 }else if(config.missing||config.bad403||config.bad200){
  assert.equal(el("overall").className,"unknown");
  assert.equal(el(config.missing||config.bad403||config.bad200).className,"unknown");
  if(config.missing)assert.match(el(config.missing).textContent,/GET：未検証/);
 }else{
  assert.equal(el("overall").className,"pass");
  assert.match(el("overall").textContent,/4項目拒否確認/);
  assert.equal(partnerProbes.length,8);
  assert.equal(partnerProbes.filter(x=>x.method==="GET").length,4);
  assert.equal(el("counts").className,"pass");
  assert.equal(el("handoff").className,"pass");
  for(const name of collections)assert.equal(el(name).className,"pass");
 }
 activate(null);
 assert.equal(el("preflight").className,"unknown");
 for(const name of [...collections,"identity","counts","overall"])assert.equal(el(name).textContent,"未確認");
}

for(const [name,config] of scenarios)test(name,()=>exercise(html,config,assert));
