import {createHash,createPublicKey,verify} from 'node:crypto';
const project='sales-management-cc116';
const root='asia-northeast1-docker.pkg.dev/'+project+'/gcf-artifacts/';
const bucket='gcf-v2-sources-904932511564-asia-northeast1';
const hex=/^[a-f0-9]{64}$/;
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const check=(ok,code)=>{if(!ok)throw Error(code);};
const type='application/vnd.in-toto+json';
const builder='https://cloudbuild.googleapis.com/GoogleHostedWorker';
const keyId=/^projects\/verified-builder\/locations\/global\/keyRings\/attestor\/cryptoKeys\/(?:google-hosted-worker|provenanceSigner)\/cryptoKeyVersions\/[1-9]\d*$/;
const b64=s=>{check(typeof s==='string'&&s.length>0&&s.length<=4194304&&/^[A-Za-z0-9+/_-]+={0,2}$/.test(s),'INVALID_ENVELOPE_BYTES');return Buffer.from(s,'base64');};
export function expectedScope(d){
 const source=d?.archives?.after?.source,image=d?.image;
 check(d?.schema==='nico-rr006-stage-dossier-v1'&&Number.isInteger(d.stage)&&d.stage>=2&&d.stage<=11&&
 typeof image==='string'&&image.startsWith(root)&&/^[a-z0-9_.-]+@sha256:[a-f0-9]{64}$/.test(image.slice(root.length))&&
 /^projects\/(?:904932511564|sales-management-cc116)\/locations\/asia-northeast1\/builds\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(d.build??'')&&
 source?.bucket===bucket&&typeof source.object==='string'&&/^[A-Za-z0-9_./-]{1,512}$/.test(source.object)&&!source.object.split('/').includes('..')&&
 /^[1-9]\d*$/.test(source.generation??'')&&hex.test(d.archives.after.sha256??''),'PROVENANCE_SCOPE_INVALID');
 return {image,build:d.build,sourceUri:'gs://'+source.bucket+'/'+source.object+'#'+source.generation,sourceSha256:d.archives.after.sha256};
}
// This is supplementary evidence only. No current release or journal authority.
// Trusted key PEM and its SPKI hash must be independently pinned before use.
// Never use public keys, identity assertions or digests from the occurrence as trust roots.
export function assessOccurrence(row,scope,trustedKeys=[]){
 if(row?.kind!=='BUILD'||row.resourceUri!=='https://'+scope.image)return 'SCOPE_MISMATCH';
 const e=row.envelope;
 if(!e||!Array.isArray(e.signatures)||!e.signatures.length)return 'NO_SIGNATURE';
 if(e.payloadType!==type)return 'UNSUPPORTED_ENVELOPE';
 const bytes=b64(e.payload),p=JSON.parse(bytes.toString('utf8'));
 if(p._type!=='https://in-toto.io/Statement/v1'||p.predicateType!=='https://slsa.dev/provenance/v1')return 'UNSUPPORTED_PREDICATE';
 const rd=p.predicate?.runDetails,def=p.predicate?.buildDefinition;
 const id=scope.build.split('/').at(-1),allowed=['904932511564',project].map(x=>'https://cloudbuild.googleapis.com/v1/projects/'+x+'/locations/asia-northeast1/builds/'+id);
 const [name,digest]=scope.image.split('@sha256:');
 if(rd?.builder?.id!==builder||!allowed.includes(rd?.metadata?.invocationId)||!Array.isArray(p.subject)||
 !p.subject.some(s=>[name,'https://'+name,scope.image,'https://'+scope.image].includes(s?.name)&&s?.digest?.sha256===digest))return 'BUILD_OR_IMAGE_MISMATCH';
 // Exact generation plus exact archive hash are required. Other source formats are held, not guessed.
 if(!Array.isArray(def?.resolvedDependencies)||!def.resolvedDependencies.some(s=>s?.uri===scope.sourceUri&&s?.digest?.sha256===scope.sourceSha256))return 'SOURCE_LINK_UNVERIFIED';
 const pae=Buffer.concat([Buffer.from('DSSEv1 '+Buffer.byteLength(type)+' '+type+' '+bytes.length+' '),bytes]);
 let attempted=false;
 for(const sig of e.signatures){
  if(!keyId.test(sig?.keyid??''))continue;
  const pin=trustedKeys.find(k=>k.keyId===sig.keyid);
  if(!pin)continue;
  const key=createPublicKey(pin.pem);
  check(hex.test(pin.spkiSha256??'')&&sha(key.export({type:'spki',format:'der'}))===pin.spkiSha256,'TRUST_KEY_HASH_MISMATCH');
  attempted=true;
  if(verify('sha256',pae,key,b64(sig.sig)))return 'SIGNATURE_AND_SCOPE_VERIFIED';
 }
 return attempted?'SIGNATURE_INVALID':'TRUST_KEY_NOT_PINNED';
}
// request must be the caller's authenticated read-only transport. Only fixed-origin GETs.
export async function collectProvenance({dossier,request,trustedKeys=[]}){
 const scope=expectedScope(dossier),pages=[],rows=[],seen=new Set();let next;
 do{
  check(pages.length<20,'PROVENANCE_PAGINATION_LIMIT');
  const url=new URL('https://containeranalysis.googleapis.com/v1/projects/'+project+'/occurrences');
  url.searchParams.set('filter','kind="BUILD" AND resourceUrl="https://'+scope.image+'"');
  url.searchParams.set('pageSize','100');if(next)url.searchParams.set('pageToken',next);
  const bytes=await request('GET',url.href,undefined,true);
  check(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=8*1024*1024,'PROVENANCE_RESPONSE_BYTES_REQUIRED');
  const p=JSON.parse(bytes.toString('utf8'));
  check(p&&typeof p==='object'&&!Array.isArray(p)&&(p.occurrences===undefined||Array.isArray(p.occurrences)),'PROVENANCE_RESPONSE_INVALID');
  pages.push(bytes);rows.push(...(p.occurrences??[]));next=p.nextPageToken;
  check(!next||(typeof next==='string'&&next.length<=4096&&!seen.has(next)),'PROVENANCE_PAGE_TOKEN_INVALID');if(next)seen.add(next);
 }while(next);
 const statuses=rows.map(row=>{try{return assessOccurrence(row,scope,trustedKeys);}catch{return 'INVALID_OR_UNTRUSTED_EVIDENCE';}});
 const state=!rows.length?'NO_OCCURRENCES_RETURNED':statuses.includes('SIGNATURE_AND_SCOPE_VERIFIED')&&statuses.every(s=>s==='SIGNATURE_AND_SCOPE_VERIFIED')?'SIGNATURE_AND_SCOPE_VERIFIED':'REVIEW_REQUIRED';
 return {schema:'nico-rr006-provenance-sidecar-v1',scope,state,statuses,pages:pages.map((bytes,i)=>({name:'provenance-page-'+(i+1)+'.json',sha256:sha(bytes),bytes})),releaseAuthorized:false,journalWrites:0,deploys:0};
}
