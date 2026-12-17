import assert from 'node:assert/strict';
import {fingerprint,sha256} from '../../tools/hosting/nico-release-003.mjs';
import {verifyRr006StageEvidence,observeRr006StageEvidence,rr006EvidenceFixedMain,rr006UnsignedResidualRisk} from '../../tools/production/rr006-stage-evidence.mjs';

// All identities, archive bytes, cloud responses and approvals below are
// isolated fixtures. None is an issued Owner or Muse approval.
const project='sales-management-cc116',region='asia-northeast1',root=`projects/${project}/locations/${region}`;
const bucket='gcf-v2-sources-904932511564-asia-northeast1',t=x=>'2026-12-13T10:00:'+x+'Z';
const stageNames=['getPartnerPublishedTabs','getOwnerPartnerTabPublication','setOwnerPartnerTabPublication',
 'getPartnerPublishedOptionalTab','getVerifiedJointCountRanking','listHubPartnerCounts','getPartnerWorkspace',
 'submitPartnerWorkspaceCounts','correctHubPartnerCounts','submitPartnerWorkspaceCounts','correctHubPartnerCounts'];
export function technicalRecoveryFixture({stage=2,unsigned=false}={}){
 const combined=stage>=4&&stage<=9;
 const name=stageNames[stage-1],target=root+'/functions/'+name,service=root+'/services/'+name.toLowerCase();
 const beforeBytes=Buffer.from('isolated original archive'),afterBytes=combined?Buffer.from('isolated approved replacement archive'):Buffer.from(beforeBytes);
 const beforeSource={bucket,object:name+'/function-source.zip',generation:'100'};
 const afterSource={bucket,object:combined?'approved/fixture.zip':beforeSource.object,generation:'200'};
 const build=root+'/builds/679bb2b3-141c-489d-be3e-ee2426d6c952',revision=name.toLowerCase()+'-00002-fixture';
 const imageId=name.toLowerCase(),image=`${region}-docker.pkg.dev/${project}/gcf-artifacts/${imageId}@sha256:${'a'.repeat(64)}`;
 const before={name:target,state:'ACTIVE',environment:'GEN_2',updateTime:t('00'),
  serviceConfig:{service,revision:name.toLowerCase()+'-00001-fixture',environmentVariables:{ENABLED:'disabled',PRESERVE:'yes'}},
  buildConfig:{build:root+'/builds/11111111-1111-4111-8111-111111111111',runtime:'nodejs22',
   source:{storageSource:beforeSource},sourceProvenance:{resolvedStorageSource:beforeSource}}};
 const fn=structuredClone(before);fn.updateTime=t('07.100000001');fn.serviceConfig.revision=revision;
 fn.serviceConfig.environmentVariables.ENABLED='enabled';fn.buildConfig.build=build;
 fn.buildConfig.source.storageSource=structuredClone(afterSource);fn.buildConfig.sourceProvenance.resolvedStorageSource=structuredClone(afterSource);
 const names=stageNames.map(n=>root+'/functions/'+n);
 const steps=names.map((n,i)=>({name:n,kind:i>=3&&i<=8?'combined':'flags',forward:{flags:{ENABLED:'enabled'},
  ...(i>=3&&i<=8?{source:structuredClone(afterSource),sha256:sha256(afterBytes)}:{})}}));
 const plan={project,stages:steps},bundle={plan,planHash:fingerprint(plan)},step=steps[stage-1];
 const other=Array.from({length:23},(_,i)=>({name:root+'/functions/isolatedFixture'+i,state:'ACTIVE'}));
 const normalize=structuredClone(before);delete normalize.updateTime;delete normalize.serviceConfig.revision;delete normalize.buildConfig.build;
 delete normalize.serviceConfig.environmentVariables.ENABLED;
 if(combined){delete normalize.buildConfig.source;delete normalize.buildConfig.sourceProvenance;}
 const journal={planHash:bundle.planHash,attemptBindingSha256:'b'.repeat(64),
  done:stageNames.slice(0,stage-1).map(n=>({name:n,proof:{revision:'existing-checkpoint'}})),
  inventory:Object.fromEntries([before,...other].map(x=>[x.name,fingerprint(x)])),
  rules:{state:'RULES_VERIFIED',appliedRuleset:`projects/${project}/rulesets/fixture`,appliedUpdateTime:t('00')},
  pending:{index:stage-1,direction:'apply',name,priorSource:beforeSource,
   prior:{revision:before.serviceConfig.revision,build:before.buildConfig.build},configSha256:fingerprint(normalize),
   operation:root+'/operations/fixture-'+stage}};
 const context={generation:'1797088937881824',claimId:'isolated-claim-'+stage};
 const dossier={schema:'nico-rr006-stage-dossier-v1',fixedMain:rr006EvidenceFixedMain,planHash:bundle.planHash,
  binding:journal.attemptBindingSha256,...context,journalSha256:fingerprint(journal),stage,target,
  operation:journal.pending.operation,build,revision,image,
  archives:{before:{source:beforeSource,sha256:sha256(beforeBytes),bytes:beforeBytes.length},
   after:{source:afterSource,sha256:sha256(afterBytes),bytes:afterBytes.length}},
  timestamps:{operationCreate:t('00.000000001'),operationEnd:t('07'),responseUpdate:t('00.100000001'),liveUpdate:fn.updateTime},
  rules:{ruleset:journal.rules.appliedRuleset,updateTime:journal.rules.appliedUpdateTime},
  hostingVersion:'sites/nico-factory/versions/5bcb1cbd823f82c3',provenancePolicy:unsigned?'unsigned-reviewed':'structured-required'};
 const operationFn=structuredClone(fn);operationFn.updateTime=dossier.timestamps.responseUpdate;
 const records={inventory:{functions:[fn,...other]},service:{name:service,latestReadyRevision:service+'/revisions/'+revision,
  trafficStatuses:[{revision,percent:100}]},rules:{name:`projects/${project}/releases/cloud.firestore`,
   rulesetName:dossier.rules.ruleset,updateTime:dossier.rules.updateTime},
  hosting:{releases:[{name:'sites/nico-factory/releases/123',version:{name:dossier.hostingVersion}}]},
  operation:{name:dossier.operation,done:true,metadata:{target,verb:'updateFunction',
   createTime:dossier.timestamps.operationCreate,endTime:dossier.timestamps.operationEnd},response:operationFn},
  build:{name:build,id:build.split('/').at(-1),projectId:project,status:'SUCCESS',createTime:t('00.200000001'),startTime:t('01'),finishTime:t('05'),
   steps:[{entrypoint:'/cnb/lifecycle/creator',args:[image.split('@')[0]+':version_1']}],
   ...(!unsigned?{sourceProvenance:{resolvedStorageSource:afterSource},results:{images:[{name:image.split('@')[0]+':version_1',digest:image.split('@')[1]}]}}:{})},
  registry:{name:root+'/repositories/gcf-artifacts/dockerImages/'+imageId+'@'+image.split('@')[1],uri:image,uploadTime:t('03')},
  revision:{name:service+'/revisions/'+revision,containers:[{image}],createTime:t('06')}};
 const calls=[],counts={},archives=new Map([[fingerprint(beforeSource),beforeBytes],[fingerprint(afterSource),afterBytes]]);
 const f={bundle,journal,context,dossier,records,calls,counts,archives,later:{}};
 f.request=async(method,address,body,bytes)=>{
  assert.equal(method,'GET');assert.equal(body,undefined);calls.push({method,address,bytes});
  const u=new URL(address);
  if(u.hostname==='storage.googleapis.com'){
   if(!u.pathname.includes('/o/'))return {projectNumber:'904932511564',iamConfiguration:{publicAccessPrevention:'enforced',uniformBucketLevelAccess:{enabled:true}}};
   const pin=[dossier.archives.before,dossier.archives.after].find(p=>p.source.generation===u.searchParams.get('generation')&&
    u.pathname.endsWith('/o/'+encodeURIComponent(p.source.object)));
   assert.ok(pin,'unexpected source URL');
   const value=archives.get(fingerprint(pin.source));
   return bytes?Buffer.from(value):{bucket,name:pin.source.object,generation:pin.source.generation,size:String(pin.bytes)};
  }
  const key={'cloudfunctions.googleapis.com':u.pathname.includes('/operations/')?'operation':'inventory',
   'run.googleapis.com':u.pathname.includes('/revisions/')?'revision':'service','cloudbuild.googleapis.com':'build',
   'artifactregistry.googleapis.com':'registry','firebaserules.googleapis.com':'rules','firebasehosting.googleapis.com':'hosting'}[u.hostname];
  assert.ok(key,'unexpected endpoint');counts[key]=(counts[key]??0)+1;
  return structuredClone(counts[key]>1&&f.later[key]?f.later[key]:records[key]);
 };
 if(unsigned){
  const make=(insertId,textPayload)=>({insertId,textPayload,resource:{type:'build',labels:{project_id:project,build_id:records.build.id}},
   logName:`projects/${project}/logs/cloudbuild`,timestamp:t('03')});
  const logs=[make('fixture-source',`source=gs://${afterSource.bucket}/${afterSource.object}#${afterSource.generation}`),
   make('fixture-image',`digest=${image.split('@')[1]}`)];
  f.evidence={supplementalLogs:Buffer.from(JSON.stringify(logs))};
  dossier.logPins={sha256:sha256(f.evidence.supplementalLogs),sourceId:logs[0].insertId,imageId:logs[1].insertId,
   sourceLineSha256:sha256(logs[0].textPayload),imageLineSha256:sha256(logs[1].textPayload)};
  f.approval={dossierSha256:fingerprint(dossier),codeRevision:'c'.repeat(40),explicitRiskAccepted:true,
   residualRisk:rr006UnsignedResidualRisk,previousOperatorStopped:true};
  const audit={schema:'nico-rr006-stage-evidence-review-v1',reviewer:'Muse',independentOfImplementation:true,result:'PASS',blockingFindings:[],
   dossierSha256:f.approval.dossierSha256,codeRevision:f.approval.codeRevision,residualRisk:f.approval.residualRisk,
   reviewedAt:new Date().toISOString(),checks:Object.fromEntries(['officialRecords','sourceBytes','protectedConfig','logOriginals','residualRisk'].map(k=>[k,'PASS']))};
  f.evidence.auditBytes=Buffer.from(JSON.stringify(audit));f.approval.independentReviewSha256=sha256(f.evidence.auditBytes);
 }
 return f;
}
