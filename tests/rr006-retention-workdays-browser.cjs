'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium,webkit}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function section(a,b){const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return html.slice(i,j);}
const retention=section('function nicoRetentionValid(','/* =====================================================');
const goal=section('function parseRevenueWorkDays(','function openTeamGoalModal(');
const dailyRender=section('    const savedRevenueGoal = getTeamRevenueGoal(team.id, dashboardMonth.value);','    container.appendChild(\n      revenueGoalSummary');
(async()=>{
 for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
  const browser=await engine.launch({headless:true});
  try{
   for(const [width,height] of [[375,667],[390,844],[1280,900]]){
    const page=await browser.newPage({viewport:{width,height},serviceWorkers:'block'});
    try{
     await page.route('**/*',r=>r.abort());
     await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''));
     await page.addScriptTag({content:'(()=>{\n'+
       'const el=id=>document.getElementById(id),appScreen=el("appScreen"),authScreen=el("authScreen");\n'+
       'const teamGoalProductList=el("teamGoalProductList"),teamGoalMonth=el("teamGoalMonth"),teamRevenueGoalGroup=el("teamRevenueGoalGroup"),teamRevenueGoalInput=el("teamRevenueGoalInput"),dashboardMonth=el("dashboardMonth");\n'+
       'let now=1000,mono=1000,visible="visible",mode="ok",permitted=true,callback,authCallback,logout=0,reloads=0,tokenRefresh=0,routeCount=0;\n'+
       'const currentUserData={companyId:"co",teamId:"a",role:"leader",companyRole:"member",active:true,canViewRevenue:true};\n'+
       'const loginStatus=el("loginStatus"),databaseStatus=el("databaseStatus");databaseStatus.textContent="接続済み";loginStatus.textContent="ログイン済み";\n'+
       'const user={uid:"synthetic",emailVerified:true,async reload(){if(mode==="revoked")throw Error("revoked")},async getIdToken(force){if(!force)throw Error("not fresh");tokenRefresh++}};const auth={currentUser:user};\n'+
       'const getEffectiveMasterUid=()=>null,getCurrentRevenueScopeStartDate=()=>"2026-12-01",partnerMainCodeActive=()=>false,stopRealtimeListeners=()=>{},partnerInlineData=null,partnerInlineWorkspaceCompany="";\n'+
       'const location={reload:()=>reloads++},Date={now:()=>now},performance={now:()=>mono};let timer;const setTimeout=fn=>(timer=fn,1),clearTimeout=()=>{timer=null};\n'+
       'const onAuthStateChanged=(a,fn)=>authCallback=fn,signOut=async()=>{logout++;auth.currentUser=null;await authCallback(null)};\n'+
       'const routeNicoAuthenticatedUser=async u=>{routeCount++;if(!u)return;if(mode==="changed")currentUserData.canViewRevenue=false;appScreen.style.display="block";authScreen.style.display="none";};\n'+
       'const originalAdd=document.addEventListener.bind(document);document.addEventListener=(n,fn,...rest)=>{if(n==="visibilitychange"){originalAdd(n,()=>{callback=fn();},...rest)}else originalAdd(n,fn,...rest)};Object.defineProperty(document,"visibilityState",{configurable:true,get:()=>visible});\n'+
       'let saved={targetRevenue:2000000,plannedWorkDays:20,elapsedWorkDays:10};const editingGoalTeamId="a",products=[{id:"p",name:"架空商材"}],getTeamGoal=()=>({targets:{p:5}}),getTeamRevenueGoal=()=>saved,canEditTeamRevenueGoal=()=>permitted;\n'+
       'const formatYen=n=>Math.round(n).toLocaleString("ja-JP")+"円";\n'+
       retention+'\n'+goal+'\n'+
       'function renderAmount(actual){const team={id:"a"},revenueGoalProgress={targetRevenue:saved?.targetRevenue||0,actualRevenue:actual},revenueGoalSummary=document.createElement("div");revenueGoalSummary.className="team-goal-summary";\n'+dailyRender+'\nreturn revenueGoalSummary.textContent;}\n'+
       'window.qa={showGoal:(allow=true)=>{permitted=allow;appScreen.style.display="block";authScreen.style.display="none";teamGoalMonth.value="2026-12";dashboardMonth.value="2026-12";renderTeamGoalInputs();el("teamGoalModal").style.display="flex";},renderAmount,legacy:()=>{saved={targetRevenue:2000000};renderTeamGoalInputs()},mode:v=>mode=v,advance:n=>{now+=n;mono+=n},visibility:async v=>{visible=v;document.dispatchEvent(new Event("visibilitychange"));await callback;for(let i=0;i<8;i++)await Promise.resolve()},state:()=>({logout,reloads,tokenRefresh,routeCount,locked:document.documentElement.hasAttribute("data-nico-resume-lock"),inert:appScreen.inert,opacity:getComputedStyle(appScreen).opacity,modal:getComputedStyle(el("teamGoalModal")).display}),reopen:()=>{el("teamGoalModal").style.display="flex"}};\n'+
       '})();'});
     await page.evaluate(()=>window.qa.showGoal());
     assert.equal(await page.locator('#teamRevenuePlannedDays').inputValue(),'20');
     assert.equal(await page.locator('#teamRevenueElapsedDays').inputValue(),'10');
     assert.equal(await page.locator('#teamRevenueGoalInput').inputValue(),'2000000');
     const geometry=await page.locator('#teamGoalModal .modal').evaluate(e=>({width:e.getBoundingClientRect().width,top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom,scroll:getComputedStyle(e).overflowY}));
     assert(geometry.width<=width&&geometry.top>=0&&geometry.bottom<=height+1,JSON.stringify(geometry));
     assert.equal(geometry.scroll,'auto');
     await page.locator('#saveTeamGoalModal').scrollIntoViewIfNeeded();
     assert.match(await page.evaluate(()=>window.qa.renderAmount(800000)),/120,000円/);
     assert.match(await page.evaluate(()=>window.qa.renderAmount(1000000)),/100,000円/);
     assert.match(await page.evaluate(()=>window.qa.renderAmount(2000000)),/今後1日必要売上 0円/);
     await page.evaluate(()=>window.qa.showGoal(false));
     assert.equal(await page.locator('#teamRevenueGoalGroup').isVisible(),false);
     assert.equal(await page.locator('#teamRevenueGoalInput').inputValue(),'');
     assert.equal(await page.locator('#teamRevenuePlannedDays').inputValue(),'');
     await page.evaluate(()=>{window.qa.showGoal();window.qa.legacy()});
     assert.equal(await page.locator('#teamRevenuePlannedDays').inputValue(),'');
     assert.match(await page.evaluate(()=>window.qa.renderAmount(800000)),/未設定/);
     await page.evaluate(()=>window.qa.visibility('hidden'));
     let s=await page.evaluate(()=>window.qa.state());assert(s.locked&&s.inert&&s.modal==='none'&&s.opacity==='0');
     await page.evaluate(()=>window.qa.reopen());
     assert.equal(await page.locator('#teamGoalModal').isVisible(),false);
     await page.evaluate(async()=>{window.qa.advance(299999);await window.qa.visibility('visible')});
     s=await page.evaluate(()=>window.qa.state());assert.deepEqual([s.locked,s.inert,s.modal,s.logout,s.tokenRefresh,s.routeCount],[false,false,'none',0,1,1]);
     await page.evaluate(async()=>{await window.qa.visibility('hidden');window.qa.advance(300000);await window.qa.visibility('visible')});
     s=await page.evaluate(()=>window.qa.state());assert(s.locked&&s.inert&&s.logout===1&&s.reloads===1&&s.modal==='none');
     console.log('RR006_BROWSER_PASS '+name+' '+width+'x'+height+' actual DOM/CSS and extracted handlers; mocked auth and visibility');
    }finally{await page.close()}
   }
  }finally{await browser.close()}
 }
 console.log('RR006_BROWSER_TOTAL=6/6; MOCK_AUTH; NO_NETWORK; NO_DEPLOY');
})().catch(error=>{console.error(error);process.exitCode=1});
