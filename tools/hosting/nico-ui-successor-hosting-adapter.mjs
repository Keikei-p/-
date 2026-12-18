// Draft adapter: dependency-injected fetch/token. No CLI, no secret access, no auto-run.
import {createHash} from 'node:crypto';
import {PIN,PLAN_SHA,fingerprint} from './nico-ui-successor-release-core.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const need=(v,m)=>{if(!v)throw Error(m)};
const SITE='sites/nico-factory', API='https://firebasehosting.googleapis.com/v1beta1/';
const ORIGIN='https://nico-factory.web.app', UP='https://upload-firebasehosting.googleapis.com/upload/';
const ROUTE='/v1/owner-visible-counts', DIRECT='https://asia-northeast1-sales-management-cc116.cloudfunctions.net/getVerifiedJointCountRanking'+ROUTE;
const DIAG='bebf426882ccedf2a5e17d410277466e050ac7bfbdcba357e1911facc4f76249';
const versionName=x=>typeof x==='string'&&/^sites\/nico-factory\/versions\/[a-f0-9]{16}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
export function createHostingAdapter({fetchImpl,getToken,writeEnabled=false,pin=PIN,planSha=PLAN_SHA}){
  need(typeof fetchImpl==='function'&&typeof getToken==='function','DEPENDENCIES_REQUIRED');
  need(fingerprint(pin)===planSha,'PIN_MISMATCH');
  let created=null,phase='INITIAL';
  async function request(method,url,body,upload=false){
    need(method==='GET'||writeEnabled===true,'WRITE_DISABLED');
    const target=new URL(url);
    need((target.origin==='https://firebasehosting.googleapis.com'&&target.pathname.startsWith('/v1beta1/'+SITE+'/'))||(upload&&created&&url===UP+created+'/files/'+pin.newIndexGzipSha256),'TRANSPORT_SCOPE');
    const token=await getToken();
    need(typeof token==='string'&&token.length>30&&!/\s/.test(token),'ADC_REQUIRED');
    const headers={Authorization:'Bearer '+token,'x-goog-user-project':pin.project};
    if(body!==undefined)headers['Content-Type']=upload?'application/octet-stream':'application/json';
    const r=await fetchImpl(url,{method,redirect:'error',signal:AbortSignal.timeout(60000),headers,body:body===undefined?undefined:upload?body:JSON.stringify(body)});
    need(r.ok,'HOSTING_'+method+'_'+r.status);
    const text=await r.text();return upload||!text?{}:JSON.parse(text);
  }
  async function latest(){
    const r=await request('GET',API+SITE+'/releases?pageSize=1');
    need(r.releases?.length===1&&/^sites\/nico-factory\/releases\/\d+$/.test(r.releases[0].name)&&versionName(r.releases[0].version?.name),'INVALID_RELEASE');
    return r.releases[0];
  }
  async function readVersion(name){
    need(versionName(name)&&(name===pin.rollbackVersion||name===created),'VERSION_SCOPE');
    const version=await request('GET',API+name);
    need(version.name===name&&version.status==='FINALIZED'&&version.config,'VERSION_NOT_FINALIZED');
    const files=Object.create(null),seen=new Set();let page='';
    do{
      need(typeof page==='string'&&!seen.has(page)&&seen.size<5,'PAGE_LOOP');seen.add(page);
      const params=new URLSearchParams({pageSize:'1000'});if(page)params.set('pageToken',page);
      const r=await request('GET',API+name+'/files?'+params);
      need(Array.isArray(r.files),'INVALID_MANIFEST');
      for(const f of r.files){
        need(f.status==='ACTIVE'&&typeof f.path==='string'&&f.path.startsWith('/')&&!Object.hasOwn(files,f.path)&&hash(f.hash)&&Object.keys(files).length<pin.files,'INVALID_MANIFEST_ENTRY');
        files[f.path]=f.hash;
      }
      page=r.nextPageToken??'';
    }while(page);
    need(Object.keys(files).length===pin.files,'MANIFEST_SIZE');
    return {version,files};
  }
  async function readSnapshot(){
    const release=await latest();
    need(release.name===pin.baselineRelease&&release.version.name===pin.rollbackVersion,'BASELINE_CHANGED');
    const snap=await readVersion(pin.rollbackVersion);
    need((await latest()).name===release.name,'BASELINE_CHANGED_DURING_READ');
    return {release,...snap};
  }
  async function publicGet(url){
    need([ORIGIN+'/index.html',ORIGIN+'/finance-boundary-four.html',ORIGIN+ROUTE,DIRECT].includes(url),'PUBLIC_SCOPE');
    return fetchImpl(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(25000),headers:{'Cache-Control':'no-cache'}});
  }
  async function publicChecks(indexHash){
    for(const [url,expected] of [[ORIGIN+'/index.html',indexHash],[ORIGIN+'/finance-boundary-four.html',DIAG]]){
      const r=await publicGet(url);need(r.status===200&&sha(Buffer.from(await r.arrayBuffer()))===expected,'PUBLIC_BYTES_MISMATCH');
    }
    for(const url of [ORIGIN+ROUTE,DIRECT]){
      const r=await publicGet(url);need(r.status===401&&/^application\/json\b/i.test(r.headers.get('content-type')??'')&&/\bno-store\b/i.test(r.headers.get('cache-control')??'')&&await r.text()==='{"error":"request_blocked"}','ANONYMOUS_BOUNDARY_FAILED');
    }
    return true;
  }
  const samePin=p=>need(fingerprint(p)===planSha,'PIN_MISMATCH');
  return {
    readSnapshot,readVersion,
    verifyPublicBefore:async p=>{samePin(p);return publicChecks(pin.oldIndexRawSha256)},
    createVersion:async({config,labels})=>{
      need(phase==='INITIAL'&&fingerprint(config)===pin.configSha256&&fingerprint(labels)===fingerprint({nico_ui_plan:planSha.slice(0,63)}),'CREATE_SCOPE');
      phase='CREATE_ATTEMPTED';
      const r=await request('POST',API+SITE+'/versions',{config,labels});
      need(versionName(r.name)&&r.name!==pin.rollbackVersion&&r.status==='CREATED','CREATED_VERSION_INVALID');created=r.name;phase='CREATED';return r;
    },
    populateFiles:async(name,files)=>{
      need(phase==='CREATED'&&name===created&&fingerprint(files)===pin.nextManifestSha256,'POPULATE_SCOPE');
      phase='POPULATE_ATTEMPTED';const r=await request('POST',API+created+':populateFiles',{files});
      need(Array.isArray(r.uploadRequiredHashes)&&r.uploadRequiredHashes.length<=1&&r.uploadRequiredHashes.every(h=>h===pin.newIndexGzipSha256),'UPLOAD_SET_INVALID');
      phase=r.uploadRequiredHashes.length?'UPLOAD_REQUIRED':'POPULATED';return r;
    },
    uploadIndex:async(name,h,bytes)=>{
      need(phase==='UPLOAD_REQUIRED'&&name===created&&h===pin.newIndexGzipSha256&&Buffer.isBuffer(bytes)&&sha(bytes)===h,'UPLOAD_SCOPE');
      phase='UPLOAD_ATTEMPTED';await request('POST',UP+created+'/files/'+h,bytes,true);phase='POPULATED';
    },
    finalizeVersion:async name=>{
      need(phase==='POPULATED'&&name===created,'FINALIZE_SCOPE');phase='FINALIZE_ATTEMPTED';
      await request('PATCH',API+created+'?updateMask=status',{status:'FINALIZED'});phase='FINALIZED';
    },
    publishVersion:async name=>{
      need(phase==='FINALIZED'&&name===created,'PUBLISH_SCOPE');
      const finalized=await readVersion(created);
      need(fingerprint(finalized.files)===pin.nextManifestSha256&&fingerprint(finalized.version.config)===pin.configSha256,'PUBLISH_VERSION_MISMATCH');
      const current=await latest();need(current.name===pin.baselineRelease&&current.version.name===pin.rollbackVersion,'PUBLISH_BASELINE_CHANGED');
      phase='PUBLISH_ATTEMPTED';const r=await request('POST',API+SITE+'/releases?versionName='+encodeURIComponent(created),{});
      need(r.version?.name===created,'PUBLISH_RESPONSE_INVALID');phase='PUBLISHED';return r;
    },
    verifyPublicAfter:async(p,name)=>{
      samePin(p);need(phase==='PUBLISHED'&&name===created,'POSTCHECK_SCOPE');
      need((await latest()).version.name===created,'POSTCHECK_LIVE_VERSION');
      await publicChecks(pin.newIndexRawSha256);
      need((await latest()).version.name===created,'POSTCHECK_LIVE_CHANGED');return true;
    }
  };
}
