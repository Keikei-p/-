/** G1 review-only adapter for the existing C-012 tokenProvider/fetchImpl contract. No apply method, no Cloud writes. */
import {createHash} from 'node:crypto';
import {PROJECT,PREFIX,TARGETS,verifyBefore} from './g1-owner-four-metadata-guard.mjs';
export const CANDIDATE='774f090875a0a3b05ecd915af949891eedde0a72';
export const PACKAGE_BLOBS=Object.freeze({
  "functions-ranking-approvals/controller.cjs": "0a7691d8a01ca6a47931300a2b650c7fbfb5b391",
  "functions-ranking-approvals/functions-partner-workspace/service.cjs": "ba9680d0e5d166bf0172f3627e705954318ba1fa",
  "functions-ranking-approvals/functions-partner-workspace/workspace-identity.cjs": "e06305c7dd151a3e5bab93a394396754fd25088e",
  "functions-ranking-approvals/index.js": "0d341bb50987d5c5a1cf147413d45f88531962d4",
  "functions-ranking-approvals/joint-count-http-adapter.cjs": "b83e7b139b8a34136ad919c53f92931a98013833",
  "functions-ranking-approvals/owner-sku-mapping-controller.cjs": "c589e45fef88c7b89d74ecba3d41cac1885a7339",
  "functions-ranking-approvals/package.json": "4903ccc2bb8159c987fdb8f228805a880348480b",
  "functions-ranking-approvals/product-visibility-controller.cjs": "87bf68437eace7c8202097cfc46f1a2c8754627c",
  "functions-ranking-approvals/ranking/canonical-joint-count-sku-reader.mjs": "8469cae49879a6fbffe83a56185a83e7d4043863",
  "functions-ranking-approvals/ranking/canonical-owner-count-server-factory.mjs": "e706ff455ebbea62bff408a0a8d5661374a1f948",
  "functions-ranking-approvals/ranking/historical-count-publication-groups.mjs": "c77c3f1c61b8aa53c96e88813d106b1dd7295c1f",
  "functions-ranking-approvals/ranking/internal-month-count-tx-reader.mjs": "0edf81a849f4aad26370ca7aade2eeb6cd0d8c9e",
  "functions-ranking-approvals/ranking/owner-product-visibility-firestore.mjs": "355bd7fe496d8badbe45ee039c2e9eec8bd047ed",
  "functions-ranking-approvals/ranking/owner-product-visibility-in-atomic-tx.mjs": "4d6d65aa6181d4455b83794521dfe944466e10f9",
  "functions-ranking-approvals/ranking/owner-product-visibility-rankings.mjs": "39f3e775f0fda2eda337f5fa79b29ae592d0afd9",
  "functions-ranking-approvals/ranking/owner-reviewed-sku-mapping-store.mjs": "036d7eb9fc955b57b91efddef909c59e9e22a9b4",
  "functions-ranking-approvals/ranking/owner-visible-count-atomic-loader.mjs": "45ecf1037900fc4c8441f16a41a1e2f69453be1c",
  "functions-ranking-approvals/ranking/owner-visible-count-server-handler.mjs": "47760880354ca63083a4785c70571c47782d66fe",
  "functions-ranking-approvals/ranking/partner-legacy-quick-count-reader.mjs": "ea0a28b253082a1918769e1e106f63d44cf89df5",
  "functions-ranking-approvals/ranking/partner-month-readonly-loader.mjs": "acd58351143d7c3818fa23402acbebd622c8c1a5",
  "functions-ranking-approvals/ranking/partner-workspace-count-source.mjs": "38a9e05f738f14d8d228d9012cc85032615e6628",
  "functions-ranking-approvals/ranking/published-partner-tab-server.mjs": "a701ca80f39cca52a665fc918f9f5e92863ebe71",
  "functions-ranking-approvals/ranking/trusted-combined-ranking-context.mjs": "bab3d4c45040e741523b649f9028eb6118897d85",
  "functions-ranking-approvals/ranking/verified-dual-count-dashboards.mjs": "20ce6782f06a55a8500eddab783ed2e377cf1935",
  "functions-ranking-approvals/ranking/verified-two-month-count-input.mjs": "d9af571697c683c326a403890aef26951072d482",
  "functions-ranking-approvals/ranking/zero-setup-count-linker.mjs": "4f76d5ecdc0adaa47739f4e21e1e35f80f9790dc",
  "functions-ranking-approvals/security/public-projection.mjs": "148a5c2f3d87c9aa7a93ea9ebc9c5f83257c6a4c",
  "functions-ranking-approvals/vendor/historical-count-publication-groups.mjs": "c77c3f1c61b8aa53c96e88813d106b1dd7295c1f",
  "functions-ranking-approvals/vendor/owner-product-visibility-firestore.mjs": "355bd7fe496d8badbe45ee039c2e9eec8bd047ed",
  "functions-ranking-approvals/vendor/ranking-owner-consent-service.mjs": "e4d03f68783ede3c6ac0584c7177a9d07da66f3e",
  "functions-ranking-approvals/vendor/ranking-owner-consent-status.mjs": "e8504d8cf83a12f0130f096eba729d65c78c07ab",
  "functions-ranking-approvals/vendor/trusted-combined-ranking-context.mjs": "bab3d4c45040e741523b649f9028eb6118897d85",
  "firebase.ranking-approvals.json": "35a8b4ab4b39b16927e0e7235b048d7052497632"
});
const endpoint='https://cloudfunctions.googleapis.com/v2/'+PREFIX;
function stop(code){throw Error("STOP_G1_REVIEW_"+code)}
export function createG1ReadTransport({tokenProvider,fetchImpl=globalThis.fetch,timeout=()=>AbortSignal.timeout(20000)}={}){
 if(typeof tokenProvider!=="function"||typeof fetchImpl!=="function")stop("TRANSPORT_REQUIRED");
 async function get(url){
  const token=await tokenProvider();
  if(typeof token!=="string"||!token||/[\r\n]/.test(token))stop("AUTH");
  let response;
  try{response=await fetchImpl(url,{method:"GET",redirect:"error",cache:"no-store",signal:timeout(),headers:{Authorization:"Bearer "+token,"x-goog-user-project":PROJECT}})}catch{stop("GET_FAILED")}
  if(response.status!==200)stop("HTTP_"+response.status);
  const body=await response.text();
  if(body.length>4000000)stop("RESPONSE_SIZE");
  try{return JSON.parse(body)}catch{stop("RESPONSE_JSON")}
 }
 return Object.freeze({
  async getInventory(){const d=await get(endpoint.slice(0,-1)+"?pageSize=1000");if(d.nextPageToken||!Array.isArray(d.functions)||d.functions.length!==24)stop("INVENTORY_INCOMPLETE");return d},
  async getFunction(name){if(!TARGETS.includes(name))stop("TARGET_SCOPE");const f=await get(endpoint+name);if(f.name!==PREFIX+name)stop("TARGET_IDENTITY");return f}
 });
}
const sha256=b=>createHash('sha256').update(b).digest('hex');
function canonical(v){if(Array.isArray(v))return v.map(canonical);if(v&&typeof v==='object')return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v}
const digest=v=>sha256(JSON.stringify(canonical(v)));
function blobSha(bytes){return createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex')}
export function verifyG1Package(files){
 if(!(files instanceof Map)||files.size!==Object.keys(PACKAGE_BLOBS).length)stop('PACKAGE_SCOPE');
 for(const [path,expected] of Object.entries(PACKAGE_BLOBS)){
  const bytes=files.get(path);
  if(!Buffer.isBuffer(bytes)||bytes.length>4000000||blobSha(bytes)!==expected)stop('PACKAGE_BYTES');
 }
 return digest(Object.entries(PACKAGE_BLOBS).sort(([a],[b])=>a.localeCompare(b)));
}
export async function collectG1Review({saved,rollbackDescriptions,rollbackArchives,approvedArchiveHashes,candidateFiles,transport}={}){
 const candidatePackageHash=verifyG1Package(candidateFiles);
 if(!(rollbackArchives instanceof Map)||rollbackArchives.size!==4||!approvedArchiveHashes||Object.keys(approvedArchiveHashes).length!==4)stop('ARCHIVE_SCOPE');
 const rollbackHashes={};
 for(const name of TARGETS){
  const b=rollbackArchives.get(name),expected=approvedArchiveHashes[name];
  if(!Buffer.isBuffer(b)||b.length<22||b.length>64000000||b.readUInt32LE(0)!==0x04034b50||!(/^[0-9a-f]{64}$/.test(expected??''))||sha256(b)!==expected)stop('ARCHIVE_BYTES');
  rollbackHashes[name]=expected;
 }
 const before=await transport.getInventory();
 verifyBefore(saved,before,rollbackDescriptions);
 for(const name of TARGETS){
  const remote=await transport.getFunction(name);
  if(digest(remote)!==digest(rollbackDescriptions[name]))stop('DESCRIBE_DRIFT');
 }
 const after=await transport.getInventory();
 verifyBefore(before,after,rollbackDescriptions);
 const baselineHash=digest([...before.functions].sort((a,b)=>a.name.localeCompare(b.name)));
 const plan={candidate:CANDIDATE,candidatePackageHash,baselineHash,rollbackHashes,targets:[...TARGETS],untouched:20,inventoryCount:24};
 return Object.freeze({...plan,planHash:digest(plan),metadataAndPackageVerified:true,releaseApproved:false,safeToApply:false,productionWrites:0,deploys:0});
}
