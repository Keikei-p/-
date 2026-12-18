'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
function section(a,b){const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert(i>=0&&j>i);return html.slice(i,j);}
const code=section('function nicoRetentionValid(','/* =====================================================');
const daily=section('function parseRevenueWorkDays(','function renderTeamGoalInputs()');
const {parseRevenueWorkDays:parse,buildRevenueDailyPlan:plan}=vm.runInNewContext(daily+'\n({parseRevenueWorkDays,buildRevenueDailyPlan})');
const plain=v=>JSON.parse(JSON.stringify(v));
test('workday input, missing legacy values, invalid ranges',()=>{
 for(const [p,e,v] of [['20','10',{plannedWorkDays:20,elapsedWorkDays:10}],['','',{plannedWorkDays:null,elapsedWorkDays:null}],['20','',null],['0','0',null],['32','1',null],['20','21',null],['1.5','0',null],['20','-1',null]])assert.deepEqual(plain(parse(p,e)),v);
});
test('remaining daily yen, rounding, achieved, zero days and invalid values',()=>{
 for(const [t,a,p,e,v] of [[2000000,800000,20,10,120000],[100,101,3,3,0],[100,50,3,3,null],[100,99,3,1,1],[100,0,1,0,100]])assert.equal(plan(t,a,p,e).required,v);
 assert.equal(plan(100,0,null,null),null);assert.equal(plan(100,0,20,21),null);assert.equal(plan(100,-1,20,1),null);
});
function harness(){
 let now=1000,mono=1000,visible='visible',callback,authCallback,timer,logout=0,reloads=0,routes=0,force=0,mode='ok',release;
 const style={display:'block',opacity:'1',priority:'',getPropertyValue(k){return this[k]??''},getPropertyPriority(){return this.priority},setProperty(k,v,p){this[k]=v;this.priority=p}};
 const appScreen={style,dataset:{},inert:false},authScreen={style:{display:'none'},inert:false};
 const profile={companyId:'co',teamId:'a',role:'leader',companyRole:'member',active:true,canViewRevenue:true};
 const user={uid:'u',emailVerified:true,async reload(){if(mode==='revoked')throw Error('revoked')},async getIdToken(f){assert.equal(f,true);force++}};
 const auth={currentUser:user};
 const lock=new Set(),modal={style:{display:'flex'}};
 const routeNicoAuthenticatedUser=async u=>{routes++;if(!u){appScreen.style.display='none';return}if(mode==='changed')profile.canViewRevenue=false;if(mode==='blocked')return;if(mode==='pending')await new Promise(res=>release=res);appScreen.style.display='block';authScreen.style.display='none'};
 const ctx={routeNicoAuthenticatedUser,appScreen,authScreen,currentUserData:profile,databaseStatus:{textContent:'接続済み'},loginStatus:{textContent:'ログイン済み'},partnerInlineData:null,partnerInlineWorkspaceCompany:'',auth,getEffectiveMasterUid:()=>null,getCurrentRevenueScopeStartDate:()=>'2026-12-01',stopRealtimeListeners:()=>{},signOut:async()=>{logout++;auth.currentUser=null;await authCallback(null)},location:{reload:()=>reloads++},onAuthStateChanged:(a,fn)=>authCallback=fn,document:{get visibilityState(){return visible},addEventListener:(n,fn)=>callback=fn,querySelectorAll:()=>[modal],documentElement:{setAttribute:n=>lock.add(n),removeAttribute:n=>lock.delete(n)}},Date:{now:()=>now},performance:{now:()=>mono},setTimeout:fn=>{timer=fn;return 1},clearTimeout:()=>{timer=null},partnerMainCodeActive:()=>false};
 vm.runInNewContext(code,ctx);
 return {appScreen,auth,lock,modal,stats:()=>({logout,reloads,routes,force}),advance:(n,m=n)=>{now+=n;mono+=m},mode:v=>mode=v,hide:()=>{visible='hidden';return callback()},show:()=>{visible='visible';return callback()},expire:()=>timer?.(),release:()=>release?.(),authCallback:u=>authCallback(u)};
}
const tick=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
test('return before deadline requires fresh authorization',async()=>{
 const h=harness();await h.hide();assert.deepEqual([h.appScreen.style.display,h.appScreen.style.opacity,h.appScreen.inert],['none','0',true]);assert.equal(h.modal.style.display,'none');assert(h.lock.has('data-nico-resume-lock'));h.advance(299999);await h.show();assert(!h.lock.has('data-nico-resume-lock'));assert.deepEqual([h.appScreen.style.display,h.appScreen.style.opacity,h.appScreen.inert,h.stats().routes,h.stats().force,h.stats().logout],['block','1',false,1,1,0]);
});
for(const [name,n,m] of [['exact deadline',300000,300000],['monotonic deadline',100,300000],['clock rollback',-1,1]])test(name,async()=>{const h=harness();await h.hide();h.advance(n,m);await h.show();await tick();assert.equal(h.stats().logout,1);assert.equal(h.appScreen.style.opacity,'0')});
for(const mode of ['revoked','changed','blocked'])test('fail closed '+mode,async()=>{const h=harness();await h.hide();h.mode(mode);await h.show();await tick();assert.equal(h.stats().logout,1);assert.equal(h.appScreen.style.opacity,'0')});
for(const how of ['timer','hidden'])test('stale async route stays masked: '+how,async()=>{const h=harness();await h.hide();h.mode('pending');const opening=h.show();await tick();if(how==='timer')h.expire();else await h.hide();await tick();h.release();await opening;assert.equal(h.stats().logout,1);assert.equal(h.appScreen.style.opacity,'0');assert.equal(h.appScreen.inert,true)});
test('manual logout clears retention',async()=>{const h=harness();await h.hide();h.auth.currentUser=null;await h.authCallback(null);assert.equal(h.appScreen.style.opacity,'1')});
test('original startup stays memory-only; existing permission gate retained',()=>{assert.match(html,/await setPersistence\(auth, inMemoryPersistence\)/);assert.match(html,/if \(auth\.currentUser\) await signOut\(auth\)/);assert.equal((html.match(/document\.addEventListener\("visibilitychange"/g)||[]).length,1);assert.match(html,/canCurrentUserViewRevenueForTeam\(\s*team\.id\s*\)\s*\)\s*\{\s*const revenueGoalProgress/);});

test('missing profile on resume must never create a new user document; fresh startup retains registration',async()=>{
 const source=section('async function loadUserData(','const defaultThemeSettings');
 for(const resume of [true,false]){
  let creations=0,setup=0;
  const ctx={nicoResumeTicket:resume?{}:null,db:{},doc:()=>({}),getDocFromServer:async()=>({exists:()=>false}),createUserDocument:async()=>{creations++;return {}},currentUserData:null,databaseStatus:{textContent:''},showCompanySetupScreen:async()=>{setup++},console:{error:()=>{}}};
  const load=vm.runInNewContext(source+'\nloadUserData',ctx);
  if(resume){await assert.rejects(load({uid:'synthetic'}),/retention_profile_missing/);assert.equal(creations,0);assert.equal(setup,0)}
  else{assert.equal(await load({uid:'synthetic'}),false);assert.equal(creations,1);assert.equal(setup,1)}
 }
});
