// Draft core only: no CLI, credentials, network transport or live journal adapter.
// The caller must independently authenticate Owner approval and evidence, and
// provide the durable CAS journal and narrowly scoped Hosting adapter.
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
const sha = b => createHash('sha256').update(b).digest('hex');
const canonical = x => Array.isArray(x) ? x.map(canonical) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map(k => [k, canonical(x[k])])) : x;
export const fingerprint = x => sha(JSON.stringify(canonical(x)));
const need = (ok, reason) => { if (!ok) throw Error(reason); };
const hex = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x);
const versionName = x => typeof x === 'string' && /^sites\/nico-factory\/versions\/[a-f0-9]{16}$/.test(x);
const INDEX = '/index.html';
export const PIN = Object.freeze({
  schema:'nico-rr006-ui-successor-preflight-v1',
  project:'sales-management-cc116',site:'nico-factory',
  candidate:'f1f7d58425dd58cc5d11bf5c2e4783382ee60746',
  baselineRelease:'sites/nico-factory/releases/1797518087097000',
  rollbackVersion:'sites/nico-factory/versions/33f6d773642293d3',
  configSha256:'6b67201c3549348f5c6373f35f45e934fc1deae3b62e90f3e63837d9a0921087',
  originalManifestSha256:'8373ea9acca0b1dc1fcc043861f856c80a7cdbf086b51baaafb46159038a0717',
  nextManifestSha256:'8872aa596cf10f534daf3d32a8d726b3f7ed31058ecbe3737952bca2afdea971',
  oldIndexRawSha256:'5bd7f844b34d61ebefe25ef30ff9b2c0c8fce15d6f84e5441e7a999556087571',
  newIndexRawSha256:'892166e54f2f04d78099295049c67413ed8edc1a654c9e28ca6c34121cefbabb',
  newIndexGzipSha256:'ebd443f517a5a5a8d0d16685125c9a71d4c0c66ef94e48a19544d4ee788358f0',
  files:57,changed:Object.freeze([INDEX])
});
export const PLAN_SHA = 'db40290e589410dd4ed3253826ef3765a7d7e6e49bf8f35f827f5a48f2569643';
export function validateSnapshot(pin, snap, raw) {
  need(Buffer.isBuffer(raw) && sha(raw)===pin.newIndexRawSha256,'CANDIDATE_BYTES_MISMATCH');
  need(snap?.release?.name===pin.baselineRelease && snap.release.version?.name===pin.rollbackVersion,'BASELINE_RELEASE_CHANGED');
  need(snap.version?.name===pin.rollbackVersion && snap.version.status==='FINALIZED' && fingerprint(snap.version.config)===pin.configSha256,'CONFIG_CHANGED');
  const files=snap.files;
  need(files && Object.keys(files).length===pin.files && Object.hasOwn(files,INDEX) && Object.values(files).every(hex) && fingerprint(files)===pin.originalManifestSha256,'ORIGINAL_MANIFEST_CHANGED');
  const gzip=gzipSync(raw,{level:9});gzip[9]=255;
  need(sha(gzip)===pin.newIndexGzipSha256,'CANDIDATE_GZIP_MISMATCH');
  const next={...files,[INDEX]:sha(gzip)};
  need(Object.keys(next).filter(k=>next[k]!==files[k]).join(',')===INDEX && fingerprint(next)===pin.nextManifestSha256,'NEXT_MANIFEST_MISMATCH');
  return {gzip,files:next,config:structuredClone(snap.version.config)};
}
export function assertEvidence(pin, planSha, proof) {
  need(fingerprint(pin)===planSha,'PIN_HASH_MISMATCH');
  need(proof?.candidate===pin.candidate && proof.planSha256===planSha && proof.ownerVerified===true && proof.approvedForRelease===true && proof.recurringCostAdded===false,'NEW_OWNER_APPROVAL_REQUIRED');
  need(proof.independentReviewVerified===true && proof.realCandidateAccountQAVerified===true && proof.budgetVerified===true && proof.functionsAndRulesVerified===true,'RELEASE_EVIDENCE_INCOMPLETE');
  need(['ownerApprovalSha256','reviewSha256','accountQASha256','costSha256','functionsRulesSha256'].every(k=>hex(proof[k])),'EVIDENCE_REFERENCES_REQUIRED');
}
// All side effects are delegated. No production adapter is shipped here.
// A failed/ambiguous write leaves the one-time claim held for reconciliation.
export async function executeCore(pin, planSha, {hosting,journal,verifyEvidence,raw}) {
  const proof=await verifyEvidence();
  assertEvidence(pin,planSha,proof);
  const evidenceHash=fingerprint(proof);
  const initial=validateSnapshot(pin,await hosting.readSnapshot(),raw);
  need(await hosting.verifyPublicBefore(pin)===true,'PUBLIC_BASELINE_FAILED');
  need(await journal.claimOnce(planSha,proof.ownerApprovalSha256)===true,'CLAIM_UNAVAILABLE');
  const checkpoint=async (phase,version=null)=>{need(await journal.checkpoint({planSha,phase,version,rollbackVersion:pin.rollbackVersion})===true,'DURABLE_CHECKPOINT_FAILED');};
  const current=async()=>validateSnapshot(pin,await hosting.readSnapshot(),raw);
  await current();
  await checkpoint('BEFORE_CREATE');
  const created=await hosting.createVersion({config:initial.config,labels:{nico_ui_plan:planSha.slice(0,63)}});
  need(versionName(created?.name)&&created.name!==pin.rollbackVersion&&created.status==='CREATED','CREATED_VERSION_UNVERIFIED');
  await checkpoint('CREATED',created.name);
  const reply=await hosting.populateFiles(created.name,initial.files);
  const needed=reply?.uploadRequiredHashes;
  need(Array.isArray(needed)&&needed.length<=1&&needed.every(x=>x===pin.newIndexGzipSha256),'UNEXPECTED_UPLOAD_REQUIRED');
  if(needed.length){
    const upload='https://upload-firebasehosting.googleapis.com/upload/'+created.name+'/files';
    need(reply.uploadUrl===upload,'UNEXPECTED_UPLOAD_URL');
    await hosting.uploadIndex(created.name,needed[0],initial.gzip);
  }
  await hosting.finalizeVersion(created.name);
  const finalized=await hosting.readVersion(created.name);
  need(finalized?.version?.name===created.name&&finalized.version.status==='FINALIZED'&&fingerprint(finalized.version.config)===pin.configSha256&&fingerprint(finalized.files)===pin.nextManifestSha256,'FINALIZED_VERSION_MISMATCH');
  await checkpoint('FINALIZED_NOT_LIVE',created.name);
  await current();
  const finalProof=await verifyEvidence();
  assertEvidence(pin,planSha,finalProof);
  need(fingerprint(finalProof)===evidenceHash,'APPROVAL_EVIDENCE_CHANGED');
  need(await hosting.verifyPublicBefore(pin)===true,'PUBLIC_BASELINE_FAILED');
  await checkpoint('BEFORE_PUBLISH',created.name);
  // Last pre-publish read. The live adapter must also serialize Hosting operations.
  await current();
  const published=await hosting.publishVersion(created.name);
  need(published?.version?.name===created.name,'PUBLISH_RESULT_UNVERIFIED');
  await checkpoint('PUBLISH_RESPONSE_RECEIVED',created.name);
  need(await hosting.verifyPublicAfter(pin,created.name)===true,'PUBLISH_POSTCHECK_FAILED_RECONCILE_NO_RETRY');
  await checkpoint('VERIFIED_LIVE',created.name);
  return {state:'HOSTING_RELEASED',released:created.name,rollback:pin.rollbackVersion,planSha256:planSha,files:pin.files};
}
export const executePinnedSuccessor=deps=>executeCore(PIN,PLAN_SHA,deps);
