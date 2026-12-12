'use strict';
/**
 * Existing NICO login remains visually and semantically identical.
 * Test dashboard retention and additive working-day target.
 * Synthetic stubs: never touches Firebase, real credentials, or production.
 */
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const html=fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
const section=(begin,end)=>{
  const a=html.indexOf(begin),b=html.indexOf(end,a+begin.length);
  assert(a>=0&&b>a,'source anchor missing: '+begin);
  return html.slice(a,b);
};
const fnv=part=>{
  let h=2166136261;
  for(let i=0;i<part.length;i++) h=Math.imul(h^part.charCodeAt(i),16777619)>>>0;
  return h.toString(16).padStart(8,'0');
};
const markup=section('<main id="authScreen">','</main>')+'</main>';
const existingLogin=section('async function login()','authButton.onclick');
const startup=section('const auth =\n  getAuth(app);','auth.languageCode =');
const background=section('let nicoResumeExpiryTimer;','// Fallback when the OS');

test('existing screen and exact email/password login code are unchanged',()=>{
  assert.equal(fnv(markup),'6d07c2d1','login markup/design drift');
  assert.equal(fnv(existingLogin),'9d04c3ad','existing email/password flow drift');
  assert.match(existingLogin,/signInWithEmailAndPassword\(\s*auth,\s*email,\s*password\s*\)/);
  assert.equal((html.match(/id="authButton"/g)||[]).length,1);
  assert.equal((html.match(/id="email"/g)||[]).length,1);
  assert.equal((html.match(/id="password"/g)||[]).length,1);
});
test('three-minute retention requires verified same-user recent marker',async()=>{
  for(const [uid,verified,mark,now,expected] of [
    ['u',true,{uid:'u',at:20000},199999,true],
    ['u',true,{uid:'u',at:20000},200000,false],
    ['u',true,{uid:'x',at:199999},200000,false],
    ['u',true,{uid:'u',at:200001},200000,false],
    ['u',false,{uid:'u',at:199999},200000,false],
    ['u',true,null,200000,false]
  ]){
    let stored=JSON.stringify(mark);
    const auth={currentUser:{uid,emailVerified:verified},authStateReady:async()=>{}};
    await vm.runInNewContext('(async()=>{'+startup+'})()',{
      app:{},getAuth:()=>auth,Date:{now:()=>now},
      localStorage:{getItem:()=>stored,removeItem:()=>{stored=null;}},
      signOut:async()=>{auth.currentUser=null;},setPersistence:async(_,mode)=>assert.equal(mode,'LOCAL'),
      browserLocalPersistence:'LOCAL',inMemoryPersistence:'MEMORY'});
    assert.equal(Boolean(auth.currentUser),expected);
  }
});
test('background hides dashboard and foreground reloads through existing auth',()=>{
  let visibility,stopped=0,reloaded=0,marked=0;
  const document={visibilityState:'hidden',addEventListener:(_,fn)=>{visibility=fn;}};
  const appScreen={style:{display:'block'}},authScreen={style:{display:'none'}};
  vm.runInNewContext(background,{document,window:{addEventListener:()=>{}},
    auth:{currentUser:{uid:'u',emailVerified:true}},appScreen,authScreen,
    nicoDashboardAuthorizedUid:'u',nicoDashboardSuspended:false,
    markDashboardResume:()=>{marked++;return true;},clearDashboardResume:()=>{},
    canResumeDashboard:()=>true,NICO_RESUME_MS:180000,setTimeout:()=>1,clearTimeout:()=>{},
    stopRealtimeListeners:()=>{stopped++;},signOut:async()=>{},location:{reload:()=>{reloaded++;}}});
  visibility();assert.equal(appScreen.style.display,'none');assert.equal(authScreen.style.display,'block');
  assert.equal(stopped,1);assert.equal(marked,1);
  document.visibilityState='visible';visibility();assert.equal(reloaded,1);
});
test('unverified dashboard cannot extend retention and manual logout invalidates marker',()=>{
  let marked=0,cleared=0,signouts=0,visibility,expiry;
  const auth={currentUser:{uid:'u',emailVerified:true}};
  const document={visibilityState:'visible',addEventListener:(_,fn)=>{visibility=fn;}};
  const appScreen={style:{display:'block'}},authScreen={style:{display:'none'}};
  const context={auth,document,appScreen,authScreen,window:{addEventListener:()=>{}},
    nicoDashboardAuthorizedUid:null,nicoDashboardSuspended:false,
    markDashboardResume:()=>{marked++;return true;},clearDashboardResume:()=>{cleared++;},
    canResumeDashboard:()=>false,NICO_RESUME_MS:180000,setTimeout:fn=>{expiry=fn;return 1;},
    clearTimeout:()=>{},stopRealtimeListeners:()=>{},signOut:async()=>{signouts++;},
    location:{reload:()=>{}}};
  const api=vm.runInNewContext(background+'\n({refreshDashboardResume,authorizeDashboardResume,disableDashboardResume})',context);
  api.refreshDashboardResume();assert.equal(marked,0);
  api.authorizeDashboardResume({uid:'other',emailVerified:true});assert.equal(marked,0);
  api.authorizeDashboardResume(auth.currentUser);assert.equal(marked,1);
  api.disableDashboardResume();api.refreshDashboardResume();assert.equal(marked,1);
  document.visibilityState='hidden';visibility();assert.equal(marked,1);
  assert.equal(signouts,1);assert.equal(cleared,2);
});
test('daily target calculation uses month days and rounds up',()=>{
  const fn=vm.runInNewContext(section('function teamGoalMonthDays(month) {','function refreshTeamDailyRevenueGoalPreview()')+'\n dailyTeamRevenueTarget');
  assert.equal(fn(2000000,20,'2026-12'),100000);
  assert.equal(fn(2000000,22,'2026-12'),90910);
  assert.equal(fn(100,29,'2026-02'),null);
  assert.equal(fn(100,29,'2028-02'),4);
  for(const d of [0,null,-1,1.5,32])assert.equal(fn(100,d,'2026-12'),null);
  assert.equal(fn(null,20,'2026-12'),null);
});
test('existing revenue goal rule boundary remains scoped',()=>{
  const rules=fs.readFileSync(path.join(__dirname,'..','firestore.rules'),'utf8');
  assert.match(rules,/\.hasOnly\(\['targetRevenue', 'workingDays', 'updatedAt'\]\)/);
  assert.match(rules,/workingDays is int/);
});
test('production release remains manual, exact main-and-live pinned, and index-only',()=>{
  const release=fs.readFileSync(path.join(__dirname,'..','.github','workflows',
    'nico-login-every-open-index-only-release.yml'),'utf8');
  assert.match(release,/^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(release,/\n  (?:push|pull_request|schedule):/);
  assert.match(release,/CONFIRM_EXISTING_LOGIN_INDEX_ONLY/);
  assert.match(release,/6c35ea3910e68ee2cffc60e10e555130f3a9b419:index\.html/);
  assert.match(release,/c7ea13635ce6aac306529707863f5d2fd04e9126/);
  assert.match(release,/54c0f91a2d0326e6742ebde30002641a0e6ff8e8/);
  assert.match(release,/surgical-existing-index\.mjs --dry-run/);
  assert.match(release,/surgical-existing-index\.mjs --release/);
  assert.match(release,/ALREADY_LIVE == 'false'/);
  assert.match(release,/https:\/\/nico-factory\.web\.app/);
  assert.match(release,/FIREBASE_SERVICE_ACCOUNT_JSON/);
  assert.match(release,/NO_FIRESTORE_RULES_FUNCTIONS_OR_AUTH_WRITES/);
  assert.doesNotMatch(release,/firebase deploy|--only firestore|--only functions/);
});
