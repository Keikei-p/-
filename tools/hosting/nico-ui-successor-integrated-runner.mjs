// Draft successor orchestration; no top-level execution, no credential storage.
// A trusted main-only manual caller must verify the exact merged runner and
// authentic human approval before enabling writes.
import {createHash} from 'node:crypto';
import {PIN,PLAN_SHA,fingerprint,validateSnapshot,executePinnedSuccessor} from './nico-ui-successor-release-core.mjs';
import {createHostingAdapter} from './nico-ui-successor-hosting-adapter.mjs';
import {createJournalAdapter} from './nico-ui-successor-journal-adapter.mjs';
import {createEvidenceVerifier} from './nico-ui-successor-evidence-verifier.mjs';
const need=(ok,m)=>{if(!ok)throw Error(m)};
const sha=b=>createHash('sha256').update(b).digest('hex');
const BLOB='5288053bcb26b93768ba3130c00d2bb2118eabf5';
const BUCKET='gcf-v2-sources-904932511564-asia-northeast1';
const GH='https://api.github.com/repos/Keikei-p/-';
const GCS='https://storage.googleapis.com/storage/v1/b/'+BUCKET+'/o/';
const LEGACY='nico-release-control/rr006-20261210.json';
const LEGACY_PLAN='ba36eb04e1ce6accbb3e885a0ef0f088062a7b3ae18cc7deb0e77995869fd29e';
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const commit=x=>typeof x==='string'&&/^[a-f0-9]{40}$/.test(x);
const gen=x=>typeof x==='string'&&/^[1-9][0-9]*$/.test(x);
const FLAGS=['NICO_SAME_APP_JOINT_HTTP_ENABLED','NICO_PARTNER_TAB_UI_ENABLED','NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED'];
const replaceOnce=(s,a,b)=>{need(s.split(a).length===2,'CANDIDATE_TRANSFORM_MISMATCH');return s.replace(a,b)};
export function materializeCandidate(blob){
  need(blob?.sha===BLOB&&blob.encoding==='base64'&&typeof blob.content==='string','CANDIDATE_BLOB_INVALID');
  const bytes=Buffer.from(blob.content,'base64');
  need(bytes.length>0&&bytes.length<4*1024*1024&&createHash('sha1').update(Buffer.from('blob '+bytes.length+'\0')).update(bytes).digest('hex')===BLOB,'CANDIDATE_GIT_HASH_MISMATCH');
  let s=bytes.toString('utf8');
  for(const f of FLAGS)s=replaceOnce(s,'const '+f+' = false;','const '+f+' = true;');
  s=replaceOnce(s,'endpoint:"https://asia-northeast1-sales-management-cc116.cloudfunctions.net/getVerifiedJointCountRanking"','endpoint:"https://nico-factory.web.app/v1/owner-visible-counts"');
  const raw=Buffer.from(s);need(sha(raw)===PIN.newIndexRawSha256,'CANDIDATE_RAW_HASH_MISMATCH');
  return raw;
}
export function validateManualContext({event,ref,actor,triggeringActor,repository,mainSha,checkedOutSha,runnerHead,confirmation,mode,ownerCommentId,ownerBodySha256}){
  need(event==='workflow_dispatch'&&ref==='refs/heads/main'&&repository==='Keikei-p/-'&&actor==='Keikei-p'&&triggeringActor===actor,'TRUSTED_MANUAL_MAIN_REQUIRED');
  need(commit(mainSha)&&checkedOutSha===mainSha&&commit(runnerHead),'RUNNER_CHECKOUT_MISMATCH');
  need(['verify','publish'].includes(mode)&&confirmation===(mode==='verify'?'VERIFY_NICO_UI_SUCCESSOR ':'PUBLISH_NICO_UI_SUCCESSOR ')+PLAN_SHA,'EXACT_CONFIRMATION_REQUIRED');
  need(Number.isSafeInteger(ownerCommentId)&&ownerCommentId>0&&hex(ownerBodySha256),'OWNER_APPROVAL_PIN_REQUIRED');
}
export function validateLegacyJournal(s){
  need(s?.schema==='nico-rr006-working-journal-v1'&&['idle','closed'].includes(s.phase)&&s.claim===null&&hex(s.binding),'LEGACY_OPERATION_ACTIVE_OR_INVALID');
  const j=s.journal;
  need(j?.attemptBindingSha256===s.binding&&j.rules?.state==='RULES_VERIFIED'&&Array.isArray(j.done)&&j.done.length===11&&!j.pending&&!j.hosting?.pending&&j.hosting?.released===PIN.rollbackVersion&&j.hosting?.planHash===LEGACY_PLAN,'LEGACY_RELEASE_NOT_SETTLED');
  need(s.hostingDispatch===undefined||s.hostingDispatch?.status==='claimed','LEGACY_DISPATCH_NOT_SETTLED');
}
export function createScopedReaders({fetchImpl,getGithubToken,getCloudToken}){
  need(typeof fetchImpl==='function'&&typeof getGithubToken==='function'&&typeof getCloudToken==='function','READER_DEPENDENCIES_REQUIRED');
  async function get(url,token,google=false){
    need(typeof token==='string'&&token.length>20&&!/\s/.test(token),'CREDENTIAL_UNAVAILABLE');
    const r=await fetchImpl(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+token,...(google?{'x-goog-user-project':PIN.project}:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'})}});
    need(r.ok,'SCOPED_READ_HTTP_'+r.status);
    return r;
  }
  const gh=async path=>(await get(GH+path,await getGithubToken())).json();
  const gcs=async(object,query='')=>get(GCS+encodeURIComponent(object)+query,await getCloudToken(),true);
  async function readLegacy(){
    const m=await (await gcs(LEGACY)).json();
    need(m.bucket===BUCKET&&m.name===LEGACY&&gen(m.generation),'LEGACY_META_INVALID');
    const s=await (await gcs(LEGACY,'?alt=media&generation='+m.generation)).json();
    validateLegacyJournal(s);
    const check=await (await gcs(LEGACY)).json();
    need(check.bucket===BUCKET&&check.name===LEGACY&&check.generation===m.generation,'LEGACY_GENERATION_CHANGED');
    return m.generation;
  }
  return {
    verifyMergedRunner:async({runnerHead,mainSha})=>{
      const [pr,main,ui]=await Promise.all([gh('/pulls/864'),gh('/git/ref/heads/main'),gh('/pulls/862')]);
      need(pr.merged===true&&pr.head?.sha===runnerHead&&pr.merge_commit_sha===mainSha&&pr.base?.ref==='main'&&main.object?.sha===mainSha&&ui.head?.sha===PIN.candidate,'RUNNER_OR_CANDIDATE_CHANGED');
    },
    readCandidate:async()=>materializeCandidate(await gh('/git/blobs/'+BLOB)),
    readOwnerComment:async id=>{need(Number.isSafeInteger(id)&&id>0,'COMMENT_SCOPE');return gh('/issues/comments/'+id)},
    readPrivateEvidence:async ref=>{
      need(ref&&['review','accountQA','cost','functionsRules'].some(k=>ref.object==='nico-release-control/ui-successor/evidence/'+PLAN_SHA+'/'+k+'.json')&&gen(ref.generation)&&hex(ref.sha256),'PRIVATE_EVIDENCE_SCOPE');
      const m=await (await gcs(ref.object,'?generation='+ref.generation)).json();
      need(m.bucket===BUCKET&&m.name===ref.object&&m.generation===ref.generation&&Number(m.size)>0&&Number(m.size)<=65536,'PRIVATE_EVIDENCE_META_INVALID');
      const bytes=Buffer.from(await (await gcs(ref.object,'?alt=media&generation='+ref.generation)).arrayBuffer());
      need(bytes.length===Number(m.size)&&sha(bytes)===ref.sha256,'PRIVATE_EVIDENCE_READBACK_MISMATCH');
      return bytes;
    },
    readLegacy
  };
}
export async function runIntegratedSuccessor({context,fetchImpl,getGithubToken,getCloudToken,now=Date.now}){
  validateManualContext(context);
  const readers=createScopedReaders({fetchImpl,getGithubToken,getCloudToken});
  await readers.verifyMergedRunner(context);
  const raw=await readers.readCandidate();
  const legacyGeneration=await readers.readLegacy();
  const checkLegacy=async()=>{need(await readers.readLegacy()===legacyGeneration,'LEGACY_GENERATION_CHANGED')};
  const verifyEvidence=createEvidenceVerifier({runnerHead:context.runnerHead,ownerCommentId:context.ownerCommentId,ownerBodySha256:context.ownerBodySha256,readOwnerComment:readers.readOwnerComment,readPrivateEvidence:readers.readPrivateEvidence,now});
  const proof=await verifyEvidence();
  const expectedProof=fingerprint(proof);
  // No side effects in verify mode; no existing claim adoption in either mode.
  const readHosting=createHostingAdapter({fetchImpl,getToken:getCloudToken});
  const readJournal=createJournalAdapter({fetchImpl,getToken:getCloudToken});
  validateSnapshot(PIN,await readHosting.readSnapshot(),raw);
  await readHosting.verifyPublicBefore(PIN);
  need(await readJournal.observe()===null,'EXISTING_CLAIM_HOLD_NO_RETRY');
  await checkLegacy();
  if(context.mode==='verify')return {state:'READY_FOR_SEPARATE_PUBLISH',planSha256:PLAN_SHA,productionWrites:0,deployed:false};
  // The shared GitHub concurrency group is required in the caller. It cannot
  // serialize external operators; their stopped-state evidence is mandatory.
  const checkedFetch=async(url,options)=>{
    if(options.method!=='GET')await checkLegacy();
    return fetchImpl(url,options);
  };
  const hosting=createHostingAdapter({fetchImpl:checkedFetch,getToken:getCloudToken,writeEnabled:true});
  const journal=createJournalAdapter({fetchImpl:checkedFetch,getToken:getCloudToken,writeEnabled:true});
  const reverify=async()=>{
    await readers.verifyMergedRunner(context);await checkLegacy();
    const p=await verifyEvidence();need(fingerprint(p)===expectedProof,'APPROVAL_EVIDENCE_CHANGED');return p;
  };
  return executePinnedSuccessor({hosting,journal,verifyEvidence:reverify,raw});
}
