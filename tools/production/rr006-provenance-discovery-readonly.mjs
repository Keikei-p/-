// Optional provenance discovery only. No release authorization, no IAM/API
// changes, no build, no deploy. A BUILD occurrence is not signature verification.
import {createHash} from 'node:crypto';
const project='sales-management-cc116';
const prefix='asia-northeast1-docker.pkg.dev/'+project+'/gcf-artifacts/';
const root='https://containeranalysis.googleapis.com/v1/projects/'+project;
export async function discoverBuildProvenance({image,request,scope='global'}){
 if(!['global','asia-northeast1'].includes(scope))throw Error('UNSUPPORTED_PROVENANCE_SCOPE');
 const base=root+(scope==='global'?'':'/locations/asia-northeast1')+'/occurrences';
 if(typeof image!=='string'||!image.startsWith(prefix)||
 !/^[a-z0-9_./-]+@sha256:[a-f0-9]{64}$/.test(image.slice(prefix.length))||
 image.includes('..')||typeof request!=='function')throw Error('EXACT_IMMUTABLE_IMAGE_REQUIRED');
 const uri='https://'+image;
 const filter='kind="BUILD" AND resourceUrl="'+uri+'"';
 const candidates=[],seen=new Set(),pages=[];
 const result=(state,extra={})=>({state,...extra,releaseAuthorized:false,writes:0,signatureVerified:false,residualRiskCleared:false});
 let token='';
 do{
  if(seen.has(token)||pages.length>=10)return result('INCOMPLETE_METADATA_PAGINATION');
  seen.add(token);
  const params=new URLSearchParams({filter,pageSize:'100'});
  if(token)params.set('pageToken',token);
  let response;
  try{response=await request('GET',base+'?'+params);}
  catch(e){return result('METADATA_READ_UNAVAILABLE',{httpStatus:[401,403,404,429,500,503].includes(e?.status)?e.status:null});}
  if(!response||typeof response!=='object'||Array.isArray(response)||
    (response.occurrences!==undefined&&!Array.isArray(response.occurrences))||
    (response.nextPageToken!==undefined&&typeof response.nextPageToken!=='string'))
   return result('INVALID_METADATA_RESPONSE');
  if(response.unreachable!==undefined&&(!Array.isArray(response.unreachable)||response.unreachable.length))
   return result('INCOMPLETE_METADATA_REGIONS');
  pages.push(response);
  for(const row of response.occurrences??[]){
   if(row?.kind!=='BUILD'||row.resourceUri!==uri||typeof row.name!=='string'||
    ![ 'projects/'+project+'/occurrences/', 'projects/'+project+'/locations/asia-northeast1/occurrences/' ].some(p=>row.name.startsWith(p)&&/^[a-zA-Z0-9_-]+$/.test(row.name.slice(p.length))))
    return result('METADATA_SCOPE_MISMATCH');
   if(candidates.some(c=>c.name===row.name))return result('DUPLICATE_OCCURRENCE_STOP');
   candidates.push({name:row.name,hasBuildMetadata:!!row.build,
    hasSignedEnvelope:typeof row.envelope?.payload==='string'&&row.envelope.payload.length>0&&Array.isArray(row.envelope.signatures)&&row.envelope.signatures.some(x=>typeof x?.keyid==='string'&&x.keyid.length>0&&typeof x.sig==='string'&&x.sig.length>0),
    rawSha256:createHash('sha256').update(JSON.stringify(row)).digest('hex')});
  }
  token=response.nextPageToken??'';
 }while(token);
 return result(candidates.length?'CANDIDATES_REQUIRE_CRYPTOGRAPHIC_AND_SOURCE_VERIFICATION':'NO_BUILD_OCCURRENCE_FOUND',
  {image,candidates,pageCount:pages.length});
}

// The legacy global and regional endpoints are advisory alternatives. Do not
// repeat a successful positive lookup; do not turn a failed/partial lookup
// into proof of absence or a release condition.
export async function discoverAvailableBuildProvenance(input){
 const global=await discoverBuildProvenance({...input,scope:'global'});
 if(global.state==='CANDIDATES_REQUIRE_CRYPTOGRAPHIC_AND_SOURCE_VERIFICATION')
  return {...global,checkedScopes:['global']};
 const regional=await discoverBuildProvenance({...input,scope:'asia-northeast1'});
 if(regional.state==='CANDIDATES_REQUIRE_CRYPTOGRAPHIC_AND_SOURCE_VERIFICATION')
  return {...regional,checkedScopes:['global','asia-northeast1'],globalState:global.state};
 const bothEmpty=global.state==='NO_BUILD_OCCURRENCE_FOUND'&&regional.state==='NO_BUILD_OCCURRENCE_FOUND';
 return {state:bothEmpty?'NO_BUILD_OCCURRENCE_FOUND':'PROVENANCE_DISCOVERY_INCOMPLETE',
  checkedScopes:['global','asia-northeast1'],globalState:global.state,regionalState:regional.state,
  releaseAuthorized:false,writes:0,signatureVerified:false,residualRiskCleared:false};
}
