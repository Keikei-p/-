/** G1 metadata guard only. No credentials, writes or deploy path. Source byte/rollback archive validation and external manual approval remain mandatory. */

export const PROJECT="sales-management-cc116";

export const REGION="asia-northeast1";

export const PREFIX="projects/sales-management-cc116/locations/asia-northeast1/functions/";

export const CODEBASE="ranking-owner-approvals";

export const TARGETS=Object.freeze(["getOwnerProductVisibility","setOwnerProductVisibility","getOwnerReviewedSkuMapping","setOwnerReviewedSkuMapping"]);

export const NAMES=Object.freeze(["getOwnerProductVisibility","setOwnerProductVisibility","getOwnerReviewedSkuMapping","setOwnerReviewedSkuMapping","acceptPartnerCompanyInvitation","acceptPartnerWorkspaceInvite","approvePartnerQuickCounts","correctHubPartnerCounts","createPartnerCompanyInvitation","getPartnerQuickCounts","getPartnerWorkspace","getRankingOwnerConsentStatus","getVerifiedJointCountRanking","listHubPartnerCounts","managePartnerWorkspace","previewPartnerCompanyInvitation","sendMissingReportReminders","setRankingOwnerConsent","submitPartnerQuickCounts","submitPartnerWorkspaceCounts","getOwnerPartnerTabPublication","getPartnerPublishedOptionalTab","getPartnerPublishedTabs","setOwnerPartnerTabPublication"]);

export const JOINT_FLAGS=Object.freeze(["NICO_JOINT_COUNT_RANKING_ENABLED","NICO_JOINT_ZERO_SETUP_COUNT_LINK_ENABLED","NICO_PARTNER_TAB_SERVER_GUARD_VERIFIED"]);

function stop(code){throw Error("STOP_G1_"+code)}

function obj(v){return v!==null&&typeof v==="object"&&!Array.isArray(v)}

function canonical(v){if(Array.isArray(v))return v.map(canonical);if(obj(v))return Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])]));return v}

function same(a,b){return JSON.stringify(canonical(a))===JSON.stringify(canonical(b))}

function storageIdentity(s){if(!obj(s)||typeof s.bucket!=="string"||!s.bucket||typeof s.object!=="string"||!s.object||!/^[1-9][0-9]*$/.test(String(s.generation??"")))stop("SOURCE_IDENTITY");if(typeof s.generation==="number"&&!Number.isSafeInteger(s.generation))stop("SOURCE_GENERATION_PRECISION");return {bucket:s.bucket,object:s.object,generation:String(s.generation)}}

function identity(f){const b=f.buildConfig,s=f.serviceConfig;if(!obj(b)||!obj(s)||typeof s.revision!=="string"||!s.revision)stop("REVISION");return {source:storageIdentity(b.sourceProvenance?.resolvedStorageSource??b.source?.storageSource),revision:s.revision}}

function inventory(payload){if(!obj(payload)||payload.nextPageToken||!Array.isArray(payload.functions)||payload.functions.length!==NAMES.length)stop("INVENTORY_COUNT_OR_PAGE");const m=new Map();for(const f of payload.functions){if(!obj(f)||typeof f.name!=="string"||!f.name.startsWith(PREFIX))stop("FUNCTION_ID");const n=f.name.slice(PREFIX.length);if(!NAMES.includes(n)||m.has(n)||f.state!=="ACTIVE"||!obj(f.buildConfig)||!obj(f.serviceConfig))stop("FUNCTION_SET_OR_STATE");m.set(n,f)}for(const n of TARGETS){const f=m.get(n),s=f.serviceConfig,e=s.environmentVariables;const flag=n.includes("ProductVisibility")?"NICO_OWNER_PRODUCT_VISIBILITY_ENABLED":"NICO_OWNER_SKU_MAPPING_ENABLED";if(f.environment!=="GEN_2"||f.labels?.["firebase-functions-codebase"]!==CODEBASE||f.buildConfig.runtime!=="nodejs22"||f.buildConfig.entryPoint!==n||!obj(e)||e[flag]!=="enabled"||s.maxInstanceCount!==2||s.maxInstanceRequestConcurrency!==10)stop("TARGET_CONFIG");identity(f)}const rank=m.get("getVerifiedJointCountRanking").serviceConfig.environmentVariables;if(!obj(rank)||JOINT_FLAGS.every(k=>rank[k]==="enabled"))stop("JOINT_RANKING_NOT_OFF");return m}

export function ensureTargets(names){if(!Array.isArray(names)||names.length!==TARGETS.length||new Set(names).size!==TARGETS.length||names.some(n=>!TARGETS.includes(n)))stop("TARGET_SCOPE");return true}

export function verifyBefore(saved,fresh,rollbackDescriptions){const a=inventory(saved),b=inventory(fresh);if(!obj(rollbackDescriptions)||!same(Object.keys(rollbackDescriptions).sort(),[...TARGETS].sort()))stop("ROLLBACK_SET");for(const n of NAMES){if(!same(a.get(n),b.get(n)))stop("BASELINE_DRIFT")}for(const n of TARGETS){const f=rollbackDescriptions[n];if(!obj(f)||f.name!==PREFIX+n||!same(identity(f),identity(b.get(n)))||!same(f.serviceConfig,b.get(n).serviceConfig))stop("ROLLBACK_METADATA_DRIFT")}return {inventoryCount:24,targets:4,untouched:20,metadataOnly:true,safeToApply:false}}

function stableTarget(f){const x=JSON.parse(JSON.stringify(f));delete x.updateTime;for(const k of ["build","source","sourceProvenance"])delete x.buildConfig[k];delete x.serviceConfig.revision;return x}

// A partial rollout may change only an ordered prefix of the four approved targets.
export function verifyProgress(before,after,expectedSources,completed){
 const a=inventory(before),b=inventory(after);
 if(!obj(expectedSources))stop("EXPECTED_SOURCE_SET");
 ensureTargets(Object.keys(expectedSources));
 if(!Array.isArray(completed)||completed.length>TARGETS.length||
    !same(completed,TARGETS.slice(0,completed.length)))stop("PROGRESS_SCOPE");
 for(const n of NAMES){
  const old=a.get(n),next=b.get(n);
  if(!completed.includes(n)){if(!same(old,next))stop("NON_TARGET_DRIFT");continue}
  const prior=identity(old),current=identity(next);
  if(!same(current.source,storageIdentity(expectedSources[n]))||same(current.source,prior.source)||
     current.revision===prior.revision||!next.updateTime||next.updateTime===old.updateTime)stop("TARGET_REVISION_OR_SOURCE");
  if(!same(stableTarget(old),stableTarget(next)))stop("TARGET_CONFIG_DRIFT");
 }
 return {updated:completed.length,untouched:24-completed.length,metadataOnly:true,sourceBytesVerified:false,releaseApproved:false};
}
export function verifyAfter(before,after,expectedSources){
 return verifyProgress(before,after,expectedSources,[...TARGETS]);
}
