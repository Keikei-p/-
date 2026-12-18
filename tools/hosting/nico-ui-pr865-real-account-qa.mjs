// NICO isolated real-account QA. No production Hosting deploy, no credential
// collection, no business mutation requests, no evidence PASS fabrication.
// Run on a trusted workstation with existing gh authentication and Playwright.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline/promises';
import {createRequire} from 'node:module';
import {isAbsolute} from 'node:path';
const REPO='Keikei-p/-', HEAD='32caafcbd275da3cabede1b9af1d8335d5ab8f1a';
const BLOB='81a341db20814fe54703d9f8acdadd1fbe5f7034';
const LOCK='8ed5e8890c5fcbaa086fcffc225ae0e46db63ba5';
const RAW='f46c15a6c99d7019d8ef77ecb93e5832dcc419301025cab6fe546f97e03e7bd3';
const ORIGIN='https://nico-factory.web.app',PROJECT='sales-management-cc116';
const DB='projects/'+PROJECT+'/databases/(default)';
const FN='https://asia-northeast1-'+PROJECT+'.cloudfunctions.net';
const READ_FN=new Set(['getPartnerQuickCounts','getPartnerWorkspace','getPartnerPublishedTabs','getPartnerPublishedOptionalTab','listHubPartnerCounts','getOwnerPartnerTabPublication','getVerifiedJointCountRanking']);
const hash=(algorithm,bytes)=>createHash(algorithm).update(bytes).digest('hex');
const need=(v,m)=>{if(!v)throw Error(m)};
export function policy(method,address,staticPaths,navigation=false){
 let u;try{u=new URL(address)}catch{return 'BLOCK'}
 if(u.protocol!=='https:'||u.username||u.password||u.port)return 'BLOCK';
 const p=u.pathname;
 if(u.origin===ORIGIN){
  if(navigation&&method==='GET'&&['/','/index.html'].includes(p))return 'CANDIDATE';
  if(navigation)return 'BLOCK';
  if(p==='/v1/owner-visible-counts'&&['GET','POST','OPTIONS'].includes(method))return 'READ';
  if(method==='GET'&&p!=='/index.html'&&staticPaths.has(p))return 'STATIC';
  return 'BLOCK';
 }
 if(navigation)return 'BLOCK';
 if(u.origin===FN&&READ_FN.has(p.slice(1))&&['POST','OPTIONS','GET'].includes(method))return 'READ';
 if(u.origin==='https://identitytoolkit.googleapis.com'&&['/v1/accounts:signInWithPassword','/v1/accounts:lookup'].includes(p)&&['POST','OPTIONS'].includes(method))return 'AUTH';
 if(u.origin==='https://securetoken.googleapis.com'&&p==='/v1/token'&&['POST','OPTIONS'].includes(method))return 'AUTH';
 if(u.origin==='https://firestore.googleapis.com'){
  if(p==='/google.firestore.v1.Firestore/Listen/channel'&&u.searchParams.get('database')===DB&&['GET','POST','OPTIONS'].includes(method))return 'READ';
  const base='/v1/'+DB+'/documents';
  if((p===base||p.startsWith(base+'/'))&&method==='GET'&&!p.includes(':'))return 'READ';
  if((p===base+':runQuery'||p===base+':batchGet'||p===base+':runAggregationQuery'||p.startsWith(base+'/')&&p.endsWith(':runQuery'))&&['POST','OPTIONS'].includes(method))return 'READ';
  return 'BLOCK';
 }
 if(method==='GET'&&u.origin==='https://www.gstatic.com'&&p.startsWith('/firebasejs/12.19.0/'))return 'STATIC';
 if(method==='GET'&&u.origin==='https://fonts.googleapis.com'&&['/css','/css2'].includes(p))return 'STATIC';
 if(method==='GET'&&u.origin==='https://fonts.gstatic.com'&&p.startsWith('/s/'))return 'STATIC';
 return 'BLOCK';
}
function gitBlob(id){
 const result=JSON.parse(execFileSync('gh',['api','repos/'+REPO+'/git/blobs/'+id],{encoding:'utf8',maxBuffer:8*1024*1024,stdio:['ignore','pipe','ignore']}));
 const bytes=Buffer.from(result.content??'','base64');
 need(result.sha===id&&result.encoding==='base64'&&hash('sha1',Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]))===id,'GIT_BLOB_MISMATCH');
 return bytes;
}
function candidate(){
 let s=gitBlob(BLOB).toString('utf8');
 function once(a,b){need(s.split(a).length===2,'TRANSFORM_MISMATCH');s=s.replace(a,b)}
 for(const f of ['NICO_SAME_APP_JOINT_HTTP_ENABLED','NICO_PARTNER_TAB_UI_ENABLED','NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED'])once('const '+f+' = false;','const '+f+' = true;');
 once('endpoint:"'+FN+'/getVerifiedJointCountRanking"','endpoint:"'+ORIGIN+'/v1/owner-visible-counts"');
 const bytes=Buffer.from(s);need(hash('sha256',bytes)===RAW,'RAW_HASH_MISMATCH');return bytes;
}
function selftest(){
 const paths=new Set(['/ranking/published-partner-tab-client.mjs','/partner-counts.html']);
 const tests=[
 ['GET',ORIGIN+'/',true,'CANDIDATE'],
 ['GET',ORIGIN+'/index.html',true,'CANDIDATE'],
 ['GET',ORIGIN+'/partner-counts.html',true,'BLOCK'],
 ['GET',ORIGIN+'/ranking/published-partner-tab-client.mjs',false,'STATIC'],
 ['GET',ORIGIN+'/unlisted',false,'BLOCK'],
 ['POST',ORIGIN+'/v1/owner-visible-counts',false,'READ'],
 ['POST',FN+'/getPartnerWorkspace',false,'READ'],
 ['POST',FN+'/getPartnerPublishedTabs',false,'READ'],
 ['POST',FN+'/submitPartnerWorkspaceCounts',false,'BLOCK'],
 ['POST',FN+'/correctHubPartnerCounts',false,'BLOCK'],
 ['POST',FN+'/approvePartnerQuickCounts',false,'BLOCK'],
 ['POST',FN+'/managePartnerWorkspace',false,'BLOCK'],
 ['POST',FN+'/loginPartnerCompanyCode',false,'BLOCK'],
 ['POST','https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword',false,'AUTH'],
 ['POST','https://identitytoolkit.googleapis.com/v1/accounts:lookup',false,'AUTH'],
 ['POST','https://identitytoolkit.googleapis.com/v1/accounts:signUp',false,'BLOCK'],
 ['POST','https://identitytoolkit.googleapis.com/v1/accounts:update',false,'BLOCK'],
 ['POST','https://securetoken.googleapis.com/v1/token',false,'AUTH'],
 ['GET','https://firestore.googleapis.com/v1/'+DB+'/documents/users',false,'READ'],
 ['POST','https://firestore.googleapis.com/v1/'+DB+'/documents:runQuery',false,'READ'],
 ['POST','https://firestore.googleapis.com/v1/'+DB+'/documents:batchGet',false,'READ'],
 ['POST','https://firestore.googleapis.com/v1/'+DB+'/documents:commit',false,'BLOCK'],
 ['PATCH','https://firestore.googleapis.com/v1/'+DB+'/documents/users/a',false,'BLOCK'],
 ['DELETE','https://firestore.googleapis.com/v1/'+DB+'/documents/users/a',false,'BLOCK'],
 ['POST','https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel?database='+encodeURIComponent(DB),false,'READ'],
 ['POST','https://firestore.googleapis.com/google.firestore.v1.Firestore/Write/channel?database='+encodeURIComponent(DB),false,'BLOCK'],
 ['POST','https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel?database=other',false,'BLOCK'],
 ['GET','https://evil.example/',false,'BLOCK'],
 ['GET','https://nico-factory.web.app.evil.example/',true,'BLOCK'],
 ['GET','http://nico-factory.web.app/',true,'BLOCK'],
 ['GET','https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js',false,'STATIC'],
 ['GET','https://www.gstatic.com/firebasejs/12.19.1/firebase-app.js',false,'BLOCK'],
 ['POST','https://storage.googleapis.com/upload/storage/v1/b/other/o',false,'BLOCK']
 ];
 for(const [m,u,n,want] of tests)assert.equal(policy(m,u,paths,n),want,m+' '+new URL(u).origin);
 console.log('POLICY_SELFTEST='+tests.length+'/'+tests.length+' PASS; NO_NETWORK');
}
async function run(){
 const raw=candidate(),lock=JSON.parse(gitBlob(LOCK).toString('utf8'));
 console.log('QA_TARGET=PR865; HEAD='+HEAD+'; CANDIDATE_RAW_SHA256='+RAW);
 need(lock.candidate==='243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72','LOCK_CANDIDATE_MISMATCH');
 const paths=new Set([...Object.keys(lock.originalFiles),...Object.keys(lock.sourceAssets)]);
 need(paths.size===57,'MANIFEST_SIZE');
 const pr=execFileSync('gh',['api','repos/'+REPO+'/pulls/865','--jq','.head.sha'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
 need(pr===HEAD,'CANDIDATE_HEAD_CHANGED');
 const entry=process.env.NICO_QA_PLAYWRIGHT_ENTRY;
 need(entry===undefined||isAbsolute(entry),'PLAYWRIGHT_ENTRY_NOT_ABSOLUTE');
 const {chromium}=entry?createRequire(import.meta.url)(entry):await import('playwright');
 const channel=process.env.NICO_QA_BROWSER_CHANNEL??'';
 need(['','msedge','chrome'].includes(channel),'UNAPPROVED_BROWSER_CHANNEL');
 const browser=await chromium.launch({headless:false,...(channel?{channel}:{})});
 console.log('QA_BROWSER='+ (channel||'bundled-chromium')+'; ISOLATED_CONTEXT_REQUIRED');
 const rl=createInterface({input:process.stdin,output:process.stdout});
 try{
  for(const role of ['OWNER','PARTNER']){
   const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
   const metrics={candidateResponses:0,readRequests:0,authRequests:0,blockedRequests:0};
   try{
    need(typeof context.routeWebSocket==='function','PLAYWRIGHT_WEBSOCKET_GUARD_REQUIRED');
    await context.routeWebSocket('**/*',ws=>ws.close());
    await context.route('**/*',async route=>{
     const req=route.request(),decision=policy(req.method(),req.url(),paths,req.isNavigationRequest());
     if(decision==='CANDIDATE'){metrics.candidateResponses++;await route.fulfill({status:200,contentType:'text/html; charset=utf-8',body:raw,headers:{'Cache-Control':'no-store'}});return}
     if(decision==='BLOCK'){metrics.blockedRequests++;await route.abort('blockedbyclient');return}
     if(decision==='READ')metrics.readRequests++;
     if(decision==='AUTH')metrics.authRequests++;
     // Do not follow redirects; never allow an approved request to redirect to an unapproved endpoint.
     try{const response=await route.fetch({maxRedirects:0,timeout:30000});if(response.status()>=300&&response.status()<400){metrics.blockedRequests++;await route.abort();return}await route.fulfill({response})}
     catch{await route.abort()}
    });
    const page=await context.newPage();await page.goto(ORIGIN+'/',{waitUntil:'domcontentloaded'});
    console.log(role+' : ブラウザ内で既存メールアカウントに本人ログインしてください。保存・訂正・設定変更は行わないでください。');
    console.log('確認：ダッシュボード／実績入力／件数・履歴／協力店の金額非表示と権限。');
    await rl.question('確認が終わったら Enter（結果は自動で合格にしません）: ');
    // Only fixed structural flags; never output user names, email, amounts,
    // business counts, raw requests, credentials or page text.
    const structure=await page.evaluate(()=>{
      const el=id=>document.getElementById(id);
      const visible=node=>!!node&&node.getClientRects().length>0&&getComputedStyle(node).visibility!=='hidden';
      const app=el('appScreen'),form=el('recordManagement'),dashboard=el('dashboard');
      const partner=app?.dataset.partnerCountOnly==='true';
      const ids=partner?['pInlineRecordDate','pInlineStaff','pInlineWorkingTeam','pInlineWorkLocation','pInlineCountFields','pInlineSave','pInlineZero','pInlineClear']:
       ['recordDate','recordMember','recordCorrectionTeam','recordLocation','productInputList','saveRecordButton','noResultButton','clearRecordButton'];
      const cards=[...(dashboard?.querySelectorAll(':scope > .dashboard-app-grid > .dashboard-app-button')??[])];
      return {appVisible:visible(app),recordVisible:visible(form),dashboardVisible:visible(dashboard),partnerMode:partner,
       sharedMount:app?.dataset.sharedSalesMounted==='true',
       formControlsInOriginalFrame:ids.every(id=>!!form?.contains(el(id))),
       dashboardButtons:cards.length,visibleDashboardButtons:cards.filter(visible).length,
       originalFinanceNodesPresent:!!el('recordTotalRevenue')||!!el('monthlyRevenue'),
       originalFinanceNodesVisible:visible(el('recordTotalRevenue'))||visible(el('monthlyRevenue')),
       countApiConfirmed:el('databaseStatus')?.textContent==='件数API接続済み',
       ownerApiConfirmed:el('databaseStatus')?.textContent==='接続済み'};
    });
    const matchesRole=role==='PARTNER'?structure.partnerMode&&structure.sharedMount&&structure.countApiConfirmed&&!structure.originalFinanceNodesPresent:!structure.partnerMode&&structure.ownerApiConfirmed;
    console.log(JSON.stringify({role,candidateRawSha256:RAW,structure,roleRouteConfirmed:matchesRole,metrics,manualObservationRequired:true,realAccountQAPass:false}));
   }finally{await context.close()}
  }
 }finally{rl.close();await browser.close()}
 console.log('QA_SESSION_ENDED; NO_HOSTING_DEPLOY; NO_AUTOMATIC_PASS; REVIEW_REQUIRED');
}
try{
 selftest();
 if(process.argv[2]==='--selftest')process.exitCode=0;
 else if(process.argv[2]==='--interactive-readonly')await run();
 else throw Error('EXPLICIT_INTERACTIVE_MODE_REQUIRED');
}catch(e){console.error('QA_STOP; '+(/^[A-Z][A-Z0-9_]{2,100}$/.test(e?.message??'')?e.message:'UNVERIFIED_ERROR'));process.exitCode=1}
