import {ownerFunctionsMode,stageAcceptanceDigest} from './rr006-recovery-policy.mjs';
import {matchesManagedCopyLocation} from './rr006-source-lineage.mjs';
import {fingerprint,sha256,requireCondition as check} from '../hosting/nico-release-003.mjs';

export const rr006EvidenceFixedMain='628dc40bd39433cc6462292e1da65826191f06d3';
export const rr006UnsignedResidualRisk='unsigned-source-to-image-same-build-window-upload-not-excluded';
const project='sales-management-cc116',number='904932511564',region='asia-northeast1';
const root=`projects/${project}/locations/${region}`,bucket=`gcf-v2-sources-${number}-${region}`;
const hash=/^[a-f0-9]{64}$/,commit=/^[a-f0-9]{40}$/,generation=/^[1-9]\d*$/;
const api={functions:'https://cloudfunctions.googleapis.com/v2/',run:'https://run.googleapis.com/v2/',
 build:'https://cloudbuild.googleapis.com/v1/',registry:'https://artifactregistry.googleapis.com/v1/',
 rules:'https://firebaserules.googleapis.com/v1/'};
const named=(a,b)=>a===b||a===b.replace(`projects/${project}/`,`projects/${number}/`);
const sameSource=(a,b)=>a?.bucket===b?.bucket&&a?.object===b?.object&&a?.generation===b?.generation;
const source=fn=>fn?.buildConfig?.sourceProvenance?.resolvedStorageSource;
const time=value=>{
 const m=typeof value==='string'&&/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/.exec(value);
 const ms=m&&Date.parse(m[1]+'Z');
 check(Number.isFinite(ms)&&new Date(ms).toISOString()===m[1]+'.000Z','STAGE_EVIDENCE_TIME_INVALID');
 return BigInt(ms)*1000000n+BigInt((m[2]??'').padEnd(9,'0'));
};
const objectPin=pin=>pin?.bucket===bucket&&typeof pin.object==='string'&&pin.object.length>0&&
 pin.object.length<=1024&&!/[\u0000-\u001f]/.test(pin.object)&&typeof pin.generation==='string'&&generation.test(pin.generation);
const repository=image=>image.split('@')[0].replace(/:[^/:]+$/,'');

// dossier is data, not authority. The entrypoint must authenticate its source,
// clean recovery checkout, design audit, current cost and Owner handoff first.
// This observer never changes a journal and never grants release authority.
export function validateRr006StageDossier({bundle,journal,context,dossier:d}){
 const p=journal?.pending,stage=d?.stage,step=bundle?.plan?.stages?.[stage-1];
 check(d?.schema==='nico-rr006-stage-dossier-v1'&&d.fixedMain===rr006EvidenceFixedMain&&
  bundle?.plan?.project===project&&bundle.plan.stages?.length===11&&bundle.planHash===fingerprint(bundle.plan)&&
  d.planHash===bundle.planHash&&d.binding===journal?.attemptBindingSha256&&hash.test(d.binding??'')&&
  d.journalSha256===fingerprint(journal)&&d.generation===context?.generation&&generation.test(d.generation??'')&&
  d.claimId===context?.claimId&&typeof d.claimId==='string'&&d.claimId.length>0&&
  Number.isInteger(stage)&&stage>=2&&stage<=11&&journal.done?.length===stage-1&&
  p?.index===stage-1&&p.direction==='apply'&&p.name===step?.name?.split('/').at(-1)&&
  d.target===step.name&&d.target.startsWith(root+'/functions/')&&
  /^[A-Za-z][A-Za-z0-9]+$/.test(d.target.slice((root+'/functions/').length))&&
  d.operation===p.operation&&new RegExp(`^projects/(?:${project}|${number})/locations/${region}/operations/[A-Za-z0-9_-]+$`).test(d.operation??'')&&
  hash.test(p.configSha256??'')&&p.prior&&objectPin(p.priorSource)&&journal.rules?.state==='RULES_VERIFIED',
 'STAGE_EVIDENCE_SCOPE_MISMATCH');
 check(['flags','combined'].includes(step.kind)&&!!step.forward?.source===(step.kind==='combined')&&
  Object.keys(step.forward.flags??{}).length>0&&
  objectPin(d.archives?.before?.source)&&objectPin(d.archives?.after?.source)&&
  sameSource(d.archives.before.source,p.priorSource)&&
  ['before','after'].every(k=>hash.test(d.archives[k].sha256??'')&&Number.isSafeInteger(d.archives[k].bytes)&&
   d.archives[k].bytes>0&&d.archives[k].bytes<=20*1024*1024), 'STAGE_EVIDENCE_SOURCE_PIN_MISMATCH');
 if(step.kind==='combined'){
  check(objectPin(step.forward.source)&&d.archives.after.source.bucket===step.forward.source.bucket&&
   (d.archives.after.source.object===step.forward.source.object||
    (matchesManagedCopyLocation({target:d.target,sourceStage:stage,expectedSource:step.forward.source,liveSource:d.archives.after.source})&&
     (p.priorSource.object!==d.archives.after.source.object||BigInt(d.archives.after.source.generation)>BigInt(p.priorSource.generation))))&&
   BigInt(d.archives.after.source.generation)>=BigInt(step.forward.source.generation)&&d.archives.after.sha256===step.forward.sha256,
   'STAGE_EVIDENCE_PLANNED_ARCHIVE_MISMATCH');
 }else{
  const a=d.archives.before,b=d.archives.after;
  check(a.source.bucket===b.source.bucket&&a.source.object===b.source.object&&
   BigInt(b.source.generation)>=BigInt(a.source.generation)&&a.sha256===b.sha256&&a.bytes===b.bytes,
  'STAGE_EVIDENCE_FLAG_ARCHIVE_CHANGED');
 }
 check(new RegExp(`^projects/(?:${project}|${number})/locations/${region}/builds/[a-f0-9-]{36}$`).test(d.build??'')&&
  typeof d.revision==='string'&&/^[a-z0-9-]+$/.test(d.revision)&&d.revision!==p.prior.revision&&
  new RegExp(`^${region}-docker\\.pkg\\.dev/${project}/gcf-artifacts/[a-z0-9_.-]+@sha256:[a-f0-9]{64}$`).test(d.image??'')&&
  d.rules?.ruleset===journal.rules.appliedRuleset&&d.rules.updateTime===journal.rules.appliedUpdateTime&&
  /^sites\/nico-factory\/versions\/[a-f0-9]+$/.test(d.hostingVersion??'')&&
  d.hostingVersion===(journal.hosting?.released??journal.hosting?.rolledBackTo??'sites/nico-factory/versions/5bcb1cbd823f82c3')&&
  ['structured-required','unsigned-reviewed'].includes(d.provenancePolicy),'STAGE_EVIDENCE_RUNTIME_PIN_MISMATCH');
 for(const key of ['operationCreate','operationEnd','responseUpdate','liveUpdate'])time(d.timestamps?.[key]);
 return step;
}

function protectedConfig(fn,step,d){
 const value=structuredClone(fn);
 delete value.updateTime;delete value.serviceConfig.revision;delete value.buildConfig.build;
 for(const key of Object.keys(step.forward.flags))delete value.serviceConfig.environmentVariables[key];
 if(step.kind==='combined'){
  delete value.buildConfig.source;delete value.buildConfig.sourceProvenance;
 }else{
  // Restore only the observed generation fields. Bucket/object and every other
  // field remain protected by the original pending configuration fingerprint.
  value.buildConfig.source.storageSource.generation=d.archives.before.source.generation;
  value.buildConfig.sourceProvenance.resolvedStorageSource.generation=d.archives.before.source.generation;
 }
 return fingerprint(value);
}

function snapshot(records,step,journal,d){
 const rows=records.inventory?.functions,names=Object.keys(journal.inventory??{});
 check(Array.isArray(rows)&&rows.length===24&&names.length===24&&!records.inventory.nextPageToken&&
  !records.inventory.unreachable?.length&&rows.every(fn=>typeof fn?.name==='string'), 'STAGE_EVIDENCE_INVENTORY_CHANGED');
 const live=new Map(rows.map(fn=>[fn.name,fn]));
 check(live.size===24&&names.every(name=>live.has(name))&&names.filter(n=>n!==d.target)
  .every(name=>fingerprint(live.get(name))===journal.inventory[name]),'STAGE_EVIDENCE_INVENTORY_CHANGED');
 const fn=live.get(d.target),serviceName=root+'/services/'+d.target.split('/').at(-1).toLowerCase();
 check(fn.state==='ACTIVE'&&fn.buildConfig?.build===d.build&&fn.serviceConfig?.revision===d.revision&&
  named(fn.serviceConfig.service,serviceName)&&fn.updateTime===d.timestamps.liveUpdate&&
  sameSource(source(fn),d.archives.after.source)&&sameSource(fn.buildConfig?.source?.storageSource,d.archives.after.source)&&
  Object.entries(step.forward.flags).every(([k,v])=>(fn.serviceConfig.environmentVariables?.[k]??null)===v)&&
  protectedConfig(fn,step,d)===journal.pending.configSha256,'STAGE_EVIDENCE_PROTECTED_CONFIG_CHANGED');
 const svc=records.service,traffic=svc?.trafficStatuses;
 const serving=Array.isArray(traffic)&&traffic.filter(row=>Number.isInteger(row?.percent)&&row.percent>0);
 check(named(svc?.name,serviceName)&&!svc.reconciling&&named(svc.latestReadyRevision,serviceName+'/revisions/'+d.revision)&&
  serving?.length===1&&serving[0].percent===100&&traffic.every(row=>row&&(row.percent===undefined||
   Number.isInteger(row.percent)&&row.percent>=0))&&
  (serving[0].revision===d.revision||named(serving[0].revision,serviceName+'/revisions/'+d.revision)||
   !serving[0].revision&&serving[0].type==='TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST'),'STAGE_EVIDENCE_TRAFFIC_UNVERIFIED');
 const rules=records.rules,hosting=records.hosting?.releases?.[0];
 check(rules?.name===`projects/${project}/releases/cloud.firestore`&&rules.rulesetName===d.rules.ruleset&&
  rules.updateTime===d.rules.updateTime,'STAGE_EVIDENCE_RULES_CHANGED');
 check(records.hosting?.releases?.length===1&&/^sites\/nico-factory\/releases\/\d+$/.test(hosting?.name??'')&&
  hosting.version?.name===d.hostingVersion,'STAGE_EVIDENCE_HOSTING_CHANGED');
 return {sha256:fingerprint({target:fn,service:svc,rules,hosting}),inventory:rows,target:fn};
}

function verifyOfficialRecords(records,step,d,live){
 const operation=records.operation,meta=operation?.metadata,result=operation?.response;
 check(named(operation?.name,d.operation)&&operation.done===true&&operation.error==null&&named(meta?.target,d.target)&&
  /^update(?:function)?$/i.test(meta?.verb??'')&&result?.name===d.target&&result.buildConfig?.build===d.build&&
  result.serviceConfig?.revision===d.revision&&sameSource(source(result),d.archives.after.source)&&
  sameSource(result.buildConfig?.source?.storageSource,d.archives.after.source)&&
  Object.entries(step.forward.flags).every(([k,v])=>(result.serviceConfig.environmentVariables?.[k]??null)===v)&&
  meta.createTime===d.timestamps.operationCreate&&meta.endTime===d.timestamps.operationEnd&&
  result.updateTime===d.timestamps.responseUpdate&&live.updateTime===d.timestamps.liveUpdate,'STAGE_EVIDENCE_OPERATION_MISMATCH');
 const opStart=time(meta.createTime),opEnd=time(meta.endTime),response=time(result.updateTime);
 check(opStart<=response&&response<=opEnd&&opEnd<=time(live.updateTime),'STAGE_EVIDENCE_OPERATION_TIME_ORDER');
 const build=records.build,registry=records.registry,revision=records.revision;
 const imageId=d.image.slice(`${region}-docker.pkg.dev/${project}/gcf-artifacts/`.length);
 const registryName=root+'/repositories/gcf-artifacts/dockerImages/'+imageId;
 const service=root+'/services/'+d.target.split('/').at(-1).toLowerCase();
 const creators=Array.isArray(build?.steps)&&build.steps.filter(s=>s?.entrypoint==='/cnb/lifecycle/creator'||s?.args?.[0]==='/cnb/lifecycle/creator');
 const expectedRepo=repository(d.image),digest=d.image.split('@')[1];
 const matchesRepo=arg=>arg===expectedRepo||typeof arg==='string'&&arg.startsWith(expectedRepo+':')&&
  /^[\w][\w.-]{0,127}$/.test(arg.slice(expectedRepo.length+1));
 check(build?.name===d.build&&build.id===d.build.split('/').at(-1)&&build.projectId===project&&build.status==='SUCCESS'&&
  creators?.length===1&&Array.isArray(creators[0].args)&&creators[0].args.some(matchesRepo),'STAGE_EVIDENCE_BUILD_MISMATCH');
 check(named(registry?.name,registryName)&&registry.uri===d.image&&named(revision?.name,service+'/revisions/'+d.revision)&&
  revision.containers?.length===1&&revision.containers[0].image===d.image,'STAGE_EVIDENCE_IMAGE_MISMATCH');
 const start=time(build.startTime),end=time(build.finishTime),created=time(build.createTime),uploaded=time(registry.uploadTime);
 check(opStart<=created&&created<=start&&start<=uploaded&&uploaded<=end&&end<time(revision.createTime)&&
  time(revision.createTime)<=opEnd,'STAGE_EVIDENCE_BUILD_TIME_ORDER');
 // Counter-evidence is fatal; it must never be downgraded to the alternative.
 for(const pin of [build.source?.storageSource,build.sourceProvenance?.resolvedStorageSource])
  check(pin===undefined||sameSource(pin,d.archives.after.source),'STAGE_EVIDENCE_BUILD_SOURCE_CONFLICT');
 check(!build.source||Object.keys(build.source).every(k=>k==='storageSource')&&!!build.source.storageSource,
  'STAGE_EVIDENCE_BUILD_SOURCE_CONFLICT');
 check(!build.sourceProvenance||!Object.keys(build.sourceProvenance).some(k=>
  /^resolved/.test(k)&&k!=='resolvedStorageSource'),'STAGE_EVIDENCE_BUILD_SOURCE_CONFLICT');
 check(build.results?.images===undefined||Array.isArray(build.results.images),'STAGE_EVIDENCE_BUILD_OUTPUT_CONFLICT');
 const images=build.results?.images??[];
 if(images.length)check(images.some(row=>typeof row?.name==='string'&&repository(row.name)===expectedRepo&&row.digest===digest)&&
  images.filter(row=>typeof row?.name==='string'&&repository(row.name)===expectedRepo).every(row=>row.digest===digest),
 'STAGE_EVIDENCE_BUILD_OUTPUT_CONFLICT');
 const authoritative=!!build.sourceProvenance?.resolvedStorageSource&&images.length>0;
 // The reviewed unsigned path is limited to managed creator output with no
 // declared Build publication. Partial/contrary publication records do not
 // become equivalent to the known missing-provenance shape.
 if(!authoritative)check(!build.images?.length&&!build.artifacts?.images?.length,
  'STAGE_EVIDENCE_BUILD_OUTPUT_INCOMPLETE');
 return {authoritative,start,end};
}

function verifyUnsignedAdoption(d,approval,evidence){
 const dossierSha256=fingerprint(d),a=approval?.stageRecovery??approval;
 const ownerAcceptance=a?.mode===ownerFunctionsMode;
 const acceptedDigest=stageAcceptanceDigest(a);
 check(ownerAcceptance?a.independentReviewSha256===undefined:a?.mode===undefined&&a?.ownerRiskAcceptanceSha256===undefined,
  'STAGE_EVIDENCE_REVIEW_MODE_MISMATCH');
 check(d.provenancePolicy==='unsigned-reviewed'&&a?.dossierSha256===dossierSha256&&commit.test(a.codeRevision??'')&&
  a.explicitRiskAccepted===true&&a.residualRisk===rr006UnsignedResidualRisk&&a.previousOperatorStopped===true&&
  Buffer.isBuffer(evidence?.auditBytes)&&hash.test(acceptedDigest??'')&&
  sha256(evidence.auditBytes)===acceptedDigest,'STAGE_EVIDENCE_UNSIGNED_ADOPTION_REQUIRED');
 let audit;try{audit=JSON.parse(evidence.auditBytes.toString('utf8'));}catch{throw Error('STAGE_EVIDENCE_AUDIT_INVALID');}
 const reviewedAt=Date.parse(audit.reviewedAt);
 const authority=ownerAcceptance?
  audit.schema==='nico-rr006-owner-stage-acceptance-v1'&&audit.reviewer==='Owner'&&
   audit.mode===ownerFunctionsMode&&audit.independentOfImplementation===false&&audit.result==='ACCEPTED':
  audit.schema==='nico-rr006-stage-evidence-review-v1'&&audit.reviewer==='Muse'&&
   audit.independentOfImplementation===true&&audit.result==='PASS';
 check(authority&&Array.isArray(audit.blockingFindings)&&audit.blockingFindings.length===0&&
  audit.dossierSha256===dossierSha256&&audit.codeRevision===a.codeRevision&&audit.residualRisk===a.residualRisk&&
  Number.isFinite(reviewedAt)&&reviewedAt<=Date.now()&&Date.now()-reviewedAt<=86400000&&
  ['officialRecords','sourceBytes','protectedConfig','logOriginals','residualRisk'].every(k=>audit.checks?.[k]==='PASS'),
 'STAGE_EVIDENCE_INDEPENDENT_ADOPTION_REQUIRED');
}

function verifySupplementalLogs(d,evidence,{start,end}){
 check(d.provenancePolicy==='unsigned-reviewed','STAGE_EVIDENCE_UNSIGNED_ADOPTION_REQUIRED');
 const bytes=evidence.supplementalLogs,p=d.logPins;
 check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=65536&&hash.test(p?.sha256??'')&&sha256(bytes)===p.sha256,
 'STAGE_EVIDENCE_LOG_BYTES_MISMATCH');
 let entries;try{entries=JSON.parse(bytes.toString('utf8'));}catch{throw Error('STAGE_EVIDENCE_LOG_FORMAT');}
 check(Array.isArray(entries)&&entries.length===2&&typeof p.sourceId==='string'&&typeof p.imageId==='string'&&
  p.sourceId!==p.imageId&&p.sourceId.length>0&&p.imageId.length>0&&new Set(entries.map(e=>e?.insertId)).size===2,
 'STAGE_EVIDENCE_LOG_IDS');
 const src=d.archives.after.source,digest=d.image.split('@')[1];
 for(const [id,lineHash,content] of [[p.sourceId,p.sourceLineSha256,line=>line.includes(src.bucket+'/'+src.object)&&
  new RegExp(`(?<!\\d)${src.generation}(?!\\d)`).test(line)],
 [p.imageId,p.imageLineSha256,line=>line.includes(digest)&&!new RegExp(`${digest}[a-fA-F0-9]`).test(line)]]){
  const entry=entries.find(e=>e.insertId===id),line=entry?.textPayload??entry?.jsonPayload?.message;
  check(entry?.resource?.type==='build'&&entry.resource.labels?.project_id===project&&
   entry.resource.labels.build_id===d.build.split('/').at(-1)&&entry.logName===`projects/${project}/logs/cloudbuild`&&
   typeof line==='string'&&!/[\r\n\u0000]/.test(line)&&hash.test(lineHash??'')&&sha256(line)===lineHash&&content(line)&&
   time(entry.timestamp)>=start&&time(entry.timestamp)<=end,'STAGE_EVIDENCE_LOG_ENTRY_MISMATCH');
 }
}

async function inspectStageEvidence(args,observationOnly){
 const {bundle,journal,context,dossier:d,request}=args;
 const step=validateRr006StageDossier({bundle,journal,context,dossier:d});
 check(typeof request==='function','STAGE_EVIDENCE_GET_REQUIRED');
 const read=async(url,bytes=false)=>{
  // request is an injected transport; no mutation callback is ever accepted.
  return request('GET',url,undefined,bytes);
 };
 const service=root+'/services/'+d.target.split('/').at(-1).toLowerCase();
 const urls={inventory:api.functions+`projects/${project}/locations/-/functions?pageSize=100`,
  service:api.run+service,rules:api.rules+`projects/${project}/releases/cloud.firestore`,
  hosting:'https://firebasehosting.googleapis.com/v1beta1/sites/nico-factory/releases?pageSize=1',
  operation:api.functions+d.operation,build:api.build+d.build,
  registry:api.registry+root+'/repositories/gcf-artifacts/dockerImages/'+encodeURIComponent(d.image.slice(`${region}-docker.pkg.dev/${project}/gcf-artifacts/`.length)),
  revision:api.run+service+'/revisions/'+d.revision};
 const many=async(keys)=>Object.fromEntries(await Promise.all(keys.map(async k=>[k,await read(urls[k])])));
 const mutable=['inventory','service','rules','hosting'];
 const first=snapshot(await many(mutable),step,journal,d);
 const storage=await read(`https://storage.googleapis.com/storage/v1/b/${bucket}`);
 check(String(storage?.projectNumber)===number&&storage.iamConfiguration?.publicAccessPrevention==='enforced'&&
  storage.iamConfiguration?.uniformBucketLevelAccess?.enabled===true,'STAGE_EVIDENCE_PRIVATE_BUCKET_REQUIRED');
 const archives=new Map();
 const archivePins=[d.archives.before,d.archives.after];
 if(step.kind==='combined')archivePins.push({source:step.forward.source,sha256:step.forward.sha256,bytes:d.archives.after.bytes});
 for(const pin of archivePins){
  const key=fingerprint(pin.source);
  if(archives.has(key)){
   const cached=archives.get(key);
   check(cached.length===pin.bytes&&sha256(cached)===pin.sha256,'STAGE_EVIDENCE_ARCHIVE_BYTES_MISMATCH');
   continue;
  }
  const url=`https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(pin.source.object)}?generation=${pin.source.generation}`;
  const meta=await read(url);
  check(meta?.bucket===bucket&&meta.name===pin.source.object&&String(meta.generation)===pin.source.generation&&
   Number(meta.size)===pin.bytes,'STAGE_EVIDENCE_ARCHIVE_METADATA_MISMATCH');
  const bytes=await read(url+'&alt=media',true);
  check(Buffer.isBuffer(bytes)&&bytes.length===pin.bytes&&sha256(bytes)===pin.sha256,'STAGE_EVIDENCE_ARCHIVE_BYTES_MISMATCH');
  archives.set(key,bytes);
 }
 if(step.kind==='flags')check(archives.get(fingerprint(d.archives.before.source)).equals(
  archives.get(fingerprint(d.archives.after.source))),'STAGE_EVIDENCE_FLAG_ARCHIVE_CHANGED');
 else check(archives.get(fingerprint(step.forward.source)).equals(archives.get(fingerprint(d.archives.after.source))),
  'STAGE_EVIDENCE_PLANNED_ARCHIVE_MISMATCH');
 const immutable=await many(['operation','build','registry','revision']);
 const provenance=verifyOfficialRecords(immutable,step,d,first.target);
 if(!provenance.authoritative){
  verifySupplementalLogs(d,args.evidence,provenance);
  if(!observationOnly)verifyUnsignedAdoption(d,args.approval,args.evidence);
 }
 const last=snapshot(await many(mutable),step,journal,d);
 check(first.sha256===last.sha256,'STAGE_EVIDENCE_LIVE_STATE_CHANGED');
 if(!provenance.authoritative&&!observationOnly)verifyUnsignedAdoption(d,args.approval,args.evidence);
 const provenanceMode=provenance.authoritative?'structured':!observationOnly&&
  (args.approval?.stageRecovery??args.approval)?.mode===ownerFunctionsMode?'unsigned-owner-accepted':'unsigned-reviewed';
 return {state:observationOnly?(provenance.authoritative?'OBSERVED_STRUCTURED':'OBSERVED_UNSIGNED_REQUIRES_ADOPTION'):'EVIDENCE_MATCHED',
  releaseAuthorized:false,requiredApprovals:observationOnly&&!provenance.authoritative?['per-stage-Muse-review','per-stage-Owner-risk-adoption']:[],
  stage:d.stage,revision:d.revision,image:d.image,build:d.build,
  trafficPercent:100,inventory:structuredClone(last.inventory),liveStateSha256:last.sha256,dossierSha256:fingerprint(d),
  provenanceMode,
  evidenceSha256:fingerprint({dossierSha256:fingerprint(d),liveStateSha256:last.sha256,officialRecords:immutable,
   provenanceMode,observationOnly,
   auditSha256:provenance.authoritative||observationOnly?null:sha256(args.evidence.auditBytes)})};
}

export async function verifyRr006StageEvidence(args){return inspectStageEvidence(args,false);}
// Same technical observations as verification, with no synthetic audit or
// Owner acceptance. A coordinator must reject every OBSERVED_* result.
export async function observeRr006StageEvidence(args){return inspectStageEvidence(args,true);}
