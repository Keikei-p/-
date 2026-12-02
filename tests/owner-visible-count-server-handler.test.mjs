import test from "node:test";
import assert from "node:assert/strict";
import {createStagedOwnerVisibleCountHandler}
 from "../ranking/owner-visible-count-server-handler.mjs";

const DAY="2026-11-08",MONTH="2026-11",TIME="2026-11-08T12:00:00Z";
const copy=x=>structuredClone(x);
const docs=()=>new Map([
 ["companies/hub",{name:"本社",companyKind:"internal",active:true,ownerUid:"hubOwner"}],
 ["companies/partner",{name:"協力店",companyKind:"partner",hubCompanyId:"hub",
  active:true,ownerUid:"partnerOwner"}],
 ["partnerRelations/partner",{hubCompanyId:"hub",partnerCompanyId:"partner",
  active:true,countSharingApproved:true,combinedRankingApprovedByHub:true,
  combinedRankingApprovedByPartner:true,individualNamesApprovedByHub:true,
  individualNamesApprovedByPartner:true}],
 ["companies/hub/rankingApprovals/partner",{
  companyId:"hub",hubCompanyId:"hub",partnerCompanyId:"partner",
  approvedByUid:"hubOwner",active:true,scope:"combined_rank_only",
  version:1,combinedRankingApproved:true,individualNamesApproved:true}],
 ["companies/partner/rankingApprovals/hub",{
  companyId:"partner",hubCompanyId:"hub",partnerCompanyId:"partner",
  approvedByUid:"partnerOwner",active:true,scope:"combined_rank_only",
  version:1,combinedRankingApproved:true,individualNamesApproved:true}],
 ["companies/hub/rankingProductVisibility/shared",{
  hubCompanyId:"hub",ownerUid:"hubOwner",version:1,
  enabledHubProductIds:["nuro"],partnerOverrides:{}}],
 ["products/nuro",{companyId:"hub",name:"NURO光",active:true,
  unitPrice:10000,revenue:20000,cashback:5000}]
]);
function fake(){
 const state=docs(),ops=[];
 for(const [uid,cid,access,memberType] of [
  ["hubOwner","hub","internal","direct"],
  ["partnerOwner","partner","partner","cooperator"]
 ]){
  const row={uid,companyId:cid,active:true,companyRole:"owner",
   email:uid+"@example.test",accessKind:access,memberType,
   canViewRevenue:access==="internal",canViewUnitPrice:access==="internal"};
  state.set("users/"+uid,row);
  state.set("companies/"+cid+"/members/"+uid,copy(row));
 }
 class Ref{
  constructor(path){this.path=path;this.id=path.split("/").at(-1);}
  collection(x){return new Coll(this.path+"/"+x);}
 }
 class Coll{
  constructor(path,filter=()=>true,max=Infinity){
   this.path=path;this.filter=filter;this.max=max;
  }
  doc(x){return new Ref(this.path+"/"+x);}
  where(key,op,value){
   assert.equal(op,"==");
   return new Coll(this.path,v=>this.filter(v)&&v[key]===value,this.max);
  }
  limit(n){return new Coll(this.path,this.filter,n);}
 }
 const db={collection:x=>new Coll(x),runTransaction:async(fn,options)=>{
  ops.push({kind:"transaction",options});
  const tx={get:async ref=>{
   ops.push({kind:"get",path:ref.path});
   if(ref instanceof Ref){
    const row=state.get(ref.path);
    return {id:ref.id,exists:row!==undefined,data:()=>copy(row)};
   }
   const rows=[...state].filter(([p,v])=>
    p.startsWith(ref.path+"/")&&
    !p.slice(ref.path.length+1).includes("/")&&ref.filter(v))
    .slice(0,ref.max).map(([p,v])=>({
     id:p.split("/").at(-1),exists:true,data:()=>copy(v)
    }));
   return {docs:rows,size:rows.length};
  }};
  return fn(tx);
 }};
 const auth={
  verifyIdToken:async(token,revoked)=>{
   assert.equal(revoked,true);
   const uid=token.includes("partner")?"partnerOwner":"hubOwner";
   return {uid,email:uid+"@example.test",email_verified:true};
  },
  getUser:async uid=>({uid,email:uid+"@example.test",
   emailVerified:true,disabled:false})
 };
 const FieldValue={serverTimestamp:()=>{throw Error("NO_WRITES");}};
 return {state,ops,db,auth,FieldValue};
}
function source(cid,n){
 const uid=cid+"Staff",teamId="team",recordId=cid+"Record";
 const productId=cid==="hub"?"nuro":"p-nuro";
 return {companyId:cid,companyLabel:cid==="hub"?"本社":"協力店",
  kind:cid==="hub"?"own":"partner",isComplete:true,consentVerified:true,
  readTime:TIME,completeWindows:{current:true,previous:false},
  teams:[{id:teamId,name:"営業班",goalCount:null}],
  roster:[{uid,teamId,name:"営業担当"}],
  products:[{companyId:cid,sourceId:productId,name:"NURO光",
   active:true,sortOrder:0}],
  records:[{companyId:cid,sourceId:recordId,uid,teamId,date:DAY,
   totalCount:n,reportStatus:"submitted",memberNameSnapshot:"営業担当",
   teamNameSnapshot:"営業班",workLocation:""}],
  lines:[{companyId:cid,recordId,sourceId:cid+"Line",uid,teamId,
   date:DAY,productId,count:n}]
 };
}
const countInput=context=>({
 hubCompanyId:"hub",approvedCompanyIds:["hub","partner"],
 period:{kind:"month",day:"2026-11-01",asOf:"2026-11-09"},
 sources:[source("hub",2),source("partner",5)],
 productGroups:[
  {companyId:"hub",productId:"nuro",groupId:"nuro",groupName:"NURO光"},
  {companyId:"partner",productId:"p-nuro",groupId:"nuro",groupName:"NURO光"}
 ],mappingsReviewed:true,
 // Deliberately malicious loader-supplied role must never override Auth.
 context:{...context,role:"hub_owner",viewerUid:"forged"}
});
const request=(uid="hub",query="month=2026-11",extra={})=>
 new Request("https://nico-factory.web.app/v1/owner-visible-counts?"+query,{
  method:extra.method||"GET",
  headers:{Authorization:"Bearer "+(uid==="partner"?"partner":"hub").repeat(8),
   Origin:extra.origin||"https://nico-factory.web.app"}
 });
function handler(f,loader=countInput,enabled=true){
 return createStagedOwnerVisibleCountHandler({
  enabled,db:f.db,auth:f.auth,FieldValue:f.FieldValue,
  loadCompleteVerifiedCountInput:async({month,context})=>{
   assert.equal(month,MONTH);
   return loader(context);
  }
 });
}
test("disabled by default and no Firebase dependencies invoked",async()=>{
 const result=await createStagedOwnerVisibleCountHandler()(request());
 assert.equal(result.status,503);
 assert.deepEqual(await result.json(),{error:"service_disabled"});
});
test("authenticated hub and partner receive consistent ON-only counts, no raw finance",async()=>{
 const f=fake(),run=handler(f);
 const hub=await run(request());
 assert.equal(hub.status,200);
 const owner=await hub.json();
 assert.equal(owner.role,"hub_owner");
 assert.deepEqual(owner.summary,{own:2,partner:5,total:7,unidentified:0});
 const partner=await run(request("partner"));
 assert.equal(partner.status,200);
 const view=await partner.json();
 assert.equal(view.role,"partner_owner");
 assert.equal(view.own.count,5);
 assert.equal(view.publicRanking.products[0].count,7);
 assert(!("companyBreakdown" in view));
 assert(!/revenue|unitPrice|cashback|10000|20000/.test(JSON.stringify(view)));
 assert(f.ops.every(x=>x.kind!=="transaction"||x.options?.readOnly===true));
 assert(f.ops.every(x=>x.kind!=="get"||
  !/\/(?:records|recordCorrections|revenueGoals)\//.test(x.path)));
});
test("global OFF, partner-specific OFF, and re-ON preserve originals",async()=>{
 const f=fake(),run=handler(f),key="companies/hub/rankingProductVisibility/shared";
 const original=copy(f.state.get("products/nuro"));
 f.state.get(key).enabledHubProductIds=[];
 assert.equal((await (await run(request())).json()).summary.total,0);
 f.state.get(key).enabledHubProductIds=["nuro"];
 f.state.get(key).partnerOverrides={partner:[]};
 assert.deepEqual((await (await run(request())).json()).summary,
  {own:2,partner:0,total:2,unidentified:0});
 f.state.get(key).partnerOverrides={};
 assert.equal((await (await run(request())).json()).summary.total,7);
 assert.deepEqual(f.state.get("products/nuro"),original);
});
test("revoked owner, count sharing, forged loader scope, missing mapping fail closed",async()=>{
 const f=fake(),run=handler(f);
 f.state.get("partnerRelations/partner").countSharingApproved=false;
 assert.equal((await run(request())).status,503);
 f.state.get("partnerRelations/partner").countSharingApproved=true;
 const bad=handler(f,c=>({...countInput(c),approvedCompanyIds:["hub"]}));
 assert.equal((await bad(request())).status,503);
 const mapping=handler(f,c=>({...countInput(c),mappingsReviewed:false}));
 assert.equal((await mapping(request())).status,503);
 f.state.get("companies/hub").ownerUid="attacker";
 assert.equal((await run(request())).status,503);
});

test("canonical HTTP keeps existing linked counts without additional consent and masks other-company names",async()=>{
 const f=fake(),relation=f.state.get("partnerRelations/partner");
 for(const field of ["combinedRankingApprovedByHub","combinedRankingApprovedByPartner",
  "individualNamesApprovedByHub","individualNamesApprovedByPartner"])delete relation[field];
 f.state.delete("companies/hub/rankingApprovals/partner");
 f.state.delete("companies/partner/rankingApprovals/hub");
 const before=copy([...f.state]);
 const run=handler(f,context=>{
  const input=countInput(context);
  // Even a loader's claimed name proof cannot widen the fresh audience policy.
  input.sources.forEach(s=>{s.publicNamesVerified=true;});
  input.context.publicNameCompanyIds=["hub","partner"];
  return input;
 });
 const hubResponse=await run(request());
 assert.equal(hubResponse.status,200);
 const hub=await hubResponse.json();
 assert.equal(hub.summary.total,7);
 assert.equal(hub.memberRanking.find(p=>p.companyId==="hub").name,"営業担当");
 assert.notEqual(hub.memberRanking.find(p=>p.companyId==="partner").name,"営業担当");
 const partnerResponse=await run(request("partner"));
 assert.equal(partnerResponse.status,200);
 const partner=await partnerResponse.json();
 assert.equal(partner.own.count,5);
 assert.equal(partner.publicRanking.products[0].count,7);
 assert.equal(partner.own.people[0].name,"営業担当");
 assert.notEqual(partner.publicRanking.members.find(p=>p.company==="本社").name,"営業担当");
 assert.deepEqual([...f.state],before,"ranking requests must not create consent or change original records");
});
test("malformed methods, query, origin and auth cannot reach data loader",async()=>{
 const f=fake();let calls=0;
 const run=handler(f,c=>{calls++;return countInput(c)});
 for(const req of [
  request("hub","month=2026-11&companyId=partner"),
  request("hub","month=2026-13"),
  request("hub","month=2026-11",{method:"POST"}),
  request("hub","month=2026-11",{origin:"https://evil.example"})
 ])assert.notEqual((await run(req)).status,200);
 const missing=new Request("https://nico-factory.web.app/v1/owner-visible-counts?month=2026-11");
 assert.equal((await run(missing)).status,401);
 assert.equal(calls,0);
});

test("day/week/month use the same verified originals and never modify saved counts",async()=>{
 const f=fake(),before=copy([...f.state]),run=handler(f);
 const requests=[
  ["month=2026-11","month"],
  ["day=2026-11-08","day"],
  ["week=2026-11-08","week"]
 ];
 for(const [query,kind] of requests){
  const result=await run(request("hub",query));
  assert.equal(result.status,200,query);
  const body=await result.json();
  assert.equal(body.period,kind);
  assert.deepEqual(body.summary,{own:2,partner:5,total:7,unidentified:0});
 }
 for(const query of ["day=2026-11-31","week=2026-11-32",
   "week=2026-11-01","week=2026-11-30","month=2026-11&day=2026-11-08"]){
  const result=await run(request("hub",query));
  assert.notEqual(result.status,200,query);
 }
 assert.deepEqual([...f.state],before,"period changes must not mutate sales or count records");
 assert(f.ops.every(x=>x.kind!=="transaction"||x.options?.readOnly===true));
 assert(!f.ops.some(x=>/write|delete|update|create/.test(x.kind)));
});
test("opt-in atomic snapshot path serves count-only ranking without legacy publication reads",async()=>{
 const f=fake(),ctx={...countInput({}).context};
 const publication={serverVerified:true,ownerSettingsRead:true,
  ownerUidVerified:true,productMappingsReviewed:true,revision:2,
  hubCompanyId:"hub",snapshotReadTime:TIME,
  enabledHubProductIds:["nuro"],partnerOverrides:[]};
 let calls=0;
 const run=createStagedOwnerVisibleCountHandler({
  enabled:true,db:f.db,auth:f.auth,FieldValue:f.FieldValue,
  loadAtomicVerifiedCountSnapshot:async({month,context})=>{
   calls++;
   assert.equal(month,MONTH);
   const input={...countInput(context),snapshotReadTime:TIME};
   return {input,publication};
  }
 });
 const response=await run(request());
 assert.equal(response.status,200);
 assert.equal((await response.json()).summary.total,7);
 assert.equal(calls,1);
 assert(!f.ops.some(x=>x.kind==="get"&&
  x.path==="companies/hub/rankingProductVisibility/shared"),
  "atomic publication must not trigger an independent settings transaction");
 const bad=createStagedOwnerVisibleCountHandler({
  enabled:true,db:f.db,auth:f.auth,FieldValue:f.FieldValue,
  loadAtomicVerifiedCountSnapshot:async({context})=>({
   input:{...countInput(context),snapshotReadTime:TIME},
   publication:{...publication,snapshotReadTime:"2026-11-09T00:00:01Z"}
  })
 });
 assert.equal((await bad(request())).status,503);
});

test("published auto-linked rankings honor Owner ON/OFF for every company without rewriting history",async()=>{
 const f=fake(),before=copy([...f.state]);
 const policy={serverVerified:true,ownerSettingsRead:true,
  ownerUidVerified:true,productMappingsReviewed:true,revision:2,
  hubCompanyId:"hub",snapshotReadTime:TIME,partnerOverrides:[]};
 let enabled=["nuro"];
 const run=createStagedOwnerVisibleCountHandler({
  enabled:true,zeroSetupLink:true,enforcePartnerTabPublication:true,
  db:f.db,auth:f.auth,FieldValue:f.FieldValue,
  loadAtomicVerifiedCountSnapshot:async({context})=>({
   input:{...countInput(context),snapshotReadTime:TIME},
   publication:{...policy,enabledHubProductIds:[...enabled]},
   partnerTabPolicy:{serverVerified:true,ownerUidVerified:true,
    hubCompanyId:"hub",viewerCompanyId:context.viewerCompanyId,
    snapshotReadTime:TIME,published:true,tabs:["product"]}
  })
 });
 const ownerOn=await run(request("hub"));
 assert.equal(ownerOn.status,200);
 assert.deepEqual((await ownerOn.json()).summary,
  {own:2,partner:5,total:7,unidentified:0});
 const partnerOn=await run(request("partner","month=2026-11&tab=product"));
 assert.equal(partnerOn.status,200);
 const published=await partnerOn.json();
 assert.equal(published.tab,"product");
 assert.equal(published.rows[0].count,7);
 enabled=[];
 const ownerOff=await run(request("hub"));
 assert.equal(ownerOff.status,200);
 assert.deepEqual((await ownerOff.json()).summary,
  {own:0,partner:0,total:0,unidentified:0});
 const partnerOff=await run(request("partner","month=2026-11&tab=product"));
 assert.equal(partnerOff.status,200);
 assert.deepEqual((await partnerOff.json()).rows,[]);
 // An old zero-setup witness without Owner product settings cannot publish.
 const legacyWitness=createStagedOwnerVisibleCountHandler({
  enabled:true,zeroSetupLink:true,enforcePartnerTabPublication:true,
  db:f.db,auth:f.auth,FieldValue:f.FieldValue,
  loadAtomicVerifiedCountSnapshot:async({context})=>({
   input:{...countInput(context),snapshotReadTime:TIME},
   publication:{serverVerified:true,zeroSetupVerified:true,
    ownerSettingsRead:false,productMappingsReviewed:false,
    ownerUidVerified:true,hubCompanyId:"hub",revision:1,snapshotReadTime:TIME}
  })
 });
 assert.equal((await legacyWitness(request("hub"))).status,503);
 assert.deepEqual([...f.state],before,"All original counts and finance remain unchanged");
 assert(!f.ops.some(x=>/write|delete|update|create/.test(x.kind)));
 assert(!/revenue|unitPrice|cashback|10000|20000/.test(JSON.stringify(published)));
});

test("zero-setup server ranking uses the same count-only result for hub and partner, ignores stale per-SKU settings",async()=>{
 const f=fake(),before=copy([...f.state]);
 // The previous Owner settings disabled every product. No UI setting or
 // mutation should be required to read the already saved count ledger.
 f.state.get("companies/hub/rankingProductVisibility/shared")
  .enabledHubProductIds=[];
 const publication={serverVerified:true,zeroSetupVerified:true,
  ownerSettingsRead:false,ownerUidVerified:true,productMappingsReviewed:false,
  revision:1,hubCompanyId:"hub",snapshotReadTime:TIME};
 const run=createStagedOwnerVisibleCountHandler({
  enabled:true,zeroSetupLink:true,db:f.db,auth:f.auth,
  FieldValue:f.FieldValue,
  loadAtomicVerifiedCountSnapshot:async({month,context})=>{
   assert.equal(month,MONTH);
   return {input:{...countInput(context),snapshotReadTime:TIME},publication};
  }
 });
 for(const [role,expectedOwn] of [["hub",null],["partner",5]]){
  const response=await run(request(role));
  assert.equal(response.status,200);
  const body=await response.json();
  assert.equal(body.role,role==="hub"?"hub_owner":"partner_owner");
  if(role==="hub")assert.deepEqual(body.summary,
   {own:2,partner:5,total:7,unidentified:0});
  else assert.equal(body.own.count,expectedOwn);
  const ranks=role==="hub"?body.productRanking:body.publicRanking.products;
  assert.equal(ranks[0].count,7);
  assert(!/revenue|unitPrice|cashback|10000|20000|[¥￥]/.test(JSON.stringify(body)));
 }
 assert(!f.ops.some(x=>/write|delete|update|create/.test(x.kind)));
 assert.equal(f.state.get("companies/hub/rankingProductVisibility/shared")
  .enabledHubProductIds.length,0);
 assert.equal(before.length,[...f.state].length);
});
test("zero-setup rank returns no data if finance-bound publication snapshot cannot be verified",async()=>{
 const f=fake();
 const run=createStagedOwnerVisibleCountHandler({
  enabled:true,zeroSetupLink:true,db:f.db,auth:f.auth,
  FieldValue:f.FieldValue,
  loadAtomicVerifiedCountSnapshot:async({context})=>({
   input:{...countInput(context),snapshotReadTime:TIME},
   publication:{serverVerified:false,zeroSetupVerified:false,
    ownerSettingsRead:false,productMappingsReviewed:false,
    ownerUidVerified:true,snapshotReadTime:TIME}
  })
 });
 assert.equal((await run(request())).status,503);
});

test("shared counts skip product ON/OFF while keeping the published tab boundary",async()=>{
 const f=fake();
 f.state.delete("companies/hub/rankingProductVisibility/shared");
 const before=copy([...f.state]);
 let published=true,verified=true;
 const run=createStagedOwnerVisibleCountHandler({
  enabled:true,zeroSetupLink:true,enforcePartnerTabPublication:true,
  requireOwnerProductSelection:false,db:f.db,auth:f.auth,FieldValue:f.FieldValue,
  loadAtomicVerifiedCountSnapshot:async({context})=>({
   input:{...countInput(context),snapshotReadTime:TIME},
   publication:{serverVerified:verified,zeroSetupVerified:true,ownerSettingsRead:false,
    productMappingsReviewed:false,ownerUidVerified:true,hubCompanyId:"hub",
    revision:1,snapshotReadTime:TIME},
   partnerTabPolicy:{serverVerified:true,ownerUidVerified:true,
    hubCompanyId:"hub",viewerCompanyId:context.viewerCompanyId,
    snapshotReadTime:TIME,published,tabs:["product"]}
  })
 });
 const owner=await run(request("hub"));
 assert.equal(owner.status,200);
 assert.deepEqual((await owner.json()).summary,{own:2,partner:5,total:7,unidentified:0});
 const productRequest=()=>request("partner","month=2026-11&tab=product");
 const partner=await run(productRequest());
 assert.equal(partner.status,200);
 const result=await partner.json();
 assert.equal(result.tab,"product");
 assert.equal(result.rows[0].count,7);
 assert.ok(!("summary" in result)&&!("own" in result));
 assert.doesNotMatch(JSON.stringify(result),/unitPrice|revenue|cashback|10000|20000/);
 assert.equal((await run(request("partner","month=2026-11&tab=detail"))).status,403);
 assert.equal((await run(request("partner"))).status,403);
 published=false;
 assert.equal((await run(productRequest())).status,403);
 verified=false;
 assert.equal((await run(request("hub"))).status,503);
 assert.deepEqual([...f.state],before);
 assert.ok(!f.ops.some(op=>op.path?.includes("rankingProductVisibility")));
});

test("zero-setup response requires a genuine no-settings publication witness, not a fake old setting",async()=>{
 const f=fake();
 for(const override of [
  {zeroSetupVerified:false},
  {ownerSettingsRead:true},
  {productMappingsReviewed:true},
  {ownerUidVerified:false},
  {snapshotReadTime:"2026-11-08T13:00:00Z"}
 ]){
  const publication={
   serverVerified:true,zeroSetupVerified:true,ownerSettingsRead:false,
   productMappingsReviewed:false,ownerUidVerified:true,
   revision:1,hubCompanyId:"hub",snapshotReadTime:TIME,...override
  };
  const run=createStagedOwnerVisibleCountHandler({
   enabled:true,zeroSetupLink:true,db:f.db,auth:f.auth,
   FieldValue:f.FieldValue,
   loadAtomicVerifiedCountSnapshot:async({context})=>({
    input:{...countInput(context),snapshotReadTime:TIME},
    publication
   })
  });
  assert.equal((await run(request())).status,503,
   "invalid or stale zero-settings witness never emits counts");
 }
});
