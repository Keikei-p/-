"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");
const vm=require("node:vm");
const load=name=>fs.readFileSync(path.join(__dirname,"..",name),"utf8");
const index=load("index.html"),partner=load("partner-workspace.html"),
 legacyCompanyInvite=load("partner-invite.html"),
 service=load("functions-partner-workspace/service.cjs"),
 rules=load("firestore.rules");
test("existing app sign-in is reused for company and member invitations",()=>{
 assert.match(index,/onAuthStateChanged\(\s*auth,/);
 assert.match(index,/const pendingPartnerInvite=partnerMainPendingInvite\(\)/);
 assert.match(index,/await showPartnerInviteAtMain\(user,pendingPartnerInvite\)/);
 assert.match(index,/await openSameAppPartnerWorkspace\(user,partnerWorkspaceId\)/);
 assert.match(index,/partnerCompanyInvite/);
 assert.match(index,/partnerStaffInvite/);
 assert.match(index,/partnerMainAcceptCompanyInvite\(\{token:invite\.token\}\)/);
 assert.match(index,/partnerInlineAccept\(\{token:invite\.token,name,transferCurrentCompany:false\}\)/);
 assert.match(index,/showLegacyFinanceEntryBlocked\(checkedEntry.mode\)/);
 assert.match(index,/if\(mode==="partner"&&auth.currentUser\?\.emailVerified\)/);
 assert.match(index,/void openSameAppPartnerWorkspace\(auth.currentUser\)/);
 assert.match(index,/location\.replace\(url\.href\)/);
 assert.match(legacyCompanyInvite,/target\.searchParams\.set\("partnerCompanyInvite",token\)/);
 assert.match(index,/url\.searchParams\.set\("partnerStaffInvite",response\.token\)/);
 // The pinned legacy workspace remains untouched; new links from the normal
 // app use the unified login, while older URLs remain backwards compatible.
 assert.match(partner,/url\.searchParams\.set\("invite",result\.token\)/);
});
test("verified partner profiles enter the existing count-only app before internal financial rules checks",()=>{
 const body=index.slice(index.indexOf("async function loadUserData("),index.indexOf("/* =====================================================\n   個人テーマ"));
 assert.match(body,/const userSnap =\s*await getDocFromServer\(\s*userRef/);
 const partnerRoute=body.indexOf('currentUserData.accessKind === "partner"');
 const legacyProbe=body.indexOf('await checkLegacyEntryAgainstServer(user)');
 assert.ok(partnerRoute>=0&&legacyProbe>partnerRoute,"partner cannot use internal-company Firestore probe");
 assert.match(body,/currentUserData.canViewRevenue !== false/);
 assert.match(body,/currentUserData.canViewUnitPrice !== false/);
 assert.match(body,/await openSameAppPartnerWorkspace\(user\)/);
 assert.match(body,/showLegacyFinanceEntryBlocked\("blocked"\)/);
});
test("partner view is inside same app but legacy finance children are inaccessible",()=>{
 assert.match(index,/<main id="appScreen">/);
 assert.match(index,/id="partnerInlineWorkspace"/);
 assert.match(index,/#appScreen\[data-partner-count-only="true"\] > :not\(\.user-bar\)\{display:none!important\}/);
 assert.match(index,/\[data-shared-sales-mounted="true"\] > :is\(#recordManagement,#dashboard\)/);
 assert.match(index,/appScreen\.dataset\.partnerCountOnly="true"/);
 assert.match(index,/stopRealtimeListeners\(\)/);
 assert.match(index,/const partnerInlineManage = httpsCallable\(partnerCountFunctions,"managePartnerWorkspace"\)/);
 assert.match(index,/const partnerInlineSave = httpsCallable\(partnerCountFunctions,"submitPartnerWorkspaceCounts"\)/);
 assert.match(index,/partnerInlineData=snap;partnerInlineRender\(\)/);
 assert.match(index,/const snap=\(await partnerMainCountRead\(payload\)\)\.data/);
 assert.match(index,/await partnerMainCountManage\(partnerInlinePayload\(\{action:"addManaged",name,teamId\}\)\)/);
 assert.match(index,/action:"createInvite",email,teamId,role/);
 assert.match(index,/partnerMainCountSubmit\(partnerInlinePayload\(\{/);
 assert.match(index,/verified=\(await partnerMainCountRead\(partnerInlinePayload\(\{date\}\)\)\)\.data/);
 assert.match(index,/const readback=partnerSavedCountReadbackState\(verified,expected\)/);
 assert.match(index,/result\.version!==expected\.expectedVersion\+1\|\|readback!=="saved"/);
 assert.match(index,/pInline\("pInlineTitle"\)\.textContent="🤝 "\+snap\.companyName/);
 assert.match(index,/snap\.companyName\+"・"\+t\.name/);
 assert.match(index,/id="pInlineRanking"/);
 assert.match(index,/id="pInlineTeams"/);
 assert.match(index,/id="pInlineManagedName"/);
 assert.match(index,/id="pInlineInviteEmail"/);
 assert.doesNotMatch(index.slice(index.indexOf("// NICO partner: same Firebase email sign-in"),index.indexOf("/* =====================================================\n   Auth状態")),/getDocs\(|onSnapshot\(|getFirestore\(|collection\(db,"(?:products|records|recordCorrections|revenueGoals)"/);
});
test("same-app save readback requires the exact persisted identity, version, count and snapshots",()=>{
 const start=index.indexOf("function partnerSavedCountReadbackState(");
 const end=index.indexOf("function partnerCountSaveFailureMessage(",start);
 assert(start>0&&end>start);
 const context=vm.createContext({PARTNER_NURO_CB_TIERS:[0,20000]});
 vm.runInContext(index.slice(start,end),context);
 const expected={date:"2026-11-13",companyName:"検証会社",staffId:"worker",
  expectedVersion:0,categories:["NURO","SBMNP"],counts:{NURO:2,SBMNP:1},
  privateCounts:{privateOne:2},previousPrivateCounts:{},
  workLocation:"検証現場",workTeamId:"team"};
 const verified={date:expected.date,companyName:expected.companyName,records:[{
  staffId:"worker",version:1,counts:{...expected.counts},
  privateCounts:{...expected.privateCounts},privateTotalCount:2,totalCount:3,
  workLocation:expected.workLocation,teamIdSnapshot:"team"}]};
 assert.equal(context.partnerSavedCountReadbackState(verified,expected),"saved");
 const mutations=[
  x=>{x.date="2026-11-12";},x=>{x.companyName="別会社";},
  x=>{x.records[0].staffId="other";},x=>{x.records[0].version=2;},
  x=>{x.records[0].counts.NURO=1;},x=>{x.records[0].counts.SBMNP=1.5;},
  x=>{x.records[0].privateCounts.privateOne=1;},
  x=>{x.records[0].privateTotalCount=1;},x=>{x.records[0].totalCount=4;},
  x=>{x.records[0].workLocation="別現場";},x=>{x.records[0].teamIdSnapshot="other";}
 ];
 for(const mutate of mutations){
  const changed=structuredClone(verified);mutate(changed);
  assert.notEqual(context.partnerSavedCountReadbackState(changed,expected),"saved");
 }
 const unchanged=structuredClone(verified);unchanged.records[0].version=0;
 assert.equal(context.partnerSavedCountReadbackState(unchanged,expected),"not_saved");
 assert.equal(context.partnerSavedCountReadbackState({...verified,records:[]},
  {...expected,expectedVersion:1}),"unknown","a missing correction is not a saved zero");
});

test("same-app save verifies by GET once and never retries or reports unverified success",async()=>{
 const a=index.indexOf("function partnerSavedCountReadbackState(");
 const b=index.indexOf("function partnerCountSaveFailureMessage(",a);
 const start=index.indexOf('function partnerInlineCountsUnchanged(');
 const end=index.indexOf("// Original internal owner sees existing teams PLUS partner-company teams.",start);
 assert(a>0&&b>a&&start>0&&end>start);
 for(const scenario of ["saved","mismatch","ack_missing","lost_response_saved","denied_not_saved","identity_changed"]){
  const date="2026-11-13",calls=[],controls={
   pInlineSave:{},pInlineStaff:{value:"worker"},pInlineDate:{value:date},
   pInlineRecordDate:{value:date},pInlineWorkLocation:{value:"現場"},
   pInlineWorkingTeam:{value:"team"},pInlineCountFields:{querySelectorAll:selector=>
    selector==="input[data-count-key]"?[{dataset:{countKey:"NURO"},value:"2"}]:[]}
  };
  const denial=Object.assign(Error("denied"),{code:"functions/permission-denied"});
  const context=vm.createContext({
   pInline:id=>controls[id],PARTNER_NURO_CB_TIERS:[0,20000],
   auth:{currentUser:{uid:"worker"}},partnerInlineWorkspaceCompany:"partner",
   partnerInlineData:{date,companyName:"検証会社",role:"member",categories:["NURO"],
    staff:[{id:"worker",active:true,teamId:"team"}],teams:[{id:"team",active:true}],records:[]},
   partnerMainValidId:x=>/^[A-Za-z0-9_-]+$/.test(x),
   partnerInlineSelectedCb:()=>({total:2,result:{0:2}}),
   partnerInlinePayload:data=>({...data,workspaceCompanyId:"partner"}),
   partnerInlineRun:(work,options)=>{assert.equal(options.kind,"save");return work();},
   partnerInlineIdentity:()=>context.auth.currentUser?.uid||"",
   partnerMainCountSubmit:async input=>{
    calls.push("save");assert.equal(input.date,date);assert.equal(input.counts.NURO,2);
    if(scenario==="identity_changed")context.auth.currentUser={uid:"other"};
    if(scenario==="denied_not_saved")throw denial;
    if(scenario==="lost_response_saved")throw Object.assign(Error("timeout"),{code:"functions/unavailable"});
    return {data:{saved:scenario!=="ack_missing",date,staffId:"worker",version:1}};
   },
   partnerMainCountRead:async input=>{
    calls.push("get");assert.equal(input.date,date);
    return {data:{date,companyName:"検証会社",records:scenario==="denied_not_saved"?[]:[{
     staffId:"worker",version:1,counts:{NURO:scenario==="mismatch"?1:2},
     privateCounts:{},privateTotalCount:0,totalCount:2,
     workLocation:"現場",teamIdSnapshot:"team"}]}};
   }
  });
  vm.runInContext(index.slice(a,b)+index.slice(start,end),context);
  if(scenario==="saved"||scenario==="lost_response_saved"){
   assert.match(await controls.pInlineSave.onclick(),/^✅ 実績を登録できました！$/);
  }else{
   await assert.rejects(controls.pInlineSave.onclick(),
    e=>scenario==="denied_not_saved"?e===denial:e.message==="save_verify");
  }
  assert.deepEqual(calls,scenario==="identity_changed"?["save"]:["save","get"],
   "the original draft is reconciled read-only, never resubmitted automatically");
  assert.equal(controls.pInlineWorkLocation.value,"現場");
 }
});
test("company-team presentation only reads owner-authorized money-free API, not writable internal teams",()=>{
 assert.match(index,/id="ownerPartnerTeamGroups"/);
 assert.match(index,/void loadOwnerPartnerCompanyTeams\(\)/);
 assert.match(index,/if\(!auth\.currentUser\|\|!isCurrentCompanyOwner\(\)/);
 assert.match(index,/readPartnerWorkDay\(\{date:partnerMainDate\(\)\}\)/);
 assert.match(index,/Array\.isArray\(result\.registeredCompanies\)/);
 assert.match(index,/company\.name\+"・"\+team\.name/);
 assert.match(index,/協力店の班を読み込めません/);
 assert.doesNotMatch(index.slice(index.indexOf("async function loadOwnerPartnerCompanyTeams("),index.indexOf("async function showPartnerInviteAtMain")),/\b(?:setDoc|updateDoc|writeBatch|addDoc|deleteDoc)\(/);
});
test("server owns partner roles and never returns financial data and scopes management to the verified partner company",()=>{
 assert.match(service,/if\(s\.kind!=="partner"\|\|s\.role==="member"\)fail\(\)/);
 assert.match(service,/if\(op==="addManaged"\)/);
 assert.match(service,/return \{role:s\.role,date,companyName:clean\(s\.companyName\),teamId:s\.teamId,/);
 assert.match(service,/privateProducts:productList/);
 assert.doesNotMatch(service,/\bdb\.collection\("(?:records|products|revenueGoals|recordCorrections)"\)/);
 assert.match(rules,/company\.get\('companyKind', 'internal'\) == 'internal'/);
});

test("partner company list errors are explicit, fail closed and never create a replacement company",()=>{
 const i=index.indexOf("async function loadDirectPartnerInviteCompanies()");
 const e=index.indexOf('document.getElementById("partnerInviteCompanyName").onchange=',i);
 assert(i>0&&e>i);
 const flow=index.slice(i,e);
 assert.match(flow,/code==="functions\/not-found"\|\|code==="functions\/unimplemented"/);
 assert.match(flow,/code==="functions\/permission-denied"/);
 assert.match(flow,/code==="functions\/unauthenticated"/);
 assert.match(flow,/partnerInviteCreateButton"\)\.disabled=true/);
 assert.match(flow,/partnerInviteCompanyName"\)\.replaceChildren\(\)/);
 assert.match(flow,/partner_company_list_unavailable/);
 assert.doesNotMatch(flow,/partnerInlineManage\(|tx\.create\(|setDoc\(/);
 assert.match(index,/if\s*\(!currentUser\?\.emailVerified\s*\|\|/);
});

test("main dashboard groups partner count input by verified company and team but keeps exact staff IDs",()=>{
 const a=index.indexOf("function partnerInlineFillGroupedStaff(");
 const b=index.indexOf("// Only a new server-issued, verified Owner catalog",a);
 assert(a>0&&b>a,"same app input must group staff without touching internal form");
 const select={value:"s2",children:[],replaceChildren(){this.children=[];this.value="";},
  append(node){this.children.push(node)}};
 const ctx=vm.createContext({
  pInline:id=>{assert.equal(id,"pInlineStaff");return select;},
  document:{createElement:tag=>({tag,children:[],append(node){this.children.push(node)}})}
 });
 vm.runInContext(index.slice(a,b),ctx);
 const original=[
  {id:"s1",name:"同名スタッフ",teamId:"a",active:true},
  {id:"s2",name:"同名スタッフ",teamId:"b",active:true},
  {id:"s3",name:"担当3",teamId:"unknown",active:true}
 ];
 const before=structuredClone(original);
 ctx.partnerInlineFillGroupedStaff(original,[
  {id:"a",name:"1班"},{id:"b",name:"1班"}],"協力店A");
 assert.equal(select.value,"s2","the selected staff must be retained by immutable ID");
 assert.deepEqual(select.children.map(c=>c.label),[
  "協力店A → 1班","協力店A → 1班","協力店A → 所属班未確認"]);
 assert.deepEqual(select.children.map(g=>g.children.map(c=>c.value)),[["s1"],["s2"],["s3"]],
  "identically named people/teams may not be merged");
 assert.deepEqual(original,before,"read-only display must not mutate company/team/staff");
 const source=index.slice(index.indexOf("function partnerInlineRender(){"),
  index.indexOf("function partnerInlineRenderCounts(){"));
 // Some function orders differ. Check the actual render directly.
 assert.match(index,/partnerInlineFillGroupedStaff\(staff,allTeams,snap\.companyName\)/);
 assert.match(index,/id="pInlineCountFields"/);
 assert.match(index,/partnerMainCountSubmit\(partnerInlinePayload\(\{/);
});
test("legacy partner login can continue into the SINGLE original app without resaving old counts",()=>{
 assert.match(partner,/id="openMainSalesApp"/);
 const a=partner.indexOf("// Existing bookmarks can enter the SAME production app");
 const b=partner.indexOf('$("logout").onclick=async()=>{',a);
 assert(a>0&&b>a);
 const source=partner.slice(a,b);
 assert.doesNotMatch(source,/\b(?:setDoc|updateDoc|deleteDoc|addDoc|submitPartnerWorkspaceCounts)\(/);
 function run({code=true,dirty=false,pending=false,busy=false,verified=true}={}){
  const routed=[],notices=[],date="2026-11-20";
  const original={date,role:"owner",records:[{
   staffId:"s1",counts:{NURO:3},privateCounts:{custom:2},version:2
  }]};
  const input={value:dirty?"4":"3",disabled:false,dataset:{key:"NURO"}};
  const extra={value:"2",disabled:false,dataset:{privateId:"custom"}};
  const nodes={
   date:{value:date},staffSelect:{value:"s1"},
   countGrid:{querySelectorAll:()=>[input]},
   privateCountGrid:{querySelectorAll:()=>[extra]},
   openMainSalesApp:{onclick:null}
  };
  const ctx=vm.createContext({
   data:original,loading:busy,
   activeCodeSession:code?"A".repeat(43):"",
   auth:{currentUser:verified?{uid:"firebase-account",emailVerified:true}:null},
   pendingPartnerSaveReceipts:new Map(pending?[["draft",{}]]:[]),
   workspaceCompanyId:"partnerABC",
   $:id=>nodes[id],notice:(text,bad)=>notices.push({text,bad}),
   location:{origin:"https://nico-factory.web.app",assign:url=>routed.push(url)},
   URL
  });
  vm.runInContext(source,ctx);
  assert.equal(typeof nodes.openMainSalesApp.onclick,"function");
  nodes.openMainSalesApp.onclick();
  assert.deepEqual(original.records[0].counts,{NURO:3},"no mutation of archived data");
  return {routed,notices};
 }
 assert.deepEqual(run().routed,["https://nico-factory.web.app/"],
  "code session is kept in same-tab sessionStorage, not in URL");
 assert.deepEqual(run({code:false}).routed,[
  "https://nico-factory.web.app/?workspaceCompanyId=partnerABC"],
  "verified email partner context routes to the main app");
 for(const inputs of [{dirty:true},{pending:true},{busy:true},{code:false,verified:false}]){
  const result=run(inputs);
  assert.deepEqual(result.routed,[],"never discard unsaved or unverified counts");
  assert.equal(result.notices.length,1);
 }
 assert.match(source,/location\.assign\(destination\.href\)/);
 assert.doesNotMatch(source,/sessionStorage\.removeItem\(|signOut\(auth\)/);
});

test("same-app release preserves published each-open password policy and untouched login handler",()=>{
 const from=index.indexOf("const auth =\n  getAuth(app);");
 const end=index.indexOf('auth.languageCode =',from);
 assert(from>0&&end>from);
 const boot=index.slice(from,end);
 const required=[
  "await auth.authStateReady();",
  "if (auth.currentUser) await signOut(auth);",
  "await setPersistence(auth, inMemoryPersistence);"
 ];
 for(const item of required)assert(boot.includes(item),"existing production auth guard lost: "+item);
 assert(boot.indexOf(required[0])<boot.indexOf(required[1]));
 assert(boot.indexOf(required[1])<boot.indexOf(required[2]));
 const imports=index.slice(index.indexOf("import {\n  getAuth,"),index.indexOf('} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";'));
 assert.match(imports,/\bsetPersistence,/);
 assert.match(imports,/\binMemoryPersistence,/);
 assert(!index.includes("browserLocalPersistence"));
 assert(!index.includes("browserSessionPersistence"));
 const existing=index.slice(index.indexOf("async function login()"),index.indexOf("authButton.onclick"));
 let hash=2166136261;
 for(let i=0;i<existing.length;i++)hash=Math.imul(hash^existing.charCodeAt(i),16777619)>>>0;
 assert.equal(hash.toString(16).padStart(8,"0"),"9d04c3ad","existing email/password login must not drift");
 assert.match(existing,/signInWithEmailAndPassword\(\s*auth,\s*email,\s*password\s*\)/);
});

test("company-code handoff is consumed once; later reload cannot bypass password",()=>{
 const start=index.indexOf('let partnerMainCodeToken="",partnerMainCodeEpoch=0;');
 const end=index.indexOf("function partnerInlineIdentity()",start);
 assert(start>0&&end>start);
 const code=index.slice(start,end);
 assert(code.indexOf('sessionStorage.removeItem("nicoPartnerCodeSession")')<
   code.indexOf('partnerMainCodeToken=stored'),"handoff must be consumed before entering dashboard");
 const storage=new Map([["nicoPartnerCodeSession","t".repeat(43)]]);
 const sessionStorage={
  getItem:key=>storage.get(key)||null,
  removeItem:key=>storage.delete(key)
 };
 const run=()=>{
  const ctx=vm.createContext({sessionStorage,auth:{currentUser:null}});
  return vm.runInContext(code+";({active:partnerMainCodeActive(),token:partnerMainCodeToken})",ctx);
 };
 const first=run();
 assert.equal(first.active,true,"one-time login navigation remains supported");
 assert.equal(first.token,"t".repeat(43));
 assert.equal(storage.has("nicoPartnerCodeSession"),false,"no long-lived code token in storage");
 assert.equal(run().active,false,"reopen requires code/password again");
 storage.set("nicoPartnerCodeSession","invalid");
 assert.equal(run().active,false,"corrupt cached code never opens dashboard");
 assert.equal(storage.size,0,"unusable handoff must also be removed");
});

test("backgrounding either authenticated app hides dashboard immediately and revokes code mode",async()=>{
 const start=index.indexOf('document.addEventListener("visibilitychange",');
 const end=index.indexOf("\n});",start);
 assert(start>0&&end>start,"same-app lost background logout guard");
 assert.equal(index.indexOf('document.addEventListener("visibilitychange",',start+1),-1);
 const script=index.slice(start,end+4);
 const run=(mode="email",visible="block",state="hidden")=>{
  let eventFn,stop=0,forget=0,reset=0,signout=0,serverLogout=0,token="k".repeat(43);
  const auth={currentUser:mode==="email"?{uid:"synthetic"}:null};
  const appScreen={style:{display:visible}},authScreen={style:{display:"none"}};
  const ctx=vm.createContext({
   auth,appScreen,authScreen,loginStatus:{textContent:""},
   currentUser:null,currentUserData:null,currentCompanyData:null,
   document:{visibilityState:state,addEventListener:(event,fn)=>{
    assert.equal(event,"visibilitychange");eventFn=fn;
   }},
   stopRealtimeListeners:()=>{stop++;},
   signOut:async()=>{signout++;auth.currentUser=null;},
   location:{reload:()=>{throw Error("UNEXPECTED_RELOAD");}},
   partnerMainCodeActive:()=>mode==="code"&&!!token,
   partnerMainCodeToken:token,
   partnerMainCodeForget:()=>{forget++;token="";},
   resetPartnerInline:()=>{reset++;},
   partnerMainCodeLogout:async({codeSessionToken})=>{
    assert.equal(codeSessionToken,"k".repeat(43));serverLogout++;
   }
  });
  vm.runInContext(script,ctx);
  eventFn();
  return {get(){return {stop,forget,reset,signout,serverLogout,visible:appScreen.style.display,login:authScreen.style.display}}};
 };
 for(const mode of ["email","code"]){
  const r=run(mode);const result=r.get();
  assert.equal(result.visible,"none");
  assert.equal(result.login,"block");
  assert.equal(result.stop,1);
  if(mode==="code"){assert.equal(result.forget,1);assert.equal(result.reset,1);assert.equal(result.serverLogout,1);}
  else assert.equal(result.signout,1);
 }
 for(const mode of ["email","code"]){
  assert.equal(run(mode,"none").get().stop,0,"hidden login form unaffected");
  assert.equal(run(mode,"block","visible").get().stop,0,"foreground untouched");
 }
});

test("same-app individual input sends exact Owner IDs and verifies independent legacy and individual counts",async()=>{
 const a=index.indexOf("function partnerSavedCountReadbackState(");
 const b=index.indexOf("function partnerCountSaveFailureMessage(",a);
 const start=index.indexOf("function partnerIndividualCatalog(");
 const end=index.indexOf("// Original internal owner sees existing teams PLUS partner-company teams.",start);
 assert(a>0&&b>a&&start>0&&end>start);
 for(const scenario of ["saved","dropped","legacy_changed","money_catalog","off_id"]){
  const date="2026-11-13",calls=[],catalog=[{id:"hikari",name:"光"},{id:"air",name:"AIR"}];
  const old={staffId:"worker",version:1,counts:{"SB光・AIR":7},totalCount:7,
   privateCounts:{oldPrivate:2},privateTotalCount:2,workLocation:"現場",
   teamIdSnapshot:"team",ownerProductCounts:{hikari:0,air:0},ownerProductTotalCount:0};
  const snap={date,companyName:"検証会社",role:"member",categories:["SB光・AIR"],
   enabledCategories:["SB光・AIR"],sharedCatalogMode:"owner-products-count-only-v1",
   sharedCatalogVerified:true,ownerProducts:structuredClone(catalog),
   staff:[{id:"worker",active:true,teamId:"team"}],teams:[{id:"team",active:true}],records:[old]};
  if(scenario==="money_catalog")snap.ownerProducts[0].unitPrice=5;
  const controls={pInlineSave:{},pInlineStaff:{value:"worker"},pInlineDate:{value:date},
   pInlineRecordDate:{value:date},pInlineWorkLocation:{value:"現場"},pInlineWorkingTeam:{value:"team"},
   pInlineCountFields:{querySelectorAll:selector=>selector==="input[data-owner-product-id]"?[
    {dataset:{ownerProductId:"hikari"},value:"2"},
    {dataset:{ownerProductId:scenario==="off_id"?"off":"air"},value:"3"}]:[]}};
  const ctx=vm.createContext({pInline:id=>controls[id],partnerInlineData:snap,
   partnerInlineWorkspaceCompany:"partner",partnerInlineIdentity:()=>"worker",
   partnerInlinePayload:x=>x,partnerInlineRun:work=>work(),
   partnerMainValidId:x=>/^[A-Za-z0-9_-]+$/.test(x),
   partnerMainCountSubmit:async input=>{
    calls.push("save");assert.equal(input.counts["SB光・AIR"],0);
    assert.equal(input.ownerProductCounts.hikari,2);assert.equal(input.ownerProductCounts.air,3);
    assert.equal(input.expectedVersion,1);
    return {data:{saved:true,date,staffId:"worker",version:2}};
   },
   partnerMainCountRead:async()=>{
    calls.push("get");
    const row={...old,version:2,ownerProductCounts:{hikari:2,air:3},ownerProductTotalCount:5};
    if(scenario==="dropped"){row.ownerProductCounts={hikari:0,air:0};row.ownerProductTotalCount=0;}
    if(scenario==="legacy_changed"){row.counts={"SB光・AIR":0};row.totalCount=0;}
    return {data:{...snap,records:[row]}};
   }});
  vm.runInContext(index.slice(a,b)+index.slice(start,end),ctx);
  if(scenario==="saved")assert.match(await controls.pInlineSave.onclick(),/修正できました/);
  else await assert.rejects(controls.pInlineSave.onclick());
  assert.deepEqual(calls,["money_catalog","off_id"].includes(scenario)?[]:["save","get"]);
  assert.equal(old.counts["SB光・AIR"],7);
 }
});

test("Owner individual correction client verifies exact count-only request, acknowledgement and readback",async()=>{
 const {makeOwnerCorrectionClient}=await import("../staging/partner-owner-correction-v3/owner-client.mjs");
 const {COUNT_KEYS,correctionPayload,verifyCorrectionReadback}=await import("../staging/partner-owner-correction-v3/owner-ui.mjs");
 const counts=Object.fromEntries(COUNT_KEYS.map(k=>[k,k==="SB光・AIR"?7:0]));
 const sbBreakdown={"SB光":0,"SB AIR":0,"旧未分類":7};
 const previous={staffId:"s",staffName:"担当",teamIdSnapshot:"t",version:2,counts,totalCount:7,
  sbBreakdown,ownerProductCounts:{hikari:2,air:3},ownerProductTotalCount:5};
 const date="2026-11-13",partnerCompanyId="p";
 const list={role:"hub",scope:"existing-partner-counts-only",date,partnerCompanyId,entries:[previous],
  sbBreakdownSchema:"sb-separated-v1",containsFinance:false,ownerProducts:[{id:"hikari",name:"光"},{id:"air",name:"AIR"}],
  sharedCatalogMode:"owner-products-count-only-v1",sharedCatalogVerified:true};
 const user={uid:"owner",email:"owner@example.test",emailVerified:true,
  getIdTokenResult:async()=>({claims:{email:"owner@example.test",email_verified:true}})};
 const payload={date,partnerCompanyId,previous,draftCounts:counts,draftSb:sbBreakdown,correctionReason:"件数確認による訂正"};
 const req=correctionPayload({...payload,draftOwnerProductCounts:{hikari:"4",air:"3"}});
 assert.deepEqual(req.ownerProductCounts,{hikari:4,air:3});assert.deepEqual(req.counts,counts);
 for(const draft of [{hikari:"4"},{hikari:"4",air:"3",off:"1"},{hikari:"-1",air:"3"}])
  assert.throws(()=>correctionPayload({...payload,draftOwnerProductCounts:draft}));
 assert.throws(()=>correctionPayload({...payload,draftCounts:{...counts,NURO:1},draftOwnerProductCounts:{hikari:"4",air:"3"}}));
 for(const mode of ["ok","finance","catalog_finance","wrong_ack","wrong_readback"]){
  let committed=false,writes=0;
  const api=makeOwnerCorrectionClient({auth:{currentUser:user},enabled:()=>true,
   listCallable:async()=>{
    const result=structuredClone(list);
    if(mode==="finance")result.entries[0].unitPrice=12345;
    if(mode==="catalog_finance")result.ownerProducts[0].name="AIR 単価 12345円";
    if(committed){result.entries[0].version=3;result.entries[0].ownerProductCounts={hikari:4,air:3};
     result.entries[0].ownerProductTotalCount=7;
     if(mode==="wrong_readback"){result.entries[0].ownerProductCounts.hikari=3;result.entries[0].ownerProductTotalCount=6;}
    }
    return {data:result};
   },
   correctCallable:async payload=>{
    writes++;committed=true;assert.deepEqual(payload,req);
    return {data:{saved:true,scope:"hub-owner-existing-only",date,partnerCompanyId,staffId:"s",version:3,
     totalCount:7,containsFinance:false,ownerProductCounts:{hikari:mode==="wrong_ack"?3:4,air:3},
     ownerProductTotalCount:mode==="wrong_ack"?6:7}};
   }});
  if(mode==="finance"||mode==="catalog_finance"){await assert.rejects(api.list({date,partnerCompanyId}));assert.equal(writes,0);continue;}
  const before=await api.list({date,partnerCompanyId});assert.deepEqual(before.entries[0].ownerProductCounts,previous.ownerProductCounts);
  if(mode==="wrong_ack"){await assert.rejects(api.correct(req));assert.equal(writes,1);continue;}
  const ack=await api.correct(req),latest=await api.list({date,partnerCompanyId});
  assert.equal(verifyCorrectionReadback(ack,req,latest),mode==="ok");
  assert.equal(writes,1);
 }
});
