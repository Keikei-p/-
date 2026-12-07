import {createPublicKey, verify} from 'node:crypto';
import {canonical, collect, fingerprint} from '../readonly-backup/backup.mjs';

const schema = 'nico-business-write-evidence-v1';
const documentTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,9}))?Z$/;
const commitIdPattern = /^[A-Za-z0-9_.:-]{1,160}$/;
const correctionFields = ['memberNameSnapshot', 'teamId', 'teamNameSnapshot', 'workLocation',
  'results', 'totalCount', 'totalRevenue', 'reportStatus'];
const legacyCorrectionDefaults = {
  memberNameSnapshot: {stringValue: ''},
  teamId: {nullValue: null},
  teamNameSnapshot: {stringValue: ''},
  workLocation: {stringValue: ''},
  results: {mapValue: {}},
  totalCount: {integerValue: '0'},
  totalRevenue: {integerValue: '0'},
  reportStatus: {stringValue: 'submitted'}
};

function requireEvidence(condition, reason) {
  if (!condition) throw Error('CONTINUITY_' + reason);
}

function timeKey(value) {
  const parts = typeof value === 'string' && documentTimestamp.exec(value);
  const wholeSeconds = parts && value.slice(0, 19);
  const epoch = wholeSeconds && Date.parse(wholeSeconds + 'Z');
  requireEvidence(parts && Number.isFinite(epoch) &&
    new Date(epoch).toISOString().startsWith(wholeSeconds), 'INVALID_TIME');
  return wholeSeconds + '.' + (parts[1] ?? '').padEnd(9, '0');
}

/**
 * Add a single Firestore consistency selector to every request made by the
 * existing read-only inventory walker. Its own endpoint and budget validation
 * runs first, before the selector reaches this transport.
 */
export async function collectAtReadTime(getJson, {readTime, maxDocuments}) {
  requireEvidence(timeKey(readTime).endsWith('000'), 'SUB_MICROSECOND_SNAPSHOT_TIME');
  const snapshot = await collect((method, uri, body) => {
    if (method === 'POST') return getJson(method, uri, {...body, readTime});
    const url = new URL(uri);
    url.searchParams.set('readTime', readTime);
    return getJson(method, url.toString());
  }, {maxDocuments});
  return {...snapshot, readTime};
}

function stringField(document, name) {
  const value = document?.fields?.[name]?.stringValue;
  requireEvidence(typeof value === 'string' && value.length > 0 && !value.includes('/'),
    'INVALID_BUSINESS_IDENTITY');
  return value;
}

function recordKey(document) {
  const company = stringField(document, 'companyId');
  const uid = stringField(document, 'uid');
  const day = stringField(document, 'date');
  requireEvidence(/^\d{4}-\d{2}-\d{2}$/.test(day), 'INVALID_BUSINESS_DATE');
  return 'records/' + company + '_' + uid + '_' + day;
}

function validateRecordIdentity(documents, record, save) {
  // Existing records may use a legacy ID: the official UI retains their
  // original document ID. Compare logical identity as separate fields,
  // not the concatenated key (company/UID may contain underscores).
  requireEvidence(typeof record?.path === 'string' && /^records\/[^/]+$/.test(record.path)
    && record.after, 'UNEXPECTED_RECORD_KEY');
  const key = recordKey(record.after);
  const sameIdentity = other => ['companyId','uid','date'].every(name =>
    other?.fields?.[name]?.stringValue === record.after.fields[name].stringValue);
  const existing = documents.get(record.path);
  if (save) {
    requireEvidence(record.path === key, 'UNEXPECTED_RECORD_KEY');
  } else {
    requireEvidence(existing && sameIdentity(existing), 'HISTORICAL_IDENTITY_CHANGED');
    // Only the fields written by persistDailyRecord may change. Unknown
    // legacy fields and creation metadata are preserved, not normalized.
    const mutable = new Set([...correctionFields,'reportedAt','updatedByUid','updatedAt']);
    for (const name of new Set([...Object.keys(existing.fields),...Object.keys(record.after.fields)])) {
      if (mutable.has(name)) continue;
      requireEvidence(Object.hasOwn(existing.fields,name) === Object.hasOwn(record.after.fields,name) &&
        canonical(existing.fields[name]) === canonical(record.after.fields[name]), 'UNEXPECTED_RECORD_FIELD_CHANGE');
    }
  }
  for (const [path, other] of documents) {
    if (path !== record.path && /^records\/[^/]+$/.test(path)) {
      requireEvidence(!sameIdentity(other), 'DUPLICATE_LOGICAL_RECORD');
    }
  }
}

function writtenAt(document, commitTime, created) {
  requireEvidence(timeKey(document?.updateTime) === commitTime, 'INVALID_DOCUMENT_VERSION');
  if (created) requireEvidence(timeKey(document?.createTime) === commitTime, 'INVALID_DOCUMENT_CREATION');
}

function matchesCorrectionSide(history, side, document) {
  const fields = history.fields?.[side]?.mapValue?.fields;
  return fields && Object.keys(fields).length === correctionFields.length &&
    correctionFields.every(name => {
      const expected = document.fields[name] ?? (side === 'before' ? legacyCorrectionDefaults[name] : undefined);
      return fields[name] !== undefined && expected !== undefined &&
        canonical(fields[name]) === canonical(expected);
    });
}

function applyCommit(documents, commit, at) {
  const {kind, changes} = commit;
  const save = kind === 'record-create';
  requireEvidence((save || kind === 'record-correction') && Array.isArray(changes) &&
    changes.length === (save ? 1 : 2), 'UNSUPPORTED_BUSINESS_OPERATION');
  const [record, history] = changes;
  validateRecordIdentity(documents, record, save);
  const existing = documents.get(record.path);
  writtenAt(record.after, at, save);
  if (save) {
    requireEvidence(!existing && record.before === null, 'DUPLICATE_RECORD');
  } else {
    requireEvidence(existing && record.before && canonical(existing) === canonical(record.before),
      'RECORD_VERSION_MISMATCH');
    requireEvidence(timeKey(existing.createTime) === timeKey(record.after.createTime) &&
      canonical(existing.fields.createdByUid ?? null) === canonical(record.after.fields.createdByUid ?? null),
      'HISTORICAL_IDENTITY_CHANGED');
    requireEvidence(typeof history?.path === 'string' && /^recordCorrections\/[^/]+$/.test(history.path) &&
      history.before === null &&
      history.after && !documents.has(history.path), 'CORRECTION_HISTORY_NOT_APPENDED');
    writtenAt(history.after, at, true);
    requireEvidence(stringField(history.after, 'recordId') === record.path.slice('records/'.length) &&
      stringField(history.after, 'companyId') === stringField(record.after, 'companyId') &&
      stringField(history.after, 'recordUid') === stringField(record.after, 'uid') &&
      stringField(history.after, 'recordDate') === stringField(record.after, 'date') &&
      stringField(history.after, 'changedByUid') === stringField(record.after, 'updatedByUid'),
      'CORRECTION_HISTORY_WRONG_RECORD');
    requireEvidence(matchesCorrectionSide(history.after, 'before', existing) &&
      matchesCorrectionSide(history.after, 'after', record.after), 'CORRECTION_HISTORY_CONTENT_MISMATCH');
    documents.set(history.path, history.after);
  }
  documents.set(record.path, record.after);
}

/**
 * Reconcile the complete snapshots against an independently signed, complete
 * stream of authorized commits from the pinned evidence producer. The caller
 * supplies its reviewed public key and release attempt from trusted config.
 * This reads no production data and returns only an aggregate. A Firestore
 * correction document alone is never accepted as authorization.
 */
export function reconcileBusinessWriteWindow({before, after, evidence, signature, publicKey, attempt}) {
  const start = timeKey(before?.readTime);
  const end = timeKey(after?.readTime);
  const baseline = fingerprint(before);
  const final = fingerprint(after);
  requireEvidence(start < end && typeof attempt === 'string' && attempt.length > 0 &&
    evidence?.schema === schema && evidence.projectId === before.projectId && evidence.attempt === attempt &&
    evidence.start === before.readTime && evidence.end === after.readTime &&
    evidence.beforeSha256 === baseline && evidence.afterSha256 === final &&
    evidence.complete === true && Array.isArray(evidence.commits), 'UNBOUND_EVIDENCE');
  requireEvidence(typeof signature === 'string' && /^[A-Za-z0-9_-]{86}$/.test(signature), 'BAD_SIGNATURE');
  const key = createPublicKey(publicKey);
  requireEvidence(key.asymmetricKeyType === 'ed25519' &&
    verify(null, Buffer.from(canonical(evidence)), key, Buffer.from(signature, 'base64url')), 'BAD_SIGNATURE');

  const documents = new Map(before.documents.map(({path, value}) => [path, value]));
  const commitIds = new Set();
  let latest = start;
  for (const [index, commit] of evidence.commits.entries()) {
    const at = timeKey(commit?.committedAt);
    requireEvidence(commit.sequence === index + 1 && at >= latest && at > start && at <= end &&
      typeof commit.id === 'string' && commitIdPattern.test(commit.id) && !commitIds.has(commit.id),
      'INCOMPLETE_OR_DUPLICATE_COMMITS');
    commitIds.add(commit.id);
    applyCommit(documents, commit, at);
    latest = at;
  }

  const reconstructed = {...before, documents: [...documents].map(([path, value]) => ({path, value}))};
  requireEvidence(fingerprint(reconstructed) === final, 'UNEXPLAINED_DOCUMENT_CHANGES');
  return {authorizedCommits: commitIds.size, beforeSha256: baseline, afterSha256: final};
}
