import {fingerprint,sha256,requireCondition as check} from '../hosting/nico-release-003.mjs';
import {validateRr006StageDossier,rr006EvidenceFixedMain} from './rr006-stage-evidence.mjs';
const project='sales-management-cc116',region='asia-northeast1',bucket='gcf-v2-sources-904932511564-asia-northeast1';
// A dossier collector is not an audit or authorization. It only requests GETs
// and, for an incomplete build attestation, the explicit read-only Logging API.
export async function collectStageDossier({request,logRequest,bundle,journal,context}){
 const p=journal.pending,stage=p?.index+1,step=bundle.plan.stages[stage-1];
 check(stage>=2&&stage<=11&&p.direction==='apply'&&journal.done.length===stage-1&&
  step.name==='projects/'+project+'/locations/'+region+'/functions/'+p.name,'COLLECT_PENDING_STAGE_REQUIRED');
 const inventory=await request('GET','https://cloudfunctions.googleapis.com/v2/projects/'+project+'/locations/-/functions?pageSize=100');
 const fn=inventory.functions?.find(x=>x.name===step.name);
 check(fn&&/^projects\/(sales-management-cc116|904932511564)\/locations\/asia-northeast1\/builds\/[a-f0-9-]{36}$/.test(fn.buildConfig?.build??'')&&
  /^projects\/(sales-management-cc116|904932511564)\/locations\/asia-northeast1\/operations\/[\w-]+$/.test(p.operation??''),'COLLECT_OFFICIAL_NAMES_REQUIRED');
 const service='projects/'+project+'/locations/'+region+'/services/'+p.name.toLowerCase();
 const revision=fn.serviceConfig.revision;
 check(/^[a-z0-9-]+$/.test(revision),'COLLECT_REVISION_REQUIRED');
 const [operation,build,run]=await Promise.all([
  request('GET','https://cloudfunctions.googleapis.com/v2/'+p.operation),
  request('GET','https://cloudbuild.googleapis.com/v1/'+fn.buildConfig.build),
  request('GET','https://run.googleapis.com/v2/'+service+'/revisions/'+revision)]);
 const image=run.containers?.[0]?.image;
 check(new RegExp('^'+region+'-docker\\.pkg\\.dev/'+project+'/gcf-artifacts/[a-z0-9_.-]+@sha256:[a-f0-9]{64}$').test(image??''),'COLLECT_IMAGE_REQUIRED');
 const files={},archives={};
 for(const [key,source] of [['before',p.priorSource],['after',fn.buildConfig?.sourceProvenance?.resolvedStorageSource]]){
  check(source?.bucket===bucket&&typeof source.object==='string'&&/^[1-9]\d*$/.test(source.generation??''),'COLLECT_ARCHIVE_REQUIRED');
  const url='https://storage.googleapis.com/storage/v1/b/'+bucket+'/o/'+encodeURIComponent(source.object)+'?generation='+source.generation+'&alt=media';
  const bytes=await request('GET',url,undefined,true);
  check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=20*1024*1024,'COLLECT_ARCHIVE_BYTES_REQUIRED');
  archives[key]={source,sha256:sha256(bytes),bytes:bytes.length};files['archive-'+key+'.zip']=bytes;
 }
 const complete=build.sourceProvenance?.resolvedStorageSource&&Array.isArray(build.results?.images)&&build.results.images.length>0;
 const dossier={schema:'nico-rr006-stage-dossier-v1',fixedMain:rr006EvidenceFixedMain,planHash:bundle.planHash,
  binding:journal.attemptBindingSha256,generation:context.generation,claimId:context.claimId,journalSha256:fingerprint(journal),
  stage,target:step.name,operation:p.operation,build:fn.buildConfig.build,revision,image,archives,
  timestamps:{operationCreate:operation.metadata?.createTime,operationEnd:operation.metadata?.endTime,
   responseUpdate:operation.response?.updateTime,liveUpdate:fn.updateTime},
  rules:{ruleset:journal.rules.appliedRuleset,updateTime:journal.rules.appliedUpdateTime},
  hostingVersion:journal.hosting?.released??journal.hosting?.rolledBackTo??'sites/nico-factory/versions/5bcb1cbd823f82c3',
  provenancePolicy:complete?'structured-required':'unsigned-reviewed'};
 if(!complete){
  check(typeof logRequest==='function','COLLECT_LOG_READ_REQUIRED');
  const src=archives.after.source,digest=image.split('@')[1];
  const response=await logRequest({buildId:dossier.build.split('/').at(-1),source:src,imageDigest:digest,
   createTime:build.createTime,finishTime:build.finishTime});
  check(Array.isArray(response.entries)&&!response.nextPageToken,'COLLECT_LOGS_INCOMPLETE');
  const line=e=>e.textPayload??e.jsonPayload?.message??'';
  const official=response.entries.filter(e=>e.logName==='projects/'+project+'/logs/cloudbuild'&&e.resource?.type==='build'&&
   e.resource.labels?.project_id===project&&e.resource.labels.build_id===dossier.build.split('/').at(-1));
  const sourceRows=official.filter(e=>line(e).includes('Adding image label google.source: gs://'+src.bucket+'/'+src.object+'#'+src.generation));
  const imageRows=official.filter(e=>line(e).includes('*** Images ('+digest+')'));
  check(sourceRows.length===1&&imageRows.length===1&&sourceRows[0].insertId!==imageRows[0].insertId,'COLLECT_UNIQUE_LOGS_REQUIRED');
  const entries=[sourceRows[0],imageRows[0]],bytes=Buffer.from(JSON.stringify(entries));
  files['supplemental-logs.json']=bytes;files['logging-response.json']=Buffer.from(JSON.stringify(response));
  dossier.logPins={sha256:sha256(bytes),sourceId:entries[0].insertId,imageId:entries[1].insertId,
   sourceLineSha256:sha256(line(entries[0])),imageLineSha256:sha256(line(entries[1]))};
 }
 validateRr006StageDossier({bundle,journal,context,dossier});
 files['dossier.json']=Buffer.from(JSON.stringify(dossier,null,2)+'\n');
 return {dossier,files,releaseAuthorized:false,writes:0};
}
