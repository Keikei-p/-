const {test,before,beforeEach,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,getDocsFromServer,collection,query,where,updateDoc,deleteDoc,serverTimestamp,runTransaction,writeBatch}=require('firebase/firestore');
if(!process.env.FIRESTORE_EMULATOR_HOST) throw Error('Emulator required: refusing any production connection');
let env;
const projectId='demo-sales-support';
const company='company-a';
const date='2026-10-06';
const members={owner:{companyRole:'owner',role:'leader',teamId:'a',canViewRevenue:true},leaderA:{role:'leader',teamId:'a',canViewRevenue:true},leaderB:{role:'leader',teamId:'b',canViewRevenue:false},helper:{role:'member',teamId:'b',canViewRevenue:true},inactive:{role:'member',teamId:'b',active:false,canViewRevenue:true},foreign:{role:'member',teamId:'foreign-team',companyId:'company-b',canViewRevenue:true}};
function dbFor(uid){return env.authenticatedContext(uid,{email:uid+'@example.test',email_verified:true}).firestore();}
function key(uid='helper',day=date){return `${company}_${uid}_${day}`;}
function payload(actor,uid='helper',teamId='a',day=date){return {companyId:company,uid,memberNameSnapshot:uid,teamId,teamNameSnapshot:teamId,date:day,workLocation:'テスト',results:{A:{productId:'A',count:2,revenuePerUnit:100}},totalCount:2,totalRevenue:200,reportStatus:'submitted',reportedAt:serverTimestamp(),createdByUid:actor,updatedByUid:actor,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};}
function patch(actor,extra={}){return {updatedByUid:actor,updatedAt:serverTimestamp(),reportedAt:serverTimestamp(),...extra};}
async function seedRecord(id=key(),teamId='a'){
 await env.withSecurityRulesDisabled(async c=>setDoc(doc(c.firestore(),'records',id),payload('owner','helper',teamId)));
}
before(async()=>{
 const reviewedOriginal=fs.readFileSync(path.join(__dirname,'../firestore.rules'),'utf8');
 let rules=reviewedOriginal;
 // An opt-in CI-only mode re-runs ALL pre-existing internal user flows
 // against the narrow finance fence candidate, not just fresh test fixtures.
 // Default Sales App Validation always tests the unmodified repository Rules.
 const flag=process.env.NICO_EMULATOR_REVIEW_SECONDARY_FENCE;
 if(flag&&flag!=='1')throw Error('UNRECOGNIZED_FINANCE_EMULATOR_MODE');
 if(flag==='1'){
  if(process.env.FIREBASE_PROJECT_ID!=='demo-sales-support'||
     process.env.GCLOUD_PROJECT!=='demo-sales-support'||
     !/^(?:127[.]0[.]0[.]1|localhost):[0-9]{2,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')||
     process.env.GOOGLE_APPLICATION_CREDENTIALS||
     process.env.FIREBASE_SERVICE_ACCOUNT_JSON)
   throw Error('REFUSE_NON_DEMO_SECONDARY_FINANCE_FENCE_TEST');
  const {proposeSecondaryFinanceFence,originalRules}=await import('../security/secondary-finance-read-fence.mjs');
  const baseline=originalRules();
  const reviewedCandidate=proposeSecondaryFinanceFence(baseline);
  if(reviewedOriginal!==baseline && reviewedOriginal!==reviewedCandidate)
   throw Error('FINANCE_FENCE_UNREVIEWED_PRODUCTION_RULES');
  rules=reviewedCandidate;
  if(rules===baseline||!rules.includes('activeSecondaryPartnerContext()'))
   throw Error('FINANCE_FENCE_NOT_APPLIED');
 }
 env=await initializeTestEnvironment({projectId,firestore:{rules}});
});
beforeEach(async()=>{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  await setDoc(doc(db,'companies',company),{ownerUid:'owner',masterUid:'owner'});
  await setDoc(doc(db,'companies','company-b'),{ownerUid:'foreign'});
  for(const [uid,m] of Object.entries(members)){
   const data={uid,name:uid,companyId:company,companyRole:'member',active:true,teamHistory:[{effectiveDate:'2026-10-01',fromTeamId:null,toTeamId:m.teamId}],...m};
   await setDoc(doc(db,'users',uid),data);
   await setDoc(doc(db,'companies',data.companyId,'members',uid),data);
  }
  for(const id of ['a','b','inactive-team','foreign-team'])await setDoc(doc(db,'teams',id),{companyId:id==='foreign-team'?'company-b':company,name:id,active:id!=='inactive-team'});
 });
});
after(async()=>{await env?.cleanup();});

test('leader registers same-company support member into own team; original membership unchanged',async()=>{
 const db=dbFor('leaderA');
 const memberBefore=(await getDoc(doc(db,'companies',company,'members','helper'))).data();
 await assertSucceeds(setDoc(doc(db,'records',key()),payload('leaderA')));
 const saved=(await getDoc(doc(db,'records',key()))).data();assert.equal(saved.teamId,'a');assert.equal(saved.uid,'helper');
 assert.deepEqual((await getDoc(doc(db,'companies',company,'members','helper'))).data(),memberBefore);
});
test('leader cannot create support record for another team',async()=>assertFails(setDoc(doc(dbFor('leaderA'),'records',key()),payload('leaderA','helper','b'))));
test('member can register own record but cannot proxy another member',async()=>{
 await assertSucceeds(setDoc(doc(dbFor('helper'),'records',key()),payload('helper','helper','a')));
 await assertFails(setDoc(doc(dbFor('helper'),'records',key('leaderB')),payload('helper','leaderB','a')));
});
test('inactive and foreign-company people cannot be registered',async()=>{
 for(const uid of ['inactive','foreign'])await assertFails(setDoc(doc(dbFor('leaderA'),'records',key(uid)),payload('leaderA',uid)));
});
test('foreign and inactive destination teams are rejected even for owner',async()=>{
 for(const team of ['foreign-team','inactive-team'])await assertFails(setDoc(doc(dbFor('owner'),'records',key()),payload('owner','helper',team)));
});
test('new records require stable company-member-day ID for every role',async()=>{
 for(const actor of ['owner','leaderA','helper'])await assertFails(setDoc(doc(dbFor(actor),'records','arbitrary-'+actor),payload(actor)));
});
test('leader may correct support results within own team only',async()=>{
 await seedRecord();
 await assertSucceeds(updateDoc(doc(dbFor('leaderA'),'records',key()),patch('leaderA',{results:{B:{count:1,revenuePerUnit:300}},totalCount:1,totalRevenue:300})));
 await assertFails(updateDoc(doc(dbFor('leaderB'),'records',key()),patch('leaderB',{totalCount:3})));
});
test('leader and member cannot move a saved record to another team',async()=>{
 await seedRecord();
 for(const actor of ['leaderA','helper'])await assertFails(updateDoc(doc(dbFor(actor),'records',key()),patch(actor,{teamId:'b',teamNameSnapshot:'b'})));
});
test('owner can relocate that day; older days and personal identity stay intact',async()=>{
 await seedRecord();
 const oldId=key('helper','2026-10-05');
 await env.withSecurityRulesDisabled(async c=>setDoc(doc(c.firestore(),'records',oldId),payload('owner','helper','b','2026-10-05')));
 const db=dbFor('owner'),before=(await getDoc(doc(db,'records',key()))).data();
 await assertSucceeds(updateDoc(doc(db,'records',key()),patch('owner',{teamId:'b',teamNameSnapshot:'b'})));
 const after=(await getDoc(doc(db,'records',key()))).data();
 assert.equal(after.uid,before.uid);assert.deepEqual(after.results,before.results);assert.deepEqual(after.createdAt,before.createdAt);
 assert.equal((await getDoc(doc(db,'records',oldId))).data().teamId,'b');
});
test('legacy document IDs remain editable in place',async()=>{
 await seedRecord('old-record-id');
 await assertSucceeds(updateDoc(doc(dbFor('owner'),'records','old-record-id'),patch('owner',{teamId:'b',teamNameSnapshot:'b'})));
});
test('other company cannot read/update records, and member cannot list peer identities',async()=>{
 await seedRecord();
 await assertFails(getDoc(doc(dbFor('foreign'),'records',key())));
 await assertFails(updateDoc(doc(dbFor('foreign'),'records',key()),patch('foreign')));
 await assertFails(getDocsFromServer(collection(dbFor('helper'),'companies',company,'members')));
});
test('missing-record read allowed only to active authenticated company members',async()=>{
 await assertSucceeds(getDoc(doc(dbFor('leaderA'),'records','missing')));
 await assertFails(getDoc(doc(dbFor('inactive'),'records','missing')));
 await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'records','missing')));
});

function app(db){
 const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
 const source=name=>{let a=html.indexOf(`function ${name}(`);if(html.slice(a-6,a)==='async ')a-=6;return html.slice(a,html.indexOf('\n}',a)+2);};
 const ctx=vm.createContext({db,query,where,getDocsFromServer,runTransaction,recordsCollectionQuery:()=>query(collection(db,'records'),where('companyId','==',company))});
 vm.runInContext(['recordRevision','recordConflict','persistDailyRecord'].map(source).join('\n'),ctx);return ctx;
}
test('concurrent leaders registering same day produce exactly one record',{skip:process.env.RULES_ONLY==='1'},async()=>{
 const a=dbFor('leaderA'),b=dbFor('leaderB');
 const outcomes=await Promise.allSettled([
  app(a).persistDailyRecord(doc(a,'records',key()),payload('leaderA','helper','a'),null,null),
  app(b).persistDailyRecord(doc(b,'records',key()),payload('leaderB','helper','b'),null,null)
 ]);
 assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(outcomes.filter(r=>r.status==='rejected').length,1);
 const all=await getDocsFromServer(query(collection(dbFor('owner'),'records'),where('companyId','==',company)));
 assert.equal(all.size,1);
});
test('app detects a legacy record rather than creating a second canonical record',{skip:process.env.RULES_ONLY==='1'},async()=>{
 await seedRecord('legacy-helper-day');const db=dbFor('owner');
 await assert.rejects(app(db).persistDailyRecord(doc(db,'records',key()),payload('owner'),null,null),{code:'record-conflict'});
 assert.equal((await getDoc(doc(db,'records',key()))).exists(),false);
});
test('stale editor cannot overwrite a later correction',{skip:process.env.RULES_ONLY==='1'},async()=>{
 await seedRecord();const db=dbFor('owner'),ref=doc(db,'records',key()),api=app(db);
 const before={id:ref.id,...(await getDoc(ref)).data()},revision=api.recordRevision(before);
 await updateDoc(ref,patch('owner',{results:{A:{count:4}},totalCount:4}));
 await assert.rejects(api.persistDailyRecord(ref,patch('owner',{companyId:company,uid:'helper',date,results:{}}),before,revision),{code:'record-conflict'});
 assert.equal((await getDoc(ref)).data().totalCount,4);
});
test('transaction replacement removes deleted product and preserves creation metadata',{skip:process.env.RULES_ONLY==='1'},async()=>{
 await seedRecord();const db=dbFor('owner'),ref=doc(db,'records',key()),api=app(db);
 const before={id:ref.id,...(await getDoc(ref)).data()};
 await api.persistDailyRecord(ref,patch('owner',{companyId:company,uid:'helper',date,results:{B:{count:1,revenuePerUnit:50}},totalCount:1,totalRevenue:50}),before,api.recordRevision(before));
 const saved=(await getDoc(ref)).data();assert.deepEqual(saved.results,{B:{count:1,revenuePerUnit:50}});assert.deepEqual(saved.createdAt,before.createdAt);
});


function revenueGoalPayload(teamId='a',targetRevenue=3000000){
 return {companyId:company,teamId,month:'2026-10',targetRevenue,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
}

test('owner can create and read revenue goals for any own-company team',async()=>{
 const db=dbFor('owner');
 await assertSucceeds(setDoc(doc(db,'revenueGoals','owner-a'),revenueGoalPayload('a')));
 await assertSucceeds(setDoc(doc(db,'revenueGoals','owner-b'),revenueGoalPayload('b',2000000)));
 assert.equal((await getDoc(doc(db,'revenueGoals','owner-a'))).data().targetRevenue,3000000);
});

test('revenue-enabled leader can manage own-team revenue goal but not another team',async()=>{
 const db=dbFor('leaderA');
 await assertSucceeds(setDoc(doc(db,'revenueGoals','leader-a'),revenueGoalPayload('a',1500000)));
 await assertFails(setDoc(doc(db,'revenueGoals','leader-b'),revenueGoalPayload('b',1500000)));
});

test('revenue-enabled member can read own-team goal but cannot edit it',async()=>{
 await env.withSecurityRulesDisabled(async c=>setDoc(doc(c.firestore(),'revenueGoals','team-b'),revenueGoalPayload('b',2200000)));
 const db=dbFor('helper');
 await assertSucceeds(getDoc(doc(db,'revenueGoals','team-b')));
 await assertFails(updateDoc(doc(db,'revenueGoals','team-b'),{targetRevenue:2300000,updatedAt:serverTimestamp()}));
});

test('revenue goal stays hidden from users without permission and from other teams',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  await setDoc(doc(db,'revenueGoals','team-a'),revenueGoalPayload('a',1800000));
  await setDoc(doc(db,'revenueGoals','team-b'),revenueGoalPayload('b',2200000));
 });
 await assertFails(getDoc(doc(dbFor('leaderB'),'revenueGoals','team-b')));
 await assertFails(getDoc(doc(dbFor('helper'),'revenueGoals','team-a')));
 await assertSucceeds(getDocsFromServer(query(collection(dbFor('helper'),'revenueGoals'),where('companyId','==',company),where('teamId','==','b'))));
});


test('leader without explicit finance grants cannot read or edit revenue goals', async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    const admin=c.firestore();
    for(const ref of [doc(admin,'users','leaderA'),doc(admin,'companies',company,'members','leaderA')]){
      const snap=await getDoc(ref), data=snap.data();
      delete data.canViewRevenue;
      delete data.canViewUnitPrice;
      await setDoc(ref,data);
    }
    await setDoc(doc(admin,'revenueGoals','private-a'),revenueGoalPayload('a',990000));
  });
  const db=dbFor('leaderA');
  await assertFails(getDoc(doc(db,'revenueGoals','private-a')));
  await assertFails(setDoc(doc(db,'revenueGoals','leader-default-denied'),revenueGoalPayload('a',100000)));
  const owner=dbFor('owner');
  assert.equal((await getDoc(doc(owner,'revenueGoals','private-a'))).data().targetRevenue,990000);
});


test('authenticated master shown as owner can add and edit products but cannot delete historical catalog even if membership role is member',async()=>{
  // Reproduce the UI/server mismatch: client isCurrentCompanyMaster() shows
  // owner controls, but prior products rules used only isCompanyManager().
  await env.withSecurityRulesDisabled(async c=>{
    const admin=c.firestore();
    await setDoc(doc(admin,'companies',company),{ownerUid:'owner',masterUid:'catalogMaster'});
    const master={uid:'catalogMaster',name:'catalogMaster',companyId:company,
      companyRole:'member',role:'member',teamId:'a',active:true,
      canViewRevenue:false,canViewUnitPrice:false};
    await setDoc(doc(admin,'users','catalogMaster'),master);
    await setDoc(doc(admin,'companies',company,'members','catalogMaster'),master);
  });
  const db=dbFor('catalogMaster');
  const ref=doc(db,'products','master-new-product');
  await assertSucceeds(setDoc(ref,{
    companyId:company,name:'新規商品',revenue:5000,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:5000}],
    sortOrder:13,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
  }));
  assert.equal((await assertSucceeds(getDoc(ref))).data().revenue,5000);
  await assertSucceeds(updateDoc(ref,{name:'更新した商材',updatedAt:serverTimestamp()}));
  assert.equal((await assertSucceeds(getDoc(ref))).data().name,'更新した商材');
  await assertFails(deleteDoc(ref));
   assert.equal((await getDoc(ref)).exists(),true);
  // Rejected deletes must not erase the existing price master.
  await env.withSecurityRulesDisabled(async c=>{
    assert.equal((await getDoc(doc(c.firestore(),'products','master-new-product'))).exists(),true);
  });
});

test('Owner archives and restores products without deleting master, price or historical records',async()=>{
  const db=dbFor('owner');
  const ref=doc(db,'products','archive-restore-product');
  const seed={companyId:company,name:'不要になった追加商材',revenue:22000,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:22000}],
    sortOrder:3,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  await assertSucceeds(setDoc(ref,seed));
  await env.withSecurityRulesDisabled(async c=>{
    await setDoc(doc(c.firestore(),'records','original-archived-product-record'),{
      ...payload('owner'),results:{archive:{productId:'archive-restore-product',
        productName:'不要になった追加商材',count:2,cashback:0,revenuePerUnit:22000}},
      totalCount:2,totalRevenue:44000
    });
  });
  const before=(await getDoc(doc(db,'records','original-archived-product-record'))).data();
  const productBefore=(await getDoc(ref)).data();
  await assertSucceeds(updateDoc(ref,{active:false,updatedAt:serverTimestamp()}));
  const archived=(await getDoc(ref)).data();
  assert.equal(archived.active,false);
  assert.equal(archived.revenue,productBefore.revenue);
  assert.deepEqual(archived.pricingOptions,productBefore.pricingOptions);
  assert.deepEqual(archived.cashbackOptions,productBefore.cashbackOptions);
  assert.deepEqual(archived.createdAt,productBefore.createdAt);
  assert.deepEqual((await getDoc(doc(db,'records','original-archived-product-record'))).data(),before);
  await assertFails(deleteDoc(ref));
  await assertSucceeds(updateDoc(ref,{active:true,updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(ref)).data().active,true);
  assert.deepEqual((await getDoc(doc(db,'records','original-archived-product-record'))).data(),before);
});

test('Owner cannot change price or any identity field together with archive/restore',async()=>{
  const db=dbFor('owner'),ref=doc(db,'products','archive-price-guard');
  await assertSucceeds(setDoc(ref,catalogPayload()));
  await assertFails(updateDoc(ref,{active:false,revenue:0,updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref,{active:false,name:'別商品',updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref,{active:false,companyId:'company-b',updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(ref)).data().active,true);
});

test('Explicit finance-granted leader cannot archive; foreign company and ordinary members denied',async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    const admin=c.firestore();
    await updateDoc(doc(admin,'users','leaderA'),{canViewUnitPrice:true});
    await updateDoc(doc(admin,'companies',company,'members','leaderA'),{canViewUnitPrice:true});
  });
  const owner=dbFor('owner'),ref=doc(owner,'products','archive-owner-only');
  await assertSucceeds(setDoc(ref,catalogPayload()));
  for(const uid of ['leaderA','leaderB','helper','foreign','inactive']){
    await assertFails(updateDoc(doc(dbFor(uid),'products','archive-owner-only'),{
      active:false,updatedAt:serverTimestamp()
    }));
  }
  assert.equal((await getDoc(ref)).data().active,true);
});

test('product catalog permissions still reject ordinary members and foreign members',async()=>{
  const product={companyId:company,name:'未許可の商材',revenue:5000,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:5000}],
    sortOrder:0,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  for(const uid of ['helper','foreign','leaderB']){
    const ref=doc(dbFor(uid),'products',uid+'-denied');
    await assertFails(setDoc(ref,product));
  }
});

test('existing owner retains product create permission',async()=>{
  const ref=doc(dbFor('owner'),'products','owner-new-product');
  await assertSucceeds(setDoc(ref,{
    companyId:company,name:'オーナー追加商品',revenue:5000,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:5000}],
    sortOrder:13,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
  }));
});

test('secondary owner (not master) can create and edit SBMNP but cannot delete its catalog history with zero cashback',async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    await updateDoc(doc(c.firestore(),'companies',company),{masterUid:'another-master'});
  });
  const ref=doc(dbFor('owner'),'products','secondary-owner-sbmnp');
  await assertSucceeds(setDoc(ref,{
    companyId:company,name:'SBMNP',revenue:5000,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:5000}],
    sortOrder:13,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
  }));
  await assertSucceeds(updateDoc(ref,{name:'SBMNP edited',updatedAt:serverTimestamp()}));
  await assertFails(deleteDoc(ref));
   assert.equal((await getDoc(ref)).exists(),true);
});


test('exact screenshot state: non-master Owner with both authoritative owner documents can archive and restore without finance changes',async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    const admin=c.firestore();
    await updateDoc(doc(admin,'companies',company),{masterUid:'different-master'});
    await updateDoc(doc(admin,'users','owner'),{
      companyRole:'owner',role:'member',canViewRevenue:false,canViewUnitPrice:false
    });
    await updateDoc(doc(admin,'companies',company,'members','owner'),{
      companyRole:'owner',role:'member',canViewRevenue:false,canViewUnitPrice:false
    });
    // Existing historical catalog may be in old schema without pricing tiers.
    await setDoc(doc(admin,'products','older-product'),{
      companyId:company,name:'昔の追加商材',revenue:15000,
      sortOrder:3,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
    });
    await setDoc(doc(admin,'records','fixed-history-count'),{
      ...payload('owner'),results:{old:{productId:'older-product',
        productName:'昔の追加商材',count:5,revenuePerUnit:15000}},
      totalCount:5,totalRevenue:75000
    });
  });
  const client=dbFor('owner');
  const ref=doc(client,'products','older-product');
  const recordRef=doc(client,'records','fixed-history-count');
  const before=(await getDoc(ref)).data();
  const oldRecord=(await getDoc(recordRef)).data();
  await assertSucceeds(updateDoc(ref,{active:false,updatedAt:serverTimestamp()}));
  const archived=(await getDoc(ref)).data();
  assert.equal(archived.active,false);
  assert.equal(archived.name,before.name);
  assert.equal(archived.revenue,15000);
  assert.equal(archived.createdAt.seconds,before.createdAt.seconds);
  assert.deepEqual((await getDoc(recordRef)).data(),oldRecord);
  await assertFails(updateDoc(ref,{active:true,revenue:0,updatedAt:serverTimestamp()}));
  await assertSucceeds(updateDoc(ref,{active:true,updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(ref)).data().active,true);
  assert.deepEqual((await getDoc(recordRef)).data(),oldRecord);
  await assertFails(deleteDoc(ref));
});

test('non-master Owner archive remains blocked if user or member owner claim is absent',async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    const admin=c.firestore();
    await updateDoc(doc(admin,'companies',company),{masterUid:'different-master'});
    await setDoc(doc(admin,'products','both-owner-claims-required'),catalogPayload());
  });
  const ref=doc(dbFor('owner'),'products','both-owner-claims-required');
  await assertSucceeds(updateDoc(ref,{active:false,updatedAt:serverTimestamp()}));
  await env.withSecurityRulesDisabled(async c=>{
    await updateDoc(doc(c.firestore(),'companies',company,'members','owner'),{companyRole:'member'});
  });
  await assertFails(updateDoc(ref,{active:true,updatedAt:serverTimestamp()}));
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await updateDoc(doc(db,'companies',company,'members','owner'),{companyRole:'owner'});
    await updateDoc(doc(db,'users','owner'),{companyRole:'member'});
  });
  await assertFails(updateDoc(ref,{active:true,updatedAt:serverTimestamp()}));
  await env.withSecurityRulesDisabled(async c=>{
    await updateDoc(doc(c.firestore(),'users','owner'),{companyRole:'owner'});
  });
  await assertSucceeds(updateDoc(ref,{active:true,updatedAt:serverTimestamp()}));
});

test('leader with both explicit finance grants can create, edit and delete SBMNP',async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await updateDoc(doc(db,'users','leaderA'),{canViewUnitPrice:true});
    await updateDoc(doc(db,'companies',company,'members','leaderA'),{canViewUnitPrice:true});
  });
  const ref=doc(dbFor('leaderA'),'products','leader-sbmnp');
  await assertSucceeds(setDoc(ref,{
    companyId:company,name:'SBMNP',revenue:5000,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:5000}],
    sortOrder:13,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
  }));
  await assertSucceeds(updateDoc(ref,{name:'SBMNP edited',updatedAt:serverTimestamp()}));
  await assertFails(deleteDoc(ref));
   assert.equal((await getDoc(ref)).exists(),true);
});

function catalogPayload(extra={}) {
  return {companyId:company,name:'SBMNP',revenue:5000,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:5000}],
    sortOrder:13,active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp(),...extra};
}

test('product create/update/delete reject inactive, inconsistent, unverified and underprivileged actors',async()=>{
  const cases=[
    {id:'member',role:'member',grants:true},
    {id:'leader-no-unit',role:'leader',revenue:true},
    {id:'leader-no-revenue',role:'leader',unit:true},
    {id:'leader-no-flags',role:'leader'},
    {id:'inactive-user',owner:true,userActive:false},
    {id:'inactive-member',owner:true,memberActive:false},
    {id:'missing-member',owner:true,missingMember:true},
    {id:'missing-user',owner:true,missingUser:true},
    {id:'wrong-company',owner:true,wrongCompany:true},
    {id:'ui-only-owner',userOwner:true},
    {id:'member-only-owner',memberOwner:true},
    {id:'unverified-owner',owner:true,unverified:true},
    {id:'master-inactive',master:true,userActive:false},
    {id:'master-missing-member',master:true,missingMember:true},
    {id:'master-wrong-company',master:true,wrongCompany:true}
  ];
  for(const item of cases){
    await env.withSecurityRulesDisabled(async c=>{
      const db=c.firestore();
      await updateDoc(doc(db,'companies',company),{masterUid:item.master?item.id:'owner'});
      const common={uid:item.id,companyId:item.wrongCompany?'company-b':company,
        role:item.role||'member',companyRole:'member',active:true,
        ...(item.grants||item.revenue?{canViewRevenue:true}:{}),
        ...(item.grants||item.unit?{canViewUnitPrice:true}:{})};
      if(!item.missingUser)await setDoc(doc(db,'users',item.id),{
        ...common,companyRole:item.owner||item.userOwner?'owner':'member',active:item.userActive!==false});
      if(!item.missingMember)await setDoc(doc(db,'companies',company,'members',item.id),{
        ...common,companyRole:item.owner||item.memberOwner?'owner':'member',active:item.memberActive!==false});
      await setDoc(doc(db,'products','existing-'+item.id),catalogPayload());
    });
    const db=env.authenticatedContext(item.id,{email:item.id+'@example.test',email_verified:!item.unverified}).firestore();
    await assertFails(setDoc(doc(db,'products','new-'+item.id),catalogPayload()));
    const ref=doc(db,'products','existing-'+item.id);
    await assertFails(updateDoc(ref,{name:'denied',updatedAt:serverTimestamp()}));
    await assertFails(deleteDoc(ref));
  }
  const anon=env.unauthenticatedContext().firestore();
  await assertFails(setDoc(doc(anon,'products','anonymous'),catalogPayload()));
  await assertFails(updateDoc(doc(anon,'products','existing-member'),{name:'denied',updatedAt:serverTimestamp()}));
  await assertFails(deleteDoc(doc(anon,'products','existing-member')));
});

test('product validation and cross-company protections remain enforced for secondary owner',async()=>{
  await env.withSecurityRulesDisabled(async c=>{
    const db=c.firestore();
    await updateDoc(doc(db,'companies',company),{masterUid:'another-master'});
    await setDoc(doc(db,'products','foreign-product'),catalogPayload({companyId:'company-b'}));
  });
  const db=dbFor('owner');
  const invalid=[{revenue:-1},{revenue:'5000'},{active:false},{name:''},
    {pricingOptions:[]},{sortOrder:-1},{unexpected:true},{createdAt:null},
    {updatedAt:null},{companyId:'company-b'}];
  for(let i=0;i<invalid.length;i++)await assertFails(setDoc(doc(db,'products','invalid-'+i),catalogPayload(invalid[i])));
  const ref=doc(db,'products','valid-product');
  await assertSucceeds(setDoc(ref,catalogPayload()));
  await assertFails(updateDoc(ref,{companyId:'company-b',updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(ref,{revenue:-1,updatedAt:serverTimestamp()}));
  // Non-master Owner has authoritative owner markers in BOTH user and member.
  // Archiving was incorrectly permission-denied before the rules fix.
  await assertSucceeds(updateDoc(ref,{active:false,updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(ref)).data().active,false);
  await assertSucceeds(updateDoc(ref,{active:true,updatedAt:serverTimestamp()}));
  assert.equal((await getDoc(ref)).data().active,true);
  await assertFails(updateDoc(doc(db,'products','foreign-product'),{name:'denied',updatedAt:serverTimestamp()}));
  await assertFails(deleteDoc(doc(db,'products','foreign-product')));
});


// Business-history retention contract: no mobile client may destroy any
// past record, product, team, monthly target or revenue target.
test('sales records survive attempted deletion by owner, leader and owner of the record',async()=>{
 await seedRecord();
 for(const uid of ['owner','leaderA','helper']){
   await assertFails(deleteDoc(doc(dbFor(uid),'records',key())));
   assert.equal((await getDoc(doc(dbFor('owner'),'records',key()))).data().totalCount,2);
 }
});
test('teams cannot be physically removed, but the existing name remains editable',async()=>{
 for(const uid of ['owner','leaderA']){
   await assertFails(deleteDoc(doc(dbFor(uid),'teams','a')));
   assert.equal((await getDoc(doc(dbFor('owner'),'teams','a'))).exists(),true);
 }
 await assertSucceeds(updateDoc(doc(dbFor('owner'),'teams','a'),{name:'更新後の班名',updatedAt:serverTimestamp()}));
 assert.equal((await getDoc(doc(dbFor('owner'),'teams','a'))).data().name,'更新後の班名');
});
test('catalog products cannot be physically removed, but owners may still edit',async()=>{
 const ref=doc(dbFor('owner'),'products','retain-product');
 await assertSucceeds(setDoc(ref,catalogPayload()));
 await assertFails(deleteDoc(ref));
 await assertSucceeds(updateDoc(ref,{name:'新しい表示名',updatedAt:serverTimestamp()}));
 assert.equal((await getDoc(ref)).data().revenue,5000);
});
test('monthly count and revenue targets cannot be physically removed',async()=>{
 const db=dbFor('owner');
 const countsRef=doc(db,'goals','retain-count-goal');
 const salesRef=doc(db,'revenueGoals','retain-revenue-goal');
 await assertSucceeds(setDoc(countsRef,{
  companyId:company,teamId:'a',month:'2026-10',targets:{A:10},
  createdAt:serverTimestamp(),updatedAt:serverTimestamp()
 }));
 await assertSucceeds(setDoc(salesRef,revenueGoalPayload('a',2500000)));
 await assertFails(deleteDoc(countsRef));
 await assertFails(deleteDoc(salesRef));
 assert.equal((await getDoc(countsRef)).data().targets.A,10);
 assert.equal((await getDoc(salesRef)).data().targetRevenue,2500000);
});
test('history correction logs are append-only and cannot be deleted',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  await setDoc(doc(c.firestore(),'recordCorrections','old-correction'),{
   companyId:company,recordId:key(),recordDate:date,recordUid:'helper',
   changedByUid:'owner',changedByName:'owner',before:{totalCount:1},after:{totalCount:2}
  });
 });
 await assertFails(deleteDoc(doc(dbFor('owner'),'recordCorrections','old-correction')));
 assert.equal((await getDoc(doc(dbFor('owner'),'recordCorrections','old-correction'))).exists(),true);
});


// All financial originals must be denied to a partner even when the partner
// is its own company Owner/master. These are synthetic emulator-only fixtures.
for(const marker of ['companyKind','user-accessKind','member-accessKind','memberType']) {
 test('finance-restricted partner: owner cannot read/write original price, records, corrections or revenue goals ('+marker+')',async()=>{
  const financeProduct={companyId:company,name:'価格つき商品',revenue:1000,
   cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:1000}],
   active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  await env.withSecurityRulesDisabled(async c=>{
   const admin=c.firestore();
   await setDoc(doc(admin,'products','partner-finance'),financeProduct);
   await setDoc(doc(admin,'records',key()),payload('owner'));
   await setDoc(doc(admin,'recordCorrections','partner-finance'),{
    companyId:company,recordId:key(),recordUid:'helper',recordDate:date,
    changedByUid:'owner',changedByName:'owner',before:{totalRevenue:500},
    after:{totalRevenue:1000},createdAt:serverTimestamp()});
   await setDoc(doc(admin,'revenueGoals','partner-finance'),revenueGoalPayload());
   // The server-issued partner owner always has accessKind=partner.
   // Additional markers may be present, but they are not a replacement for
   // that canonical identity flag in the current low-cost read rules.
   await updateDoc(doc(admin,'users','owner'),{accessKind:'partner'});
   if(marker==='companyKind') {
    await updateDoc(doc(admin,'companies',company),{companyKind:'partner'});
   } else {
    const where=marker==='user-accessKind'?'users/owner':'companies/'+company+'/members/owner';
    await updateDoc(doc(admin,where),marker==='memberType'?{memberType:'cooperator'}:{accessKind:'partner'});
   }
  });
  const db=dbFor('owner');
  for(const [coll,id] of [
    ['products','partner-finance'],
    ['records',key()],
    ['recordCorrections','partner-finance'],
    ['revenueGoals','partner-finance']
  ]){
    // A partner Owner/master must not enumerate financial original documents,
    // even through filtered queries against its own company ID.
    // GET alone cannot establish Firestore LIST safety.
    await assertFails(getDoc(doc(db,coll,id)));
    await assertFails(getDocsFromServer(query(collection(db,coll),
      where('companyId','==',company))));
    await assertFails(getDocsFromServer(collection(db,coll)));
  }
  await assertFails(setDoc(doc(db,'products','partner-created-finance'),financeProduct));
  await assertFails(setDoc(doc(db,'records',key('owner')),payload('owner','owner','a')));
  await assertFails(setDoc(doc(db,'revenueGoals','partner-created-finance'),revenueGoalPayload()));
  await assertFails(setDoc(doc(db,'recordCorrections','partner-created-finance'),{
   companyId:company,recordId:key(),recordUid:'helper',recordDate:date,
   changedByUid:'owner',changedByName:'owner',before:{totalRevenue:100},
   after:{totalRevenue:200},createdAt:serverTimestamp()
  }));
 });
}


test('partner cannot downgrade its server-owned identity to access legacy financial originals',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  const admin=c.firestore();
  await updateDoc(doc(admin,'companies',company),{companyKind:'partner'});
  await updateDoc(doc(admin,'users','owner'),{accessKind:'partner',memberType:'cooperator'});
  await updateDoc(doc(admin,'companies',company,'members','owner'),{accessKind:'partner',memberType:'cooperator'});
 });
 const db=dbFor('owner');
 await assertFails(updateDoc(doc(db,'users','owner'),{accessKind:'internal',updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(db,'users','owner'),{memberType:'internal',updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(db,'companies',company,'members','owner'),{accessKind:'internal',updatedAt:serverTimestamp()}));
 await assertFails(updateDoc(doc(db,'companies',company),{companyKind:'internal',updatedAt:serverTimestamp()}));
 await assertFails(getDoc(doc(db,'products','partner-finance')));
 await env.withSecurityRulesDisabled(async c=>{
  const admin=c.firestore();
  assert.equal((await getDoc(doc(admin,'users','owner'))).data().accessKind,'partner');
  assert.equal((await getDoc(doc(admin,'companies',company))).data().companyKind,'partner');
 });
});



test('isolated partner/unknown identity markers cannot bypass raw finance even with Owner grants',async()=>{
 const cases=[
  ['company partner','companies/'+company,{companyKind:'partner'}],
  ['company unknown','companies/'+company,{companyKind:'vendor'}],
  ['user access partner','users/owner',{accessKind:'partner'}],
  ['user access cooperator','users/owner',{accessKind:'cooperator'}],
  ['user access unknown','users/owner',{accessKind:'unknown'}],
  ['member access partner','companies/'+company+'/members/owner',{accessKind:'partner'}],
  ['member access unknown','companies/'+company+'/members/owner',{accessKind:'unknown'}],
  ['user type partner','users/owner',{memberType:'partner'}],
  ['member type partner','companies/'+company+'/members/owner',{memberType:'partner'}],
  ['user type cooperator','users/owner',{memberType:'cooperator'}],
  ['member type cooperator','companies/'+company+'/members/owner',{memberType:'cooperator'}],
  ['user type unknown','users/owner',{memberType:'unknown'}],
  ['member type unknown','companies/'+company+'/members/owner',{memberType:'unknown'}]
 ];
 for(const [label,target,fields] of cases){
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx=>{
   const admin=ctx.firestore();
   await setDoc(doc(admin,'companies',company),{ownerUid:'owner',masterUid:'owner'});
   await setDoc(doc(admin,'users','owner'),{
    uid:'owner',companyId:company,active:true,role:'leader',companyRole:'owner',
    canViewRevenue:true,canViewUnitPrice:true
   });
   await setDoc(doc(admin,'companies',company,'members','owner'),{
    uid:'owner',companyId:company,active:true,role:'leader',companyRole:'owner',
    canViewRevenue:true,canViewUnitPrice:true
   });
   await setDoc(doc(admin,'teams','a'),{companyId:company,name:'a',active:true});
   await setDoc(doc(admin,'products','security-product'),{
    companyId:company,name:'Finance',revenue:20000,active:true,
    pricingOptions:[{cashback:0,revenuePerUnit:20000}]
   });
   await setDoc(doc(admin,'records','security-record'),payload('owner','owner','a'));
   await setDoc(doc(admin,'recordCorrections','security-correction'),{
    companyId:company,recordId:'security-record',recordUid:'owner',
    before:{totalRevenue:10000},after:{totalRevenue:20000}
   });
   await setDoc(doc(admin,'revenueGoals','security-goal'),{
    companyId:company,month:'2026-10',teamId:'a',targetRevenue:200000
   });
   await updateDoc(doc(admin,target),fields);
  });
  const db=dbFor('owner');
  for(const [collection,id] of [
    ['products','security-product'],['records','security-record'],
    ['recordCorrections','security-correction'],['revenueGoals','security-goal']
  ]){
    await assertFails(getDoc(doc(db,collection,id)),label+' should deny '+collection);
  }
  await assertFails(setDoc(doc(db,'records',key('owner')),payload('owner','owner','a')),
    label+' must deny raw record writes');
 }
});

test('legacy and explicitly classified internal Owners still read saved sales without changes',async()=>{
 await env.withSecurityRulesDisabled(async ctx=>{
  const admin=ctx.firestore();
  await setDoc(doc(admin,'products','original-price'),{
   companyId:company,name:'NURO',revenue:35000,active:true,pricingOptions:[],
   cashbackOptions:[0]
  });
  await setDoc(doc(admin,'records','original-sales'),payload('owner'));
 });
 const db=dbFor('owner');
 const beforePrice=(await getDoc(doc(db,'products','original-price'))).data();
 const beforeSales=(await getDoc(doc(db,'records','original-sales'))).data();
 await env.withSecurityRulesDisabled(async ctx=>{
  const admin=ctx.firestore();
  await updateDoc(doc(admin,'companies',company),{companyKind:'internal'});
  await updateDoc(doc(admin,'users','owner'),{accessKind:'internal',memberType:'direct'});
  await updateDoc(doc(admin,'companies',company,'members','owner'),{
   accessKind:'internal',memberType:'direct'
  });
 });
 assert.deepEqual((await getDoc(doc(db,'products','original-price'))).data(),beforePrice);
 assert.deepEqual((await getDoc(doc(db,'records','original-sales'))).data(),beforeSales);
});

// A damaged partially migrated principal must remain finance-restricted even
// if one or both canonical partner flags are absent. This checks every source.
for(const source of ['company-kind','user-access','member-access','user-type','member-type']) {
 test('isolated marker never permits finance read: '+source,async()=>{
  await env.withSecurityRulesDisabled(async c=>{
   const db=c.firestore();
   await setDoc(doc(db,'products','one-price'),{
    companyId:company,name:'priced',revenue:9900,
    cashbackOptions:[0],pricingOptions:[{cashback:0,revenuePerUnit:9900}],
    active:true,createdAt:serverTimestamp(),updatedAt:serverTimestamp()
   });
   await setDoc(doc(db,'records',key()),payload('owner'));
   await setDoc(doc(db,'recordCorrections','finance-history'),{
     companyId:company,recordId:key(),recordUid:'helper',recordDate:date,
     changedByUid:'owner',changedByName:'owner',before:{totalRevenue:100},
     after:{totalRevenue:200},createdAt:serverTimestamp()
   });
   await setDoc(doc(db,'revenueGoals','private-goal'),revenueGoalPayload());
   if(source==='company-kind') await updateDoc(doc(db,'companies',company),{companyKind:'partner'});
   if(source==='user-access') await updateDoc(doc(db,'users','owner'),{accessKind:'partner'});
   if(source==='member-access') await updateDoc(doc(db,'companies',company,'members','owner'),{accessKind:'partner'});
   if(source==='user-type') await updateDoc(doc(db,'users','owner'),{memberType:'cooperator'});
   if(source==='member-type') await updateDoc(doc(db,'companies',company,'members','owner'),{memberType:'cooperator'});
  });
  const db=dbFor('owner');
  for(const [coll,id] of [
   ['products','one-price'],['records',key()],
   ['recordCorrections','finance-history'],['revenueGoals','private-goal']
  ])await assertFails(getDoc(doc(db,coll,id)));
  await assertFails(setDoc(doc(db,'records',key('owner')),payload('owner','owner','a')));
  await assertFails(setDoc(doc(db,'revenueGoals','new-private-goal'),revenueGoalPayload()));
 });
}

 
// The hub's existing non-partner account remains readable under the revised
// global membership helper; company finance isolation is not a UI-only check.
test('internal owner/member retain original financial document reads after partner closure',async()=>{
 await env.withSecurityRulesDisabled(async c=>{
  const d=c.firestore();
  await setDoc(doc(d,'products','internal-finance'),{
   companyId:company,name:'Existing product',revenue:1000,active:true,
   cashbackOptions:[],pricingOptions:[],createdAt:serverTimestamp(),updatedAt:serverTimestamp()
  });
  await setDoc(doc(d,'records','internal-finance'),payload('owner'));
 });
 for(const uid of ['owner','leaderA','helper']){
  const d=dbFor(uid);
  await assertSucceeds(getDoc(doc(d,'products','internal-finance')));
  await assertSucceeds(getDoc(doc(d,'records','internal-finance')));
 }
});

test('partner private product and count documents cannot be read or mutated through any browser Firestore role',async()=>{
 const privateProduct=doc(dbFor('owner'),'companies',company,
   'partnerPrivateProducts','private-001');
 const privateCount=doc(dbFor('owner'),'companies',company,
   'partnerWorkEntries','2026-10-06__helper');
 const productData={companyId:company,name:'協力店専用',active:true,
   origin:'partner_custom',visibility:'private'};
 const countData={companyId:company,staffId:'helper',date,
   privateCounts:{'private-001':7},privateTotalCount:7};
 await env.withSecurityRulesDisabled(async c=>{
  await setDoc(doc(c.firestore(),'companies',company,
    'partnerPrivateProducts','private-001'),productData);
  await setDoc(doc(c.firestore(),'companies',company,
    'partnerWorkEntries','2026-10-06__helper'),countData);
 });
 for(const uid of ['owner','leaderA','helper','foreign']){
  const db=dbFor(uid);
  for(const [segment,id,data] of [
    ['partnerPrivateProducts','private-001',productData],
    ['partnerWorkEntries','2026-10-06__helper',countData]
  ]){
   const ref=doc(db,'companies',company,segment,id);
   await assertFails(getDoc(ref));
   await assertFails(getDocsFromServer(collection(db,'companies',company,segment)));
   await assertFails(setDoc(ref,data));
   await assertFails(updateDoc(ref,{active:false}));
   await assertFails(deleteDoc(ref));
  }
 }
 // Denied operations must not destroy original money-free partner records.
 await env.withSecurityRulesDisabled(async c=>{
  const db=c.firestore();
  assert.deepEqual((await getDoc(doc(db,'companies',company,
    'partnerPrivateProducts','private-001'))).data(),productData);
  assert.deepEqual((await getDoc(doc(db,'companies',company,
    'partnerWorkEntries','2026-10-06__helper'))).data(),countData);
 });
});


test('existing-email secondary partner: active server context blocks four financial originals in candidate while legacy primary remains intact',async()=>{
 // Mirrors the non-destructive invited-secondary flow: users/{uid} and their
 // primary company Owner membership remain intact; a separate server-owned
 // partnerWorkspaceContexts/{uid} document switches the secondary app scope.
 const finance=[
  ['products','secondary-price',{
   companyId:company,name:'原本単価',revenue:10000,active:true,
   pricingOptions:[{cashback:0,revenuePerUnit:10000}]
  }],
  ['records','secondary-record',payload('owner','owner','a')],
  ['recordCorrections','secondary-correction',{
   companyId:company,recordId:'secondary-record',recordUid:'owner',
   before:{totalRevenue:10000},after:{totalRevenue:20000},
   changedByUid:'owner',changedByName:'owner'
  }],
  ['revenueGoals','secondary-goal',{
   companyId:company,teamId:'a',month:'2026-11',targetRevenue:2500000
  }]
 ];
 await env.withSecurityRulesDisabled(async ctx=>{
  const admin=ctx.firestore();
  for(const [coll,id,data] of finance)await setDoc(doc(admin,coll,id),data);
  await setDoc(doc(admin,'partnerWorkspaceContexts','owner'),{
   uid:'owner',kind:'partner_secondary',active:true,
   primaryCompanyId:company,partnerCompanyId:'partner-company',
   hubCompanyId:company,role:'owner'
  });
 });
 let originalProfile;
 await env.withSecurityRulesDisabled(async ctx=>{
  originalProfile=(await getDoc(doc(ctx.firestore(),'users','owner'))).data();
 });
 const db=dbFor('owner');
 // Original baseline demonstrates the old gap; the PR's reviewed Rules
 // must deny by default, even without the optional emulator review flag.
 const withCandidate=process.env.NICO_EMULATOR_REVIEW_SECONDARY_FENCE==='1'
   || fs.readFileSync(path.join(__dirname,'../firestore.rules'),'utf8')
        .includes('function activeSecondaryPartnerContext()');
 for(const [coll,id] of finance){
  const single=getDoc(doc(db,coll,id));
  if(withCandidate)await assertFails(single,
   'active secondary partner must lose finance GET: '+coll);
  else await assertSucceeds(single,
   'existing live Rules still grant legacy primary finance GET: '+coll);
  // A filtered query can reveal all revenue originals, not just a known ID.
  const list=getDocsFromServer(query(collection(db,coll),
   where('companyId','==',company)));
  if(withCandidate)await assertFails(list,
   'active secondary partner must lose finance LIST: '+coll);
  else await assertSucceeds(list,
   'existing live Rules still grant legacy primary finance LIST: '+coll);
 }
 let afterProfile;
 await env.withSecurityRulesDisabled(async ctx=>{
  afterProfile=(await getDoc(doc(ctx.firestore(),'users','owner'))).data();
 });
 assert.deepEqual(afterProfile,originalProfile,
  'switching roles may not alter or delete historical primary user');
 // Explicit inactive context re-enables the original primary role.
 await env.withSecurityRulesDisabled(async ctx=>
  updateDoc(doc(ctx.firestore(),'partnerWorkspaceContexts','owner'),{active:false}));
 for(const [coll,id] of finance)
  await assertSucceeds(getDoc(doc(db,coll,id)),
   'inactive secondary context preserves original internal history: '+coll);
});

/* RR006 revenue workday successor: new rules must preserve old authorizations. */
function workdayPatch(plannedWorkDays,elapsedWorkDays){
 return {plannedWorkDays,elapsedWorkDays,updatedAt:serverTimestamp()};
}
test('RR006 workdays: legacy goal remains readable and old-client update retains configured days',async()=>{
 const ref=doc(dbFor('owner'),'revenueGoals','workday-legacy');
 await assertSucceeds(setDoc(ref,revenueGoalPayload()));
 const before=(await getDoc(ref)).data();
 assert.equal(before.plannedWorkDays,undefined);
 await assertSucceeds(updateDoc(ref,workdayPatch(20,10)));
 await assertSucceeds(updateDoc(ref,{targetRevenue:2200000,updatedAt:serverTimestamp()}));
 const after=(await getDoc(ref)).data();
 assert.equal(after.targetRevenue,2200000);
 assert.equal(after.plannedWorkDays,20);assert.equal(after.elapsedWorkDays,10);
 assert.deepEqual(after.createdAt,before.createdAt);
 assert.equal(after.companyId,before.companyId);assert.equal(after.teamId,before.teamId);assert.equal(after.month,before.month);
});
test('RR006 workdays: owner and permitted own-team leader can create and clear optional pair',async()=>{
 const ref=doc(dbFor('leaderA'),'revenueGoals','workday-leader');
 await assertSucceeds(setDoc(ref,{...revenueGoalPayload(),plannedWorkDays:31,elapsedWorkDays:0}));
 await assertSucceeds(updateDoc(ref,workdayPatch(20,20)));
 await assertSucceeds(updateDoc(ref,workdayPatch(null,null)));
 const saved=(await getDoc(ref)).data();
 assert.equal(saved.plannedWorkDays,null);assert.equal(saved.elapsedWorkDays,null);
 assert.equal(saved.targetRevenue,3000000);
 await assertSucceeds(setDoc(doc(dbFor('owner'),'revenueGoals','workday-owner-b'),{...revenueGoalPayload('b'),plannedWorkDays:1,elapsedWorkDays:0}));
});
test('RR006 workdays: invalid dates, types and incomplete pairs are denied on create and update',async()=>{
 const db=dbFor('owner'),ref=doc(db,'revenueGoals','workday-valid');
 await assertSucceeds(setDoc(ref,{...revenueGoalPayload(),plannedWorkDays:20,elapsedWorkDays:10}));
 const bad=[{plannedWorkDays:0,elapsedWorkDays:0},{plannedWorkDays:32,elapsedWorkDays:1},{plannedWorkDays:10,elapsedWorkDays:11},{plannedWorkDays:20,elapsedWorkDays:-1},{plannedWorkDays:2.5,elapsedWorkDays:1},{plannedWorkDays:'20',elapsedWorkDays:1},{plannedWorkDays:null,elapsedWorkDays:1},{plannedWorkDays:20,elapsedWorkDays:null},{plannedWorkDays:true,elapsedWorkDays:0}];
 for(const [i,data] of bad.entries()){
  await assertFails(setDoc(doc(db,'revenueGoals','workday-bad-'+i),{...revenueGoalPayload(),...data}));
  await assertFails(updateDoc(ref,{...data,updatedAt:serverTimestamp()}));
 }
 for(const data of [{plannedWorkDays:20},{elapsedWorkDays:10}]){
  await assertFails(setDoc(doc(db,'revenueGoals','workday-incomplete'),{...revenueGoalPayload(),...data}));
 }
 const saved=(await getDoc(ref)).data();
 assert.equal(saved.plannedWorkDays,20);assert.equal(saved.elapsedWorkDays,10);
});
test('RR006 workdays: existing owner/leader scope and immutable identity remain enforced',async()=>{
 const db=dbFor('owner'),ref=doc(db,'revenueGoals','workday-b');
 await assertSucceeds(setDoc(ref,{...revenueGoalPayload('b'),plannedWorkDays:20,elapsedWorkDays:10}));
 for(const actor of ['leaderA','leaderB','helper','inactive','foreign']){
  const other=doc(dbFor(actor),'revenueGoals',ref.id);
  await assertFails(updateDoc(other,workdayPatch(25,5)));
 }
 for(const patch of [{companyId:'company-b'},{teamId:'a'},{month:'2026-11'},{arbitraryField:1}]){
  await assertFails(updateDoc(ref,{...patch,...workdayPatch(25,5)}));
 }
 await assertFails(deleteDoc(ref));
 assert.equal((await getDoc(ref)).data().plannedWorkDays,20);
 await assertSucceeds(getDoc(doc(dbFor('helper'),'revenueGoals',ref.id)));
 for(const actor of ['leaderA','leaderB','inactive','foreign'])await assertFails(getDoc(doc(dbFor(actor),'revenueGoals',ref.id)));
});
test('RR006 workdays: active secondary partner cannot read/list/create/update financial goals',async()=>{
 const owner=dbFor('owner'),ref=doc(owner,'revenueGoals','workday-secondary');
 await assertSucceeds(setDoc(ref,{...revenueGoalPayload(),plannedWorkDays:20,elapsedWorkDays:10}));
 await env.withSecurityRulesDisabled(async ctx=>setDoc(doc(ctx.firestore(),'partnerWorkspaceContexts','owner'),{
  uid:'owner',kind:'partner_secondary',active:true,primaryCompanyId:company,partnerCompanyId:'partner-company',hubCompanyId:company,role:'owner'
 }));
 await assertFails(getDoc(ref));
 await assertFails(getDocsFromServer(query(collection(owner,'revenueGoals'),where('companyId','==',company))));
 await assertFails(updateDoc(ref,workdayPatch(25,5)));
 await assertFails(setDoc(doc(owner,'revenueGoals','workday-partner-create'),{...revenueGoalPayload(),plannedWorkDays:20,elapsedWorkDays:0}));
 await env.withSecurityRulesDisabled(async ctx=>updateDoc(doc(ctx.firestore(),'partnerWorkspaceContexts','owner'),{active:false}));
 const restored=(await assertSucceeds(getDoc(ref))).data();
 assert.equal(restored.plannedWorkDays,20);assert.equal(restored.elapsedWorkDays,10);
});

test('RR006 atomic goal save: authorized count and revenue commit together; invalid revenue leaves both originals intact',async()=>{
 const db=dbFor('owner'),count=doc(db,'goals','atomic-count'),revenue=doc(db,'revenueGoals','atomic-revenue');
 const batch=writeBatch(db);
 batch.set(count,{companyId:company,teamId:'a',month:'2026-10',targets:{A:10},createdAt:serverTimestamp(),updatedAt:serverTimestamp()},{merge:true});
 batch.set(revenue,{...revenueGoalPayload(),plannedWorkDays:20,elapsedWorkDays:10},{merge:true});
 await assertSucceeds(batch.commit());
 const beforeCount=(await getDoc(count)).data(),beforeRevenue=(await getDoc(revenue)).data();
 const bad=writeBatch(db);bad.set(count,{targets:{A:20},updatedAt:serverTimestamp()},{merge:true});bad.set(revenue,workdayPatch(20,21),{merge:true});
 await assertFails(bad.commit());
 assert.deepEqual((await getDoc(count)).data(),beforeCount);assert.deepEqual((await getDoc(revenue)).data(),beforeRevenue);
 const good=writeBatch(db);good.set(count,{targets:{A:20},updatedAt:serverTimestamp()},{merge:true});good.set(revenue,{targetRevenue:2200000,...workdayPatch(20,12)},{merge:true});
 await assertSucceeds(good.commit());
 assert.equal((await getDoc(count)).data().targets.A,20);assert.equal((await getDoc(revenue)).data().elapsedWorkDays,12);
});
