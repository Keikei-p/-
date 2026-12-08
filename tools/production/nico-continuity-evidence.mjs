import {createHash, createPublicKey, verify} from 'node:crypto';
import {canonical, collect, fingerprint} from '../readonly-backup/backup.mjs';

const schema = 'nico-business-write-evidence-v1';
const documentTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,9}))?Z$/;
const commitIdPattern = /^[A-Za-z0-9_.:-]{1,160}$/;
const partnerIdPattern = /^[A-Za-z0-9_-]{1,128}$/;
const partnerCategories = ['NURO','SBMNP','YMMNP','YM純新規','SB光・AIR','ウォーター','つばさ・HTB','太陽光・蓄電池AP','U-NEXT'];
const moneyLabel = /(?:単価|売上|収益|利益|報酬|価格|原価|キャッシュバック|[¥$€]|[0-9][0-9,.]*\s*(?:万|千)?円|cash[\s_-]*back|unit[\s_-]*price|revenue|profit|commission|(?:^|[^a-z])CB(?:$|[^a-z]))/i;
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

function applyPartnerWrite(documents, commit, at) {
  // Structural reconciliation of the reviewed service's three-document
  // transaction. Authentication and product-policy authorization must be
  // established independently by the trusted issuer, not by these fields.
  const ok = (condition, reason) => requireEvidence(condition, 'PARTNER_' + reason);
  const same = (a,b) => canonical(a) === canonical(b);
  const fields = v => v?.fields;
  const integer = (v, max = Number.MAX_SAFE_INTEGER) => {
    const raw = v?.integerValue;
    const n = Number(raw);
    ok(typeof raw === 'string' && /^(0|[1-9]\d*)$/.test(raw) &&
      Number.isSafeInteger(n) && n >= 0 && n <= max, 'INVALID_COUNT');
    return n;
  };
  const wire = n => ({integerValue:String(n)});
  const map = x => ({mapValue:Object.keys(x).length ? {fields:Object.fromEntries(Object.entries(x).map(([k,v])=>[k,wire(v)]))} : {}});
  const keys = partnerCategories;
  const splitKeys = ['SB光','SB AIR','旧未分類'];
  const sum = x => {
    const n = Object.values(x).reduce((a,b)=>a+b,0);
    ok(Number.isSafeInteger(n) && n>=0,'INVALID_TOTAL');
    return n;
  };
  const counts = (v, names, limit, max, idPattern) => {
    const x = v?.mapValue;
    ok(x && typeof x === 'object' && !Array.isArray(x) &&
      Object.keys(x).every(k=>k==='fields'), 'INVALID_LEDGER');
    const entries = Object.entries(x.fields ?? {});
    ok(entries.length<=limit && (!names || same(entries.map(([k])=>k).sort(),[...names].sort())) &&
      entries.every(([k])=>!['__proto__','constructor','prototype'].includes(k) &&
        (!idPattern || idPattern.test(k))),'INVALID_LEDGER_KEYS');
    return Object.fromEntries(entries.map(([k,n])=>[k,integer(n,max)]));
  };
  const ledger = (x,name,total,names,limit,max,idPattern) => {
    const value = counts(x[name],names,limit,max,idPattern);
    ok(sum(value)===integer(x[total]),'TOTAL_MISMATCH');
    return value;
  };
  const nullable = v => v===undefined || Object.hasOwn(v,'nullValue');
  const split = (v,n) => {
    const result = nullable(v) ? {'SB光':0,'SB AIR':0,'旧未分類':n} : counts(v,splitKeys,3,Number.MAX_SAFE_INTEGER);
    ok(sum(result)===n,'SPLIT_TOTAL_MISMATCH');return result;
  };
  const delta = (daily,prior,next,limit=Number.MAX_SAFE_INTEGER) => {
    const result={...daily};
    for(const k of new Set([...Object.keys(prior),...Object.keys(next)])){
      const n=(daily[k]??0)-(prior[k]??0)+(next[k]??0);
      ok((daily[k]??0)>=(prior[k]??0)&&Number.isSafeInteger(n)&&n>=0&&n<=limit,'AGGREGATE_DELTA_MISMATCH');
      result[k]=n;
    }
    return result;
  };
  const individual = (x,aggregate) => {
    if(!Object.hasOwn(x,'ownerProductCounts')&&!Object.hasOwn(x,'ownerProductTotalCount'))return {};
    const v=ledger(x,'ownerProductCounts','ownerProductTotalCount',null,aggregate?1000:200,aggregate?Number.MAX_SAFE_INTEGER:9999,/^[A-Za-z0-9_:-]{1,200}$/);
    ok(Object.keys(v).every(k=>!k.startsWith('legacyPartnerSku:')&&!k.startsWith('partnerPrivate:')),'INVALID_INDIVIDUAL_KEY');
    return v;
  };
  ok(Array.isArray(commit.changes)&&commit.changes.length===3,'ATOMIC_GROUP_REQUIRED');
  const [entry,summary,audit]=commit.changes;
  if (commit.kind === 'partner-category-submit' || commit.kind === 'partner-individual-submit') {
    const isIndividual=commit.kind==='partner-individual-submit';
    const old = fields(entry.before), next = fields(entry.after);
    const daily = fields(summary.before), nextDaily = fields(summary.after);
    const history = fields(audit.after);
    ok(next && nextDaily && history && (!old || daily), 'INVALID_FIELDS');
    for (const change of [entry,summary]) {
      const saved = documents.get(change.path);
      ok(same(saved??null,change.before) && change.after, 'VERSION_MISMATCH');
      writtenAt(change.after,at,!saved);
      if(saved)ok(timeKey(saved.createTime)===timeKey(change.after.createTime),'CREATION_CHANGED');
    }
    const company = stringField(entry.after,'companyId'), hub = stringField(entry.after,'hubCompanyId');
    const staff = stringField(entry.after,'staffId'), day = stringField(entry.after,'date');
    const id = /^[A-Za-z0-9_-]{1,128}$/;
    ok([company,hub,staff].every(value=>id.test(value)) && company!==hub && /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      entry.path===`companies/${company}/partnerWorkEntries/${day}__${staff}` &&
      summary.path===`companies/${hub}/partnerWorkCountDays/${day}/reports/${company}`,'PATH_MISMATCH');
    const zero=Object.fromEntries(keys.map(key=>[key,0]));
    const previous=old?ledger(old,'counts','totalCount',keys,9,9999):zero;
    const previousDaily=daily?ledger(daily,'counts','totalCount',keys,9,9999):zero;
    const incoming=ledger(next,'counts','totalCount',keys,9,9999);
    const aggregate=delta(previousDaily,previous,incoming);
    ok(same(ledger(nextDaily,'counts','totalCount',keys,9,Number.MAX_SAFE_INTEGER),aggregate),'AGGREGATE_DELTA_MISMATCH');
    const privateCounts=ledger(next,'privateCounts','privateTotalCount',null,100,9999,id);
    const priorPrivate=counts(old?.privateCounts??{mapValue:{}},null,100,9999,id);
    ok(Object.keys(priorPrivate).every(key=>Object.hasOwn(privateCounts,key)),'PRIVATE_HISTORY_CHANGED');
    const hasIndividual=row=>!!row&&(Object.hasOwn(row,'ownerProductCounts')||Object.hasOwn(row,'ownerProductTotalCount'));
    const individualRow={}, individualSummary={}, individualAudit={};
    if(isIndividual){
      // The original nine-category and private ledgers are not edited by
      // individual input. The signed issuer must separately verify publication
      // policy and the authenticated actor, including preserved OFF counts.
      ok(same(previous,incoming)&&same(priorPrivate,privateCounts),'INDIVIDUAL_LEGACY_CHANGE');
      ok(hasIndividual(next),'INDIVIDUAL_LEDGER_REQUIRED');
      const oldIndividual=individual(old??{},false),newIndividual=individual(next,false);
      ok(Object.keys(oldIndividual).every(key=>Object.hasOwn(newIndividual,key)),'INDIVIDUAL_HISTORY_REMOVED');
      const expected=delta(individual(daily??{},true),oldIndividual,newIndividual);
      ok(Object.keys(expected).length<=1000&&hasIndividual(nextDaily)&&same(individual(nextDaily,true),expected),'INDIVIDUAL_AGGREGATE_MISMATCH');
      const changed=Object.entries(newIndividual).some(([key,n])=>(oldIndividual[key]??0)!==n);
      ok(!old||!hasIndividual(old)||changed||
        !same(next.workLocation,old.workLocation??{stringValue:''}),'INDIVIDUAL_NO_WRITE_EXPECTED');
      Object.assign(individualRow,{ownerProductCounts:map(newIndividual),ownerProductTotalCount:wire(sum(newIndividual))});
      Object.assign(individualSummary,{ownerProductCounts:map(expected),ownerProductTotalCount:wire(sum(expected))});
      individualAudit.previousOwnerProductCounts=map(oldIndividual);
    }else{
      ok(![old,next].some(hasIndividual),'INDIVIDUAL_SUBMISSION_NOT_SUPPORTED');
    }
    const version=old?integer(old.version,998)+1:1;
    ok(integer(next.version,999)===version && audit.before===null && !documents.has(audit.path) &&
      audit.path===`companies/${company}/partnerWorkAudits/${day}__${staff}__v${version}`,'AUDIT_ID_OR_VERSION');
    writtenAt(audit.after,at,true);
    const stamp=next.updatedAt;
    ok(stamp?.timestampValue && timeKey(stamp.timestampValue)===at,'INVALID_STAMP');
    const actor=stringField(entry.after,'updatedByUid');
    const oldSplit=split(old?.sbBreakdown,previous['SB光・AIR']);
    const newSplit={...oldSplit,'旧未分類':incoming['SB光・AIR']-oldSplit['SB光']-oldSplit['SB AIR']};
    ok(newSplit['旧未分類']>=0,'SPLIT_HISTORY_CHANGED');
    const tracked=!nullable(old?.sbBreakdown)||!nullable(daily?.sbBreakdown);
    const updatedSplit=tracked?delta(split(daily?.sbBreakdown,previousDaily['SB光・AIR']),oldSplit,newSplit):undefined;
    if(updatedSplit)ok(sum(updatedSplit)===aggregate['SB光・AIR'],'SPLIT_TOTAL_MISMATCH');
    const identity={companyId:next.companyId,hubCompanyId:next.hubCompanyId,staffId:next.staffId,date:next.date};
    const parsedDay=new Date(day+'T00:00:00Z');
    ok(Number.isFinite(parsedDay.getTime())&&parsedDay.toISOString().slice(0,10)===day,'INVALID_DATE');
    if(old)ok(Object.keys(identity).every(key=>same(old[key],identity[key])),'ENTRY_IDENTITY');
    const dailyIdentity={source:{stringValue:'staff-entries-v1'},hubCompanyId:next.hubCompanyId,
      partnerCompanyId:next.companyId,date:next.date};
    if(daily)ok(Object.keys(dailyIdentity).every(key=>same(daily[key],dailyIdentity[key])),'SUMMARY_IDENTITY');
    const location=next.workLocation?.stringValue, name=next.staffNameSnapshot, team=next.teamIdSnapshot;
    const label=(value,max)=>typeof value==='string'&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value)&&!moneyLabel.test(value.normalize('NFKC'));
    ok(label(location,100)&&label(nextDaily.partnerName?.stringValue,80)&&nextDaily.partnerName.stringValue.trim() &&
      (name?.nullValue===null||label(name?.stringValue,60)&&/^[\p{L}\p{N} 　・ー（）()_.-]{1,60}$/u.test(name.stringValue))&&
      (team?.nullValue===null||id.test(team?.stringValue??'')),'INVALID_LABEL');
    if(old)ok(same(name,old.staffNameSnapshot??{nullValue:null})&&same(team,old.teamIdSnapshot??{nullValue:null}),'ATTRIBUTION_CHANGED');
    const row={...identity,counts:next.counts,totalCount:next.totalCount,privateCounts:map(privateCounts),
      privateTotalCount:wire(sum(privateCounts)),version:wire(version),staffNameSnapshot:name,teamIdSnapshot:team,
      workLocation:next.workLocation,updatedByUid:{stringValue:actor},updatedAt:stamp,
      ...(!nullable(old?.sbBreakdown)?{sbBreakdown:map(newSplit)}:{}),...individualRow};
    const summaryRow={...dailyIdentity,partnerName:nextDaily.partnerName,counts:map(aggregate),totalCount:wire(sum(aggregate)),
      updatedAt:stamp,...(updatedSplit?{sbBreakdown:map(updatedSplit)}:{}),...individualSummary};
    const auditRow={...row,previousCounts:map(previous),previousPrivateCounts:map(priorPrivate),
      ...(tracked?{previousSbBreakdown:map(oldSplit),sbBreakdown:map(newSplit)}:{}),...individualAudit,createdAt:stamp};
    ok(same(next,{...(old??{createdAt:stamp}),...row}) &&
      same(nextDaily,{...(daily??{createdAt:stamp}),...summaryRow}) && same(history,auditRow),'UNEXPECTED_FIELD_CHANGE');
    for(const change of commit.changes)documents.set(change.path,change.after);
    return;
  }
  for(const c of [entry,summary]){
    const prior=documents.get(c.path);
    ok(prior&&c.before&&c.after&&same(prior,c.before),'VERSION_MISMATCH');
    writtenAt(c.after,at,false);
    ok(timeKey(prior.createTime)===timeKey(c.after.createTime),'CREATION_CHANGED');
  }
  const old=fields(entry.before), next=fields(entry.after), daily=fields(summary.before), afterDaily=fields(summary.after), h=fields(audit.after);
  ok(old&&next&&daily&&afterDaily&&h,'INVALID_FIELDS');
  const partner=stringField(entry.before,'companyId'),hub=stringField(entry.before,'hubCompanyId'),staff=stringField(entry.before,'staffId'),day=stringField(entry.before,'date');
  ok([partner,hub,staff].every(k=>/^[A-Za-z0-9_-]{1,128}$/.test(k))&&hub!==partner&&/^\d{4}-\d{2}-\d{2}$/.test(day)&&
    entry.path===`companies/${partner}/partnerWorkEntries/${day}__${staff}`&&
    summary.path===`companies/${hub}/partnerWorkCountDays/${day}/reports/${partner}`,'PATH_MISMATCH');
  ok(daily.source?.stringValue==='staff-entries-v1'&&daily.companyId===undefined&&
    daily.hubCompanyId?.stringValue===hub&&daily.partnerCompanyId?.stringValue===partner&&daily.date?.stringValue===day,'SUMMARY_IDENTITY');
  const version=integer(old.version,998)+1;
  ok(version>=2&&integer(next.version,999)===version&&audit.path===`companies/${partner}/partnerWorkAudits/${day}__${staff}__v${version}`&&
    audit.before===null&&!documents.has(audit.path),'AUDIT_ID_OR_VERSION');
  writtenAt(audit.after,at,true);
  const prior=ledger(old,'counts','totalCount',keys,9,9999), following=ledger(next,'counts','totalCount',keys,9,9999);
  const combined=ledger(daily,'counts','totalCount',keys,9,2000000);
  const combinedNext=delta(combined,prior,following,2000000);
  ok(same(ledger(afterDaily,'counts','totalCount',keys,9,2000000),combinedNext),'AGGREGATE_DELTA_MISMATCH');
  const privateCounts=counts(old.privateCounts??{mapValue:{}},null,100,9999,/^[A-Za-z0-9_-]{1,128}$/);
  ok(sum(privateCounts)===integer(old.privateTotalCount??wire(0)),'PRIVATE_TOTAL_MISMATCH');
  const oldSplit=split(old.sbBreakdown,prior['SB光・AIR']);
  const newSplit={...oldSplit,'旧未分類':following['SB光・AIR']-oldSplit['SB光']-oldSplit['SB AIR']};
  ok(newSplit['旧未分類']>=0,'SPLIT_HISTORY_CHANGED');
  const tracked=!nullable(old.sbBreakdown)||!nullable(daily.sbBreakdown);
  const stamp=next.updatedAt;
  ok(stamp?.timestampValue&&timeKey(stamp.timestampValue)===at,'INVALID_STAMP');
  const actor=stringField(entry.after,'updatedByUid');
  const hasIndividual=Object.hasOwn(old,'ownerProductCounts')||Object.hasOwn(old,'ownerProductTotalCount')||
    Object.hasOwn(next,'ownerProductCounts')||Object.hasOwn(next,'ownerProductTotalCount');
  const oldIndividual=individual(old,false),newIndividual=individual(next,false);
  const patch={counts:next.counts,totalCount:next.totalCount,version:wire(version),updatedByUid:{stringValue:actor},updatedAt:stamp};
  const summaryPatch={counts:afterDaily.counts,totalCount:afterDaily.totalCount,updatedAt:stamp};
  const historyPatch={};
  if(!nullable(old.sbBreakdown))patch.sbBreakdown=map(newSplit);
  if(tracked){
    const expected=delta(split(daily.sbBreakdown,combined['SB光・AIR']),oldSplit,newSplit);
    ok(sum(expected)===combinedNext['SB光・AIR'],'SPLIT_TOTAL_MISMATCH');
    summaryPatch.sbBreakdown=map(expected);
    historyPatch.previousSbBreakdown=map(oldSplit);historyPatch.sbBreakdown=map(newSplit);
  }
  if(hasIndividual){
    ok(same(prior,following)&&Object.keys(oldIndividual).every(key=>Object.hasOwn(newIndividual,key))&&
      Object.entries(newIndividual).some(([key,n])=>(oldIndividual[key]??0)!==n),'INDIVIDUAL_LEGACY_CHANGE');
    const expected=delta(individual(daily,true),oldIndividual,newIndividual);
    ok(Object.keys(expected).length<=1000&&same(individual(afterDaily,true),expected),'INDIVIDUAL_AGGREGATE_MISMATCH');
    patch.ownerProductCounts=next.ownerProductCounts;patch.ownerProductTotalCount=next.ownerProductTotalCount;
    summaryPatch.ownerProductCounts=afterDaily.ownerProductCounts;summaryPatch.ownerProductTotalCount=afterDaily.ownerProductTotalCount;
    historyPatch.ownerProductCounts=map(newIndividual);historyPatch.ownerProductTotalCount=wire(sum(newIndividual));
    historyPatch.previousOwnerProductCounts=map(oldIndividual);
  }else ok(!same(prior,following),'NO_CORRECTION');
  ok(same(next,{...old,...patch})&&same(afterDaily,{...daily,...summaryPatch}),'UNEXPECTED_FIELD_CHANGE');
  const reason=h.correctionReason?.stringValue;
  ok(typeof reason==='string'&&reason.trim()===reason&&reason.length>=6&&reason.length<=120&&!/[\x00-\x1f\x7f]/.test(reason)&&!moneyLabel.test(reason.normalize('NFKC')),'INVALID_REASON');
  const expectedHistory={companyId:old.companyId,hubCompanyId:old.hubCompanyId,staffId:old.staffId,date:old.date,
    staffNameSnapshot:old.staffNameSnapshot??{nullValue:null},teamIdSnapshot:old.teamIdSnapshot??{nullValue:null},
    workLocation:old.workLocation??{stringValue:''},counts:next.counts,totalCount:next.totalCount,version:wire(version),
    privateCounts:map(privateCounts),privateTotalCount:wire(sum(privateCounts)),updatedByUid:patch.updatedByUid,updatedAt:stamp,
    previousCounts:old.counts,previousPrivateCounts:map(privateCounts),...historyPatch,correctionReason:h.correctionReason,
    correctedByOwnerUid:patch.updatedByUid,correctionKind:{stringValue:'hub_owner_existing_count_v3'},createdAt:stamp};
  ok(same(h,expectedHistory),'AUDIT_CONTENT_MISMATCH');
  for(const c of commit.changes)documents.set(c.path,c.after);
}

function applyQuickCountWrite(documents, commit, at) {
  const ok = (condition, reason) => requireEvidence(condition, 'QUICK_' + reason);
  const same = (a,b) => canonical(a) === canonical(b);
  const integer = (number,max) => {
    const value = number?.integerValue;
    ok(typeof value==='string'&&/^(0|[1-9]\d*)$/.test(value)&&Number(value)<=max,'INVALID_INTEGER');
    return Number(value);
  };
  ok(Array.isArray(commit.changes)&&commit.changes.length===2,'ATOMIC_GROUP_REQUIRED');
  const [change,audit]=commit.changes;
  const previous=documents.get(change?.path);
  const old=previous?.fields;
  const next=change?.after?.fields;
  const history=audit?.after?.fields;
  ok(next&&history&&same(previous??null,change.before)&&audit.before===null&&!documents.has(audit.path),
    'INVALID_PREVIOUS_OR_AUDIT');
  writtenAt(change.after,at,!previous);
  writtenAt(audit.after,at,true);
  if(previous)ok(timeKey(previous.createTime)===timeKey(change.after.createTime),'CREATION_CHANGED');
  const partner=stringField(change.after,'partnerCompanyId'),hub=stringField(change.after,'hubCompanyId');
  ok(partnerIdPattern.test(partner)&&partnerIdPattern.test(hub)&&partner!==hub,'IDENTITY');
  const identity={partnerCompanyId:next.partnerCompanyId,hubCompanyId:next.hubCompanyId};
  const stamp=next.updatedAt;
  ok(stamp?.timestampValue&&timeKey(stamp.timestampValue)===at,'INVALID_STAMP');

  let row;
  let auditOnly;
  let fixedIdentity;
  if(commit.kind==='partner-quick-submit'){
    const day=stringField(change.after,'date');
    const actor=stringField(change.after,'updatedByUid');
    const parsed=new Date(day+'T00:00:00Z');
    ok(/^\d{4}-\d{2}-\d{2}$/.test(day)&&Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===day&&
      partnerIdPattern.test(actor),'REPORT_IDENTITY');
    const version=old?integer(old.version,998):0;
    const auditId=createHash('sha256').update([hub,day,partner].join('|')).digest('hex')+'_v'+(version+1);
    ok(change.path==='companies/'+hub+'/partnerQuickCountDays/'+day+'/reports/'+partner&&
      audit.path==='partnerQuickCountAudits/'+auditId&&integer(next.version,999)===version+1,'REPORT_VERSION_OR_PATH');
    const label=next.partnerCompanyName?.stringValue;
    ok(typeof label==='string'&&label.trim()&&label.length<=80&&!moneyLabel.test(label.normalize('NFKC')),
      'INVALID_COMPANY_LABEL');
    const ledger=next.counts?.mapValue?.fields;
    ok(ledger&&same(Object.keys(ledger).sort(),[...partnerCategories].sort()),'INVALID_CATEGORY_LEDGER');
    const total=partnerCategories.reduce((sum,key)=>sum+integer(ledger[key],9999),0);
    ok(total===integer(next.totalCount,9999*partnerCategories.length),'REPORT_TOTAL');
    fixedIdentity={...identity,date:next.date};
    row={...fixedIdentity,partnerCompanyName:next.partnerCompanyName,counts:next.counts,
      totalCount:next.totalCount,version:next.version,updatedByUid:next.updatedByUid,updatedAt:stamp};
    auditOnly={previousVersion:{integerValue:String(version)}};
  }else{
    const owner=stringField(change.after,'partnerOwnerUid'), actor=stringField(change.after,'approvedByUid');
    ok(partnerIdPattern.test(owner)&&partnerIdPattern.test(actor)&&owner!==actor&&
      change.path==='partnerQuickCountApprovals/'+partner&&/^partnerQuickCountApprovalAudits\/[a-f0-9]{32}$/.test(audit.path)&&
      typeof next.approved?.booleanValue==='boolean','APPROVAL_IDENTITY_OR_PATH');
    fixedIdentity={...identity,partnerOwnerUid:next.partnerOwnerUid,approvedByUid:next.approvedByUid};
    row={...fixedIdentity,approved:next.approved,updatedAt:stamp};
    auditOnly={changedByUid:next.approvedByUid};
  }
  if(old)ok(Object.entries(fixedIdentity).every(([key,value])=>old[key]!==undefined&&same(old[key],value)),
    'IDENTITY_CHANGED');
  // The issuer must separately attest the authenticated actor and the
  // relation/grant checks that the callable made within its transaction.
  ok(same(next,{...(old??{createdAt:stamp}),...row})&&same(history,{...row,...auditOnly,createdAt:stamp}),
    'UNEXPECTED_FIELD_CHANGE');
  documents.set(change.path,change.after);
  documents.set(audit.path,audit.after);
}

function applyCommit(documents, commit, at) {
  if (commit.kind === 'partner-quick-submit' || commit.kind === 'partner-quick-approval') {
    return applyQuickCountWrite(documents,commit,at);
  }
  if (['partner-owner-correction','partner-category-submit','partner-individual-submit'].includes(commit.kind)) {
    return applyPartnerWrite(documents, commit, at);
  }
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
