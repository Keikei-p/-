// Offline headless UI QA. Actual form functions/CSS, fictional APIs, no accounts.
const {readFileSync}=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const {KEYS}=require('../functions-partner-workspace/service.cjs');
const html=readFileSync(path.join(__dirname,'../index.html'),'utf8');
const section=(a,b)=>{const i=html.indexOf(a),j=html.indexOf(b,i+a.length);assert(i>=0&&j>i,a);return html.slice(i,j);};
const publishedClient=readFileSync(path.join(__dirname,'../ranking/published-partner-tab-client.mjs'),'utf8');
const publishedRenderer=publishedClient.slice(publishedClient.indexOf('export function renderPublishedPartnerCountTab(')).replace('export function','function');
const source=section('let restoreSharedSalesSlots=null;','// Count-only counterpart')+
 section('function installSharedCountFilters(','function installOwnerCombinedCountCards(')+
 section('function renderPartnerCountAnalysisDrilldown(','function renderPartnerCountOnlyExtras(){')+
 section('function appendVerifiedCountRankRow(','function appendSharedRankingRows(')+
 section('function renderPartnerCountTeamCard(','// Partner\'s ')+
 section('function renderPartnerRankingOnlyPanel(){','\nlet partnerSameAppSelectedPanel=')+
 section('let partnerSameAppSelectedPanel=','function partnerInlineStatus(')+
 section('function partnerUsesVerifiedOwnerCatalog(','function renderPartnerPrivateProductCatalog(')+
 section('const PARTNER_NURO_CB_TIERS=','function partnerInlineRender(){')+
 section('function partnerSavedCountReadbackState(','function partnerCountSaveFailureMessage(')+
 section('function partnerIndividualCatalog(','// Hub Owner-only partner count correction.');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.platform==='win32'&&!process.env.PLAYWRIGHT_BROWSERS_PATH?{channel:'msedge'}:{})});
 try{for(const published of [false,true])for(const width of [375,390,1280]){
  const page=await browser.newPage({viewport:{width,height:900},serviceWorkers:'block'});let blocked=0;
  await page.route('**/*',r=>{blocked++;return r.abort();});
  await page.setContent(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''));
  await page.addScriptTag({content:`
   const pInline=id=>document.getElementById(id);
   const appScreen=pInline('appScreen');
   const NICO_PARTNER_TAB_UI_ENABLED=true,NICO_SAME_APP_JOINT_HTTP_ENABLED=${published};
   const NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED=${published};
   const partnerMainCodeActive=()=>false;
   const schema="nico-published-partner-count-tab-v1",TABS=new Set(["individual","product","team","detail"]);
   const label=x=>typeof x==="string"&&x.length>0,fail=()=>{throw Error("published fixture invalid");};
   window.__publishedCalls=[];
   const loadSharedDailyStandings=async where=>{
    if(!NICO_SAME_APP_JOINT_HTTP_ENABLED)return;
    const detail=where==="partnerDetail",tab=detail?"detail":partnerSameAppSelectedPanel;
    if(!partnerPublishedTabAllowed(tab))throw Error("unpublished fixture tab");
    const kind="month",date=partnerCanonicalJointPeriodDate(kind,pInline("pInlineDashboardMonth").value,pInline("pInlineDate").value);
    window.__publishedCalls.push({where,tab,kind,date});
    const root=pInline(detail?"partnerSharedDetailTree":"partnerSharedRankingContent");
    const status=pInline(detail?"partnerSharedDetailStatus":"partnerSharedRankingsStatus");
    const rows=detail?[{name:"公開班",count:121,reportStatus:"報告済",members:[{name:"架空担当",count:121,reportStatus:"報告済"}],products:[{name:"商材A",count:121}]}]:[{rank:1,name:"公開順位",count:121}];
    renderPublishedPartnerCountTab({document,root,status,payload:{schema,tab,rows},appendRankRow:appendVerifiedCountRankRow,companyName:"架空協力店"});
    if(!detail)applyPartnerRankingColumns();
   };
   const sharedDailyRankingViewNonce=new Map();
   ${publishedRenderer}
   let partnerPublishedTabIds=null,partnerInlineBusy=false;
   const partnerPublishedTabAllowed=name=>name==='record'||partnerPublishedTabIds?.has(name);
   const partnerOptionalPublicationProtectionActive=()=>true;
   const loadPartnerPublishedOptionalPanel=name=>{
    if(name!=='report')throw Error('unexpected optional tab');
    pInline('pPartnerReportText').value='架空報告：14件';
   };
   const legacyKeys=${JSON.stringify(KEYS)};
   const legacyCounts=Object.fromEntries(legacyKeys.map(k=>[k,k==='SB光・AIR'?35:k==='つばさ・HTB'?86:0]));
   const ownerProducts=[{id:'light',name:'SB光新規'},{id:'air',name:'SBAIR'},{id:'energy',name:'つばさ電気'},{id:'htb',name:'HTB'}];
   let partnerInlineData={role:'owner',date:'2026-11-24',companyName:'架空協力店',
    sharedCatalogMode:'owner-products-count-only-v1',sharedCatalogVerified:true,ownerProducts,
    categories:legacyKeys,enabledCategories:['SB光・AIR','つばさ・HTB'],privateProducts:[],
    teams:[{id:'team',name:'検証班',active:true}],staff:[{id:'staff',name:'架空担当',teamId:'team',active:true}],
    records:[{staffId:'staff',version:1,counts:legacyCounts,totalCount:121,
     ownerProductCounts:{light:0,air:0,energy:0,htb:0},ownerProductTotalCount:0,
     privateCounts:{},privateTotalCount:0,workLocation:'',teamIdSnapshot:'team'}]};
   let partnerInlineEditingStaffId='',partnerInlineWorkspaceCompany='';window.__calls=[];
   const partnerInlineIdentity=()=> 'fictional-partner',partnerInlinePayload=x=>x;
   const partnerMainValidId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]+$/.test(id);
   const partnerInlineRun=async fn=>{try{window.__result=await fn();}catch(e){window.__failure=e.message;}};
   const partnerMainCountSubmit=async data=>{window.__calls.push(JSON.parse(JSON.stringify(data)));
    partnerInlineData.records=[{...partnerInlineData.records[0],version:2,
     ownerProductCounts:data.ownerProductCounts,ownerProductTotalCount:14}];
    return {data:{saved:true,date:partnerInlineData.date,staffId:'staff',version:2}};};
   let partnerInlineSessionEpoch=0;const partnerMainDate=()=> "2026-11-02";
   const partnerMainAppendRow=(root,label,value)=>{const row=document.createElement('div');row.textContent=label+' '+value;root.append(row);};
   const projectPartnerDayDisplayCounts=snap=>snap;
   const buildPartnerUnifiedCountTeamView=snap=>({date:snap.date,companyName:snap.companyName,activeInputCategories:snap.enabledCategories,companyTotalCount:snap.records.reduce((n,r)=>n+r.totalCount,0),reportedCount:snap.records.length,historicalUnassigned:[],teamDetails:[{id:'team',name:'検証班',active:true,unverified:false,members:snap.records.map(r=>({id:r.staffId,name:'架空担当',reported:true,count:r.totalCount,counts:Object.fromEntries(snap.enabledCategories.map(k=>[k,r.counts[k]]))}))}]});
   const partnerMainCountRead=async payload=>({data:payload.date==="2026-11-01"?{...structuredClone(partnerInlineData),date:payload.date}:payload.date==="2026-11-02"?{...structuredClone(partnerInlineData),date:payload.date,records:[]}:structuredClone(partnerInlineData)});
   if(typeof initializePartnerCanonicalRecordControls==="function")initializePartnerCanonicalRecordControls();
  `+source+`
   document.querySelectorAll('body > *').forEach(n=>n.style.display='none');
   for(let node=appScreen;node&&node!==document.body;node=node.parentElement)node.style.display='block';
   const originalForm=pInline('recordManagement'),originalDashboard=pInline('dashboard');
   const originalGrid=originalDashboard.querySelector('.dashboard-app-grid');
   const physicalIds={recordDate:'pInlineRecordDate',recordMember:'pInlineStaff',recordCorrectionTeam:'pInlineWorkingTeam',
    recordLocation:'pInlineWorkLocation',productInputList:'pInlineCountFields',recordTotalCount:'pInlineEntryTotals',
    saveRecordButton:'pInlineSave',noResultButton:'pInlineZero',clearRecordButton:'pInlineClear',recordSaveStatus:'pInlineSaveStatus',
    dashboardMonth:'pInlineDashboardMonth',monthlyCount:'pInlineMonthCount',monthlyWorkDays:'pInlineMonthWorkDays',monthlyRecordsStatus:'pInlineMonthStatus'};
   const originalControls=Object.fromEntries(Object.keys(physicalIds).map(id=>[id,pInline(id)]));
   const originalFrame=pInline('dashboardDetailArea'),originalCards=[...originalGrid.querySelectorAll(":scope > .dashboard-app-button")];
   const originalRankLayouts=['individual','product'].map(n=>pInline(n+'RankingLayout').closest('.ranking-layout-toolbar'));
   let ownerRankLayoutClicks=0;
   originalRankLayouts.forEach(n=>n.addEventListener('click',()=>ownerRankLayoutClicks++));
   pInline('recordTotalRevenue').textContent='OWNER_FINANCE_SENTINEL_98765';
   pInline('monthlyRevenue').textContent='OWNER_FINANCE_SENTINEL_98765';
   const secret=document.createElement('span');secret.textContent='OWNER_FINANCE_SENTINEL_98765';pInline('productInputList').append(secret);
   const ownerState=[originalForm.innerHTML,originalDashboard.innerHTML];
   let ownerChangeCalls=0,partnerChangeCalls=0;
   pInline('recordDate').addEventListener('change',()=>ownerChangeCalls++);
   pInline('pInlineRecordDate').onchange=()=>partnerChangeCalls++;
   const canonicalOrder=[...originalGrid.querySelectorAll(":scope > .dashboard-app-button")].map(b=>b.id);
   const expectedPanels={salesAnalysisToggle:'analysis',individualRankingToggle:'individual',productRankingToggle:'product',teamRankingToggle:'team',revenueChartToggle:'chart',allTeamsOverviewToggle:'detail',productSummaryToggle:'products',reportBuilderToggle:'report',dailyGoalCalculatorToggle:'goal',dailySummaryToggle:'daily',recordHistoryToggle:'history'};
   let ownerDashboardClicks=0;
   originalGrid.querySelectorAll(":scope > .dashboard-app-button").forEach(b=>b.addEventListener('click',()=>ownerDashboardClicks++));
   let ownerClicks=0;
   pInline('saveRecordButton').addEventListener('click',()=>ownerClicks++);
   appScreen.dataset.partnerCountOnly='true';
   if(getComputedStyle(originalForm).display!=='none')throw Error('Owner form visible before scope mount');
   pInline('pInlineDate').value=partnerInlineData.date;
   installSharedCountFilters('partner',pInline('partnerSharedRankingsRefresh'));
   installSharedCountFilters('partnerDetail',pInline('partnerSharedDetailRefresh'),{allowDirect:false});
   legacyInternalPresentationEntered=true;
   if(mountPartnerCanonicalNavigation())throw Error('dirty internal document reused');
   legacyInternalPresentationEntered=false;
   if(!mountPartnerCanonicalNavigation())throw Error('count presentation did not mount');
   if(pInline('recordManagement')!==originalForm||pInline('dashboard')!==originalDashboard||
      pInline('partnerSameAppNavigation')!==originalGrid)throw Error('different presentation roots');
   if(pInline('recordTotalRevenue')||pInline('monthlyRevenue')||pInline('salesAnalysisToggle')||pInline('productInputList')||
      pInline('saveRecordButton')||pInline('salesAnalysisContent'))throw Error('Owner-only content connected');
   for(const [owner,partner] of Object.entries(physicalIds))
    if(pInline(partner)!==originalControls[owner])throw Error('duplicated control '+owner);
   if(pInline('dashboardDetailArea')!==originalFrame||!originalFrame.contains(pInline('partnerSameAppDashboardDetails')))
    throw Error('dashboard frame not shared');
   for(const [i,name] of ['individual','product'].entries()){
    if(document.querySelector('[data-partner-ranking-layout="'+name+'"]')!==originalRankLayouts[i])
     throw Error('ranking toolbar not physically shared '+name);
   }
   window.__ownerRankLayoutClicks=()=>ownerRankLayoutClicks;
   if(originalForm.textContent.includes('OWNER_FINANCE_SENTINEL')||originalDashboard.textContent.includes('OWNER_FINANCE_SENTINEL'))
    throw Error('stale finance in shared DOM');
   pInline('pInlineRecordDate').dispatchEvent(new Event('change',{bubbles:true}));
   if(ownerChangeCalls!==0||partnerChangeCalls!==1)throw Error('owner event route was reached');
   if(!pInline('pInlineCountFields').closest('#recordManagement'))throw Error('duplicate input layout');
   if(typeof initializePartnerCanonicalRecordControls==="function"){
    if(pInline('pInlineCountFields').tagName!=='DIV'||pInline('pInlineEntryTotals').tagName!=='DIV'||pInline('pInlineSaveStatus').tagName!=='DIV')throw Error('record template mismatch');
    if(pInline('pInlineWorkLocation').getAttribute('maxlength')!=='100'||pInline('pInlineWorkLocation').type!=='text')throw Error('record location template mismatch');
    if(pInline('pInlineSave').className!=='record-save-button'||pInline('pInlineZero').className!=='record-clear-button'||pInline('pInlineClear').className!=='record-clear-button')throw Error('record button template mismatch');
    if(pInline('partnerRecordControls').querySelector('input,select,button'))throw Error('separate partner input form remains');
   }
   const partnerCards=[...originalGrid.querySelectorAll(":scope > .dashboard-app-button")];
   if(JSON.stringify(partnerCards.map(b=>b.dataset.partnerPanel))!==JSON.stringify(canonicalOrder.map(id=>expectedPanels[id])))throw Error('canonical dashboard order mismatch');
   if(partnerCards.some((b,i)=>b!==originalCards[i]))throw Error('dashboard button copied instead of shared');
   if(partnerCards.some(b=>b.id||b.children.length!==3||b.querySelector('.dashboard-app-meta').textContent.includes('売上')))throw Error('unsafe dashboard card');
   window.__ownerDashboardClicks=()=>ownerDashboardClicks;
   window.__restoreAndVerify=()=>{
    pInline('partnerSameAppDashboardDetails').hidden=true;
    restoreSharedSalesPresentation();
    delete appScreen.dataset.partnerCountOnly;
    if(pInline('pInlineCountFields').closest('#recordManagement'))throw Error('partner inputs left mounted');
    if(originalForm.innerHTML!==ownerState[0]||originalDashboard.innerHTML!==ownerState[1])
     throw Error('Owner DOM changed after restoring');
    for(const [owner,node] of Object.entries(originalControls))if(pInline(owner)!==node)throw Error('Owner control identity changed '+owner);
    pInline('recordDate').dispatchEvent(new Event('change',{bubbles:true}));
    if(ownerChangeCalls!==1||partnerChangeCalls!==1)throw Error('Owner listener not restored');
    pInline('saveRecordButton').click();
    return ownerClicks;
   };
   pInline('pInlineStaff').replaceChildren(new Option('架空担当','staff'));pInline('pInlineStaff').value='staff';
   pInline('pInlineDate').value=partnerInlineData.date;partnerInlineRenderCounts();
   window.__publishRankDetail=()=>{partnerPublishedTabIds=new Set(['individual','product','team','detail']);for(const key of partnerPublishedTabIds)originalGrid.querySelector('[data-partner-panel="'+key+'"]').hidden=false;};
   window.__publishProducts=()=>{partnerPublishedTabIds=new Set(['products']);originalGrid.querySelector('[data-partner-panel="products"]').hidden=false;};
   window.__publishReport=()=>{
    partnerPublishedTabIds=new Set(['report']);
    originalGrid.querySelector('[data-partner-panel="report"]').hidden=false;
   };
  `});
  assert.match(await page.locator('#dashboard > .dashboard-title').innerText(),/月間ダッシュボード/);
  assert.equal(await page.locator('#pInlineDashboardMonth').inputValue(),'2026-11');
  assert.equal(await page.locator('#pInlineMonthCount').innerText(),'—');
  await page.locator('#pInlineMonthRefresh').click();
  await page.waitForFunction(()=>document.getElementById('pInlineMonthCount').textContent==='121件');
  assert.equal(await page.locator('#pInlineMonthWorkDays').innerText(),'1日');
  const products=page.locator('#dashboard button[data-partner-panel="products"]');
  assert.equal(await products.isVisible(),false);
  await page.evaluate(()=>window.__publishProducts());
  await products.click();
  assert.match(await page.locator('#pPartnerProductSummary').innerText(),/SB光・AIR 35件/);
  assert.match(await page.locator('#pPartnerProductSummary').innerText(),/つばさ・HTB 86件/);
  await page.locator('#partnerPeriodControls-products').getByRole('button',{name:'選択日',exact:true}).click();
  assert.match(await page.locator('#partnerPeriodControls-products').innerText(),/2026-11-24/);
  await page.locator('#partnerPeriodControls-products').getByRole('button',{name:'月間',exact:true}).click();
  await products.click();
  await page.evaluate(()=>window.__publishRankDetail());
  for(const tab of ['individual','product','team']){
   const button=page.locator('#dashboard button[data-partner-panel="'+tab+'"]');await button.click();
   assert.equal(await page.locator('#partnerGlobalDateToolbar').isVisible(),false);
   for(const suffix of ['partner','partnerDetail'])for(const key of ['Period','Scope'])
    assert.equal(await page.locator('#sharedCount'+key+suffix).count(),0);
   assert.equal(await page.locator('#partnerSharedRankingsRefresh').isVisible(),false);
   assert.equal(await page.locator('#partnerPeriodControls-rank').count(),0);
   if(tab!=='team'){
    const layout=page.locator('[data-partner-ranking-layout="'+tab+'"]');
    assert.equal(await layout.isVisible(),true);
    await layout.getByRole('button',{name:'2列',exact:true}).click();
    assert.equal(await page.evaluate(()=>window.__ownerRankLayoutClicks()),0);
    const selector=published?'#partnerSharedRankingContent .ranking-grid':'#partnerMonth-rank';
    assert.equal(await page.locator(selector).first().getAttribute('data-columns'),'2');
   }
   if(published){
    assert.match(await page.locator('#partnerSharedRankingContent').innerText(),/公開順位.*121件/s);
    assert.equal(await page.locator('#partnerMonth-rank').count(),0);
    const calls=await page.evaluate(()=>window.__publishedCalls);assert.deepEqual(calls.at(-1),{where:'partner',tab,kind:'month',date:'2026-11-01'});
    if(tab==='individual'){
     const recordDay=await page.locator('#pInlineRecordDate').inputValue();
     await page.locator('#pInlineDashboardMonth').fill('2026-10');
     await page.waitForFunction(()=>window.__publishedCalls.at(-1)?.date==='2026-10-01');
     assert.equal(await page.locator('#pInlineRecordDate').inputValue(),recordDay);
     await page.locator('#pInlineDashboardMonth').fill('2026-11');
     await page.waitForFunction(()=>window.__publishedCalls.at(-1)?.date==='2026-11-01');
    }
   }else assert.match(await page.locator('#partnerMonth-rank').innerText(),tab==='product'?/86件/:/121件/);
   assert.equal(await page.locator('#pInlineRanking').isVisible(),false);
   await button.click();
  }
  const detail=page.locator('#dashboard button[data-partner-panel="detail"]');
  await detail.click();
  assert.equal(await page.locator('#partnerGlobalDateToolbar').isVisible(),false);
  assert.equal(await page.locator('#partnerSharedDetailRefresh').isVisible(),false);
  assert.equal(await page.locator('#partnerPeriodControls-detail').count(),0);
  if(published){
   assert.equal(await page.locator('#pInlineTeamDetails').isVisible(),false);
   assert.equal(await page.locator('#partnerMonth-detail').count(),0);
   assert.equal(await page.locator('#partnerSharedDetailTree').isVisible(),true);
   assert.equal(await page.locator('#partnerPanelDetail > .p-inline-card').first().isVisible(),false);
   assert.match(await page.locator('#partnerSharedDetailTree').innerText(),/121件/);
   const calls=await page.evaluate(()=>window.__publishedCalls);assert.deepEqual(calls.at(-1),{where:'partnerDetail',tab:'detail',kind:'month',date:'2026-11-01'});
   await page.locator('#partnerSharedDetailTree .partner-count-team-card summary').click();
   assert.match(await page.locator('#partnerSharedDetailTree').innerText(),/架空担当/);
  }else{
   assert.equal(await page.locator('#partnerMonth-detail').isVisible(),true);
   assert.equal(await page.locator('#partnerSharedDetailTree').isVisible(),false);
   assert.match(await page.locator('#partnerMonth-detail').innerText(),/121件/);
   await page.locator('#partnerMonth-detail summary').click();
   assert.match(await page.locator('#partnerMonth-detail').innerText(),/架空担当/);
  }
  await detail.click();
  assert.equal(await page.locator('#pInlineCountFields input[data-owner-product-id]').count(),4);
  assert.equal(await page.locator('#pInlineCountFields .product-input-group--compact .product-plan-grid .product-plan-cell input[data-owner-product-id]').count(),4);
  const text=await page.locator('#pInlineCountFields').innerText();
  for(const label of ['SB光新規','SBAIR','つばさ電気','HTB','35件','86件'])assert(text.includes(label));
  for(const [id,n] of Object.entries({light:2,air:3,energy:4,htb:5}))
   await page.locator('input[data-owner-product-id="'+id+'"]').fill(String(n));
  const report=page.locator('#dashboard button[data-partner-panel="report"]');
  assert.equal(await report.isVisible(),false);
  await page.evaluate(()=>window.__publishReport());
  await report.click();
  assert.equal(await page.locator('#pPartnerReportText').inputValue(),'架空報告：14件');
  assert.equal(await page.evaluate(()=>window.__ownerDashboardClicks()),0);
  await report.click();
  assert.equal(await page.locator('#partnerSameAppDashboardDetails').isVisible(),false);
  assert.equal(await page.locator('input[data-owner-product-id="light"]').inputValue(),'2');
  const box=await page.locator('#pInlineCountFields').evaluate(n=>({width:n.getBoundingClientRect().width,scroll:n.scrollWidth}));
  assert(box.width<=width&&box.scroll<=box.width+1,JSON.stringify({width,box}));
  await page.locator('#pInlineSave').click();await page.waitForFunction(()=>window.__result||window.__failure);
  const result=await page.evaluate(()=>({result:window.__result,error:window.__failure,calls:window.__calls}));
  assert(!result.error,result.error);assert.match(result.result,/実績を修正できました/);
  assert.deepEqual(result.calls[0].ownerProductCounts,{light:2,air:3,energy:4,htb:5});
  assert(Object.values(result.calls[0].counts).every(n=>n===0));
  console.log(JSON.stringify({width,published,inputs:4,savedCount:14,retainedHistory:121,externalRequestsBlocked:blocked,sharedPhysicalControls:14,sharedPhysicalDashboardCards:11,sharedRankingToolbars:2,rankingSeparateDateFilters:0,monthAutoReload:published,ownerEventIsolation:true,staleFinanceAbsent:true,realAccounts:false}));
  if(width===375&&process.env.NICO_QA_SCREENSHOT)
   await page.locator('#recordManagement').screenshot({path:process.env.NICO_QA_SCREENSHOT});
  assert.equal(await page.evaluate(()=>window.__restoreAndVerify()),1);
  await page.close();
 }}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
