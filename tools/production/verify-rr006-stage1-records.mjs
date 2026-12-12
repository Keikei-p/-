import { fingerprint, requireCondition as check, sha256 } from '../hosting/nico-release-003.mjs';

const project = 'sales-management-cc116';
const projectNumber = '904932511564';
const region = 'asia-northeast1';
const parent = `projects/${project}/locations/${region}`;
const functionName = 'getPartnerPublishedTabs';
const target = `${parent}/functions/${functionName}`;
const serviceName = `${parent}/services/getpartnerpublishedtabs`;
const revision = 'getpartnerpublishedtabs-00002-rox';
const revisionName = `${serviceName}/revisions/${revision}`;
const operationId = 'operation-1796920702113-6624a342395c7-49c6d64d-7ff24a32';
const operationName = `${parent}/operations/${operationId}`;
const buildId = '679bb2b3-141c-489d-be3e-ee2426d6c952';
const buildName = `projects/${projectNumber}/locations/${region}/builds/${buildId}`;
const bucket = `gcf-v2-sources-${projectNumber}-${region}`;
const object = `${functionName}/function-source.zip`;
const beforeGeneration = '1795911418955262';
const afterGeneration = '1796920703136014';
const flag = 'NICO_PARTNER_TAB_PUBLICATION_ENABLED';
const imageId = 'sales--management--cc116__asia--northeast1__get_partner_published_tabs';
const digest = 'sha256:b363ce3b344aad0d8681a6aea5a78a3f8ea8dde70524e1081c6b27d1ca99790a';
const imageRepository = `${region}-docker.pkg.dev/${project}/gcf-artifacts/${imageId}`;
const image = `${imageRepository}@${digest}`;
const dockerImages = `${parent}/repositories/gcf-artifacts/dockerImages/`;
const registryName = `${dockerImages}${imageId}@${digest}`;
const rulesRelease = `projects/${project}/releases/cloud.firestore`;
const hostingVersion = 'sites/nico-factory/versions/5bcb1cbd823f82c3';
const hash = /^[a-f0-9]{64}$/;
const functionsApi = 'https://cloudfunctions.googleapis.com/v2/';
const runApi = 'https://run.googleapis.com/v2/';
const urls = Object.freeze({
  inventory: `${functionsApi}projects/${project}/locations/-/functions?pageSize=100`,
  operation: functionsApi + operationName,
  build: 'https://cloudbuild.googleapis.com/v1/' + buildName,
  registry: 'https://artifactregistry.googleapis.com/v1/' + dockerImages + encodeURIComponent(`${imageId}@${digest}`),
  service: runApi + serviceName,
  revision: runApi + revisionName,
  rules: 'https://firebaserules.googleapis.com/v1/' + rulesRelease,
  hosting: 'https://firebasehosting.googleapis.com/v1beta1/sites/nico-factory/releases?pageSize=1',
});

const named = (actual, expected) => actual === expected ||
  actual === expected.replace(`projects/${project}/`, `projects/${projectNumber}/`);
const pinnedSource = (value, generation) => value?.bucket === bucket && value.object === object &&
  value.generation === generation;
const exactTime = value => {
  const parts = typeof value === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(value);
  const seconds = parts && Date.parse(parts[1] + 'Z');
  check(Number.isFinite(seconds) && new Date(seconds).toISOString() === parts[1] + '.000Z', 'RR006_STAGE1_TIME_INVALID');
  return BigInt(seconds) * 1000000n + BigInt((parts[2] ?? '').padEnd(9, '0'));
};

function protectedTarget(released, baseline) {
  const build = released?.buildConfig;
  const service = released?.serviceConfig;
  check(released?.name === target && released.state === 'ACTIVE' && named(service?.service, serviceName) &&
    service.revision === revision && service.environmentVariables?.[flag] === 'enabled' && build?.build === buildName &&
    pinnedSource(build.source?.storageSource, afterGeneration) &&
    pinnedSource(build.sourceProvenance?.resolvedStorageSource, afterGeneration), 'RR006_STAGE1_TARGET_MISMATCH');
  const original = structuredClone(released);
  delete original.updateTime;
  delete original.serviceConfig.revision;
  delete original.buildConfig.build;
  delete original.serviceConfig.environmentVariables[flag];
  original.buildConfig.source.storageSource.generation = beforeGeneration;
  original.buildConfig.sourceProvenance.resolvedStorageSource.generation = beforeGeneration;
  check(fingerprint(original) === baseline.protectedConfigSha256, 'RR006_STAGE1_PROTECTED_CONFIG_CHANGED');
}

function snapshot({ inventory, service, rules, hosting }, baseline) {
  const rows = inventory?.functions;
  const names = Object.keys(baseline.inventory);
  check(Array.isArray(rows) && rows.every(row => typeof row?.name === 'string') &&
    rows.length === names.length && !inventory.nextPageToken && !inventory.unreachable?.length,
  'RR006_STAGE1_INVENTORY_CHANGED');
  const functions = new Map(rows.map(row => [row.name, row]));
  check(functions.size === names.length &&
    names.every(name => functions.has(name)) &&
    names.filter(name => name !== target).every(name => fingerprint(functions.get(name)) === baseline.inventory[name]),
  'RR006_STAGE1_INVENTORY_CHANGED');
  protectedTarget(functions.get(target), baseline);
  const traffic = service?.trafficStatuses;
  const serving = Array.isArray(traffic) && traffic.filter(row => Number.isInteger(row?.percent) && row.percent > 0);
  check(named(service?.name, serviceName) && (service.reconciling === undefined || service.reconciling === false) &&
    named(service.latestReadyRevision, revisionName) && serving?.length === 1 && serving[0].percent === 100 &&
    traffic.every(row => row && (row.percent === undefined || (Number.isInteger(row.percent) && row.percent >= 0))) &&
    (serving[0].revision === revision || named(serving[0].revision, revisionName) ||
      (!serving[0].revision && serving[0].type === 'TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST')),
  'RR006_STAGE1_TRAFFIC_UNVERIFIED');
  check(rules?.name === rulesRelease && rules.rulesetName === baseline.ruleset &&
    rules.updateTime === baseline.rulesUpdateTime, 'RR006_STAGE1_RULES_CHANGED');
  const release = hosting?.releases?.[0];
  check(hosting?.releases?.length === 1 && /^sites\/nico-factory\/releases\/\d+$/.test(release?.name) &&
    release.version?.name === hostingVersion, 'RR006_STAGE1_HOSTING_CHANGED');
  // Compare the complete target and routing records across the evidence window.
  return fingerprint({ target: functions.get(target), service, rules, hosting: release });
}

function verifyOperation(operation, liveTarget) {
  const meta = operation?.metadata;
  const result = operation?.response;
  check(named(operation?.name, operationName) && operation.done === true && operation.error == null &&
    named(meta?.target, target) && /^update(?:function)?$/i.test(meta?.verb) &&
    result?.name === target && result.buildConfig?.build === buildName &&
    result.serviceConfig?.revision === revision &&
    pinnedSource(result.buildConfig?.sourceProvenance?.resolvedStorageSource, afterGeneration) &&
    pinnedSource(result.buildConfig?.source?.storageSource, afterGeneration) &&
    result.serviceConfig?.environmentVariables?.[flag] === 'enabled' &&
    typeof result.updateTime === 'string' && typeof liveTarget?.updateTime === 'string',
  'RR006_STAGE1_OPERATION_MISMATCH');
  // This interrupted operation's response is a historical snapshot, not the final
  // live record. Require the four individually observed timestamps, not a tolerance.
  // The independent review must verify these pins directly before any adoption.
  const start = exactTime(meta.createTime), end = exactTime(meta.endTime);
  const responseTime = exactTime(result.updateTime), liveTime = exactTime(liveTarget.updateTime);
  check(meta.createTime === '2026-12-10T16:38:23.179906662Z' &&
    meta.endTime === '2026-12-10T16:39:18.114482056Z' &&
    result.updateTime === '2026-12-10T16:38:23.182312042Z' &&
    liveTarget.updateTime === '2026-12-10T16:39:18.261833308Z' &&
    start <= responseTime && responseTime < end && end <= liveTime,
  'RR006_STAGE1_OPERATION_TIME_PIN_MISMATCH');
  return [start, end];
}

function verifyImmutable({operation, build, registry, liveRevision}, liveTarget) {
  const [operationStart, operationEnd] = verifyOperation(operation, liveTarget);
  const creators = Array.isArray(build?.steps) && build.steps.filter(step => step?.entrypoint === '/cnb/lifecycle/creator' ||
    step?.args?.[0] === '/cnb/lifecycle/creator');
  const isTargetImage = arg => arg === imageRepository || (typeof arg === 'string' &&
    arg.startsWith(imageRepository + ':') && /^[\w][\w.-]{0,127}$/.test(arg.slice(imageRepository.length + 1)));
  check(build?.name === buildName && build.id === buildId && build.projectId === project && build.status === 'SUCCESS' &&
    creators?.length === 1 && Array.isArray(creators[0].args) && creators[0].args.some(isTargetImage) &&
    !build.images?.length && !build.artifacts?.images?.length && !build.results?.images?.length,
  'RR006_STAGE1_BUILD_MISMATCH');
  // Some managed builds omit these fields. If present, a contrary pin is fatal.
  for (const pin of [build.source?.storageSource, build.sourceProvenance?.resolvedStorageSource]) {
    check(pin === undefined || pinnedSource(pin, afterGeneration), 'RR006_STAGE1_BUILD_SOURCE_CONFLICT');
  }
  check(named(registry?.name, registryName) && registry.uri === image, 'RR006_STAGE1_REGISTRY_MISMATCH');
  check(named(liveRevision?.name, revisionName) && liveRevision.containers?.length === 1 &&
    liveRevision.containers[0]?.image === image, 'RR006_STAGE1_REVISION_MISMATCH');
  const start = exactTime(build.startTime);
  const end = exactTime(build.finishTime);
  const uploaded = exactTime(registry.uploadTime);
  const created = exactTime(liveRevision.createTime);
  check(exactTime(build.createTime) >= operationStart && exactTime(build.createTime) <= start &&
    start <= uploaded && uploaded <= end && end < created && created <= operationEnd,
  'RR006_STAGE1_TIME_ORDER');
  return {start, end};
}

function checkSupplementalLogs(bytes, pins, {start, end}) {
  check(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= 65536 &&
    hash.test(pins?.sha256) && sha256(bytes) === pins.sha256, 'RR006_STAGE1_LOG_HASH_MISMATCH');
  let entries;
  try { entries = JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error('RR006_STAGE1_LOG_FORMAT'); }
  check(Array.isArray(entries) && entries.length === 2, 'RR006_STAGE1_LOG_COUNT');
  const byId = new Map(entries.map(entry => [entry?.insertId, entry]));
  check(typeof pins.sourceId === 'string' && /^[-\w]+129$/.test(pins.sourceId) &&
    typeof pins.imageId === 'string' && /^[-\w]+157$/.test(pins.imageId) && byId.size === 2, 'RR006_STAGE1_LOG_IDS');
  for (const [id, expectedHash, matchesContent] of [
    [pins.sourceId, pins.sourceLineSha256, line => line.includes(`${bucket}/${object}`) &&
      new RegExp(`(?<!\\d)${afterGeneration}(?!\\d)`).test(line)],
    [pins.imageId, pins.imageLineSha256, line => new RegExp(`${digest}(?![a-fA-F0-9])`).test(line)],
  ]) {
    const entry = byId.get(id);
    const line = entry?.textPayload ?? entry?.jsonPayload?.message;
    const labels = entry?.resource?.labels;
    check(entry?.logName?.startsWith(`projects/${project}/logs/`) && entry.resource?.type === 'build' &&
      labels?.build_id === buildId && labels.project_id === project && typeof line === 'string' &&
      !/[\r\n\u0000]/.test(line) && matchesContent(line) &&
      hash.test(expectedHash) && sha256(line) === expectedHash, 'RR006_STAGE1_LOG_ENTRY_MISMATCH');
    const time = exactTime(entry.timestamp);
    check(time >= start && time <= end, 'RR006_STAGE1_LOG_TIME');
  }
}

// Independent evidence reader. The caller must obtain the baseline and log pins
// from the held journal and approved audit originals. No release command imports
// this module. A matching result is evidence only, never checkpoint authority.
export async function verifyRr006StageOneRecords({ accessToken, baseline, logEvidence, logPins, fetchImpl = fetch }) {
  check(typeof accessToken === 'string' && accessToken.length > 0 && !/\s/.test(accessToken) &&
    hash.test(baseline?.protectedConfigSha256) && Object.keys(baseline?.inventory ?? {}).length === 24 &&
    Object.hasOwn(baseline.inventory, target) && Object.values(baseline.inventory).every(value => hash.test(value)) &&
    /^projects\/sales-management-cc116\/rulesets\/[\w-]+$/.test(baseline.ruleset), 'RR006_STAGE1_BASELINE_REQUIRED');
  exactTime(baseline.rulesUpdateTime);
  const read = async key => {
    try {
      const response = await fetchImpl(urls[key], {method:'GET', redirect:'error',
        signal:AbortSignal.timeout(25000), headers:{Authorization:`Bearer ${accessToken}`,'x-goog-user-project':project}});
      if (response.status === 200 && !response.redirected) return await response.json();
    } catch {
      // Avoid propagating request internals, response bodies or credentials.
    }
    throw new Error(`RR006_STAGE1_GET_FAILED ${key}`);
  };
  const readMany = async keys => Object.fromEntries(await Promise.all(keys.map(async key => [key, await read(key)])));
  const mutable = ['inventory', 'service', 'rules', 'hosting'];
  const first = await readMany(mutable);
  const firstSha256 = snapshot(first, baseline);
  const records = await readMany(['operation', 'build', 'registry', 'revision']);
  const times = verifyImmutable({...records,liveRevision:records.revision}, first.inventory.functions.find(fn => fn.name === target));
  checkSupplementalLogs(logEvidence, logPins, times);
  check(snapshot(await readMany(mutable), baseline) === firstSha256, 'RR006_STAGE1_LIVE_STATE_CHANGED');
  return {state:'EVIDENCE_MATCHED', releaseAuthorized:false, stage:1,
    operation:operationName, build:buildName, revision, image, liveStateSha256:firstSha256,
    previousGeneration:beforeGeneration, currentGeneration:afterGeneration, supplementalLogsSha256:logPins.sha256};
}
