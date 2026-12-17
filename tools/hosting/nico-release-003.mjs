import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {setTimeout as wait} from 'node:timers/promises';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const lock = JSON.parse(readFileSync(new URL('./nico-release-003-lock.json', import.meta.url)));
export const origin = 'https://nico-factory.web.app';
const api = 'https://firebasehosting.googleapis.com/v1beta1';
const site = 'sites/nico-factory';
const diagnostic = '/finance-boundary-four.html';
const index = '/index.html';
const bridge = '/ranking/published-partner-tab-client.mjs';
export const rankingPath = '/v1/owner-visible-counts';
export const directRanking = 'https://asia-northeast1-sales-management-cc116.cloudfunctions.net/getVerifiedJointCountRanking';
export const route = Object.freeze({glob: rankingPath, function: 'getVerifiedJointCountRanking', functionRegion: 'asia-northeast1'});
const versionPattern = /^sites\/nico-factory\/versions\/[a-f0-9]{16}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const confirmation = 'CONFIRM_NICO_HOSTING_RELEASE';
const appFlags = ['NICO_SAME_APP_JOINT_HTTP_ENABLED', 'NICO_PARTNER_TAB_UI_ENABLED', 'NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED'];
export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function requireCondition(condition, reason) {
  if (!condition) throw Error(reason);
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

export const fingerprint = value => sha256(JSON.stringify(canonical(value)));

function replaceOnce(source, before, after) {
  requireCondition(source.split(before).length === 2, 'PINNED_RELEASE_TRANSFORM_MISMATCH');
  return source.replace(before, after);
}

export function prepareAssets(readSource) {
  const assets = new Map();
  for (const [path, expectedHash] of Object.entries(lock.sourceAssets)) {
    let bytes = readSource(path.slice(1));
    requireCondition(Buffer.isBuffer(bytes) && sha256(bytes) === expectedHash, `CANDIDATE_ASSET_MISMATCH ${path}`);
    if (path === index) {
      let text = bytes.toString('utf8');
      for (const flag of appFlags) text = replaceOnce(text, `const ${flag} = false;`, `const ${flag} = true;`);
      // The existing joint loader uses the same-origin route in both roles.
      text = replaceOnce(text, `endpoint:"${directRanking}"`, `endpoint:"${origin}${rankingPath}"`);
      bytes = Buffer.from(text);
    }
    if (path === bridge) {
      bytes = Buffer.from(replaceOnce(bytes.toString('utf8'), `const API="${directRanking}";`, `const API="${origin}${rankingPath}";`));
    }
    assets.set(path, bytes);
  }
  requireCondition(assets.size === 25 && assets.has(index) && assets.has(bridge) && !assets.has(diagnostic), 'INVALID_OVERLAY_SCOPE');
  return assets;
}

export function updatedConfig(config) {
  requireCondition(config && !Array.isArray(config) && typeof config === 'object' &&
    (config.rewrites === undefined || Array.isArray(config.rewrites)), 'INVALID_HOSTING_CONFIG');
  requireCondition(!(config.rewrites ?? []).some(rule => rule.glob === rankingPath || rule.regex === rankingPath ||
    rule.regex === `^${rankingPath}$`), 'REWRITE_ALREADY_SET_REVIEW_REQUIRED');
  return {...config, rewrites: [route, ...(config.rewrites ?? [])]};
}

async function latest(request) {
  const reply = await request('GET', `${api}/${site}/releases?pageSize=1`);
  const release = reply.releases?.[0];
  requireCondition(reply.releases?.length === 1 && versionPattern.test(release?.version?.name) &&
    /^sites\/nico-factory\/releases\/\d+$/.test(release?.name), 'LIVE_RELEASE_UNVERIFIED');
  return {name: release.name, version: release.version.name};
}

async function readVersion(request, name) {
  requireCondition(versionPattern.test(name), 'INVALID_VERSION_NAME');
  const version = await request('GET', `${api}/${name}`);
  requireCondition(version.name === name && version.status === 'FINALIZED' && version.config, 'VERSION_NOT_FINALIZED');
  const files = new Map();
  const pageTokens = new Set();
  let token = '';
  do {
    requireCondition(typeof token === 'string' && !pageTokens.has(token) && pageTokens.size < 5, 'MANIFEST_PAGE_LOOP');
    pageTokens.add(token);
    const params = new URLSearchParams({pageSize: '1000'});
    if (token) params.set('pageToken', token);
    const page = await request('GET', `${api}/${name}/files?${params}`);
    requireCondition(Array.isArray(page.files), 'MANIFEST_UNAVAILABLE');
    for (const file of page.files) {
      requireCondition(file.status === 'ACTIVE' && typeof file.path === 'string' && file.path.startsWith('/') &&
        !files.has(file.path) && hashPattern.test(file.hash) && files.size < 57, 'UNEXPECTED_MANIFEST_ENTRY');
      files.set(file.path, file.hash);
    }
    token = page.nextPageToken ?? '';
  } while (token);
  return {config: version.config, files: Object.fromEntries(files)};
}

async function checkPublicBytes(publicGet, path, expected) {
  const response = await publicGet(origin + path);
  requireCondition(response.status === 200 && sha256(response.bytes) === expected, `PUBLIC_ASSET_MISMATCH ${path}`);
}

async function checkRanking(publicGet, url) {
  const response = await publicGet(url);
  requireCondition(response.status === 401 && /^application\/json\b/i.test(response.contentType) &&
    /\bno-store\b/i.test(response.cacheControl) && response.bytes.toString() === '{"error":"request_blocked"}',
  'RANKING_ROUTE_NOT_AUTH_GATED');
}

async function waitForPublicUpdate(check, pause) {
  for (let attempt = 0; ; attempt++) {
    try { return await check(); }
    catch (error) {
      if (attempt === 3) throw error;
      await pause(1500);
    }
  }
}

export async function planHosting({request, publicGet, assets}) {
  const live = await latest(request);
  requireCondition(live.version === lock.baselineVersion, 'LIVE_HOSTING_BASELINE_CHANGED');
  const baseline = await readVersion(request, live.version);
  requireCondition(Object.keys(lock.originalFiles).length === 33 &&
    fingerprint(baseline.files) === fingerprint(lock.originalFiles), 'LIVE_33_ASSET_HASHES_CHANGED');
  await checkPublicBytes(publicGet, diagnostic, lock.diagnosticSha256);
  await checkPublicBytes(publicGet, index, lock.liveIndexSha256);
  requireCondition(!Object.hasOwn(baseline.files, rankingPath), 'ROUTE_WOULD_BE_SHADOWED_BY_FILE');
  const files = {...baseline.files};
  const uploads = new Map();
  const raw = {};
  for (const [path, bytes] of assets) {
    requireCondition(Object.hasOwn(lock.sourceAssets, path) && (path === index) === Object.hasOwn(files, path), 'OVERLAY_COLLISION');
    const gzip = gzipSync(bytes, {level: 9});
    gzip[9] = 255;
    const digest = sha256(gzip);
    files[path] = digest;
    uploads.set(digest, gzip);
    raw[path] = sha256(bytes);
  }
  requireCondition(Object.keys(files).length === 57 && Object.keys(raw).length === 25 &&
    Object.entries(baseline.files).every(([path, hash]) => path === index || files[path] === hash), 'LIVE_ASSET_NOT_PRESERVED');
  const config = updatedConfig(baseline.config);
  const plan = {candidate: lock.candidate, live, original: baseline.files, previousConfig: baseline.config, config, raw};
  requireCondition((await latest(request)).name === live.name, 'LIVE_RELEASE_CHANGED_DURING_PLAN');
  return {plan, planHash: fingerprint(plan), files, uploads};
}

// Budget authorization is supplied only through the existing authenticated Owner
// approval path. It does not replace invoice, freshness, reserve or cost review.
export function budgetAuthorizationMode(cost) {
  const auth=cost?.budgetAuthorization;
  if(auth===undefined)return Number.isSafeInteger(cost?.approvedCeiling)&&cost.approvedCeiling>=0?'legacy':null;
  if(!auth||typeof auth!=='object'||Array.isArray(auth)||
    Object.keys(auth).sort().join(',')!=='mode,ownerCommentId,project,scope')return null;
  return auth.mode==='uncapped-owner-approved'&&auth.ownerCommentId==='7672537233'&&
    auth.project==='sales-management-cc116'&&auth.scope==='nico-rr006-release-recovery'&&
    cost.approvedCeiling===null?'uncapped':null;
}
export function costBudgetSatisfied(cost) {
  const mode=budgetAuthorizationMode(cost);
  return mode!==null&&[cost.incurred,cost.remainingWithRollback].every(x=>Number.isSafeInteger(x)&&x>=0)&&
    Number.isSafeInteger(cost.incurred+cost.remainingWithRollback)&&
    (mode==='uncapped'||cost.incurred+cost.remainingWithRollback<=cost.approvedCeiling);
}
// PR 851 grants budget policy only. Issue 832 still controls each operation.
// Never accept a serialized "verified" flag. Bind a live response to this process.
const verifiedBudgets = new WeakMap();
export function bindOwnerBudget(approval, journal, gh) {
  const cost = approval?.costJpy;
  if (!cost) return;
  verifiedBudgets.delete(cost);
  if (budgetAuthorizationMode(cost) !== 'uncapped') return;
  const comment = gh('repos/Keikei-p/-/issues/comments/7672537233');
  const binding = journal?.attemptBindingSha256;
  requireCondition(comment?.user?.login === 'Keikei-p' && comment.user.id === 313776214 &&
    comment.issue_url === 'https://api.github.com/repos/Keikei-p/-/issues/851' &&
    comment.id === 7672537233 && typeof comment.body === 'string' &&
    sha256(Buffer.from(comment.body,'utf8')) === '5637e43f119b77ca94b0d94aa0469aa80867d1e5185631f842108d9678e498c7' &&
    comment.body.includes('税込1,700円は撤廃') && comment.body.includes(cost.budgetAuthorization.project) &&
    hashPattern.test(binding ?? '') && binding === approval.releaseReadiness?.freshAttemptReview?.attemptBindingSha256,
    'RR006_OWNER_BUDGET_UNVERIFIED');
  verifiedBudgets.set(cost,{binding, digest:fingerprint(cost)});
}

export function ownerBudgetMatches(approval, binding) {
  const cost = approval?.costJpy;
  if (budgetAuthorizationMode(cost) !== 'uncapped') return false;
  const proof = verifiedBudgets.get(cost);
  return !!proof && proof.binding === binding && proof.digest === fingerprint(cost);
}

export function checkApproval(approval, planHash) {
  requireCondition(approval?.candidate === lock.candidate && approval.hostingPlanSha256 === planHash &&
    hashPattern.test(planHash) && approval.approvedForHosting === true && approval.recurringCostAdded === false &&
    ['finance', 'existingAccountsAndRealSaves', 'physicalDevicesAndOldPwa', 'backupRestoreAndOriginalData',
      'fixedSourcesAndFunctionStages', 'authenticatedRankingAndTabs', 'independentReview', 'costReview']
      .every(key => typeof approval.evidence?.[key] === 'string' && approval.evidence[key].trim().length > 0) &&
    Number.isFinite(approval.costJpy?.incurred) && approval.costJpy.incurred >= 0 &&
    Number.isFinite(approval.costJpy?.remainingWithRollback) && approval.costJpy.remainingWithRollback >= 0 &&
    costBudgetSatisfied(approval.costJpy) &&
    (budgetAuthorizationMode(approval.costJpy) === 'legacy' ||
      ownerBudgetMatches(approval,approval.releaseReadiness?.freshAttemptReview?.attemptBindingSha256)),
  'RELEASE_APPROVAL_OR_COST_EVIDENCE_MISMATCH');
}

async function freshHostingCheckpoint(operation,journal,scope) {
  const {freshReleaseSave}=await import('../production/nico-release-003-functions.mjs');
  const save=freshReleaseSave(operation,journal,scope);
  return async state=>{
    journal.hosting=state;
    await save(journal);
  };
}

export async function releaseHosting({request, publicGet, assets, expectedPlanHash, manual, approval, verifyFunctions, journal, scope, log = () => {}, pause = wait}) {
  requireCondition(manual === confirmation && hashPattern.test(expectedPlanHash), 'MANUAL_HOSTING_CONFIRMATION_REQUIRED');
  checkApproval(approval, expectedPlanHash);
  const fresh=Boolean(journal?.attemptBinding)||approval.releaseReadiness?.attempt==='rr006-20261210';
  const checkpoint=fresh?await freshHostingCheckpoint('hosting-apply',journal,scope):async()=>{};
  if(fresh)requireCondition(journal.attemptBinding.hostingPlanSha256===expectedPlanHash&&
    journal.rules?.state==='RULES_VERIFIED'&&journal.done.length===(journal.attemptBinding.predecessorAttemptBindingSha256?11:9)&&!journal.pending&&
    !journal.hosting,'FRESH_HOSTING_PREREQUISITES_REQUIRED');
  const {plan, planHash, files, uploads} = await planHosting({request, publicGet, assets});
  requireCondition(planHash === expectedPlanHash, 'APPROVED_PLAN_MISMATCH');
  await verifyFunctions();
  await checkRanking(publicGet, directRanking + rankingPath);
  requireCondition((await latest(request)).name === plan.live.name, 'LIVE_RELEASE_CHANGED_BEFORE_CREATE');
  const label = planHash.slice(0, 63);
  await checkpoint({pending:'CREATING',rollback:plan.live.version,baselineRelease:plan.live.name,planHash});
  const labels={nico_release_plan:label,...(fresh?{nico_release_attempt:'rr006-20261210'}:{})};
  const created = await request('POST', `${api}/${site}/versions`, {config:plan.config,labels});
  requireCondition(versionPattern.test(created?.name) && created.status === 'CREATED', 'CREATED_VERSION_UNVERIFIED');
  await checkpoint({pending:'PREPARING',version:created.name,rollback:plan.live.version,baselineRelease:plan.live.name,planHash});
  log(`CREATED_NOT_LIVE ${created.name}`);
  const populated = await request('POST', `${api}/${created.name}:populateFiles`, {files});
  const needed = populated?.uploadRequiredHashes ?? [];
  requireCondition(Array.isArray(needed) && new Set(needed).size === needed.length &&
    needed.every(hash => uploads.has(hash)), 'EXISTING_LIVE_BLOB_NOT_REUSABLE');
  if (needed.length) {
    const expectedUpload = `https://upload-firebasehosting.googleapis.com/upload/${created.name}/files`;
    requireCondition(populated.uploadUrl === expectedUpload, 'UNEXPECTED_UPLOAD_URL');
    for (const hash of needed) await request('POST', `${expectedUpload}/${hash}`, uploads.get(hash));
  }
  await request('PATCH', `${api}/${created.name}?updateMask=status`, {status: 'FINALIZED'});
  const finalized = await readVersion(request, created.name);
  requireCondition(fingerprint(finalized.files) === fingerprint(files) &&
    fingerprint(finalized.config) === fingerprint(plan.config), 'FINALIZED_VERSION_DIFFERS_FROM_PLAN');
  await checkRanking(publicGet, directRanking + rankingPath);
  await verifyFunctions();
  requireCondition((await latest(request)).name === plan.live.name, 'LIVE_RELEASE_CHANGED_BEFORE_PUBLISH');
  await checkpoint({pending:'PUBLISHING',version:created.name,rollback:plan.live.version,baselineRelease:plan.live.name,planHash});
  log(`PUBLISH_ATTEMPT ${created.name} ROLLBACK_BASELINE ${plan.live.version}`);
  const reply = await request('POST', `${api}/${site}/releases?versionName=${encodeURIComponent(created.name)}`, {});
  requireCondition(reply?.version?.name === created.name && (await latest(request)).version === created.name, 'PUBLISH_RESULT_UNVERIFIED');
  await waitForPublicUpdate(async () => {
    await checkPublicBytes(publicGet, diagnostic, lock.diagnosticSha256);
    await checkPublicBytes(publicGet, index, plan.raw[index]);
    await checkPublicBytes(publicGet, bridge, plan.raw[bridge]);
    await checkRanking(publicGet, origin + rankingPath);
  }, pause);
  await checkpoint({released:created.name,rollback:plan.live.version,planHash});
  return {...(fresh?{state:'HOSTING_RELEASED'}:{}),released:created.name,rollback:plan.live.version,planHash,files:Object.keys(files).length};
}

export async function rollbackHosting({request, publicGet, expectedCurrent, expectedPlanHash, manual, journal, scope, log = () => {}, pause = wait}) {
  requireCondition(manual === 'CONFIRM_NICO_HOSTING_ROLLBACK' && versionPattern.test(expectedCurrent) &&
    expectedCurrent !== lock.baselineVersion && hashPattern.test(expectedPlanHash), 'MANUAL_HOSTING_ROLLBACK_CONFIRMATION_REQUIRED');
  const live = await latest(request);
  requireCondition(live.version === expectedCurrent, 'ROLLBACK_LIVE_VERSION_CHANGED');
  const current = await request('GET', `${api}/${expectedCurrent}`);
  requireCondition(current.name === expectedCurrent && current.labels?.nico_release_plan === expectedPlanHash.slice(0, 63), 'ROLLBACK_VERSION_NOT_FROM_APPROVED_PLAN');
  const fresh=Boolean(journal?.attemptBinding)||current.labels?.nico_release_attempt==='rr006-20261210';
  const checkpoint=fresh?await freshHostingCheckpoint('hosting-rollback',journal,scope):async()=>{};
  if(fresh)requireCondition(journal.hosting?.released===expectedCurrent&&!journal.hosting.pending&&
    journal.hosting.planHash===expectedPlanHash&&journal.hosting.rollback===lock.baselineVersion,
    'FRESH_HOSTING_ROLLBACK_CHECKPOINT_REQUIRED');
  const baseline = await readVersion(request, lock.baselineVersion);
  requireCondition(fingerprint(baseline.files) === fingerprint(lock.originalFiles), 'ROLLBACK_33_ASSETS_CHANGED');
  requireCondition((await latest(request)).name === live.name, 'ROLLBACK_LIVE_RELEASE_CHANGED');
  await checkpoint({pending:'ROLLING_BACK',released:expectedCurrent,rollback:lock.baselineVersion,planHash:expectedPlanHash});
  log(`ROLLBACK_ATTEMPT ${expectedCurrent} -> ${lock.baselineVersion}`);
  const reply = await request('POST', `${api}/${site}/releases?versionName=${encodeURIComponent(lock.baselineVersion)}`, {});
  requireCondition(reply?.version?.name === lock.baselineVersion && (await latest(request)).version === lock.baselineVersion, 'ROLLBACK_RESULT_UNVERIFIED');
  await waitForPublicUpdate(async () => {
    await checkPublicBytes(publicGet, diagnostic, lock.diagnosticSha256);
    await checkPublicBytes(publicGet, index, lock.liveIndexSha256);
  }, pause);
  await checkpoint({rolledBackTo:lock.baselineVersion,planHash:expectedPlanHash});
  return {...(fresh?{state:'HOSTING_ROLLED_BACK'}:{}),rolledBackTo:lock.baselineVersion};
}

// The existing manual Workflow remains the only production Hosting writer.
export async function runCompatibleHosting({coordinator,bundle,initialJournal,approval,authorization,
  expectedGeneration,operation,functionRequest,request,publicGet,assets,expectedPlanHash,expectedCurrent,manual,log,pause,readOwnerComment,approvalId,dispatchTicket}){
  const {validateFreshApproval,verifyCompatibleFinalInventory,prepareIsolatedBusinessTicket,validateHostingDispatchClaim}=await import('../production/nico-release-003-functions.mjs');
  requireCondition(bundle.plan.schema==='nico-compatible-functions-plan-v1'&&
    ['release','rollback'].includes(operation)&&/^[1-9][0-9]*$/.test(expectedGeneration??''),
    'COMPATIBLE_HOSTING_OPERATION_REQUIRED');
  validateFreshApproval({...authorization,approval,bundle,journal:initialJournal});
  checkApproval(approval,expectedPlanHash);
  const observed=await coordinator.read();
  requireCondition(observed.generation===expectedGeneration&&observed.state.phase==='idle','RELEASE_JOURNAL_STALE_OR_BUSY');
  const j=observed.state.journal;
  requireCondition(j.attemptBindingSha256===initialJournal.attemptBindingSha256&&
    j.attemptBinding.hostingPlanSha256===expectedPlanHash,'COMPATIBLE_HOSTING_BINDING_MISMATCH');
  let isolatedFinalBusiness;
  const verify=journal=>verifyCompatibleFinalInventory({request:functionRequest,bundle,journal,approval,authorization,isolatedFinalBusiness});
  if(operation==='release'){
    requireCondition(manual===confirmation&&!j.hosting,'FRESH_HOSTING_PREREQUISITES_REQUIRED');
    let dispatchAuthority;
    if(approval.hostingSuccessor!==undefined){
      dispatchAuthority={approval,approvalId,ticket:dispatchTicket};
      validateHostingDispatchClaim({state:observed.state,...dispatchAuthority});
    }else requireCondition(!dispatchTicket&&!observed.state.hostingDispatch,'HOSTING_DISPATCH_SCOPE_MISMATCH');
    const final=approval.finalBusiness;
    if(final?.mode==='isolated-plus-live-readonly-v1'){
      requireCondition(Object.keys(final).sort().join(',')==='mode,stageCommentId'&&
        j.done.length===11&&typeof readOwnerComment==='function','ISOLATED_FINAL_BUSINESS_PIN_REQUIRED');
      isolatedFinalBusiness=await prepareIsolatedBusinessTicket({request:functionRequest,bundle,initialJournal,approval,authorization,
        expectedGeneration,stageCommentId:final.stageCommentId,readOwnerComment,dispatchAuthority});
    }
    await verify(j);
    return coordinator.run('hosting-apply',expectedGeneration,({journal,scope})=>
      releaseHosting({request,publicGet,assets,expectedPlanHash,manual,approval,journal,scope,log,pause,
        verifyFunctions:()=>verify(journal)}),dispatchAuthority);
  }
  requireCondition(!dispatchTicket,'HOSTING_DISPATCH_SCOPE_MISMATCH');
  requireCondition(manual==='CONFIRM_NICO_HOSTING_ROLLBACK'&&approval.approvedForCompatibleRecovery===true&&
    versionPattern.test(expectedCurrent??'')&&j.hosting?.released===expectedCurrent&&!j.hosting.pending&&j.hosting.planHash===expectedPlanHash&&
    j.hosting.rollback===lock.baselineVersion,'FRESH_HOSTING_ROLLBACK_CHECKPOINT_REQUIRED');
  return coordinator.run('hosting-rollback',expectedGeneration,({journal,scope})=>
    rollbackHosting({request,publicGet,expectedCurrent,expectedPlanHash,manual,journal,scope,log,pause}));
}

export async function reconcileInterruptedHosting({request,operation,journal}){
  const pending=journal.hosting;
  const forward=operation==='hosting-apply';
  const rollback=operation==='hosting-rollback';
  const expected=forward?pending?.version:pending?.rollback;
  requireCondition((forward&&pending?.pending==='PUBLISHING'||rollback&&pending?.pending==='ROLLING_BACK')&&
    versionPattern.test(expected??'')&&pending.rollback===lock.baselineVersion&&
    pending.planHash===journal.attemptBinding?.hostingPlanSha256,'HOSTING_RECONCILIATION_STATE_UNVERIFIED');
  const current=await latest(request);
  if(current.version!==expected)return {state:'UNKNOWN'};
  const content=await request('GET',`${api}/${expected}`);
  requireCondition(content?.name===expected&&content.status==='FINALIZED'&&
    (!forward||content.labels?.nico_release_plan===pending.planHash.slice(0,63)&&
      content.labels?.nico_release_attempt==='rr006-20261210'),'HOSTING_RECONCILIATION_VERSION_UNVERIFIED');
  if(rollback){
    const baseline=await readVersion(request,expected);
    requireCondition(fingerprint(baseline.files)===fingerprint(lock.originalFiles),'ROLLBACK_33_ASSETS_CHANGED');
  }
  const after=await latest(request);
  if(after.name!==current.name||after.version!==current.version)return {state:'UNKNOWN'};
  const hosting=forward?{released:expected,rollback:pending.rollback,planHash:pending.planHash}:
    {rolledBackTo:expected,planHash:pending.planHash};
  return {state:'RECONCILED',operation,previousJournalSha256:fingerprint(journal),
    evidenceSha256:fingerprint({operation,release:current,version:expected}),
    journal:{...journal,hosting:{...hosting,publicVerificationPending:true}}};
}

// A completed rollback may have lost its final public verification response.
// This never creates a version or release. The caller retains the old
// checkpoint until both the original manifest and public bytes are verified.
export async function verifyRecoveredHostingRollback({request,publicGet,journal}){
  const pending=journal.hosting;
  requireCondition(pending?.rolledBackTo===lock.baselineVersion&&
    pending.publicVerificationPending===true&&!pending.pending&&
    pending.planHash===journal.attemptBinding?.hostingPlanSha256,
    'HOSTING_RECOVERED_ROLLBACK_REQUIRED');
  const before=await latest(request);
  requireCondition(before.version===lock.baselineVersion,'ROLLBACK_LIVE_VERSION_CHANGED');
  const baseline=await readVersion(request,before.version);
  requireCondition(fingerprint(baseline.files)===fingerprint(lock.originalFiles),'ROLLBACK_33_ASSETS_CHANGED');
  await checkPublicBytes(publicGet,diagnostic,lock.diagnosticSha256);
  await checkPublicBytes(publicGet,index,lock.liveIndexSha256);
  const after=await latest(request);
  requireCondition(after.name===before.name&&after.version===before.version,'ROLLBACK_LIVE_RELEASE_CHANGED');
  return {state:'HOSTING_ROLLBACK_PUBLIC_VERIFIED',release:after.name,version:after.version,
    evidenceSha256:fingerprint({release:after,manifest:fingerprint(baseline.files),
      diagnostic:lock.diagnosticSha256,index:lock.liveIndexSha256}),writes:0};
}

export function readCandidate(path) {
  return execFileSync('git', ['-c', 'safe.directory='+root, '-C', root, 'cat-file', 'blob', `${lock.candidate}:${path}`],
    {maxBuffer: 4 * 1024 * 1024, stdio: ['ignore','pipe','ignore']});
}

export async function publicGet(url) {
  requireCondition(url.startsWith(`${origin}/`) || url === directRanking || url === directRanking + rankingPath, 'UNKNOWN_PUBLIC_URL');
  const response = await fetch(url, {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(25000),
    headers:{'Cache-Control':'no-cache'}});
  return {status: response.status, bytes: Buffer.from(await response.arrayBuffer()),
    contentType:response.headers.get('content-type') ?? '', cacheControl:response.headers.get('cache-control') ?? ''};
}

export function hostingTransport(getToken, writable = false) {
  return async (method, url, body) => {
    const target = new URL(url);
    const management = target.origin === new URL(api).origin && target.pathname.startsWith(`/v1beta1/${site}/`);
    const upload = target.origin === 'https://upload-firebasehosting.googleapis.com' &&
      new RegExp(`^/upload/${site}/versions/[a-f0-9]{16}/files/[a-f0-9]{64}$`).test(target.pathname);
    requireCondition((management || upload) && (method === 'GET' || writable), 'UNAPPROVED_HOSTING_REQUEST');
    const headers = {Authorization:`Bearer ${await getToken()}`, 'x-goog-user-project':'sales-management-cc116'};
    if (body !== undefined) headers['Content-Type'] = upload ? 'application/octet-stream' : 'application/json';
    const response = await fetch(url, {method, headers, redirect:'error', signal:AbortSignal.timeout(60000),
      body:body === undefined || upload ? body : JSON.stringify(body)});
    requireCondition(response.ok, `HOSTING_API_${method}_${response.status}`);
    const content = await response.text();
    return content && !upload ? JSON.parse(content) : {};
  };
}

function ownerApproval(file) {
  const comment = JSON.parse(readFileSync(file, 'utf8'));
  requireCondition(comment.user?.login === 'Keikei-p' &&
    /^https:\/\/api\.github\.com\/repos\/Keikei-p\/-\/issues\/832$/i.test(comment.issue_url ?? ''), 'OWNER_ISSUE_APPROVAL_REQUIRED');
  return JSON.parse(comment.body.trim());
}

// Compatible Hosting uses the same exact Owner comment and private bytes reader
// as Functions. Inline approvals still use the canonical legacy transport.
// The existing manual main-only workflow and downstream approval gates are unchanged.
export async function compatibleHostingOwnerApproval(comment,id,request,readOwnerFunctionsApproval) {
  requireCondition(/^[1-9]\d*$/.test(id??'')&&comment?.user?.login==='Keikei-p'&&
    comment.user.id===313776214&&String(comment.id)===id&&
    comment.issue_url==='https://api.github.com/repos/Keikei-p/-/issues/832',
    'OWNER_ISSUE_APPROVAL_REQUIRED');
  const pin=JSON.parse(comment.body.trim());
  const binding=pin?.schema==='nico-rr006-private-owner-approval-v1'?pin.binding:
    pin?.releaseReadiness?.freshAttemptReview?.attemptBindingSha256;
  return readOwnerFunctionsApproval(comment,id,binding,'release',request);
}

async function main() {
  const [mode, approvalFile] = process.argv.slice(2);
  const assets = mode === 'rollback' ? undefined : prepareAssets(readCandidate);
  if (mode === 'offline') {
    console.log(JSON.stringify({candidate:lock.candidate, route, raw:Object.fromEntries([...assets].map(([path,bytes]) => [path,sha256(bytes)]))}));
    return;
  }
  requireCondition(['plan','release','rollback'].includes(mode), 'UNKNOWN_MODE');
  if (mode !== 'plan') {
    requireCondition(process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_REF === 'refs/heads/main' &&
      process.env.GITHUB_REPOSITORY === 'Keikei-p/-' && process.env.GITHUB_WORKFLOW === 'NICO shared Hosting release 003', 'MAIN_MANUAL_WORKFLOW_ONLY');
  }
  let getToken;
  if (mode === 'plan') {
    const command = process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud';
    const token = execFileSync(command, ['auth','application-default','print-access-token','--quiet'],
      {encoding:'utf8', stdio:['ignore','pipe','ignore'], shell:process.platform === 'win32'}).trim();
    requireCondition(token.length > 30 && !/\s/.test(token), 'OPERATOR_ADC_REQUIRED');
    getToken = () => token;
  } else {
    const require = createRequire(new URL('../../functions/package.json', import.meta.url));
    const credential = require('firebase-admin/app').applicationDefault();
    getToken = async () => (await credential.getAccessToken()).access_token;
  }
  const request = hostingTransport(getToken, mode !== 'plan');
  const options = {request, publicGet, assets, expectedPlanHash:process.env.NICO_PLAN_HASH ?? '',
    expectedCurrent:process.env.NICO_EXPECTED_CURRENT ?? '', manual:process.env.NICO_CONFIRMATION, log:console.log};
  if(mode!=='plan'&&process.env.NICO_JOURNAL_GENERATION){
    const {functionTransport,readCompatibleHostingEvidence,freshReleaseCoordinator,readRecoveryLineageAuthorities,readHistoricalOwnerHandoff,readOwnerFunctionsApproval}=await import('../production/nico-release-003-functions.mjs');
    const functionRequest=async(...args)=>functionTransport(await getToken(),false)(...args);
    const approval=await compatibleHostingOwnerApproval(JSON.parse(readFileSync(approvalFile,'utf8')),process.env.NICO_APPROVAL_ID,functionRequest,readOwnerFunctionsApproval);
    const gh=endpoint=>JSON.parse(execFileSync('gh',['api',endpoint],{encoding:'utf8',stdio:['ignore','pipe','ignore']}));
    const git=(...args)=>execFileSync('git',['-C',root,...args],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
    const evidence=await readCompatibleHostingEvidence(functionRequest,approval);
    let reviewedPr;
    if(approval.isolatedRunnerMigration){
      const {validateIsolatedMigrationCheckout}=await import('../production/rr006-isolated-runner-migration.mjs');
      // Shallow Actions checkouts need the three immutable review commits for
      // ancestry and exact path checks, not a new build or production write.
      const reviewedRunner=approval.isolatedRunnerMigration.reviewedRunnerSha;
      requireCondition(/^[a-f0-9]{40}$/.test(reviewedRunner??''),'ISOLATED_MIGRATION_REVIEWED_SHA_REQUIRED');
      const shallow=git('rev-parse','--is-shallow-repository');
      requireCondition(['true','false'].includes(shallow),'ISOLATED_MIGRATION_REPOSITORY_REQUIRED');
      const successor=approval.hostingSuccessor;
      const successorRefs=successor?[successor.priorMainSha,successor.reviewedHead,successor.mergedMainSha]:[];
      requireCondition(successorRefs.every(x=>/^[a-f0-9]{40}$/.test(x??'')),'HOSTING_SUCCESSOR_APPROVAL_REQUIRED');
      execFileSync('git',['-C',root,'fetch','--no-tags',...(shallow==='true'?['--unshallow']:[]),'origin',
        '628dc40bd39433cc6462292e1da65826191f06d3',
        'cc0cd5dc4fafbb43bc9f407fb0ef9bc705629bc0',
        '6648e45e9678bbc113bc5d72ba39230c431be016',reviewedRunner,...successorRefs],{stdio:['ignore','pipe','ignore']});
      reviewedPr=validateIsolatedMigrationCheckout({root,approval,git,gh,hosting:true,workflowSha:process.env.GITHUB_SHA,
        hostingSuccessorReviewBytes:evidence.hostingSuccessorReviewBytes});
    }else{
      reviewedPr=gh('repos/Keikei-p/-/pulls/849');
      const head=git('rev-parse','HEAD');
      requireCondition(head===process.env.GITHUB_SHA&&head===approval.rulesCutover?.reviewedMainSha&&
        reviewedPr.merged===true&&reviewedPr.merge_commit_sha===head&&
        gh('repos/Keikei-p/-/git/ref/heads/main').object?.sha===head&&
        git('rev-parse','HEAD^{tree}')===gh('repos/Keikei-p/-/git/commits/'+reviewedPr.head.sha).tree?.sha&&
        git('status','--porcelain','--untracked-files=no')==='','COMPATIBLE_HOSTING_REVIEWED_MAIN_REQUIRED');
      const reviews=gh('repos/Keikei-p/-/pulls/849/reviews?per_page=100');
      requireCondition(Array.isArray(reviews)&&reviews.length<100,'INDEPENDENT_REVIEW_INCOMPLETE');
      const latestReviews=new Map();
      for(const row of reviews)if(['APPROVED','CHANGES_REQUESTED','DISMISSED'].includes(row.state))latestReviews.set(row.user?.login,row);
      requireCondition(![...latestReviews.values()].some(row=>row.state==='CHANGES_REQUESTED'&&row.commit_id===reviewedPr.head.sha),
        'INDEPENDENT_REVIEW_CHANGES_REQUESTED');
    }

    const {bundle,initialJournal,reportBytes,billingBytes,recoveryDesignBytes,isolatedMigrationReviewBytes,isolatedAdoptionBytes,hostingSuccessorReviewBytes}=evidence;
    const coordinator=freshReleaseCoordinator(async(...args)=>functionTransport(await getToken(),false,true)(...args),bundle,initialJournal);
    bindOwnerBudget(approval,initialJournal,gh);
    const lineageAuthorities=await readRecoveryLineageAuthorities((await coordinator.read()).state.journal,approval,
      id=>readHistoricalOwnerHandoff(gh('repos/Keikei-p/-/issues/comments/'+id),id,initialJournal.attemptBindingSha256,functionRequest));
    const result=await runCompatibleHosting({...options,operation:mode,coordinator,bundle,initialJournal,approval,
      authorization:{reviewedPr,reportBytes,billingBytes,recoveryDesignBytes,lineageAuthorities,isolatedMigrationReviewBytes,isolatedAdoptionBytes,hostingSuccessorReviewBytes},expectedGeneration:process.env.NICO_JOURNAL_GENERATION,functionRequest,
      readOwnerComment:id=>gh('repos/Keikei-p/-/issues/comments/'+id),approvalId:process.env.NICO_APPROVAL_ID,
      dispatchTicket:process.env.NICO_DISPATCH_TICKET});
    console.log(JSON.stringify(result));
    return;
  }
  if (mode === 'plan') {
    const {plan, planHash, files} = await planHosting(options);
    console.log(JSON.stringify({plan, planHash, count:Object.keys(files).length, writes:0},null,2));
  } else if (mode === 'release') {
    const approval = ownerApproval(approvalFile);
    checkApproval(approval,options.expectedPlanHash);
    if (approval.costJpy.mode === 'paid-no-free-minutes') {
      requireCondition(typeof approval.rulesCutover?.reviewedMainSha === 'string' &&
        /^[a-f0-9]{40}$/.test(approval.rulesCutover.reviewedMainSha) &&
        process.env.GITHUB_SHA === approval.rulesCutover.reviewedMainSha, 'PAID_HOSTING_MAIN_SHA_MISMATCH');
    }
    const {verifyFinalInventory} = await import('../production/nico-release-003-functions.mjs');
    const verifyFunctions = async () => verifyFinalInventory(await getToken(),approval.finalFunctionsInventorySha256,
      approval.finalBusiness,approval);
    console.log(JSON.stringify(await releaseHosting({...options, approval,verifyFunctions})));
  } else {
    console.log(JSON.stringify(await rollbackHosting(options)));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    const message = error.message;
    console.error(`STOP ${/^[A-Z0-9_ /.-]+$/.test(message) ? message : 'RELEASE_OPERATION_UNVERIFIED'}; check live state before any retry`);
    process.exitCode = 1;
  });
}
