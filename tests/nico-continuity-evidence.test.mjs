import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync, sign} from 'node:crypto';
import test from 'node:test';
import {canonical, collect, fingerprint, PROJECT, validateSafeCall} from '../tools/readonly-backup/backup.mjs';
import {collectAtReadTime, reconcileBusinessWriteWindow} from '../tools/production/nico-continuity-evidence.mjs';

const t0 = '2026-01-01T09:00:00.123456Z';
const t1 = '2026-01-01T09:00:01.123456Z';
const t2 = '2026-01-01T09:00:02.123456Z';
const t3 = '2026-01-01T09:00:03.123456Z';
const t4 = '2026-01-01T09:00:04.123456Z';
const root = 'projects/' + PROJECT + '/databases/(default)/documents';
const string = stringValue => ({stringValue});
const num = n => ({integerValue: String(n)});
const a = 'records/shop_a_2026-01-01';
const b = 'records/shop_b_2026-01-01';
const h = 'recordCorrections/change-a';
const product = 'products/p';
const parts = (n) => ({
  memberNameSnapshot: string('Employee'), teamId: {nullValue: null},
  teamNameSnapshot: string(''), workLocation: string(''),
  results: {mapValue: {fields: {sample: num(n)}}}, totalCount: num(n),
  totalRevenue: num(5 * n), reportStatus: string('submitted'),
});
const record = (uid, n, createTime, updateTime = createTime) => ({
  fields: {
    companyId: string('shop'), uid: string(uid), date: string('2026-01-01'),
    createdByUid: string(uid), updatedByUid: string(uid), ...parts(n)
  },
  createTime, updateTime
});
const item = (path, value) => ({path, value});
const beforeRecord = record('a', 1, '2025-12-30T09:00:00Z');
const corrected = record('a', 2, beforeRecord.createTime, t2);
const newRecord = record('b', 1, t1);
const history = {
  fields: {
    companyId: string('shop'), recordId: string(a.split('/')[1]), recordUid: string('a'),
    recordDate: string('2026-01-01'), changedByUid: string('a'),
    before: {mapValue: {fields: parts(1)}}, after: {mapValue: {fields: parts(2)}}
  }, createTime: t2, updateTime: t2
};
const baselineProduct = {fields: {price: num(5)}, createTime: t0, updateTime: t0};
const snapshot = (readTime, documents) => ({
  projectId: PROJECT, format: 'firestore-rest-typed-v1', readTime, documents
});
const before = snapshot(t0, [item(a, beforeRecord), item(product, baselineProduct)]);
const after = snapshot(t3, [item(b, newRecord), item(product, baselineProduct), item(a, corrected), item(h, history)]);
const commits = [
  {sequence: 1, id: 'commit-save', committedAt: t1, kind: 'record-create',
    changes: [{path: b, before: null, after: newRecord}]},
  {sequence: 2, id: 'commit-correction', committedAt: t2, kind: 'record-correction',
    changes: [{path: a, before: beforeRecord, after: corrected}, {path: h, before: null, after: history}]}
];
const pair = generateKeyPairSync('ed25519');
const publicKey = pair.publicKey.export({type: 'spki', format: 'pem'});
const issue = (initial = before, final = after, changes = commits, patch = {}, signer = pair.privateKey) => {
  const evidence = {
    schema: 'nico-business-write-evidence-v1', projectId: PROJECT, attempt: 'fixture-attempt',
    start: initial.readTime, end: final.readTime, beforeSha256: fingerprint(initial),
    afterSha256: fingerprint(final), complete: true, commits: changes, ...patch
  };
  return {
    before: initial, after: final, evidence, attempt: 'fixture-attempt', publicKey,
    signature: sign(null, Buffer.from(canonical(evidence)), signer).toString('base64url')
  };
};

test('one readTime goes to each page, nested collection, and missing parent during concurrent changes', async () => {
  const calls = [];
  const find = async (method, url, body) => {
    const request = new URL(url);
    calls.push([method, url, body]);
    assert.equal(method === 'GET' ? request.searchParams.get('readTime') : body.readTime, t0);
    if (request.pathname === '/v1/' + root + ':listCollectionIds') return {collectionIds: ['records']};
    if (request.pathname === '/v1/' + root + '/records') {
      if (!request.searchParams.has('pageToken')) {
        return {documents: [{name: root + '/' + a, ...beforeRecord}], nextPageToken: 'next'};
      }
      return {documents: [{name: root + '/records/missing'}]};
    }
    if (request.pathname.endsWith('/records/missing:listCollectionIds')) return {collectionIds: ['history']};
    if (request.pathname.endsWith('/records/missing/history')) {
      return {documents: [{name: root + '/records/missing/history/old', ...baselineProduct}]};
    }
    return {};
  };
  const result = await collectAtReadTime(find, {readTime: t0});
  assert.equal(result.readTime, t0);
  assert.deepEqual(result.documents.map(row => row.path), ['records/missing/history/old', a].sort());
  assert.ok(calls.length >= 7);
});

test('rejects ambiguous timestamps and non-read endpoints before contacting Firestore', async () => {
  assert.equal(validateSafeCall('POST', 'https://firestore.googleapis.com/v1/' + root + ':commit', {readTime: t0}), false);
  const url = 'https://firestore.googleapis.com/v1/' + root + '/records?readTime=' + t0;
  assert.equal(validateSafeCall('GET', url + '&readTime=' + t1), false);
  await assert.rejects(collectAtReadTime(() => assert.fail('network called'),
    {readTime: '2026-02-30T00:00:00Z'}), /INVALID_TIME/);
  await assert.rejects(collectAtReadTime(() => assert.fail('network called'),
    {readTime: '2026-01-01T00:00:00.123456001Z'}), /SUB_MICROSECOND_SNAPSHOT_TIME/);
});

test('reconciles independent create and correction while keeping history and original prices', () => {
  const result = reconcileBusinessWriteWindow(issue());
  assert.equal(result.authorizedCommits, 2);
  assert.equal(result.afterSha256, fingerprint(after));
  assert.deepEqual(Object.keys(result).sort(), ['afterSha256', 'authorizedCommits', 'beforeSha256']);
});

test('detects missing records, unauthorized price edits, and missing correction history', () => {
  for (const tampered of [
    after.documents.filter(row => row.path !== b),
    after.documents.filter(row => row.path !== h),
    after.documents.map(row => row.path === product
      ? item(product, {...row.value, fields: {price: num(99)}}) : row)
  ]) {
    assert.throws(() => reconcileBusinessWriteWindow(issue(before, snapshot(t3, tampered))),
      /UNEXPLAINED_DOCUMENT_CHANGES/);
  }
});

test('rejects a duplicated logical record or commit and a stream with a sequence gap', () => {
  const repeated = {...commits[0], sequence: 2, id: 'another-commit'};
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, [commits[0], repeated])),
    /DUPLICATE_RECORD/);
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, [
    commits[0], {...commits[1], id: commits[0].id}
  ])), /INCOMPLETE_OR_DUPLICATE_COMMITS/);
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, [commits[1]])), /INCOMPLETE_OR_DUPLICATE_COMMITS/);
});

test('rejects stale edits and a signed correction history with the wrong amount', () => {
  const altered = structuredClone(commits);
  altered[1].changes[0].before.fields.totalCount = num(42);
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, altered)), /RECORD_VERSION_MISMATCH/);
  altered[1].changes[0].before = beforeRecord;
  altered[1].changes[1].after.fields.after.mapValue.fields.totalRevenue = num(400);
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, altered)), /CORRECTION_HISTORY_CONTENT_MISMATCH/);
});

test('requires a complete, correctly signed proof for exactly this attempt and these snapshots', () => {
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, commits, {complete: false})), /UNBOUND_EVIDENCE/);
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, commits, {attempt: 'other'})), /UNBOUND_EVIDENCE/);
  const wrong = generateKeyPairSync('ed25519');
  assert.throws(() => reconcileBusinessWriteWindow(issue(before, after, commits, {}, wrong.privateKey)), /BAD_SIGNATURE/);
});

test('a configuration-only rollback window preserves all completed writes and their history', () => {
  const restoredConfiguration = snapshot(t4, after.documents);
  const result = reconcileBusinessWriteWindow(issue(after, restoredConfiguration, []));
  assert.equal(result.beforeSha256, result.afterSha256);
  assert.equal(result.authorizedCommits, 0);
  assert.throws(() => reconcileBusinessWriteWindow(issue(after, snapshot(t4, before.documents), [])),
    /UNEXPLAINED_DOCUMENT_CHANGES/);
});

const localEmulator = process.env.NICO_CONTINUITY_EMULATOR_HOST;
test('Firestore emulator commits concurrent saves and corrections without duplicate or stale writes',
  {skip: !localEmulator}, async () => {
    assert.match(localEmulator, /^127\.0\.0\.1:[1-9]\d{0,4}$/);
    const productionRoot = '/v1/' + root;
    const demoRoot = productionRoot.replace(PROJECT, 'demo-nico-continuity');
    const request = async (method, path, body) => {
      const response = await fetch('http://' + localEmulator + demoRoot + path, {
        method, redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: {Authorization: 'Bearer owner', 'Content-Type': 'application/json'},
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const payload = await response.json();
      return {ok: response.ok, status: response.status, payload};
    };
    const read = async (method, uri, body) => {
      const url = new URL(uri);
      assert.ok(url.pathname.startsWith(productionRoot));
      const {ok, status, payload} = await request(method, url.pathname.slice(productionRoot.length) + url.search, body);
      assert.ok(ok, 'Emulator snapshot read failed: ' + status + ' ' + payload.error?.message);
      for (const doc of payload.documents ?? []) doc.name = doc.name.replace('demo-nico-continuity', PROJECT);
      return payload;
    };
    const write = (path, value, currentDocument) => ({
      update: {name: demoRoot.slice('/v1/'.length) + '/' + path, fields: value.fields},
      currentDocument
    });
    const commit = writes => request('POST', ':commit', {writes});
    const retryAborted = async writes => {
      const response = await commit(writes);
      return response.payload.error?.status === 'ABORTED' ? commit(writes) : response;
    };
    const initial = await commit([
      write(a, beforeRecord, {exists: false}), write(product, baselineProduct, {exists: false})
    ]);
    assert.ok(initial.ok, 'Emulator seed failed: ' + initial.status);
    const initialTime = initial.payload.commitTime;
    const originalVersion = initial.payload.writeResults[0].updateTime;
    // This isolated emulator accepts quiescent reads. The time selector used
    // by production REST is covered separately by the paginated transport test.
    const begin = {...await collect(read), readTime: initialTime};
    const correction = [
      write(a, corrected, {updateTime: originalVersion}), write(h, history, {exists: false})
    ];
    const [saved, edited] = await Promise.all([
      retryAborted([write(b, newRecord, {exists: false})]), retryAborted(correction)
    ]);
    assert.ok(saved.ok, 'Emulator create failed: ' + saved.status + ' ' + saved.payload.error?.message);
    assert.ok(edited.ok, 'Emulator correction failed: ' + edited.status + ' ' + edited.payload.error?.message);
    const [attemptedDuplicate, attemptedStaleEdit] = await Promise.all([
      commit([write(product, baselineProduct, {exists: false})]),
      commit([write(a, corrected, {updateTime: '2020-01-01T00:00:00Z'})]),
    ]);
    assert.equal(attemptedDuplicate.ok, false);
    assert.equal(attemptedStaleEdit.ok, false);
    assert.deepEqual(begin.documents.map(row => row.path).sort(), [product, a].sort());

    const readTime = [saved.payload.commitTime, edited.payload.commitTime].sort().at(-1);
    const end = {...await collect(read), readTime};
    const versionAt = (document, commitTime, createTime = commitTime) => ({...document, createTime, updateTime: commitTime});
    const [saveTime, editTime] = [saved.payload.commitTime, edited.payload.commitTime];
    const prior = begin.documents.find(row => row.path === a).value;
    const stream = [
      {id: 'emulator-save', committedAt: saveTime, kind: 'record-create',
        changes: [{path: b, before: null, after: versionAt(newRecord, saveTime)}]},
      {id: 'emulator-edit', committedAt: editTime, kind: 'record-correction', changes: [
        {path: a, before: prior, after: versionAt(corrected, editTime, prior.createTime)},
        {path: h, before: null, after: versionAt(history, editTime)}
      ]}
    ].sort((left, right) => left.committedAt.localeCompare(right.committedAt))
      .map((entry, index) => ({...entry, sequence: index + 1}));
    assert.equal(reconcileBusinessWriteWindow(issue(begin, end, stream)).authorizedCommits, 2);
  });


// Regression against the fixed official UI's persistDailyRecord: an existing
// record may retain a legacy document ID, even though new saves use a fixed key.
test('signed correction preserves a legacy record ID and unknown fields', () => {
  const legacy = 'records/legacy-document';
  const initial = structuredClone(beforeRecord);
  initial.fields.legacyNote = string('keep');
  const updated = structuredClone(corrected);
  updated.fields.legacyNote = string('keep');
  const audit = structuredClone(history);
  audit.fields.recordId = string(legacy.split('/')[1]);
  const start = snapshot(t0, [item(legacy, initial), item(product, baselineProduct)]);
  const end = snapshot(t3, [item(legacy, updated), item(product, baselineProduct), item(h, audit)]);
  const event = {...commits[1], sequence: 1, changes: [
    {path: legacy, before: initial, after: updated}, {path: h, before: null, after: audit}
  ]};
  assert.equal(reconcileBusinessWriteWindow(issue(start, end, [event])).authorizedCommits, 1);
  for (const change of ['remove', 'modify', 'add']) {
    const altered = structuredClone(updated);
    if (change === 'remove') delete altered.fields.legacyNote;
    if (change === 'modify') altered.fields.legacyNote = string('changed');
    if (change === 'add') altered.fields.priceOverride = num(999);
    const bad = {...event, changes: [{path: legacy, before: initial, after: altered}, event.changes[1]]};
    const badEnd = snapshot(t3, [item(legacy, altered), item(product, baselineProduct), item(h, audit)]);
    assert.throws(() => reconcileBusinessWriteWindow(issue(start, badEnd, [bad])),
      /UNEXPECTED_RECORD_FIELD_CHANGE/);
  }
});

test('signed create cannot duplicate an existing logical record with a legacy ID', () => {
  const oldB = 'records/legacy-b';
  const previous = record('b', 1, t0);
  const start = snapshot(t0, [item(oldB, previous), item(product, baselineProduct)]);
  const end = snapshot(t3, [...start.documents, item(b, newRecord)]);
  assert.throws(() => reconcileBusinessWriteWindow(issue(start, end, [commits[0]])),
    /DUPLICATE_LOGICAL_RECORD/);
});

test('signed correction cannot change identity through an underscore collision', () => {
  const collision = 'records/shop_a_b_2026-01-01';
  const initial = record('b', 1, beforeRecord.createTime);
  initial.fields.companyId = string('shop_a');
  const updated = record('a_b', 2, initial.createTime, t2);
  updated.fields.createdByUid = initial.fields.createdByUid;
  const audit = structuredClone(history);
  audit.fields.recordId = string(collision.split('/')[1]);
  audit.fields.recordUid = string('a_b');
  audit.fields.changedByUid = string('a_b');
  const start = snapshot(t0, [item(collision, initial), item(product, baselineProduct)]);
  const end = snapshot(t3, [item(collision, updated), item(h, audit), item(product, baselineProduct)]);
  const event = {...commits[1], sequence: 1, changes: [
    {path: collision, before: initial, after: updated}, {path: h, before: null, after: audit}
  ]};
  assert.throws(() => reconcileBusinessWriteWindow(issue(start, end, [event])),
    /HISTORICAL_IDENTITY_CHANGED/);
});

test('production read-only allowlist accepts only valid point-in-time read selectors', async () => {
  const base = 'https://firestore.googleapis.com/v1/' + root;
  const uri = base + '/records?readTime=' + t0;
  assert.equal(validateSafeCall('GET', uri), true);
  assert.equal(validateSafeCall('POST', base + ':listCollectionIds', {pageSize: 100, readTime: t0}), true);
  assert.equal(validateSafeCall('POST', base + '/records/missing:listCollectionIds', {readTime: t0}), true);
  assert.equal(validateSafeCall('GET', base + '/records?pageSize=100'), true);
  assert.equal(validateSafeCall('POST', base + ':listCollectionIds', {pageSize: 100}), true);
  for (const bad of ['2026-02-30T00:00:00Z', '2026-01-01T00:00:00.123456001Z', '2026-01-01T24:00:00Z', '']) {
    assert.equal(validateSafeCall('GET', base + '/records?readTime=' + bad), false);
    assert.equal(validateSafeCall('POST', base + ':listCollectionIds', {readTime: bad}), false);
  }
  assert.equal(validateSafeCall('GET', uri + '&readTime=' + t0), false);
  assert.equal(validateSafeCall('GET', uri + '&transaction=x'), false);
  assert.equal(validateSafeCall('POST', base + ':listCollectionIds', {readTime: t0, transaction: 'x'}), false);
  assert.equal(validateSafeCall('POST', base + ':commit', {readTime: t0}), false);
  assert.equal(validateSafeCall('PATCH', base + '/records/example', {readTime: t0}), false);
  assert.equal(validateSafeCall('DELETE', uri), false);
  assert.equal(validateSafeCall('GET', uri.replace('firestore.googleapis.com', 'example.com')), false);
  assert.equal(validateSafeCall('GET', uri.replace(PROJECT, 'other-project')), false);
  assert.equal(validateSafeCall('GET', base + 'Other/records?readTime=' + t0), false);
  const inventory = await collectAtReadTime(async (method, url, body) => {
    assert.equal(validateSafeCall(method, url, body), true);
    if (url === base + ':listCollectionIds') return {collectionIds: ['records']};
    if (method === 'GET') return {documents: [{name: root + '/' + a, ...beforeRecord}]};
    return {collectionIds: []};
  }, {readTime: t0});
  assert.equal(inventory.readTime, t0);
  assert.deepEqual(inventory.documents, [item(a, beforeRecord)]);
});

test('signed partner owner correction reconciles entry, daily aggregate and append-only audit', () => {
  const categories = ['NURO','SBMNP','YMMNP','YM純新規','SB光・AIR','ウォーター','つばさ・HTB','太陽光・蓄電池AP','U-NEXT'];
  const counts = n => ({mapValue:{fields:Object.fromEntries(categories.map(k=>[k,num(k==='NURO'?n:0)]))}});
  const empty = {mapValue:{}};
  const stamp = {timestampValue:t2};
  const identity = {companyId:string('partner'),hubCompanyId:string('hub'),staffId:string('staff'),date:string('2026-01-01')};
  const row = {...identity,counts:counts(1),totalCount:num(1),version:num(1),privateCounts:empty,
    privateTotalCount:num(0),staffNameSnapshot:string('Staff'),teamIdSnapshot:{nullValue:null},
    workLocation:string(''),updatedByUid:string('staff'),updatedAt:{timestampValue:t0}};
  const next = {...row,counts:counts(2),totalCount:num(2),version:num(2),updatedByUid:string('owner'),updatedAt:stamp};
  const daily = {source:string('staff-entries-v1'),hubCompanyId:string('hub'),partnerCompanyId:string('partner'),
    date:identity.date,partnerName:string('Partner'),counts:counts(5),totalCount:num(5),updatedAt:{timestampValue:t0}};
  const updatedDaily = {...daily,counts:counts(6),totalCount:num(6),updatedAt:stamp};
  const audit = {...next,previousCounts:row.counts,previousPrivateCounts:empty,correctionReason:string('count adjustment'),
    correctedByOwnerUid:string('owner'),correctionKind:string('hub_owner_existing_count_v3'),createdAt:stamp};
  const doc = (fields,createTime=t0,updateTime=t2)=>({fields,createTime,updateTime});
  const entry = 'companies/partner/partnerWorkEntries/2026-01-01__staff';
  const summary = 'companies/hub/partnerWorkCountDays/2026-01-01/reports/partner';
  const history = 'companies/partner/partnerWorkAudits/2026-01-01__staff__v2';
  const baseline = [{path:entry,value:doc(row,t0,t0)},{path:summary,value:doc(daily,t0,t0)},item(product,baselineProduct)];
  const start = snapshot(t0,baseline);
  const baseChanges = [{path:entry,before:baseline[0].value,after:doc(next)},
    {path:summary,before:baseline[1].value,after:doc(updatedDaily)},
    {path:history,before:null,after:doc(audit,t2,t2)}];
  const run = edit => {
    const changes = structuredClone(baseChanges); edit(changes);
    const final = new Map(baseline.map(x=>[x.path,x.value]));
    for(const change of changes)final.set(change.path,change.after);
    return reconcileBusinessWriteWindow(issue(start,snapshot(t3,[...final].map(([path,value])=>({path,value}))),
      [{sequence:1,id:'partner-correction',committedAt:t2,kind:'partner-owner-correction',changes}]));
  };
  assert.equal(run(()=>{}).authorizedCommits,1);
  for(const edit of [
    a=>a.pop(),
    a=>a[0].after.fields.version=num(3),
    a=>a[0].after.fields.price=num(1),
    a=>a[0].after.fields.privateCounts={mapValue:{fields:{custom:num(1)}}},
    a=>{a[1].after.fields.counts=counts(7);a[1].after.fields.totalCount=num(7)},
    a=>a[2].after.fields.previousCounts=counts(0),
    a=>a[2].after.fields.correctedByOwnerUid=string('other'),
    a=>a[1].path='companies/other/partnerWorkCountDays/2026-01-01/reports/partner',
    a=>a[0].after.fields.teamIdSnapshot=string('other'),
    a=>a[2].after.updateTime=t1
  ])assert.throws(()=>run(edit),/CONTINUITY_/);
});

test('signed partner category submissions reconcile first save and subsequent edit', () => {
  const categories = ['NURO','SBMNP','YMMNP','YM純新規','SB光・AIR','ウォーター','つばさ・HTB','太陽光・蓄電池AP','U-NEXT'];
  const counts = n => ({mapValue:{fields:Object.fromEntries(categories.map(k=>[k,num(k==='NURO'?n:0)]))}});
  const empty = {mapValue:{}};
  const entry = 'companies/partner/partnerWorkEntries/2026-01-01__staff';
  const summary = 'companies/hub/partnerWorkCountDays/2026-01-01/reports/partner';
  const history = 'companies/partner/partnerWorkAudits/2026-01-01__staff__v';
  const date = string('2026-01-01');
  const doc = (fields,createTime,updateTime)=>({fields,createTime,updateTime});
  function submission(version, count, previousCount, committedAt, original, before) {
    const stamp = {timestampValue:committedAt};
    const row = {companyId:string('partner'),hubCompanyId:string('hub'),staffId:string('staff'),date,
      counts:counts(count),totalCount:num(count),privateCounts:empty,privateTotalCount:num(0),
      version:num(version),staffNameSnapshot:string('Staff'),teamIdSnapshot:{nullValue:null},
      workLocation:string(''),updatedByUid:string('staff'),updatedAt:stamp};
    const aggregate = {source:string('staff-entries-v1'),hubCompanyId:string('hub'),partnerCompanyId:string('partner'),
      partnerName:string('Partner'),date,counts:counts(count),totalCount:num(count),updatedAt:stamp};
    const initialStamp = {timestampValue:original};
    return {kind:'partner-category-submit',sequence:version,id:'partner-submit-'+version,committedAt,changes:[
      {path:entry,before:before?.changes[0].after??null,after:doc({...row,createdAt:initialStamp},original,committedAt)},
      {path:summary,before:before?.changes[1].after??null,after:doc({...aggregate,createdAt:initialStamp},original,committedAt)},
      {path:history+version,before:null,after:doc({...row,previousCounts:counts(previousCount),
        previousPrivateCounts:empty,createdAt:stamp},committedAt,committedAt)}
    ]};
  }
  const first = submission(1,2,0,t1,t1);
  const second = submission(2,3,2,t2,t1,first);
  const baseline = snapshot(t0,[item(product,baselineProduct)]);
  const reconcile = (amend=()=>{},dropFromEvidence=false) => {
    const commits = structuredClone([first,second]);
    amend(commits[1].changes);
    const final = new Map([[product,baselineProduct]]);
    for(const commit of commits)for(const change of commit.changes)final.set(change.path,change.after);
    return reconcileBusinessWriteWindow(issue(baseline,snapshot(t3,[...final].map(([path,value])=>({path,value}))),
      dropFromEvidence?commits.slice(0,1):commits));
  };
  assert.equal(reconcile().authorizedCommits,2);
  assert.throws(()=>reconcile(()=>{},true),/UNEXPLAINED_DOCUMENT_CHANGES/);
  for(const amend of [
    changes=>changes.pop(),
    changes=>{changes[0].before=null;},
    changes=>{changes[0].after.fields.version=num(3);},
    changes=>{changes[0].after.fields.teamIdSnapshot=string('another');},
    changes=>{changes[0].after.fields.unitPrice=num(1);},
    changes=>{changes[0].after.fields.workLocation=string('単価');},
    changes=>{changes[1].after.fields.counts=counts(5);changes[1].after.fields.totalCount=num(5);},
    changes=>{changes[2].after.fields.previousCounts=counts(0);},
    changes=>{changes[2].path=history+'3';}
  ])assert.throws(()=>reconcile(amend),/CONTINUITY_/);
});

test('signed individual submissions keep legacy and private history and reconcile daily counts', () => {
  const categories=['NURO','SBMNP','YMMNP','YM純新規','SB光・AIR','ウォーター','つばさ・HTB','太陽光・蓄電池AP','U-NEXT'];
  const map=x=>({mapValue:Object.keys(x).length?{fields:Object.fromEntries(Object.entries(x).map(([k,n])=>[k,num(n)]))}:{}});
  const counts=n=>map(Object.fromEntries(categories.map(k=>[k,k==='NURO'?n:0])));
  const empty=map({}), privateCounts=map({privateSku:2});
  const date=string('2026-01-01');
  const identity={companyId:string('partner'),hubCompanyId:string('hub'),staffId:string('staff'),date};
  const entry='companies/partner/partnerWorkEntries/2026-01-01__staff';
  const summary='companies/hub/partnerWorkCountDays/2026-01-01/reports/partner';
  const history='companies/partner/partnerWorkAudits/2026-01-01__staff__v';
  const doc=(fields,createTime,updateTime)=>({fields,createTime,updateTime});
  const row={...identity,counts:counts(3),totalCount:num(3),privateCounts,privateTotalCount:num(2),
    version:num(1),staffNameSnapshot:string('Staff'),teamIdSnapshot:{nullValue:null},
    workLocation:string(''),updatedByUid:string('staff'),updatedAt:{timestampValue:t0},createdAt:{timestampValue:t0},
    ownerProductCounts:map({oldOff:4,sku:1}),ownerProductTotalCount:num(5)};
  const daily={source:string('staff-entries-v1'),hubCompanyId:identity.hubCompanyId,partnerCompanyId:identity.companyId,
    date,partnerName:string('Partner'),counts:counts(6),totalCount:num(6),
    ownerProductCounts:map({oldOff:7,sku:10}),ownerProductTotalCount:num(17),
    updatedAt:{timestampValue:t0},createdAt:{timestampValue:t0}};
  const initial=[item(product,baselineProduct),item(entry,doc(row,t0,t0)),item(summary,doc(daily,t0,t0))];
  const start=snapshot(t0,initial);
  const stamp={timestampValue:t2};
  const next={...row,version:num(2),updatedAt:stamp,ownerProductCounts:map({oldOff:4,sku:3}),ownerProductTotalCount:num(7)};
  const dailyNext={...daily,updatedAt:stamp,ownerProductCounts:map({oldOff:7,sku:12}),ownerProductTotalCount:num(19)};
  const audit={...next,previousCounts:row.counts,previousPrivateCounts:privateCounts,
    previousOwnerProductCounts:row.ownerProductCounts,createdAt:stamp};
  const changes=[{path:entry,before:initial[1].value,after:doc(next,t0,t2)},
    {path:summary,before:initial[2].value,after:doc(dailyNext,t0,t2)},
    {path:history+'2',before:null,after:doc(audit,t2,t2)}];
  const run=edit=>{
    const c=structuredClone(changes);edit(c);
    const final=new Map(initial.map(x=>[x.path,x.value]));
    for(const change of c)final.set(change.path,change.after);
    return reconcileBusinessWriteWindow(issue(start,snapshot(t3,[...final].map(([path,value])=>({path,value}))),
      [{kind:'partner-individual-submit',sequence:1,id:'individual-edit',committedAt:t2,changes:c}]));
  };
  assert.equal(run(()=>{}).authorizedCommits,1);
  for(const edit of [
    a=>{a[0].after.fields.ownerProductCounts=map({sku:3});a[0].after.fields.ownerProductTotalCount=num(3);},
    a=>{a[0].after.fields.counts=counts(4);a[0].after.fields.totalCount=num(4);},
    a=>{a[0].after.fields.privateCounts=map({privateSku:3});a[0].after.fields.privateTotalCount=num(3);},
    a=>{a[1].after.fields.ownerProductCounts=map({oldOff:7,sku:13});a[1].after.fields.ownerProductTotalCount=num(20);},
    a=>{a[2].after.fields.previousOwnerProductCounts=empty;},
    a=>{a[0].after.fields.ownerProductCounts=row.ownerProductCounts;a[0].after.fields.ownerProductTotalCount=row.ownerProductTotalCount;
      a[1].after.fields.ownerProductCounts=daily.ownerProductCounts;a[1].after.fields.ownerProductTotalCount=daily.ownerProductTotalCount;},
    a=>{a[2].after.fields.unitPrice=num(1);}
  ])assert.throws(()=>run(edit),/CONTINUITY_/);
  const firstRow={...identity,counts:counts(0),totalCount:num(0),privateCounts:empty,privateTotalCount:num(0),
    version:num(1),staffNameSnapshot:string('Staff'),teamIdSnapshot:{nullValue:null},workLocation:string(''),
    updatedByUid:string('staff'),updatedAt:stamp,ownerProductCounts:map({sku:2}),ownerProductTotalCount:num(2)};
  const firstDaily={...daily,counts:counts(0),totalCount:num(0),ownerProductCounts:map({sku:2}),
    ownerProductTotalCount:num(2),updatedAt:stamp,createdAt:stamp};
  const firstAudit={...firstRow,previousCounts:counts(0),previousPrivateCounts:empty,previousOwnerProductCounts:empty,createdAt:stamp};
  const firstChanges=[{path:entry,before:null,after:doc({...firstRow,createdAt:stamp},t2,t2)},
    {path:summary,before:null,after:doc(firstDaily,t2,t2)},{path:history+'1',before:null,after:doc(firstAudit,t2,t2)}];
  assert.equal(reconcileBusinessWriteWindow(issue(snapshot(t0,[item(product,baselineProduct)]),
    snapshot(t3,[item(product,baselineProduct),...firstChanges.map(c=>item(c.path,c.after))]),
    [{kind:'partner-individual-submit',sequence:1,id:'individual-first',committedAt:t2,changes:firstChanges}])).authorizedCommits,1);
  const quickStamp={timestampValue:t1};
  const quickRow={hubCompanyId:identity.hubCompanyId,partnerCompanyId:identity.companyId,
    partnerCompanyName:string('Partner'),date,counts:counts(5),totalCount:num(5),
    version:num(1),updatedByUid:string('partner-owner'),updatedAt:quickStamp,createdAt:quickStamp};
  const quickAudit=createHash('sha256').update('hub|2026-01-01|partner').digest('hex')+'_v1';
  const quickChanges=[
    {path:'companies/hub/partnerQuickCountDays/2026-01-01/reports/partner',before:null,after:doc(quickRow,t1,t1)},
    {path:'partnerQuickCountAudits/'+quickAudit,before:null,after:doc({...quickRow,previousVersion:num(0)},t1,t1)}
  ];
  const firstIndividual={kind:'partner-individual-submit',sequence:2,id:'individual-first',committedAt:t2,changes:firstChanges};
  const mixedStart=snapshot(t0,[item(product,baselineProduct)]);
  const mixedEnd=snapshot(t3,[item(product,baselineProduct),...[...quickChanges,...firstChanges].map(c=>item(c.path,c.after))]);
  assert.equal(reconcileBusinessWriteWindow(issue(mixedStart,mixedEnd,[
    {kind:'partner-quick-submit',sequence:1,id:'quick-first',committedAt:t1,changes:quickChanges},firstIndividual
  ])).authorizedCommits,2);
});

test('signed legacy quick count writes preserve grants, reports and both audit histories', () => {
  const categories = ['NURO','SBMNP','YMMNP','YM純新規','SB光・AIR','ウォーター','つばさ・HTB','太陽光・蓄電池AP','U-NEXT'];
  const counts = (n) => ({mapValue:{fields:Object.fromEntries(categories.map(key=>[key,num(key==='NURO'?n:0)]))}});
  const grantPath = 'partnerQuickCountApprovals/partner';
  const grantAudit = 'partnerQuickCountApprovalAudits/'+'1'.repeat(32);
  const reportPath = 'companies/hub/partnerQuickCountDays/2026-01-01/reports/partner';
  const auditPrefix = 'partnerQuickCountAudits/'+createHash('sha256').update('hub|2026-01-01|partner').digest('hex')+'_v';
  const parties = {hubCompanyId:string('hub'),partnerCompanyId:string('partner')};
  const wireTime = (timestampValue) => ({timestampValue});
  const doc = (fields,createTime,updateTime) => ({fields,createTime,updateTime});
  const grant = {...parties,partnerOwnerUid:string('partner-owner'),approvedByUid:string('hub-owner'),
    approved:{booleanValue:true},updatedAt:wireTime(t1)};
  const approval = {kind:'partner-quick-approval',sequence:1,id:'quick-approve',committedAt:t1,changes:[
    {path:grantPath,before:null,after:doc({...grant,createdAt:wireTime(t1)},t1,t1)},
    {path:grantAudit,before:null,after:doc({...grant,changedByUid:string('hub-owner'),createdAt:wireTime(t1)},t1,t1)}
  ]};
  function submit(version,count,time,previous) {
    const row = {...parties,partnerCompanyName:string('Partner'),date:string('2026-01-01'),
      counts:counts(count),totalCount:num(count),version:num(version),updatedByUid:string('partner-owner'),
      updatedAt:wireTime(time)};
    return {kind:'partner-quick-submit',sequence:version+1,id:'quick-submit-'+version,committedAt:time,changes:[
      {path:reportPath,before:previous??null,after:doc({...row,createdAt:wireTime(t2)},t2,time)},
      {path:auditPrefix+version,before:null,after:doc({...row,previousVersion:num(version-1),createdAt:wireTime(time)},time,time)}
    ]};
  }
  const first = submit(1,2,t2);
  const correction = submit(2,3,t3,first.changes[0].after);
  const revoked = {...grant,approved:{booleanValue:false},updatedAt:wireTime(t4)};
  const revocation = {kind:'partner-quick-approval',sequence:4,id:'quick-revoke',committedAt:t4,changes:[
    {path:grantPath,before:approval.changes[0].after,after:doc({...revoked,createdAt:wireTime(t1)},t1,t4)},
    {path:'partnerQuickCountApprovalAudits/'+'2'.repeat(32),before:null,
      after:doc({...revoked,changedByUid:string('hub-owner'),createdAt:wireTime(t4)},t4,t4)}
  ]};
  const baseline = snapshot(t0,[item(product,baselineProduct)]);
  const run = (edit = () => {}, dropLast = false) => {
    const commits = structuredClone([approval,first,correction,revocation]);
    edit(commits);
    const final = new Map([[product,baselineProduct]]);
    for(const commit of commits)for(const change of commit.changes)final.set(change.path,change.after);
    return reconcileBusinessWriteWindow(issue(baseline,snapshot(t4,[...final].map(([path,value])=>({path,value}))),
      dropLast?commits.slice(0,-1):commits));
  };
  assert.equal(run().authorizedCommits,4);
  assert.throws(()=>run(()=>{},true),/UNEXPLAINED_DOCUMENT_CHANGES/);
  const invalid = [
    commits=>commits[0].changes.pop(),
    commits=>{commits[0].changes[1].after.fields.changedByUid=string('other');},
    commits=>{commits[1].changes[0].after.fields.partnerCompanyName=string('商品 単価');},
    commits=>{commits[2].changes[0].after.fields.unitPrice=num(100);},
    commits=>{commits[2].changes[0].after.fields.totalCount=num(9);},
    commits=>{commits[2].changes[1].after.fields.previousVersion=num(0);},
    commits=>{commits[2].changes[1].path=auditPrefix+'3';},
    commits=>{commits[3].changes[0].after.fields.approvedByUid=string('other');}
  ];
  for(const edit of invalid)assert.throws(()=>run(edit),/CONTINUITY_/);
});
