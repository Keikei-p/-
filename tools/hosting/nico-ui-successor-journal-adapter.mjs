// Draft one-time execution journal for the new UI plan; no CLI or auto-execution.
// Uses only a new object in the existing release-control bucket. Never touches old journal.
import {randomUUID,createHash} from 'node:crypto';
import {PIN,PLAN_SHA,fingerprint} from './nico-ui-successor-release-core.mjs';
const need=(v,m)=>{if(!v)throw Error(m)};
const hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const gen=x=>typeof x==='string'&&/^[1-9][0-9]*$/.test(x);
const version=x=>typeof x==='string'&&/^sites\/nico-factory\/versions\/[a-f0-9]{16}$/.test(x);
const BUCKET='gcf-v2-sources-904932511564-asia-northeast1';
const PHASES=['CLAIMED','BEFORE_CREATE','CREATED','FINALIZED_NOT_LIVE','BEFORE_PUBLISH','PUBLISH_RESPONSE_RECEIVED','VERIFIED_LIVE'];
const schema='nico-ui-successor-claim-v1';
const digest=x=>createHash('sha256').update(x).digest('hex');
export function createJournalAdapter({fetchImpl,getToken,writeEnabled=false,planSha=PLAN_SHA,pin=PIN,newId=randomUUID}){
  need(typeof fetchImpl==='function'&&typeof getToken==='function','DEPENDENCIES_REQUIRED');
  need(hex(planSha)&&fingerprint(pin)===planSha,'PLAN_MISMATCH');
  const object='nico-release-control/ui-successor/'+planSha+'.json';
  const meta='https://storage.googleapis.com/storage/v1/b/'+BUCKET+'/o/'+encodeURIComponent(object);
  const upload='https://storage.googleapis.com/upload/storage/v1/b/'+BUCKET+'/o?uploadType=media&name='+encodeURIComponent(object);
  let state=null,generation=null,closed=false;
  async function request(method,url,bytes){
    need(method==='GET'||writeEnabled===true,'JOURNAL_WRITE_DISABLED');
    const allowed=method==='GET'&&(url===meta||url===meta+'?alt=media&generation='+generation||/^\d+$/.test(new URL(url).searchParams.get('generation')??'')&&url===meta+'?alt=media&generation='+new URL(url).searchParams.get('generation'))||method==='POST'&&(url===upload+'&ifGenerationMatch=0'||gen(generation)&&url===upload+'&ifGenerationMatch='+generation);
    need(allowed,'JOURNAL_SCOPE');
    const token=await getToken();need(typeof token==='string'&&token.length>30&&!/\s/.test(token),'ADC_REQUIRED');
    return fetchImpl(url,{method,redirect:'error',signal:AbortSignal.timeout(30000),headers:{Authorization:'Bearer '+token,'x-goog-user-project':pin.project,...(bytes?{'Content-Type':'application/json'}:{})},body:bytes});
  }
  function valid(s){
    need(s?.schema===schema&&s.planSha===planSha&&s.candidate===pin.candidate&&s.rollbackVersion===pin.rollbackVersion&&hex(s.ownerApprovalSha256)&&typeof s.claimId==='string'&&/^[a-f0-9-]{36}$/.test(s.claimId)&&PHASES.includes(s.phase)&&Number.isInteger(s.sequence)&&PHASES[s.sequence]===s.phase,'JOURNAL_INVALID');
    need(s.sequence<2?s.version===null:version(s.version)&&s.version!==pin.rollbackVersion,'JOURNAL_VERSION_INVALID');
  }
  async function readGeneration(g){
    need(gen(g),'GENERATION_INVALID');
    const r=await request('GET',meta+'?alt=media&generation='+g);
    need(r.ok,'JOURNAL_READ_'+r.status);
    const bytes=Buffer.from(await r.arrayBuffer());need(bytes.length>0&&bytes.length<=8192,'JOURNAL_SIZE');
    const s=JSON.parse(bytes.toString('utf8'));valid(s);return {state:s,sha256:digest(bytes),generation:g};
  }
  async function observe(){
    const r=await request('GET',meta);
    if(r.status===404)return null;
    need(r.ok,'JOURNAL_METADATA_'+r.status);
    const m=await r.json();need(m.bucket===BUCKET&&m.name===object&&gen(m.generation),'JOURNAL_METADATA_MISMATCH');
    return readGeneration(m.generation);
  }
  async function save(next,expected){
    valid(next);
    const bytes=Buffer.from(JSON.stringify(next));
    const r=await request('POST',upload+'&ifGenerationMatch='+expected,bytes);
    if(r.status===412){closed=true;return false}
    need(r.ok,'JOURNAL_SAVE_'+r.status);
    const m=await r.json();need(m.bucket===BUCKET&&m.name===object&&gen(m.generation)&&m.generation!==expected,'JOURNAL_SAVE_UNVERIFIED');
    const read=await readGeneration(m.generation);
    need(read.sha256===digest(bytes),'JOURNAL_READBACK_MISMATCH');
    generation=m.generation;state=next;return true;
  }
  return {
    observe,
    claimOnce:async(p,ownerApprovalSha256)=>{
      need(p===planSha&&hex(ownerApprovalSha256),'CLAIM_SCOPE');
      if(closed||state)return false;
      // No adoption of an existing claim. No retry after uncertain create.
      closed=true;
      const next={schema,planSha,candidate:pin.candidate,rollbackVersion:pin.rollbackVersion,ownerApprovalSha256,claimId:newId(),phase:'CLAIMED',sequence:0,version:null};
      const ok=await save(next,'0');
      if(ok)closed=false;
      return ok;
    },
    checkpoint:async event=>{
      need(!closed&&state&&event?.planSha===planSha&&event.rollbackVersion===pin.rollbackVersion&&PHASES[state.sequence+1]===event.phase,'CHECKPOINT_SEQUENCE');
      need(state.sequence<2||event.version===state.version,'CHECKPOINT_VERSION_CHANGED');
      const next={...state,phase:event.phase,sequence:state.sequence+1,version:event.version};
      closed=true;
      const ok=await save(next,generation);
      if(ok&&next.phase!=='VERIFIED_LIVE')closed=false;
      return ok;
    }
  };
}
// Read-only interpretation, not an automatic retry or rollback instruction.
export function classifyRecovery(record,liveRelease,pin=PIN){
  if(!record)return 'NO_CLAIM';
  const s=record.state;
  if(!s||s.planSha!==fingerprint(pin)||s.candidate!==pin.candidate||s.rollbackVersion!==pin.rollbackVersion||!PHASES.includes(s.phase))return 'STOP_UNBOUND_CLAIM';
  const live=liveRelease?.version?.name;
  if(!version(live))return 'STOP_LIVE_UNKNOWN';
  if(s.version&&live===s.version)return s.phase==='VERIFIED_LIVE'?'ALREADY_VERIFIED':'LIVE_CANDIDATE_REQUIRES_POSTCHECK';
  if(live===pin.rollbackVersion&&liveRelease.name===pin.baselineRelease)return 'BASELINE_LIVE_HOLD_CLAIM_NO_RETRY';
  return 'STOP_UNEXPECTED_LIVE_RELEASE';
}
