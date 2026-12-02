"use strict";
/**
 * STAGING ONLY / NO DEPLOY.
 * Read owner publication and reviewed exact SKU mapping INSIDE the existing
 * partner count-write transaction. No records, sales, CB or history are edited.
 * The caller MUST pass a fresh server-authenticated partner scope, and BOTH
 * previousCounts and nextCounts from the same transaction (never browser
 * supplied previousCounts). OFF counts are immutable, not silently reset.
 */
const {allowedPartnerCategories}=require("./approved-published-categories.cjs");
const {reconcileOwnerApprovedIndividualCounts,readSharedCountProducts}=require("./owner-approved-individual-count-input.cjs");
// Strict old 光/AIR combined names only. Generic "旧合算"/"未分類" alone
// never authorizes an unrelated partner count input or publish target.
const LEGACY_COMBINED_LIGHT_AIR=/(?:^|[\s（(])(?:SB|ソフトバンク)?光\s*[/／・]\s*(?:AIR|エアー)(?=$|[\s）)（(])/i;
const LEGACY_COMBINED_TSUBASA_HTB=/(?:^|[\s（(])(?:つばさ|翼)\s*[/／・]\s*HTB(?=$|[\s）)（(])/i;
const KEYS=Object.freeze(["NURO","SBMNP","YMMNP","YM純新規","SB光・AIR","ウォーター",
 "つばさ・HTB","太陽光・蓄電池AP","U-NEXT"]);
const ID=/^[A-Za-z0-9_:-]{1,200}$/;
const MONEY=/(?:単価|売上|収益|利益|報酬|原価|価格|キャッシュバック|cash\s*back|revenue|unit\s*price|commission|(?:^|[^A-Za-z])CB(?:$|[^A-Za-z])|[¥￥$€]|[0-9][0-9,.]*\s*(?:万|千)?円)/i;
const deny=()=>{throw Error("PARTNER_SUBMISSION_PUBLICATION_UNVERIFIED");};
const id=x=>typeof x==="string"&&ID.test(x)&&
 !["__proto__","constructor","prototype"].includes(x);
const privateSku=x=>typeof x==="string"&&
 id(x.match(/^partnerPrivate:([A-Za-z0-9_-]{1,128})$/)?.[1]);
const obj=x=>x!==null&&typeof x==="object"&&!Array.isArray(x);
const snap=x=>x?.exists===true&&typeof x.data==="function"?x.data():null;
const unique=x=>Array.isArray(x)&&x.length<=1000&&x.every(id)&&
 new Set(x).size===x.length;
const exact=(x,keys)=>obj(x)&&Object.keys(x).sort().join("|")===
 [...keys].sort().join("|");
function counts(value){
 if(!exact(value,KEYS))deny();
 for(const k of KEYS)if(!Number.isSafeInteger(value[k])||value[k]<0||value[k]>9999)deny();
 return value;
}
function validatePolicy({hubId,partnerId,ownerUid,visibility,mapping,products}){
 if(!obj(visibility)||visibility.hubCompanyId!==hubId||
    visibility.ownerUid!==ownerUid||
    !Number.isSafeInteger(visibility.version)||visibility.version<1||
    !unique(visibility.enabledHubProductIds)||
    !obj(visibility.partnerOverrides)||
    Object.keys(visibility.partnerOverrides).length>100||
    !obj(mapping)||mapping.hubCompanyId!==hubId||
    mapping.ownerUid!==ownerUid||mapping.reviewedByUid!==ownerUid||
    mapping.active!==true||!Number.isSafeInteger(mapping.version)||
    mapping.version<1||!Array.isArray(mapping.bindings)||
    mapping.bindings.length>1000||!Array.isArray(products)||products.length>1000)deny();
 const catalog=new Map();
 for(const p of products){
  if(!exact(p,["id","companyId","name","active"])||
     !id(p.id)||p.companyId!==hubId||typeof p.active!=="boolean"||
     typeof p.name!=="string"||p.name.length<1||p.name.length>80||
     catalog.has(p.id))deny();
  catalog.set(p.id,p);
 }
 const globallyEnabled=new Set(visibility.enabledHubProductIds);
 for(const sku of globallyEnabled)if(!catalog.has(sku))deny();
 const overrides=visibility.partnerOverrides;
 for(const [companyId,values] of Object.entries(overrides)){
  if(!id(companyId)||companyId===hubId||!unique(values)||
     values.some(v=>!catalog.has(v)))deny();
 }
 const partnerAllowed=Object.prototype.hasOwnProperty.call(overrides,partnerId)?
  new Set(overrides[partnerId]):globallyEnabled;
 const mapped=new Map(),seen=new Set(),seenHubSku=new Set();
 for(const b of mapping.bindings){
  if(!exact(b,["companyId","productId","hubProductId"])||
     !id(b.companyId)||b.companyId===hubId||
     (!/^partnerSku0[1-9]$/.test(b.productId)&&!privateSku(b.productId))||!id(b.hubProductId)||
     !catalog.has(b.hubProductId))deny();
  const key=JSON.stringify([b.companyId,b.productId]);
  if(seen.has(key))deny();
  seen.add(key);
  if(b.companyId!==partnerId)continue;
  // A single reviewed hub SKU cannot be published twice under two categories.
  if(seenHubSku.has(b.hubProductId))deny();
  seenHubSku.add(b.hubProductId);
  if(MONEY.test(catalog.get(b.hubProductId).name.normalize("NFKC")))deny();
  // Never interpret old combined SB光・AIR as either new 光 or Air.
  if(b.productId==="partnerSku05"&&
     !LEGACY_COMBINED_LIGHT_AIR.test(catalog.get(b.hubProductId).name.normalize("NFKC")))deny();
  if(b.productId==="partnerSku07"&&
     !LEGACY_COMBINED_TSUBASA_HTB.test(catalog.get(b.hubProductId).name.normalize("NFKC")))deny();
  if(b.hubProductId.startsWith("legacyPartnerSku:")){
   if(b.hubProductId!=="legacyPartnerSku:"+b.productId)deny();
   continue;
  }
  mapped.set(b.productId,b.hubProductId);
 }
 const allowed=new Set();
 for(let i=0;i<KEYS.length;i++){
  const skuId="partnerSku"+String(i+1).padStart(2,"0");
  const hubProductId=mapped.get(skuId);
  if(hubProductId&&globallyEnabled.has(hubProductId)&&
     partnerAllowed.has(hubProductId)&&catalog.get(hubProductId).active!==false)
   allowed.add(KEYS[i]);
 }
 // Existing reviewed bindings are validated independently above. Permit
 // only additional uniquely matched count-only ON categories authorized by
 // the SAME Owner publication and public catalog (no business data reads).
 let published;
 try{published=allowedPartnerCategories({
  hubId,cid:partnerId,ownerUid,visibility,mapping,products
 });}catch{deny();}
 for(const key of published)allowed.add(key);
 return {allowed,version:visibility.version};
}
function createPartnerSubmissionPublicationGuard({db,requireOwnerProductSelection=true}={}){
 if(typeof db?.collection!=="function")deny();
 return async function verify({tx,scope,previousCounts,nextCounts,individual}={}){
  if(typeof tx?.get!=="function"||!scope||
     scope.verifiedByServer!==true||scope.kind!=="partner"||
     !id(scope.uid)||!id(scope.cid)||!id(scope.hubId)||
     scope.cid===scope.hubId)deny();
  const before=counts(previousCounts),after=counts(nextCounts);
  const hub=db.collection("companies").doc(scope.hubId);
  const partner=db.collection("companies").doc(scope.cid);
  if(requireOwnerProductSelection===false){
   const [hs,ps,rs]=await Promise.all([
    tx.get(hub),tx.get(partner),tx.get(db.collection("partnerRelations").doc(scope.cid))
   ]);
   const h=snap(hs),p=snap(ps),r=snap(rs);
   if(!obj(h)||!id(h.ownerUid)||h.active!==true||
      (h.companyKind!=null&&!["internal","direct"].includes(h.companyKind))||
      !obj(p)||p.companyKind!=="partner"||p.active!==true||p.hubCompanyId!==scope.hubId||
      !obj(r)||r.hubCompanyId!==scope.hubId||r.partnerCompanyId!==scope.cid||
      r.active!==true||r.countSharingApproved!==true)deny();
   const result=individual===undefined?undefined:reconcileOwnerApprovedIndividualCounts({
    scope:{...scope,ownerUid:h.ownerUid},
    sharedProducts:await readSharedCountProducts({tx,db,hubId:scope.hubId}),
    previous:individual.previous,requested:individual.requested
   });
   return Object.freeze({verified:true,publicationVersion:0,
    enabledCategories:KEYS,
    ...(result===undefined?{}:{individual:result})});
  }
  const [hubSnap,partnerSnap,relationSnap,visibilitySnap,mappingSnap,publicCatalogSnap]=
   await Promise.all([
    tx.get(hub),tx.get(partner),
    tx.get(db.collection("partnerRelations").doc(scope.cid)),
    tx.get(hub.collection("rankingProductVisibility").doc("shared")),
    tx.get(hub.collection("rankingSkuMappings").doc("shared")),
    tx.get(hub.collection("rankingCountPublicCatalog").doc("shared"))
   ]);
  const h=snap(hubSnap),p=snap(partnerSnap),r=snap(relationSnap);
  if(!obj(h)||!id(h.ownerUid)||h.active===false||
     !obj(p)||p.companyKind!=="partner"||p.active!==true||
     p.hubCompanyId!==scope.hubId||
     !obj(r)||r.hubCompanyId!==scope.hubId||
     r.partnerCompanyId!==scope.cid||r.active!==true||
     r.countSharingApproved!==true)deny();
  const visibility=snap(visibilitySnap),publicCatalog=snap(publicCatalogSnap);
  // Count-only catalog is atomically published with visibility by the Owner.
  // Never read the financial products collection in a partner count Function.
  if(!obj(publicCatalog)||
     publicCatalog.schema!=="nico-reviewed-count-public-catalog-v1"||
     publicCatalog.hubCompanyId!==scope.hubId||
     publicCatalog.ownerUid!==h.ownerUid||
     publicCatalog.version!==visibility?.version||
     !Array.isArray(publicCatalog.products)||publicCatalog.products.length>1000||
     Object.keys(publicCatalog).some(k=>![
      "schema","hubCompanyId","ownerUid","version","updatedAt","createdAt","products"
     ].includes(k)))deny();
  const mapping=snap(mappingSnap);
  const policy=validatePolicy({hubId:scope.hubId,partnerId:scope.cid,
   ownerUid:h.ownerUid,visibility,mapping,
   products:publicCatalog.products});
  // Both write authorization and published rankings must resolve to the
  // exact same categories. Fail closed on any policy drift; never rewrite
  // existing counts or silently turn an OFF category into a zero.
  let published;
  try{
   published=allowedPartnerCategories({hubId:scope.hubId,cid:scope.cid,
    ownerUid:h.ownerUid,visibility,mapping,products:publicCatalog.products});
  }catch{deny();}
  if(published.length!==policy.allowed.size||
     published.some(key=>!policy.allowed.has(key)))deny();
  for(const key of KEYS){
   // OFF is a publication setting, never a destructive history migration.
   if(!policy.allowed.has(key)&&after[key]!==before[key])deny();
  }
  // Only the isolated staged caller opts in. Reuse this very same verified
  // snapshot; do not accept a browser-supplied publication or Owner identity.
  let individualResult;
  if(individual!==undefined)individualResult=reconcileOwnerApprovedIndividualCounts({
   scope:{...scope,ownerUid:h.ownerUid},visibility,publicCatalog,
   previous:individual.previous,requested:individual.requested});
  return Object.freeze({verified:true,publicationVersion:policy.version,
   enabledCategories:Object.freeze(KEYS.filter(k=>policy.allowed.has(k))),
   ...(individualResult===undefined?{}:{individual:individualResult})});
 };
}

module.exports={createPartnerSubmissionPublicationGuard};
