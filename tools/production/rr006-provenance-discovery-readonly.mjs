// Optional provenance discovery only. No release authorization, no IAM/API
// changes, no build, no deploy. A BUILD occurrence is not signature verification.
import {createHash} from 'node:crypto';
const project='sales-management-cc116';
const prefix='asia-northeast1-docker.pkg.dev/'+project+'/gcf-artifacts/';
const base='https://containeranalysis.googleapis.com/v1/projects/'+project+'/occurrences';
export async function discoverBuildProvenance({image,request}){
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
  pages.push(response);
  for(const row of response.occurrences??[]){
   if(row?.kind!=='BUILD'||row.resourceUri!==uri||typeof row.name!=='string'||
    !row.name.startsWith('projects/'+project+'/occurrences/'))
    return result('METADATA_SCOPE_MISMATCH');
   if(candidates.some(c=>c.name===row.name))return result('DUPLICATE_OCCURRENCE_STOP');
   candidates.push({name:row.name,hasBuildMetadata:!!row.build,
    rawSha256:createHash('sha256').update(JSON.stringify(row)).digest('hex')});
  }
  token=response.nextPageToken??'';
 }while(token);
 return result(candidates.length?'CANDIDATES_REQUIRE_CRYPTOGRAPHIC_AND_SOURCE_VERIFICATION':'NO_BUILD_OCCURRENCE_FOUND',
  {image,candidates,pageCount:pages.length});
}
