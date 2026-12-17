import assert from 'node:assert/strict';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import {
  directRanking, fingerprint, lock, origin, planHosting, prepareAssets, publicGet, rankingPath,
  readCandidate, releaseHosting, rollbackHosting, route, sha256,
} from '../tools/hosting/nico-release-003.mjs';

const candidateAdapter = {exports:{}};
runInNewContext(readCandidate('functions-ranking-approvals/joint-count-http-adapter.cjs').toString(),
  {module:candidateAdapter, Request, URL});
const {createJointCountHttpAdapter} = candidateAdapter.exports;
const oldIndex = Buffer.from('simulated existing site index');
const diagnostic = Buffer.from('simulated live diagnostic from #833');
const indexPath = '/index.html';
const diagnosticPath = '/finance-boundary-four.html';
const bridgePath = '/ranking/published-partner-tab-client.mjs';
const newVersion = 'sites/nico-factory/versions/a000000000000003';
const assets = prepareAssets(readCandidate);
lock.liveIndexSha256 = sha256(oldIndex);
lock.diagnosticSha256 = sha256(diagnostic);

test('fixed source yields exactly three switch changes and two canonical URL changes in two files', () => {
  assert.equal(assets.size,25);
  for (const [path, bytes] of assets) {
    let restored = bytes;
    if (path === indexPath) {
      restored = Buffer.from(bytes.toString().replaceAll(origin + rankingPath, directRanking)
        .replace(/(const (?:NICO_SAME_APP_JOINT_HTTP_ENABLED|NICO_PARTNER_TAB_UI_ENABLED|NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED) = )true;/g, '$1false;'));
    }
    if (path === bridgePath) restored = Buffer.from(bytes.toString().replace(origin + rankingPath,directRanking));
    assert.deepEqual(restored,readCandidate(path.slice(1)));
  }
  assert.ok(!assets.has(diagnosticPath));
  assert.ok(!assets.has('/service-worker.js'));
  assert.throws(() => prepareAssets(() => Buffer.from('different')), /CANDIDATE_ASSET_MISMATCH/);
});

test('real public transport accepts the exact ranking probe and rejects foreign or sibling URLs before fetch', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.headers['Cache-Control'], 'no-cache');
    return new Response('{"error":"request_blocked"}', {
      status:401, headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}
    });
  });
  for (const url of [directRanking + rankingPath, directRanking, origin + rankingPath]) {
    const result = await publicGet(url);
    assert.equal(result.status, 401);
    assert.match(result.contentType, /^application\/json\b/i);
    assert.equal(result.cacheControl, 'no-store');
    assert.equal(result.bytes.toString(), '{"error":"request_blocked"}');
  }
  for (const url of [directRanking + '/other', directRanking + rankingPath + '/other',
    directRanking + rankingPath + '?unexpected=1', 'https://example.invalid' + rankingPath]) {
    await assert.rejects(publicGet(url), /UNKNOWN_PUBLIC_URL/);
  }
  assert.deepEqual(calls, [directRanking + rankingPath, directRanking, origin + rankingPath]);
});

function mock(fault) {
  let liveVersion = lock.baselineVersion;
  let liveReleaseId = 1;
  let createdConfig;
  let createdLabels;
  let finalFiles;
  let beforePublish = false;
  const writes = [];
  const priorConfig = {headers:[{glob:'/example.js',headers:{'Cache-Control':'max-age=200'}}],
    rewrites:[{glob:'/existing',path:'/index.html'}],cleanUrls:false};
  const request = async (method, address, body) => {
    const url = new URL(address);
    const path = url.pathname;
    if (method !== 'GET') writes.push({method,path,body});
    if (method === 'GET' && path.endsWith('/releases')) {
      if (fault === 'race' && beforePublish) liveReleaseId += 1;
      return {releases:[{name:`sites/nico-factory/releases/${liveReleaseId}`,version:{name:liveVersion}}]};
    }
    if (method === 'POST' && path.endsWith('/versions')) {
      createdConfig = body.config;
      createdLabels = body.labels;
      return {name:newVersion,status:'CREATED'};
    }
    if (method === 'POST' && path.endsWith(':populateFiles')) {
      finalFiles = body.files;
      const uploadRequiredHashes = fault === 'lostBlob' ? [lock.originalFiles[diagnosticPath]] :
        fault === 'allPresent' ? [] : [finalFiles[indexPath],finalFiles[bridgePath]];
      return {uploadRequiredHashes,uploadUrl:`https://upload-firebasehosting.googleapis.com/upload/${newVersion}/files`};
    }
    if (method === 'POST' && url.hostname === 'upload-firebasehosting.googleapis.com') {
      assert.equal(sha256(body),path.split('/').at(-1));
      return {};
    }
    if (method === 'PATCH' && path.endsWith(newVersion)) return {status:'FINALIZED'};
    if (method === 'GET' && path.endsWith('/files')) {
      const staged = path.endsWith(`${newVersion}/files`);
      const map = {...(staged ? finalFiles : lock.originalFiles)};
      if (fault === 'missing' && !staged || fault === 'finalDrop' && staged) delete map['/service-worker.js'];
      const files = Object.entries(map).map(([path,hash]) => ({path,hash,status:'ACTIVE'}));
      if (fault === 'cycle') return {files:[],nextPageToken:'same'};
      if (staged) return {files};
      return url.searchParams.has('pageToken') ? {files:files.slice(20)} : {files:files.slice(0,20),nextPageToken:'more'};
    }
    if (method === 'GET' && path.includes('/versions/')) {
      const staged = path.endsWith(newVersion);
      if (staged) beforePublish = true;
      return {name:staged ? newVersion : lock.baselineVersion,status:'FINALIZED',
        config:staged ? createdConfig : priorConfig,fileCount:'86',labels:createdLabels};
    }
    if (method === 'POST' && path.endsWith('/releases')) {
      liveVersion = url.searchParams.get('versionName');
      liveReleaseId += 1;
      return {version:{name:liveVersion}};
    }
    throw Error(`UNEXPECTED_MOCK_REQUEST ${method} ${address}`);
  };
  const blocked = {status:401,contentType:'application/json; charset=utf-8',cacheControl:'no-store',
    bytes:Buffer.from('{"error":"request_blocked"}')};
  const publicReads = [];
  const publicGet = async url => {
    publicReads.push(url);
    // Cloud Functions strips the function-name prefix. Probe the canonical
    // adapter subpath, not the bare function root (which correctly returns 404).
    if (url === directRanking + rankingPath) return fault === 'disabled' ? {...blocked,status:503} : blocked;
    if (url === directRanking) return {...blocked,status:404};
    const path = new URL(url).pathname;
    if (path === rankingPath) return fault === 'brokenLiveRoute' ? {...blocked,status:404} : blocked;
    if (path === diagnosticPath) return {status:200,bytes:fault === 'oldDiagnostic' ? Buffer.from('historic') : diagnostic};
    return {status:200,bytes:liveVersion === lock.baselineVersion ? oldIndex : assets.get(path)};
  };
  return {request,publicGet,writes,publicReads,priorConfig,get liveVersion(){return liveVersion;}, assets, pause:async()=>{}};
}

function ownerReceipt(planSha256) {
  return {candidate:lock.candidate,hostingPlanSha256:planSha256,approvedForHosting:true,recurringCostAdded:false,
    costJpy:{incurred:6,remainingWithRollback:200,approvedCeiling:300},
    evidence:Object.fromEntries(['finance','existingAccountsAndRealSaves','physicalDevicesAndOldPwa',
      'backupRestoreAndOriginalData','fixedSourcesAndFunctionStages','authenticatedRankingAndTabs',
      'independentReview','costReview'].map(key => [key,'anonymized approval fixture']))};
}

async function apply(fixture, receipt = ownerReceipt) {
  const {planHash} = await planHosting(fixture);
  return releaseHosting({...fixture,expectedPlanHash:planHash,approval:receipt(planHash),manual:'CONFIRM_NICO_HOSTING_RELEASE',
    verifyFunctions:fixture.verifyFunctions ?? (async()=>{})});
}

test('Hosting checks the final Functions and business checkpoint again before publishing', async () => {
  const fixture = mock();
  let reads = 0;
  fixture.verifyFunctions = async()=>{if (++reads === 2) throw Error('functions changed');};
  await assert.rejects(apply(fixture),/functions changed/);
  assert.equal(reads,2);
  assert.equal(fixture.writes.some(write=>write.path.endsWith('/releases')),false);
});

test('read-only plan preserves 33 paths and appends only 24, preserving config except exact first rewrite', async () => {
  const fixture = mock();
  const {plan,planHash,files} = await planHosting(fixture);
  assert.equal(planHash,fingerprint(plan));
  assert.deepEqual(plan.previousConfig,fixture.priorConfig);
  assert.deepEqual(plan.config,{...fixture.priorConfig,rewrites:[route,...fixture.priorConfig.rewrites]});
  assert.equal(Object.keys(files).length,57);
  for (const [path,hash] of Object.entries(lock.originalFiles)) {
    assert.equal(files[path] === hash,path !== indexPath);
  }
  assert.equal(fixture.writes.length,0);
});

test('mocked gated release verifies both client assets and the official route, then rolls back to the post-833 version', async () => {
  const fixture = mock();
  const result = await apply(fixture);
  assert.deepEqual([result.released,result.rollback,result.files],[newVersion,lock.baselineVersion,57]);
  assert.ok(fixture.publicReads.filter(url => url === directRanking + rankingPath).length >= 2);
  assert.equal(fixture.publicReads.includes(directRanking),false);
  assert.equal(fixture.liveVersion,newVersion);
  const rollback = await rollbackHosting({...fixture,expectedCurrent:newVersion,expectedPlanHash:result.planHash,
    manual:'CONFIRM_NICO_HOSTING_ROLLBACK'});
  assert.equal(rollback.rolledBackTo,lock.baselineVersion);
  assert.equal(fixture.liveVersion,lock.baselineVersion);
});

test('finalized Hosting blob reuse succeeds if no uploads are required', async () => {
  const fixture = mock('allPresent');
  await apply(fixture);
  assert.equal(fixture.writes.filter(write => write.path.startsWith('/upload/')).length,0);
});

for (const [fault, error] of [
  ['missing',/LIVE_33_ASSET_HASHES_CHANGED/], ['oldDiagnostic',/PUBLIC_ASSET_MISMATCH/], ['cycle',/MANIFEST_PAGE_LOOP/],
  ['disabled',/RANKING_ROUTE_NOT_AUTH_GATED/], ['lostBlob',/EXISTING_LIVE_BLOB_NOT_REUSABLE/],
  ['finalDrop',/FINALIZED_VERSION_DIFFERS_FROM_PLAN/], ['race',/LIVE_RELEASE_CHANGED_BEFORE_PUBLISH/],
]) {
  test(`rejects ${fault} without a live release`, async () => {
    const fixture = mock(fault);
    await assert.rejects(apply(fixture),error);
    assert.equal(fixture.writes.some(write => write.path.endsWith('/releases')),false);
  });
}

test('invalid cost/plan and a mismatched rollback fail closed', async () => {
  const fixture = mock();
  await assert.rejects(apply(fixture,hash => ({...ownerReceipt(hash),costJpy:{incurred:110,remainingWithRollback:200,approvedCeiling:300}})),/RELEASE_APPROVAL_OR_COST/);
  assert.equal(fixture.writes.length,0);
  const genuine = await apply(fixture);
  await assert.rejects(rollbackHosting({...fixture,expectedCurrent:newVersion,expectedPlanHash:'a'.repeat(64),manual:'CONFIRM_NICO_HOSTING_ROLLBACK'}),/ROLLBACK_VERSION_NOT_FROM_APPROVED_PLAN/);
  assert.equal(fixture.liveVersion,genuine.released);
});

test('post-publish 404 is surfaced and the failed version stays identifiable for controlled rollback', async () => {
  const fixture = mock('brokenLiveRoute');
  await assert.rejects(apply(fixture),/RANKING_ROUTE_NOT_AUTH_GATED/);
  assert.equal(fixture.liveVersion,newVersion);
});

test('the existing backend accepts the canonical request path and rejects anonymous access without loading real sources', async () => {
  let loads = 0;
  const adapter = createJointCountHttpAdapter({enabled:() => true,loadHandler:async () => {
    loads += 1;
    return async request => {
      assert.equal(new URL(request.url).pathname,rankingPath);
      assert.equal(request.headers.get('authorization'),'Bearer '+ 'a'.repeat(35));
      return new Response(JSON.stringify({error:'request_blocked'}),{status:403});
    };
  }});
  function response() {
    return {setHeader(){},status(status){this.code=status;return this;},send(body){this.body=body;}};
  }
  const anonymous = response();
  await adapter({originalUrl:rankingPath,method:'GET',headers:{}},anonymous);
  assert.deepEqual([anonymous.code,loads],[401,0]);
  const authenticated = response();
  await adapter({originalUrl:rankingPath,method:'GET',headers:{authorization:'Bearer '+'a'.repeat(35)}},authenticated);
  assert.deepEqual([authenticated.code,loads],[403,1]);
});

test('the actual release bridge sends email and company-code credentials only in the header to the official route', async () => {
  const dataUrl = text => 'data:text/javascript;base64,'+Buffer.from(text).toString('base64');
  const view = dataUrl(readCandidate('ranking/verified-dual-count-view.mjs'));
  const period = dataUrl(readCandidate('ranking/verified-joint-month-http-bridge.mjs').toString()
    .replace('./verified-dual-count-view.mjs',view));
  const {createPublishedPartnerCountBridge,createPublishedPartnerCodeCountBridge} = await import(
    dataUrl(assets.get(bridgePath).toString().replace('./verified-joint-month-http-bridge.mjs',period)));
  const mockDate = '2026-11-18';
  const mockToken = 't'.repeat(43);
  const calls = [];
  const fetcher = async (address,options) => {
    calls.push({address,options});
    return new Response(JSON.stringify({schema:'nico-published-partner-count-tab-v1',role:'partner_owner',unit:'件',
      period:'day',range:{start:mockDate,end:mockDate},readTime:mockDate+'T09:00:00Z',tab:'product',
      rows:[{rank:1,name:'検証商材',count:5}]}),{headers:{'content-type':'application/json'}});
  };
  const mail = createPublishedPartnerCountBridge({featureEnabled:true,fetcher,getWorkspaceCompanyId:()=> 'fixture-company',
    auth:{currentUser:{uid:'fixture',emailVerified:true,getIdToken:async()=>mockToken}}});
  const code = createPublishedPartnerCodeCountBridge({featureEnabled:true,serverGuardVerified:true,fetcher,
    getCodeSessionToken:()=>mockToken});
  for (const bridge of [mail,code]) assert.equal((await bridge.load({tab:'product',day:mockDate})).rows[0].count,5);
  for (const {address,options} of calls) {
    const url = new URL(address);
    assert.equal(url.origin+url.pathname,origin+rankingPath);
    assert.equal(options.headers.Authorization,'Bearer '+mockToken);
    assert.equal(options.cache,'no-store');
    assert.equal(options.credentials,'omit');
    assert.ok(!address.includes(mockToken));
  }
  assert.equal(new URL(calls[0].address).searchParams.get('workspaceCompanyId'),'fixture-company');
  assert.equal(new URL(calls[1].address).searchParams.has('workspaceCompanyId'),false);
});
