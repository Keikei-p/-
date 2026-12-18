"use strict";
// Supplemental RR006 UI-only comparison against the deployed source candidate.
// NO DEPLOY. Not a substitute for existing CI, browser QA, review or approval.
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {test}=require("node:test");
const fs=require("node:fs");
const BASE="243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72";
const BASE_INDEX="e1da88b1159338830150d7d2c94331f6c660d5a9";
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",maxBuffer:8*1024*1024});
function checkDelta(baseText,candidateText,changed) {
  const allowed=new Set(["index.html","tests/partner-owner-individual-browser.cjs","tests/rr006-published-ui-delta.test.cjs","tests/sales-self-dashboard-frozen.test.mjs",".github/workflows/nico-partner-unified-count-details-no-deploy.yml",".github/workflows/nico-same-app-joint-count-wire-no-deploy.yml"]);
  const section=(text,a,b)=>{const start=text.indexOf(a),end=text.indexOf(b,start+a.length);if(start<0||end<=start||text.indexOf(a,start+a.length)>=0)throw Error("Missing or ambiguous protected source anchor: "+a);return text.slice(start,end);};
  const protectedRanges=[
    ["partner submission and verified readback",'pInline("pInlineSave").onclick=()=>partnerInlineRun(async()=>{','// Hub Owner-only partner count correction.'],
    ["source count keys and team classification",'const PARTNER_NURO_CB_TIERS=','function partnerInlineSelectedCb()'],
    ["self financial member details",'const goalProgress =\n    buildTeamGoalProgress(','const revenueGoalProgress =\n        buildTeamRevenueGoalProgress('],
    ["self product catalog query",'async function loadProducts(','function clearProductLongPress()'],
    ["self record form markup",'id="recordManagement"','id="dashboard"\n    class="dashboard-card"'],
    ["self dashboard markup",'id="dashboard"\n    class="dashboard-card"','id="dashboardDetailArea"']
  ];
  if(!Array.isArray(changed)||!changed.includes("index.html")||changed.some(x=>!allowed.has(x))||new Set(changed).size!==changed.length)throw Error("Unexpected UI change scope: "+JSON.stringify(changed));
  return protectedRanges.map(([name,a,b])=>{const original=section(baseText,a,b),next=section(candidateText,a,b);if(original!==next)throw Error("Protected source changed: "+name);return {name,characters:original.length};});
}
test("published UI baseline and protected source are unchanged",()=>{
  assert.equal(git("rev-parse",BASE+":index.html").trim(),BASE_INDEX);
  git("merge-base","--is-ancestor",BASE,"HEAD");
  assert.equal(git("status","--porcelain").trim(),"","Use a clean, isolated candidate checkout");
  const changed=git("diff","--name-only",BASE,"HEAD").trim().split("\n").filter(Boolean);
  const original=git("show",BASE+":index.html");
  const candidate=fs.readFileSync("index.html","utf8");
  assert.equal(candidate,git("show","HEAD:index.html"),"Worktree bytes differ from candidate");
  const checked=checkDelta(original,candidate,changed);
  assert.equal(checked.length,6);
  const syntax= require("node:child_process").spawnSync(process.execPath,["--input-type=module","--check"],{input:candidate.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1],encoding:"utf8",maxBuffer:8*1024*1024});
  assert.equal(syntax.status,0,syntax.stderr||"invalid main module");
  console.log(JSON.stringify({baseline:BASE,head:git("rev-parse","HEAD").trim(),protectedRanges:checked,changed,releaseApproved:false,deploy:false}));
  for(const file of ["firestore.rules","firebase.json","functions/index.js"])
    assert.throws(()=>checkDelta(original,candidate,[...changed,file]),/Unexpected UI change scope/);
  assert.throws(()=>checkDelta(original,candidate,["tests/partner-owner-individual-browser.cjs"]),/Unexpected UI change scope/);
  for(const anchor of ['pInline("pInlineSave").onclick=()=>partnerInlineRun(async()=>{','const PARTNER_NURO_CB_TIERS=','const goalProgress =\n    buildTeamGoalProgress(','async function loadProducts(','id="recordManagement"','id="dashboard"\n    class="dashboard-card"'])
    assert.throws(()=>checkDelta(original,candidate.replace(anchor,anchor+"\n/* intentional mutation */"),changed),/Protected source changed/);
});

// Exercise the exact helper extracted from the candidate, with actual count projection.
test("monthly dashboard aggregates only verified day snapshots; no partial results",async()=>{
 const vm=require("node:vm");
 const html=fs.readFileSync("index.html","utf8");
 const start=html.indexOf("async function collectPartnerCanonicalMonth("),end=html.indexOf("function buildPartnerCanonicalMonthDisplay(",start);
 assert(start>=0&&end>start);
 const collect=vm.runInNewContext("("+html.slice(start,end).trim()+")");
 const {buildPartnerUnifiedCountTeamView}=await import("../ranking/partner-unified-count-team-view.mjs");
 const {KEYS}=require("../functions-partner-workspace/service.cjs");
 const scope={role:"owner",companyName:"QA",teamId:null};
 const days=[];
 const day=date=>({date,...scope,categories:KEYS,teams:[{id:"team",name:"検証班",active:true}],staff:[{id:"staff",name:"検証担当",teamId:"team",active:true}],records:date.endsWith("03")?[]:[{staffId:"staff",version:1,teamIdSnapshot:"team",counts:Object.fromEntries(KEYS.map((k,i)=>[k,i===0&&date.endsWith("01")?3:0])),totalCount:date.endsWith("01")?3:0}]});
 const args={month:"2026-12",today:"2026-12-03",scope,isCurrent:()=>true,readDay:async date=>{days.push(date);return day(date);},projectDay:buildPartnerUnifiedCountTeamView};
 const result=await collect(args);
 assert.deepEqual(JSON.parse(JSON.stringify(result)),{month:"2026-12",totalCount:3,workDays:2,checkedDays:3});
 assert.deepEqual(days,["2026-12-01","2026-12-02","2026-12-03"]);
 for(const patch of [{month:"2026-13"},{month:"2027-01"},{month:"2024-12"},{today:"2026-02-30"},{isCurrent:()=>false},{readDay:async()=>{throw Error("offline");}},{readDay:async date=>({...day(date),date:"2026-12-09"})},{readDay:async date=>({...day(date),companyName:"other"})},{projectDay:x=>({date:x.date,companyTotalCount:-1,reportedCount:1})},{projectDay:x=>({date:x.date,companyTotalCount:1,reportedCount:0})}])await assert.rejects(()=>collect({...args,...patch}));
});

// Reuse the verified DAY projection, not the raw editable ledger.
test("monthly detail preserves historical attribution and rejects incomplete day projections",async()=>{
 const vm=require("node:vm"),html=fs.readFileSync("index.html","utf8");
 const a=html.indexOf("function buildPartnerCanonicalMonthDisplay("),b=html.indexOf("function buildPartnerCanonicalMonthTeamGroups(",a);
 assert(a>=0&&b>a);const build=vm.runInNewContext("("+html.slice(a,b).trim()+")");
 const {buildPartnerUnifiedCountTeamView}=await import("../ranking/partner-unified-count-team-view.mjs");
 const {KEYS}=require("../functions-partner-workspace/service.cjs");
 const scope={role:"owner",companyName:"QA",teamId:null};
 const raw=(date,team,count)=>({...scope,date,categories:KEYS,teams:[{id:"team",name:"検証班",active:true}],staff:[{id:"staff",name:"検証担当",teamId:"team",active:true}],records:[{staffId:"staff",version:1,teamIdSnapshot:team,counts:Object.fromEntries(KEYS.map((k,i)=>[k,i===0?count:0])),totalCount:count}]});
 const days=[buildPartnerUnifiedCountTeamView(raw("2026-12-01","team",3)),buildPartnerUnifiedCountTeamView(raw("2026-12-02",null,5))];
 const args={month:"2026-12",scope,days,totalCount:8},out=build(args);
 assert.equal(out.records.length,2);assert.equal(out.records[0].teamIdSnapshot,"team");assert.equal(out.records[1].teamIdSnapshot,null);assert.equal(out.records.reduce((n,r)=>n+r.totalCount,0),8);
 assert(!JSON.stringify(out).includes("workLocation"));assert(!JSON.stringify(out).includes("privateCounts"));
 assert.throws(()=>build({...args,totalCount:9}));assert.throws(()=>build({...args,days:[days[0],days[0]]}));
 assert.throws(()=>build({...args,days:[days[0],{...days[1],activeInputCategories:["wrong"]}]}));
 assert.throws(()=>build({...args,days:[days[0],{...days[1],companyName:"other"}]}));
});

test("monthly team groups preserve distinct member IDs, saved team, zero and unknown attribution",()=>{
 const html=fs.readFileSync("index.html","utf8"),vm=require("node:vm");
 const a=html.indexOf("function buildPartnerCanonicalMonthTeamGroups("),b=html.indexOf("function renderPartnerCanonicalMonthTeamDetails(",a);
 assert(a>=0&&b>a);const build=vm.runInNewContext("("+html.slice(a,b).trim()+")");
 const row=(staffId,teamIdSnapshot,n)=>({staffId,teamIdSnapshot,totalCount:n,counts:{A:n}});
 const groups=JSON.parse(JSON.stringify(build({categories:["A"],staff:[{id:"s",name:"担当"},{id:"s2",name:"担当"}],teams:[{id:"t",name:"旧班",active:false}],records:[row("s","t",3),row("s","t",2),row("s2","t",0),row("s",null,4)]})));
 assert.equal(groups.length,2);assert.equal(groups[0].totalCount,5);assert.equal(groups[0].members.length,2);assert.equal(groups[0].members[0].totalCount,5);assert.equal(groups[0].members[1].totalCount,0);assert.equal(groups[1].id,null);assert.equal(groups[1].totalCount,4);
});

test("joint month selection follows the canonical month and invalidates stale in-flight partner views",async()=>{
 const vm=require("node:vm"),html=fs.readFileSync("index.html","utf8");
 const a=html.indexOf("function partnerCanonicalJointPeriodDate("),b=html.indexOf("function buildPartnerCanonicalMonthControls(",a);
 assert(a>=0&&b>a);
 const nodes={pInlineDashboardMonth:{value:"2026-11"},pInlineDate:{value:"2026-12-18"},sharedCountPeriodpartner:{value:"month"},sharedCountPeriodpartnerDetail:{value:"day"},partnerSharedRankingsStatus:{textContent:"old"},partnerSharedRankingContent:{replaceChildren(){this.cleared=true;}}};
 const nonce=new Map([["partner",2],["partnerDetail",7]]);
 const ctx=vm.createContext({NICO_SAME_APP_JOINT_HTTP_ENABLED:true,pInline:id=>nodes[id],sharedDailyRankingViewNonce:nonce});
 vm.runInContext(html.slice(a,b),ctx);
 assert.equal(ctx.partnerCanonicalJointPeriodDate("month","2026-11","2026-12-18"),"2026-11-01");
 assert.equal(ctx.partnerCanonicalJointPeriodDate("day","2026-11","2026-12-18"),"2026-12-18");
 assert.equal(ctx.partnerCanonicalJointPeriodDate("week","2026-11","2026-12-18"),"2026-12-18");
 assert.equal(ctx.partnerCanonicalJointPeriodDate("month","2026-13","2026-12-18"),"");
 assert.equal(ctx.partnerCanonicalJointPeriodDate("year","2026-11","2026-12-18"),"");
 ctx.invalidatePartnerCanonicalJointPeriod();assert.equal(nonce.get("partner"),3);assert.equal(nonce.get("partnerDetail"),8);assert.equal(nodes.partnerSharedRankingContent.cleared,true);
 ctx.NICO_SAME_APP_JOINT_HTTP_ENABLED=false;ctx.invalidatePartnerCanonicalJointPeriod();assert.equal(nonce.get("partner"),3);
 const i=html.indexOf("async function loadSharedDailyStandings("),j=html.indexOf('pInline("partnerSharedRankingsRefresh").onclick=',i);
 const loadSource=html.slice(i,j);let calls=[];
 const load=vm.runInNewContext("("+loadSource+")",{NICO_SAME_APP_JOINT_HTTP_ENABLED:true,pInline:id=>nodes[id],auth:{currentUser:{uid:"p"}},getTodayString:()=>"2026-12-18",partnerCanonicalJointPeriodDate:ctx.partnerCanonicalJointPeriodDate,sharedDailyRankingGeneration:0,sharedDailyRankingViewNonce:nonce,tryLoadVerifiedSameAppJointCount:async args=>{calls.push(args);return true;}});
 await load("partner");assert.equal(calls[0].date,"2026-11-01");assert.equal(calls[0].kind,"month");
 nodes.sharedCountPeriodpartner.value="day";nodes.sharedCountScopepartner={value:"partner"};
 await load("partner");assert.equal(calls[1].date,"2026-11-01");assert.equal(calls[1].kind,"month");assert.equal(calls[1].scope,"joint");
 nodes.pInlineDashboardMonth.value="2026-12";await load("partner");
 assert.equal(calls[2].date,"2026-12-01");assert.equal(calls[2].kind,"month");
 const reload=[];
 nodes.partnerSameAppDashboardDetails={hidden:false};ctx.partnerSameAppSelectedPanel="individual";
 ctx.partnerPublishedTabAllowed=()=>true;ctx.loadSharedDailyStandings=where=>reload.push(where);
 ctx.NICO_SAME_APP_JOINT_HTTP_ENABLED=true;ctx.invalidatePartnerCanonicalJointPeriod();assert.deepEqual(reload,["partner"]);
 ctx.partnerPublishedTabAllowed=()=>false;ctx.invalidatePartnerCanonicalJointPeriod();assert.deepEqual(reload,["partner"]);
});

// Materialize exactly the already-approved RR006 Hosting transforms; no network or deploy.
test("release materialization changes only index.html of the 25 reviewed overlay assets",()=>{
 const {createHash}=require("node:crypto");
 const {spawnSync}=require("node:child_process");
 const release="75d3abc783a44224af51af80abe921a35377f5f0";
 const lock=JSON.parse(git("show",release+":tools/hosting/nico-release-003-lock.json"));
 const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
 assert.equal(lock.candidate,BASE);
 assert.equal(lock.baselineVersion,"sites/nico-factory/versions/5bcb1cbd823f82c3");
 assert.equal(Object.keys(lock.sourceAssets).length,25);
 assert.equal(Object.keys(lock.originalFiles).length,33);
 assert.equal(lock.sourceAssets["/index.html"],"64c15396954165938df81c8fa390cd1b8c4452b37dacac922ce16182d2f51f11");
 const flags=["NICO_SAME_APP_JOINT_HTTP_ENABLED","NICO_PARTNER_TAB_UI_ENABLED","NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED"];
 const direct="https://asia-northeast1-sales-management-cc116.cloudfunctions.net/getVerifiedJointCountRanking",sameOrigin="https://nico-factory.web.app/v1/owner-visible-counts";
 const once=(text,from,to)=>{assert.equal(text.split(from).length,2,from);return text.replace(from,to);};
 const materialize=(name,bytes)=>{
  if(name==="/index.html"){
   let html=bytes.toString("utf8");
   for(const flag of flags)html=once(html,"const "+flag+" = false;","const "+flag+" = true;");
   return Buffer.from(once(html,'endpoint:"'+direct+'"','endpoint:"'+sameOrigin+'"'));
  }
  if(name==="/ranking/published-partner-tab-client.mjs")return Buffer.from(once(bytes.toString("utf8"),'const API="'+direct+'";','const API="'+sameOrigin+'";'));
  return bytes;
 };
 const changes=[];
 for(const [name,hash] of Object.entries(lock.sourceAssets)){
  const path=name.slice(1);
  const old=execFileSync("git",["show",BASE+":"+path],{maxBuffer:8*1024*1024});
  const next=execFileSync("git",["show","HEAD:"+path],{maxBuffer:8*1024*1024});
  assert.equal(sha(old),hash,"pinned published source "+name);
  const previous=materialize(name,old),candidate=materialize(name,next);
  if(!previous.equals(candidate))changes.push({path:name,previousSha256:sha(previous),candidateSha256:sha(candidate),bytes:candidate.length});
  if(name==="/index.html"){
   const html=candidate.toString("utf8");
   for(const flag of flags)assert(html.includes("const "+flag+" = true;"));
   assert(html.includes('endpoint:"'+sameOrigin+'"'));
   const module=html.match(/<script type="module">([\s\S]*?)<\/script>/)?.[1];
   assert(module);
   const check=spawnSync(process.execPath,["--input-type=module","--check"],{input:module,encoding:"utf8",maxBuffer:8*1024*1024});
   assert.equal(check.status,0,check.stderr);
  }
 }
 assert.deepEqual(changes.map(x=>x.path),["/index.html"]);
 console.log(JSON.stringify({expectedLiveVersion:"sites/nico-factory/versions/33f6d773642293d3",candidate:git("rev-parse","HEAD").trim(),overlayAssets:25,changedPublicAssets:changes,liveManifestVerified:false,releaseApproved:false,deploy:false}));
});
