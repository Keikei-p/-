import test from 'node:test';
import assert from 'node:assert/strict';
import {fingerprint,sha256} from '../tools/hosting/nico-release-003.mjs';
import {verifyRr006StageEvidence,observeRr006StageEvidence,rr006EvidenceFixedMain,rr006UnsignedResidualRisk} from '../tools/production/rr006-stage-evidence.mjs';

// All identities, archive bytes, cloud responses and approvals below are
// isolated fixtures. None is an issued Owner or Muse approval.
const project='sales-management-cc116',region='asia-northeast1',root=`projects/${project}/locations/${region}`;
const bucket='gcf-v2-sources-904932511564-asia-northeast1',t=x=>'2026-12-13T10:00:'+x+'Z';
const stageNames=['getPartnerPublishedTabs','getOwnerPartnerTabPublication','setOwnerPartnerTabPublication',
 'getPartnerPublishedOptionalTab','getVerifiedJointCountRanking','listHubPartnerCounts','getPartnerWorkspace',
 'submitPartnerWorkspaceCounts','correctHubPartnerCounts','submitPartnerWorkspaceCounts','correctHubPartnerCounts'];
function fixture({stage=2,unsigned=false,managed=false}={}){
 const combined=stage>=4&&stage<=9;
 const name=stageNames[stage-1],target=root+'/functions/'+name,service=root+'/services/'+name.toLowerCase();
 const beforeBytes=Buffer.from('isolated original archive'),afterBytes=combined?Buffer.from('isolated approved replacement archive'):Buffer.from(beforeBytes);
 const beforeSource={bucket,object:name+'/function-source.zip',generation:'100'};
 const afterSource={bucket,object:combined&&!managed?'approved/fixture.zip':beforeSource.object,generation:'200'};
 const plannedSource=managed&&combined?{bucket,object:'approved/fixture.zip',generation:'150'}:afterSource;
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
  ...(i>=3&&i<=8?{source:structuredClone(plannedSource),sha256:sha256(afterBytes)}:{})}}));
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
 if(managed&&combined)archives.set(fingerprint(plannedSource),afterBytes);
 const f={bundle,journal,context,dossier,records,calls,counts,archives,later:{}};
 f.request=async(method,address,body,bytes)=>{
  assert.equal(method,'GET');assert.equal(body,undefined);calls.push({method,address,bytes});
  const u=new URL(address);
  if(u.hostname==='storage.googleapis.com'){
   if(!u.pathname.includes('/o/'))return {projectNumber:'904932511564',iamConfiguration:{publicAccessPrevention:'enforced',uniformBucketLevelAccess:{enabled:true}}};
   const pin=[dossier.archives.before,dossier.archives.after,
    ...(managed&&combined?[{source:plannedSource,bytes:afterBytes.length}]:[])].find(p=>p.source.generation===u.searchParams.get('generation')&&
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

test('structured provenance accepts equal flag archives and preserves the input journal',async()=>{
 const f=fixture(),before=structuredClone(f.journal),result=await verifyRr006StageEvidence(f);
 assert.equal(result.state,'EVIDENCE_MATCHED');assert.equal(result.releaseAuthorized,false);assert.equal(result.provenanceMode,'structured');
 assert.equal(result.inventory.length,24);assert.equal(result.trafficPercent,100);assert.equal(result.dossierSha256,fingerprint(f.dossier));
 assert.deepEqual(f.journal,before);assert.ok(f.calls.every(c=>c.method==='GET'));
 assert.equal(f.calls.filter(c=>c.bytes===true).length,2);
});

test('combined update accepts its planned archive even when the prior archive differs',async()=>{
 const f=fixture({stage:4});assert.notEqual(f.dossier.archives.before.sha256,f.dossier.archives.after.sha256);
 const result=await verifyRr006StageEvidence(f);assert.equal(result.stage,4);assert.equal(result.provenanceMode,'structured');
});

test('structured provenance does not depend on unsigned approvals or logs',async()=>{
 const f=fixture({unsigned:true}),normal=fixture();f.records.build=normal.records.build;
 delete f.approval;delete f.evidence;delete f.dossier.logPins;
 assert.equal((await verifyRr006StageEvidence(f)).provenanceMode,'structured');
});

test('missing provenance requires independently reviewed, explicit per-stage adoption',async()=>{
 const f=fixture({unsigned:true});assert.equal((await verifyRr006StageEvidence(f)).provenanceMode,'unsigned-reviewed');
});

test('a different log publisher remains rejected when the supplied raw pins and audit are rebound',async()=>{
 const f=fixture({unsigned:true}),logs=JSON.parse(f.evidence.supplementalLogs);
 logs[0].logName='projects/'+project+'/logs/not-cloudbuild';
 f.evidence.supplementalLogs=Buffer.from(JSON.stringify(logs));
 f.dossier.logPins.sha256=sha256(f.evidence.supplementalLogs);
 f.approval.dossierSha256=fingerprint(f.dossier);
 const audit=JSON.parse(f.evidence.auditBytes);audit.dossierSha256=f.approval.dossierSha256;
 f.evidence.auditBytes=Buffer.from(JSON.stringify(audit));f.approval.independentReviewSha256=sha256(f.evidence.auditBytes);
 await assert.rejects(verifyRr006StageEvidence(f),/LOG_ENTRY_MISMATCH/);
});

for(let stage=2;stage<=11;stage++)for(const unsigned of [false,true])
 test('stage '+stage+' recovery simulation / '+(unsigned?'explicit unsigned adoption':'structured provenance'),async()=>{
  const f=fixture({stage,unsigned}),prior=structuredClone(f.journal);
  const result=await verifyRr006StageEvidence(f);
  assert.equal(result.stage,stage);assert.equal(result.state,'EVIDENCE_MATCHED');
  assert.equal(result.provenanceMode,unsigned?'unsigned-reviewed':'structured');
  assert.deepEqual(f.journal,prior);assert.ok(f.calls.every(c=>c.method==='GET'));
 });

for(const [name,mutate,code] of [
 ['stale generation',f=>f.context.generation='99',/SCOPE_MISMATCH/],
 ['other claim',f=>f.context.claimId='other',/SCOPE_MISMATCH/],
 ['modified journal',f=>f.journal.done[0].proof.revision='changed',/SCOPE_MISMATCH/],
 ['stage one exception cannot be reused',f=>f.dossier.stage=1,/SCOPE_MISMATCH/],
 ['another operation',f=>f.records.operation.name+='-other',/OPERATION_MISMATCH/],
 ['historical response timestamp drift',f=>f.records.operation.response.updateTime=t('00.100000002'),/OPERATION_MISMATCH/],
 ['protected target setting changed',f=>f.records.inventory.functions[0].serviceConfig.environmentVariables.PRESERVE='changed',/PROTECTED_CONFIG_CHANGED/],
 ['non-target setting changed',f=>f.records.inventory.functions[1].state='FAILED',/INVENTORY_CHANGED/],
 ['traffic split',f=>f.records.service.trafficStatuses=[{revision:f.dossier.revision,percent:99},{revision:'other',percent:1}],/TRAFFIC_UNVERIFIED/],
 ['Rules changed',f=>f.records.rules.rulesetName+='-other',/RULES_CHANGED/],
 ['Hosting changed',f=>f.records.hosting.releases[0].version.name+='a',/HOSTING_CHANGED/],
 ['source bytes changed',f=>f.archives.set(fingerprint(f.dossier.archives.after.source),Buffer.from('corrupt')),/ARCHIVE_BYTES_MISMATCH/],
 ['contradictory structured source cannot use unsigned alternative',f=>f.records.build.sourceProvenance={resolvedStorageSource:{...f.dossier.archives.after.source,generation:'999'}},/BUILD_SOURCE_CONFLICT/],
 ['contradictory structured image cannot use unsigned alternative',f=>f.records.build.results={images:[{name:f.dossier.image.split('@')[0],digest:'sha256:'+'f'.repeat(64)}]},/BUILD_OUTPUT_CONFLICT/],
 ['contradictory repository source cannot use unsigned alternative',f=>f.records.build.source={repoSource:{repoName:'other'}},/BUILD_SOURCE_CONFLICT/],
 ['partial declared publication cannot use unsigned alternative',f=>f.records.build.images=['other/image'],/BUILD_OUTPUT_INCOMPLETE/],
 ['unsigned without explicit risk',f=>f.approval.explicitRiskAccepted=false,/UNSIGNED_ADOPTION_REQUIRED/],
 ['unsigned without old operator stop',f=>f.approval.previousOperatorStopped=false,/UNSIGNED_ADOPTION_REQUIRED/],
 ['unsigned approval belongs to a different dossier',f=>f.approval.dossierSha256='0'.repeat(64),/UNSIGNED_ADOPTION_REQUIRED/],
 ['unsigned raw logs changed',f=>f.evidence.supplementalLogs=Buffer.from('[]'),/LOG_BYTES_MISMATCH/],
 ['raw audit changed',f=>f.evidence.auditBytes=Buffer.from('{}'),/UNSIGNED_ADOPTION_REQUIRED/],
 ['live target changes during observation',f=>{f.later.inventory=structuredClone(f.records.inventory);f.later.inventory.functions[0].updateTime=t('07.100000002');},/PROTECTED_CONFIG_CHANGED/],
])test('rejects '+name,async()=>{
 const f=fixture({unsigned:true});mutate(f);const before=structuredClone(f.journal);
 await assert.rejects(verifyRr006StageEvidence(f),code);assert.deepEqual(f.journal,before);
 assert.ok(f.calls.every(c=>c.method==='GET'));
});

test('combined archive must match the approved plan, not merely supplied dossier pins',async()=>{
 const f=fixture({stage:4});f.dossier.archives.after.sha256='f'.repeat(64);
 await assert.rejects(verifyRr006StageEvidence(f),/PLANNED_ARCHIVE_MISMATCH/);assert.equal(f.calls.length,0);
});

test('flag source drift may not replace content even when both declared hashes agree',async()=>{
 const f=fixture();f.dossier.archives.after.sha256='f'.repeat(64);
 await assert.rejects(verifyRr006StageEvidence(f),/FLAG_ARCHIVE_CHANGED/);assert.equal(f.calls.length,0);
});

test('missing structured proof does not silently enable unsigned mode',async()=>{
 const f=fixture();delete f.records.build.sourceProvenance;delete f.records.build.results;
 await assert.rejects(verifyRr006StageEvidence(f),/UNSIGNED_ADOPTION_REQUIRED/);
});

test('expired independent adoption review is rejected even if its hash is approved',async()=>{
 const f=fixture({unsigned:true}),audit=JSON.parse(f.evidence.auditBytes);
 audit.reviewedAt=new Date(Date.now()-86400001).toISOString();
 f.evidence.auditBytes=Buffer.from(JSON.stringify(audit));f.approval.independentReviewSha256=sha256(f.evidence.auditBytes);
 await assert.rejects(verifyRr006StageEvidence(f),/INDEPENDENT_ADOPTION_REQUIRED/);
});

test('same source cache cannot hide different claimed archive digests',async()=>{
 const f=fixture({stage:4});f.dossier.archives.after.source=structuredClone(f.dossier.archives.before.source);
 f.bundle.plan.stages[3].forward.source=structuredClone(f.dossier.archives.before.source);
 f.bundle.planHash=fingerprint(f.bundle.plan);f.journal.planHash=f.bundle.planHash;f.dossier.planHash=f.bundle.planHash;
 f.dossier.journalSha256=fingerprint(f.journal);
 f.records.inventory.functions[0].buildConfig.source.storageSource=structuredClone(f.dossier.archives.before.source);
 f.records.inventory.functions[0].buildConfig.sourceProvenance.resolvedStorageSource=structuredClone(f.dossier.archives.before.source);
 await assert.rejects(verifyRr006StageEvidence(f),/ARCHIVE_BYTES_MISMATCH/);
});

test('unsigned observer checks real technical conditions without issuing an adoption result',async()=>{
 const f=fixture({unsigned:true});delete f.approval;delete f.evidence.auditBytes;
 const result=await observeRr006StageEvidence(f);
 assert.equal(result.state,'OBSERVED_UNSIGNED_REQUIRES_ADOPTION');assert.equal(result.releaseAuthorized,false);
 assert.equal(result.requiredApprovals.length,2);assert.notEqual(result.state,'EVIDENCE_MATCHED');
 await assert.rejects(verifyRr006StageEvidence(f),/UNSIGNED_ADOPTION_REQUIRED/);
 f.evidence.supplementalLogs=Buffer.from('[]');
 await assert.rejects(observeRr006StageEvidence(f),/LOG_BYTES_MISMATCH/);
});

test('structured observer remains distinct from an execution verification result',async()=>{
 const result=await observeRr006StageEvidence(fixture());
 assert.equal(result.state,'OBSERVED_STRUCTURED');assert.equal(result.releaseAuthorized,false);
 assert.notEqual(result.state,'EVIDENCE_MATCHED');
});

// GCF managed copies have a different object name from the immutable approved pin.
for(let stage=4;stage<=9;stage++)for(const unsigned of [false,true])
 test('managed copy stage '+stage+' / '+(unsigned?'unsigned':'structured'),async()=>{
  const f=fixture({stage,unsigned,managed:true}),before=structuredClone(f.journal);
  const result=await verifyRr006StageEvidence(f);
  assert.equal(result.state,'EVIDENCE_MATCHED');assert.equal(result.stage,stage);
  assert.deepEqual(f.journal,before);
  assert.equal(f.calls.filter(c=>c.bytes===true).length,3);
 });
for(const [label,mutate] of [
 ['wrong function path',f=>f.dossier.archives.after.source.object='getPartnerWorkspace/function-source.zip'],
 ['arbitrary alias',f=>f.dossier.archives.after.source.object='arbitrary.zip'],
 ['generation equal to approved',f=>f.dossier.archives.after.source.generation='150'],
 ['generation regressed',f=>f.dossier.archives.after.source.generation='99'],
 ['archive digest mismatch',f=>f.dossier.archives.after.sha256='0'.repeat(64)],
])test('managed copy rejects '+label,async()=>{
 const f=fixture({stage:4,managed:true});mutate(f);
 await assert.rejects(verifyRr006StageEvidence(f),/PLANNED_ARCHIVE_MISMATCH/);
 assert.equal(f.calls.length,0);
});
test('managed copy must fetch and compare immutable approved bytes',async()=>{
 const f=fixture({stage:4,managed:true});
 f.archives.set(fingerprint(f.bundle.plan.stages[3].forward.source),Buffer.from('bad approved archive'));
 await assert.rejects(verifyRr006StageEvidence(f),/ARCHIVE_BYTES_MISMATCH/);
});
