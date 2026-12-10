"use strict";
// Isolated partner operations: only projected count catalog fields may be read from products; no sales records or price access.
const crypto=require("node:crypto");
const {buildApprovedPartnerCountStandings}=require("./shared-count-standings.cjs");
const {allowedPartnerCategories}=require("./approved-published-categories.cjs");
const {createPartnerSubmissionPublicationGuard}=require("./submission-publication-guard.cjs");
const {reconcileOwnerApprovedIndividualCounts,readSharedCountProducts}=require("./owner-approved-individual-count-input.cjs");
const KEYS=Object.freeze(["NURO","SBMNP","YMMNP","YM純新規","SB光・AIR","ウォーター","つばさ・HTB","太陽光・蓄電池AP","U-NEXT"]);
const ID=/^[A-Za-z0-9_-]{1,128}$/;
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME=/^[\p{L}\p{N} 　・ー（）()_.-]{1,60}$/u;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const money=/(?:単価|売上|収益|利益|報酬|価格|原価|キャッシュバック|[¥$€]|[0-9][0-9,.]*\s*(?:万|千)?円|cash[\s_-]*back|unit[\s_-]*price|revenue|profit|commission|(?:^|[^a-z])CB(?:$|[^a-z]))/i;
const hasMoneyLabel=x=>money.test(x.normalize("NFKC"));
const validCompanyName=x=>typeof x==="string"&&x.trim().length>0&&
 x.trim().length<=80&&!hasMoneyLabel(x);
const clean=x=>typeof x==="string"?x.trim():"";
function makeWorkspace({db,getAuth,FieldValue,Timestamp,HttpsError,enabled=()=>false,sharedRankingEnabled=()=>false,
 submissionPublicationEnabled=()=>false,ownerCorrectionReadEnabled=()=>false,
 ownerCorrectionWriteEnabled=()=>false,individualCountInputEnabled=()=>false,individualCountMutationEnabled=individualCountInputEnabled,requireOwnerProductSelection=true,now=()=>Date.now()}={}){
 if(!db||!getAuth||!FieldValue||!Timestamp||!HttpsError)throw Error("missing_partner_workspace_dependency");
 const fail=(code="permission-denied")=>{throw new HttpsError(code,"権限・入力内容を確認できません。");};
 const verifySubmissionPublication=createPartnerSubmissionPublicationGuard({db,requireOwnerProductSelection});
 const validName=x=>typeof x==="string"&&NAME.test(x)&&!hasMoneyLabel(x);
 const validDate=x=>{
  if(typeof x!=="string"||!DATE.test(x))fail("invalid-argument");
  const t=Date.parse(x+"T00:00:00Z"),d=new Date(t);
  if(!Number.isFinite(t)||d.toISOString().slice(0,10)!==x)fail("invalid-argument");
  const day=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"}).format(now());
  if(t>Date.parse(day+"T00:00:00Z")||t<Date.parse(day+"T00:00:00Z")-366*86400000)fail("invalid-argument");
  return x;
 };
 const validateCounts=x=>{
  if(!x||typeof x!=="object"||Array.isArray(x)||
    Object.keys(x).sort().join("|")!==[...KEYS].sort().join("|"))fail("invalid-argument");
  let total=0;const counts={};
  for(const key of KEYS){const n=x[key];if(!Number.isSafeInteger(n)||n<0||n>9999)fail("invalid-argument");counts[key]=n;total+=n;}
  return {counts,total};
 };
 const validPrivateLabel=x=>typeof x==="string"&&x.trim().length>0&&x.trim().length<=80;
 const validPrivateName=x=>validPrivateLabel(x)&&!hasMoneyLabel(x);
 const validatePrivateCounts=x=>{
  if(!x||typeof x!=="object"||Array.isArray(x)||Object.keys(x).length>100)
    fail("invalid-argument");
  const result={};let sum=0;
  for(const [id,count] of Object.entries(x)){
   // Firestore document IDs are generated server-side. Never allow object
   // prototype keys to be treated as counts, even in an old saved record.
   if(!ID.test(id)||["__proto__","constructor","prototype"].includes(id)||
      !Number.isSafeInteger(count)||count<0||count>9999)
    fail("invalid-argument");
   result[id]=count;sum+=count;
  }
  return {counts:result,total:sum};
 };
 // Separate new individual counts from the immutable legacy category sums.
 // Default OFF; the existing callable entry binds a separate explicit release gate.
 const individualOn=()=>submissionPublicationEnabled()===true&&individualCountInputEnabled()===true;
 // Keep compatible reads and legacy edits available while new-format writes are closed.
 const individualMutationOn=()=>individualOn()&&individualCountMutationEnabled()===true;
 const hasIndividualLedger=x=>Object.hasOwn(x,"ownerProductCounts")||
  Object.hasOwn(x,"ownerProductTotalCount");
 const readIndividualLedger=(x,aggregate=false)=>{
  if(!hasIndividualLedger(x))return {counts:{},total:0};
  const raw=x.ownerProductCounts;
  if(!raw||typeof raw!=="object"||Array.isArray(raw)||
     Object.keys(raw).length>(aggregate?1000:200))fail("data-loss");
  let total=0;const counts={};
  for(const [id,n] of Object.entries(raw)){
   if(!/^[A-Za-z0-9_:-]{1,200}$/.test(id)||
      ["__proto__","constructor","prototype"].includes(id)||
      id.startsWith("legacyPartnerSku:")||id.startsWith("partnerPrivate:")||
      !Number.isSafeInteger(n)||n<0||(!aggregate&&n>9999))fail("data-loss");
   counts[id]=n;total+=n;
   if(!Number.isSafeInteger(total))fail("data-loss");
  }
  if(total!==x.ownerProductTotalCount)fail("data-loss");
  return {counts,total};
 };
 const mergeIndividualDaily=(daily,prior,next)=>{
  const counts={...daily.counts};
  for(const id of new Set([...Object.keys(prior.counts),...Object.keys(next.counts)])){
   const n=(counts[id]??0)-(prior.counts[id]??0)+(next.counts[id]??0);
   if(!Number.isSafeInteger(n)||n<0||(counts[id]??0)<(prior.counts[id]??0))fail("data-loss");
   counts[id]=n;
  }
  const total=Object.values(counts).reduce((a,b)=>a+b,0);
  if(!Number.isSafeInteger(total)||total!==daily.total-prior.total+next.total||
     Object.keys(counts).length>1000)fail("data-loss");
  return {counts,total};
 };
 // Legacy clients edit only the category ledger they can represent. The
 // shared-catalog route must retain both saved individual ledgers and their
 // audit snapshots; strict Owner-selected and disabled routes stay closed.
 const preservedLegacyIndividual=(old,daily,individualRequest)=>{
  if(individualRequest||!hasIndividualLedger(old))return null;
  if(requireOwnerProductSelection!==false||!individualOn())fail("failed-precondition");
  if(!hasIndividualLedger(daily))fail("data-loss");
  const prior=readIndividualLedger(old);
  // Validate that the daily ledger can account for this staff row. No change
  // to its individual values, even if the legacy request contains zero counts.
  mergeIndividualDaily(readIndividualLedger(daily,true),prior,prior);
  return prior;
 };
 // Append-only history. Never change old sales, count documents or team snapshots.
 const appendTeamMove=(data,from,to,day)=>{
  if(data.teamHistory!==undefined&&!Array.isArray(data.teamHistory))fail("failed-precondition");
  const history=data.teamHistory||[];
  if(history.length>=100||history.some(e=>!e||
     typeof e.effectiveDate!=="string"||
     !/^\d{4}-\d{2}-\d{2}$/.test(e.effectiveDate)||
     e.effectiveDate>=day))
    fail("failed-precondition");
  return [...history.map(x=>({...x})),{effectiveDate:day,fromTeamId:from,toTeamId:to}];
 };
 const jstToday=()=>new Intl.DateTimeFormat("en-CA",{
  timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"
 }).format(now());
 const collection=(cid,name)=>db.collection("companies").doc(cid).collection(name);
 const teamRef=(cid,id)=>collection(cid,"partnerWorkTeams").doc(id);
 const staffRef=(cid,id)=>collection(cid,"partnerWorkStaff").doc(id);
 const privateProductRef=(cid,id)=>collection(cid,"partnerPrivateProducts").doc(id);
 const entryRef=(cid,date,id)=>collection(cid,"partnerWorkEntries").doc(date+"__"+id);
 const summaryRef=(hub,date,partner)=>collection(hub,"partnerWorkCountDays").doc(date).collection("reports").doc(partner);
 const makeIdentity=require("./workspace-identity.cjs").makeWorkspaceIdentity;
 const {actor,scope}=makeIdentity({db,getAuth,HttpsError,enabled,now});
 // Owner setup GET is independent of the workspace's normal enable flag.
 // This separately verified actor is invoked ONLY by the read-only path.
 const {actor:readOwnerSetup}=makeIdentity({
  db,getAuth,HttpsError,enabled:()=>true,now
 });
 const checkTeam=async(tx,s,id)=>{
  if(!ID.test(id||""))fail("invalid-argument");
  const sn=await tx.get(teamRef(s.cid,id));
  if(!sn.exists||sn.data()?.active!==true)fail("failed-precondition");
  return sn.data();
 };
 // Hub actions only touch registered partner company, team and invitation data.
 // Never access raw sales products, records, revenue or partner private products.
 async function hubPartner(tx,hubId,partnerId){
  if(!ID.test(partnerId||""))fail("invalid-argument");
  const [rs,cs]=await Promise.all([
   tx.get(db.collection("partnerRelations").doc(partnerId)),
   tx.get(db.collection("companies").doc(partnerId))
  ]);
  const rel=rs.data()||{},c=cs.data()||{};
  if(!rs.exists||!cs.exists||rel.partnerCompanyId!==partnerId||
    rel.hubCompanyId!==hubId||c.hubCompanyId!==hubId||
    c.companyKind!=="partner"||c.active!==true||
    !validCompanyName(c.name))fail("failed-precondition");
  return {active:rel.active===true&&rel.countSharingApproved===true};
 }
 const canStaff=(s,staff)=>{
  return ["owner","leader"].includes(s.role)||
    (s.role==="member"&&staff.uid===s.uid&&staff.kind==="account");
 };
 async function manage(request){
  const {uid}=await actor(request),d=request?.data||{},op=d.action;
  if(!["addTeam","addManaged","removeManaged","createInvite","moveStaff","addPrivateProduct","setPrivateProduct",
   "hubAddTeam","hubCreateInvite"].includes(op))fail("invalid-argument");
  const s=await scope(uid,null,d.workspaceCompanyId);
  if(op==="hubAddTeam"||op==="hubCreateInvite"){
   const newCompany=op==="hubCreateInvite"&&d.partnerCompanyId==null;
   if(s.kind!=="hub"||s.role!=="owner")fail();
   if(newCompany){
    if(!validCompanyName(d.companyName)||d.teamId!=null)fail("invalid-argument");
   }else if(!ID.test(d.partnerCompanyId||""))fail("invalid-argument");
   if(op==="hubAddTeam"){
    if(!validName(d.name))fail("invalid-argument");
    const ref=collection(d.partnerCompanyId,"partnerWorkTeams").doc();
    await db.runTransaction(async tx=>{
     const fresh=await scope(uid,tx,d.workspaceCompanyId);
     if(fresh.kind!=="hub"||fresh.cid!==s.cid||fresh.role!=="owner")fail();
     const partner=await hubPartner(tx,s.cid,d.partnerCompanyId);
     if(!partner.active)fail("failed-precondition");
     tx.create(ref,{name:clean(d.name),active:true,companyId:d.partnerCompanyId,
      createdByUid:uid,createdAt:FieldValue.serverTimestamp()});
    });
    return {teamId:ref.id,created:true};
   }
   if(!EMAIL.test(clean(d.email).toLowerCase())||
      !["leader","member"].includes(d.role)||(!newCompany&&!ID.test(d.teamId||"")))
    fail("invalid-argument");
   const companyName=clean(d.companyName).normalize("NFKC");
   if(newCompany&&!validCompanyName(companyName))fail("invalid-argument");
   const partnerId=newCompany?"partner_"+crypto.createHash("sha256")
    .update(s.cid+"\n"+companyName.toLowerCase()).digest("hex"):d.partnerCompanyId;
   const teamId=newCompany?"initial":d.teamId;
   const token=crypto.randomBytes(32).toString("base64url");
   const hash=crypto.createHash("sha256").update(token).digest("hex");
   const expiresAt=Timestamp.fromMillis(now()+30*60000);
   await db.runTransaction(async tx=>{
    const fresh=await scope(uid,tx,d.workspaceCompanyId);
    if(fresh.kind!=="hub"||fresh.cid!==s.cid||fresh.role!=="owner")fail();
    if(newCompany){
     const cr=db.collection("companies").doc(partnerId);
     const rr=db.collection("partnerRelations").doc(partnerId);
     const [existing,relation,relations]=await Promise.all([
      tx.get(cr),tx.get(rr),tx.get(db.collection("partnerRelations").where("hubCompanyId","==",s.cid).limit(101))
     ]);
     if(existing.exists||relation.exists)fail("already-exists");
     if(relations.size>=100)fail("resource-exhausted");
     // Only the internal owner explicitly creates a count-sharing workspace.
     // No representative, owner account, financial access or existing data edits.
     const stamp={createdByUid:uid,createdAt:FieldValue.serverTimestamp()};
     tx.create(cr,{name:companyName,companyKind:"partner",hubCompanyId:s.cid,active:true,...stamp});
     tx.create(rr,{partnerCompanyId:partnerId,hubCompanyId:s.cid,active:true,
      countSharingApproved:true,...stamp});
     tx.create(collection(partnerId,"partnerWorkTeams").doc(teamId),{
      name:"1班",companyId:partnerId,active:true,...stamp});
    }else{
     const partner=await hubPartner(tx,s.cid,partnerId);
     if(!partner.active)fail("failed-precondition");
     await checkTeam(tx,{cid:partnerId},teamId);
    }
    tx.create(db.collection("partnerWorkInvites").doc(hash),{
     companyId:partnerId,hubCompanyId:s.cid,teamId,
     role:d.role,emailLower:clean(d.email).toLowerCase(),invitedByUid:uid,
     status:"pending",createdAt:FieldValue.serverTimestamp(),expiresAt
    });
   });
   return {token,expiresAt:expiresAt.toMillis(),partnerCompanyId:partnerId,teamId};
  }
  if(s.kind!=="partner"||s.role==="member")fail();
  if(op==="addPrivateProduct"){
   if(s.kind!=="partner"||s.role!=="owner"||!validPrivateName(d.name))
     fail("invalid-argument");
   const existing=await collection(s.cid,"partnerPrivateProducts").limit(101).get();
   if(existing.size>=100)fail("resource-exhausted");
   const ref=collection(s.cid,"partnerPrivateProducts").doc();
   await db.runTransaction(async tx=>{
    const fresh=await scope(uid,tx,d.workspaceCompanyId);
    if(fresh.kind!=="partner"||fresh.cid!==s.cid||fresh.role!=="owner")fail();
    tx.create(ref,{companyId:s.cid,name:clean(d.name),active:true,
      origin:"partner_custom",visibility:"private",createdByUid:uid,
      createdAt:FieldValue.serverTimestamp()});
   });
   return {productId:ref.id,created:true};
  }
  if(op==="setPrivateProduct"){
   if(s.kind!=="partner"||s.role!=="owner"||!ID.test(d.productId||"")||
      typeof d.active!=="boolean"||!validPrivateName(d.name))fail("invalid-argument");
   await db.runTransaction(async tx=>{
    const fresh=await scope(uid,tx,d.workspaceCompanyId);
    if(fresh.kind!=="partner"||fresh.cid!==s.cid||fresh.role!=="owner")fail();
    const ref=privateProductRef(s.cid,d.productId),sn=await tx.get(ref);
    if(!sn.exists||sn.data()?.companyId!==s.cid||
       sn.data()?.origin!=="partner_custom"||sn.data()?.visibility!=="private")
      fail("failed-precondition");
    tx.update(ref,{name:clean(d.name),active:d.active,
      updatedByUid:uid,updatedAt:FieldValue.serverTimestamp()});
   });
   // Never delete a retired product or its original count history.
   return {productId:d.productId,updated:true};
  }
  if(op==="addTeam"){
   if(!["owner","leader"].includes(s.role)||!validName(d.name))fail("invalid-argument");
   const ref=collection(s.cid,"partnerWorkTeams").doc();
   await db.runTransaction(async tx=>{
    const fresh=await scope(uid,tx,d.workspaceCompanyId);
    if(fresh.cid!==s.cid||!["owner","leader"].includes(fresh.role))fail();
    tx.create(ref,{name:clean(d.name),active:true,companyId:s.cid,createdByUid:uid,createdAt:FieldValue.serverTimestamp()});
   });
   return {teamId:ref.id,created:true};
  }
  if(op==="addManaged"){
   if(!validName(d.name))fail("invalid-argument");
   const ref=collection(s.cid,"partnerWorkStaff").doc();
   await db.runTransaction(async tx=>{
    const fresh=await scope(uid,tx,d.workspaceCompanyId);
    if(fresh.cid!==s.cid||fresh.role==="member")fail();
    const teamId=clean(d.teamId);
    await checkTeam(tx,fresh,teamId);
    tx.create(ref,{name:clean(d.name),kind:"managed",role:"member",uid:null,
      teamId,companyId:s.cid,active:true,createdByUid:uid,createdAt:FieldValue.serverTimestamp()});
   });
   return {staffId:ref.id,created:true};
  }
  if(op==="removeManaged"){
   // UI has long offered a staff archive. Implement it as a non-destructive
   // soft archive, never a Firestore delete or count/ledger adjustment.
   if(s.kind!=="partner"||!["owner","leader"].includes(s.role)||
      !ID.test(d.staffId||""))fail("invalid-argument");
   await db.runTransaction(async tx=>{
    const fresh=await scope(uid,tx,d.workspaceCompanyId);
    if(fresh.kind!=="partner"||fresh.cid!==s.cid||
       !["owner","leader"].includes(fresh.role))fail();
    const ref=staffRef(fresh.cid,d.staffId);
    const snapshot=await tx.get(ref),person=snapshot.data()||{};
    // Registered users are never archived by this action. Historical entries,
    // immutable team snapshots and the append-only correction ledger remain.
    if(!snapshot.exists||person.active!==true||person.companyId!==fresh.cid||
       person.kind!=="managed"||person.uid!=null||person.role!=="member"||
       !validName(person.name)||!ID.test(person.teamId||""))fail("failed-precondition");
    tx.update(ref,{active:false,archivedAt:FieldValue.serverTimestamp(),
      archivedByUid:uid});
   });
   return {archived:true,staffId:d.staffId};
  }
  if(op==="moveStaff"){
   if(!["owner","leader"].includes(s.role)||!ID.test(d.staffId||"")||!ID.test(d.teamId||""))fail("invalid-argument");
   await db.runTransaction(async tx=>{
    const fresh=await scope(uid,tx,d.workspaceCompanyId);
    if(fresh.cid!==s.cid||!["owner","leader"].includes(fresh.role))fail();
    await checkTeam(tx,fresh,d.teamId);
    const ref=staffRef(fresh.cid,d.staffId),sn=await tx.get(ref);
    if(!sn.exists||sn.data()?.active!==true||sn.data()?.companyId!==s.cid||
       !ID.test(sn.data()?.teamId||""))fail();
    const current=sn.data();
    if(current.teamId===d.teamId)return; // idempotent, no duplicate history
    const day=jstToday();
    if(current.kind==="account"){
     if(!ID.test(current.uid||"")||current.uid!==d.staffId)fail();
     const ur=db.collection("users").doc(current.uid),mr=collection(s.cid,"members").doc(current.uid);
     const ctxRef=db.collection("partnerWorkspaceContexts").doc(current.uid);
     // All source, partner and context reads happen in this transaction.
     const [us,ms,contextSnap]=await Promise.all([
       tx.get(ur),tx.get(mr),tx.get(ctxRef)
     ]);
     const u=us.data()||{},m=ms.data()||{},ctx=contextSnap.data()||{};
     const secondary=contextSnap.exists;
     if(!us.exists||!ms.exists||u.uid!==current.uid||m.uid!==current.uid||
        u.active!==true||m.active!==true||
        m.companyId!==s.cid||m.companyRole!=="member"||
        m.teamId!==current.teamId||m.accessKind!=="partner"||
        m.memberType!=="cooperator"||
        m.canViewRevenue!==false||m.canViewUnitPrice!==false)fail();
     if(secondary){
       if(ctx.kind!=="partner_secondary"||ctx.active!==true||
          ctx.uid!==current.uid||ctx.partnerCompanyId!==s.cid||
          ctx.hubCompanyId!==s.hubId||
          ctx.primaryCompanyId!==u.companyId||
          !["leader","member"].includes(ctx.role)||ctx.role!==m.role||
          ctx.teamId!==current.teamId||
          (u.accessKind!=null&&u.accessKind!=="internal")||
          (u.memberType!=null&&!["internal","direct","member","managed"].includes(u.memberType)))
         fail();
       const originalCompanyRef=db.collection("companies").doc(u.companyId);
       const originalMemberRef=collection(u.companyId,"members").doc(current.uid);
       const [originalCompanySnap,originalMemberSnap]=await Promise.all([
         tx.get(originalCompanyRef),tx.get(originalMemberRef)
       ]);
       const pc=originalCompanySnap.data()||{},pm=originalMemberSnap.data()||{};
       if(!originalCompanySnap.exists||pc.active===false||
          (pc.companyKind!=null&&!["internal","direct"].includes(pc.companyKind))||
          !originalMemberSnap.exists||pm.active===false||
          (pm.uid!=null&&pm.uid!==current.uid)||
          (pm.companyId!=null&&pm.companyId!==u.companyId)||
          (pm.accessKind!=null&&pm.accessKind!=="internal"))
         fail();
       const contextHistory=appendTeamMove(ctx,current.teamId,d.teamId,day);
       const memberHistory=appendTeamMove(m,current.teamId,d.teamId,day);
       tx.update(ctxRef,{teamId:d.teamId,teamHistory:contextHistory});
       tx.update(mr,{teamId:d.teamId,teamHistory:memberHistory});
     }else{
       if(u.companyId!==s.cid||u.companyRole!=="member"||
          u.teamId!==current.teamId||u.accessKind!=="partner"||
          u.memberType!=="cooperator"||
          u.canViewRevenue!==false||u.canViewUnitPrice!==false)fail();
       const userHistory=appendTeamMove(u,current.teamId,d.teamId,day);
       const memberHistory=appendTeamMove(m,current.teamId,d.teamId,day);
       tx.update(ur,{teamId:d.teamId,teamHistory:userHistory});
       tx.update(mr,{teamId:d.teamId,teamHistory:memberHistory});
     }
    }else if(current.kind!=="managed")fail();
    const staffHistory=appendTeamMove(current,current.teamId,d.teamId,day);
    tx.update(ref,{teamId:d.teamId,teamHistory:staffHistory,
      updatedAt:FieldValue.serverTimestamp()});
   });
   return {moved:true};
  }
  if(!EMAIL.test(clean(d.email).toLowerCase())||
     !["leader","member"].includes(d.role)||!ID.test(d.teamId||"")||
     !["owner","leader"].includes(s.role))fail("invalid-argument");
  const token=crypto.randomBytes(32).toString("base64url"),hash=crypto.createHash("sha256").update(token).digest("hex");
  const expiresAt=Timestamp.fromMillis(now()+30*60000);
  await db.runTransaction(async tx=>{
   const fresh=await scope(uid,tx,d.workspaceCompanyId);
   if(fresh.kind!=="partner"||fresh.cid!==s.cid||!["owner","leader"].includes(fresh.role))fail();
   await checkTeam(tx,fresh,d.teamId);
   tx.create(db.collection("partnerWorkInvites").doc(hash),{
     companyId:s.cid,hubCompanyId:s.hubId,teamId:d.teamId,role:d.role,
     emailLower:clean(d.email).toLowerCase(),invitedByUid:uid,
     status:"pending",createdAt:FieldValue.serverTimestamp(),expiresAt
   });
  });
  return {token,expiresAt:expiresAt.toMillis()};
 }
 async function accept(request){
  const a=await actor(request),d=request?.data||{},token=clean(d.token);
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))fail("invalid-argument");
  // Migration must be chosen explicitly by the invited, authenticated user.
  // Normal existing-email invitations continue using non-destructive secondary roles.
  const transfer=d.transferCurrentCompany===true;
  if(d.transferCurrentCompany!==undefined&&typeof d.transferCurrentCompany!=="boolean")
   fail("invalid-argument");
  const hash=crypto.createHash("sha256").update(token).digest("hex"),ref=db.collection("partnerWorkInvites").doc(hash);
  if(d.previewOnly!==undefined&&d.previewOnly!==true)fail("invalid-argument");
  if(d.previewOnly===true){
   // The verified invitee may preview without joining or changing data.
   const sn=await ref.get(),i=sn.data()||{};
   if(!sn.exists||i.status!=="pending"||
      !i.expiresAt?.toMillis||i.expiresAt.toMillis()<=now())
    fail("failed-precondition");
   if(i.emailLower!==a.email)fail("permission-denied");
   if(!ID.test(i.companyId||"")||!ID.test(i.teamId||"")||
      !["leader","member"].includes(i.role))fail("failed-precondition");
   const [company,relation,team]=await Promise.all([
    db.collection("companies").doc(i.companyId).get(),
    db.collection("partnerRelations").doc(i.companyId).get(),
    teamRef(i.companyId,i.teamId).get()
   ]);
   if(!company.exists||company.data()?.active!==true||
      company.data()?.companyKind!=="partner"||
      company.data()?.hubCompanyId!==i.hubCompanyId||
      !relation.exists||relation.data()?.hubCompanyId!==i.hubCompanyId||
      relation.data()?.partnerCompanyId!==i.companyId||
      relation.data()?.active!==true||relation.data()?.countSharingApproved!==true||
      !team.exists||team.data()?.active!==true)
    fail("failed-precondition");
   return {valid:true,companyName:clean(company.data()?.name),
     teamName:clean(team.data()?.name),role:i.role};
  }
  const joined=await db.runTransaction(async tx=>{
   const inviteSnap=await tx.get(ref),i=inviteSnap.data()||{};
   if(!inviteSnap.exists||i.status!=="pending"||i.emailLower!==a.email||
      !ID.test(i.companyId||"")||!ID.test(i.teamId||"")||
      !["leader","member"].includes(i.role)||i.expiresAt?.toMillis?.()<=now()||
      !i.expiresAt?.toMillis)fail("failed-precondition");
   const cr=db.collection("companies").doc(i.companyId),ur=db.collection("users").doc(a.uid),
    mr=collection(i.companyId,"members").doc(a.uid),sr=staffRef(i.companyId,a.uid);
   const relationRef=db.collection("partnerRelations").doc(i.companyId);
   const ctxRef=db.collection("partnerWorkspaceContexts").doc(a.uid);
   const [cs,us,ms,ss,rs,ctxSnap]=await Promise.all([
     tx.get(cr),tx.get(ur),tx.get(mr),tx.get(sr),tx.get(relationRef),tx.get(ctxRef)
   ]);
   if(!cs.exists||cs.data()?.companyKind!=="partner"||cs.data()?.active!==true||
      cs.data()?.hubCompanyId!==i.hubCompanyId||
      !rs.exists||rs.data()?.partnerCompanyId!==i.companyId||
      rs.data()?.hubCompanyId!==i.hubCompanyId||
      rs.data()?.active!==true||rs.data()?.countSharingApproved!==true||
      ms.exists||ss.exists||ctxSnap.exists||
      us.data()?.active===false)fail("failed-precondition");
   const original=us.data()||{},primaryCid=clean(original.companyId);
   let formerMemberRef=null,formerMember=null;
   if(primaryCid){
     if(!ID.test(primaryCid)||primaryCid===i.companyId||
        original.uid!==a.uid||
        (clean(original.email)&&clean(original.email).toLowerCase()!==a.email)||
        (original.accessKind!=null&&original.accessKind!=="internal")||
        (original.memberType!=null&&!["internal","direct","member","managed"].includes(original.memberType)))
       fail("failed-precondition");
     formerMemberRef=collection(primaryCid,"members").doc(a.uid);
     const [pcSnap,pmSnap]=await Promise.all([
       tx.get(db.collection("companies").doc(primaryCid)),
       tx.get(formerMemberRef)
     ]);
     const pc=pcSnap.data()||{},pm=pmSnap.data()||{};
     if(!pcSnap.exists||!pmSnap.exists||pc.active===false||
        (pc.companyKind!=null&&!["internal","direct"].includes(pc.companyKind))||
        pm.active===false||
        (pm.uid!=null&&pm.uid!==a.uid)||
        (clean(pm.email)&&clean(pm.email).toLowerCase()!==a.email)||
        (pm.companyId!=null&&pm.companyId!==primaryCid)||
        (pm.accessKind!=null&&pm.accessKind!=="internal")||
        ["partner","cooperator"].includes(pm.memberType))
       fail("failed-precondition");
     formerMember=pm;
     if(transfer){
      // Never orphan a company owner, change another hub's roster or silently
      // re-parent original records. Original records and old member doc stay put.
      if(primaryCid!==i.hubCompanyId||pc.ownerUid===a.uid||
        pc.masterUid===a.uid||original.companyRole==="owner"||
        pm.companyRole==="owner"||
        // Older invited internal members may predate companyRole being stored.
        // An absent companyRole is only accepted for a non-owner/non-master,
        // otherwise transfer would incorrectly reject existing registered mail.
        (original.companyRole!=null&&original.companyRole!=="member")||
        (pm.companyRole!=null&&pm.companyRole!=="member")||
        (original.role!=null&&!["leader","member"].includes(original.role))||
        (pm.role!=null&&!["leader","member"].includes(pm.role)))
       fail("failed-precondition");
     }
   }
   const transferring=transfer&&Boolean(primaryCid);
   const archivedRef=db.collection("partnerHistoricalTransfers").doc(a.uid);
   if(transferring){
    const archive=await tx.get(archivedRef);
    if(archive.exists)fail("failed-precondition");
   }
   await checkTeam(tx,{cid:i.companyId},i.teamId);
   // A pending link cannot retain a revoked inviter's authority.
   if(!ID.test(i.invitedByUid||""))fail("failed-precondition");
   const inviterContext=await tx.get(db.collection("partnerWorkspaceContexts").doc(i.invitedByUid));
   const inviter=await scope(i.invitedByUid,tx,
     inviterContext.exists&&inviterContext.data()?.partnerCompanyId===i.companyId?i.companyId:"");
   if(!((inviter.kind==="hub"&&inviter.cid===i.hubCompanyId&&inviter.role==="owner")||
        (inviter.kind==="partner"&&inviter.cid===i.companyId&&
         ["owner","leader"].includes(inviter.role))))fail();
   const name=clean(d.name);
   if(!validName(name))fail("invalid-argument");
   const profile={uid:a.uid,companyId:i.companyId,name,email:a.email,
     role:i.role,companyRole:"member",teamId:i.teamId,active:true,
     accessKind:"partner",memberType:"cooperator",
     canViewRevenue:false,canViewUnitPrice:false,canCreateInvite:false,
     updatedAt:FieldValue.serverTimestamp()};
   if(primaryCid&&!transferring){
     tx.create(ctxRef,{uid:a.uid,primaryCompanyId:primaryCid,
       partnerCompanyId:i.companyId,hubCompanyId:i.hubCompanyId,
       emailLower:a.email,role:i.role,teamId:i.teamId,
       kind:"partner_secondary",active:true,createdAt:FieldValue.serverTimestamp()});
   }else if(transferring){
     // Server-owned historical archive is not browser-readable. Preserve the
     // original profile byte-for-byte as data, plus the entire old membership.
     // Existing sales records, prices, snapshots and teamHistory never move.
     tx.create(archivedRef,{uid:a.uid,sourceCompanyId:primaryCid,
       destinationCompanyId:i.companyId,hubCompanyId:i.hubCompanyId,
       originalUser:original,originalMember:formerMember,
       createdAt:FieldValue.serverTimestamp()});
     tx.update(formerMemberRef,{active:false,updatedAt:FieldValue.serverTimestamp()});
     // Update ONLY this authenticated person's current profile. Each former
     // property not part of the new count-only profile is cleared field-by-
     // field AFTER its exact value has been snapshotted in the same transaction.
     // Historical sales, former company memberships and team snapshots remain.
     const cleanup={};
     for(const key of Object.keys(original)){
      if(!/^[A-Za-z][A-Za-z0-9_]*$/.test(key))fail("failed-precondition");
      if(!Object.hasOwn(profile,key))cleanup[key]=FieldValue.delete();
     }
     tx.update(ur,{...cleanup,...profile});
   }else if(us.exists)tx.update(ur,profile);else tx.create(ur,profile);
   tx.create(mr,{...profile,joinedAt:FieldValue.serverTimestamp()});
   tx.create(sr,{uid:a.uid,name,kind:"account",role:i.role,teamId:i.teamId,
     companyId:i.companyId,active:true,createdAt:FieldValue.serverTimestamp()});
   tx.update(ref,{status:"accepted",acceptedByUid:a.uid,acceptedAt:FieldValue.serverTimestamp()});
   return {secondaryMembership:Boolean(primaryCid&&!transferring),
     transferredFromInternal:transferring,partnerCompanyId:i.companyId};
  });
  return {joined:true,...joined};
 }

 // Opt-in, strictly counted shared ranking from the existing SAME stored
 // partner daily entries. No new writes or index migrations. Strictly require
 // reviewed Owner SKU mapping + visibility BEFORE giving any partner a rank.
 // The separate direct-company ranking is intentionally NOT guessed here.
 async function loadSharedPartnerRankings(s,date,period){
  // The legacy partner-only nine-category route cannot represent individual
  // Owner product IDs. The canonical joint HTTP route is the sole rank source
  // once individual input is enabled; never return a partial leaderboard.
  if(sharedRankingEnabled()!==true||individualOn())fail("unavailable");
  if(!["day","week","month"].includes(period))fail("invalid-argument");
  const hubId=s.kind==="hub"?s.cid:s.hubId;
  if(!ID.test(hubId||""))fail();
  const today=jstToday(),month=date.slice(0,7);
  // Same Monday-Sunday week as the canonical verified HTTP ranking API.
  // Use UTC calendar dates only; local browser time cannot change grouping.
  const moveDay=(day,offset)=>{
   const d=new Date(day+"T12:00:00Z");
   d.setUTCDate(d.getUTCDate()+offset);
   return d.toISOString().slice(0,10);
  };
  const start=period==="month"?month+"-01":
   period==="week"?moveDay(date,-((new Date(date+"T12:00:00Z").getUTCDay()+6)%7)):date;
  const endBoundary=period==="month"?
   new Date(Date.UTC(Number(month.slice(0,4)),Number(month.slice(5,7)),0)).toISOString().slice(0,10):
   period==="week"?moveDay(start,6):date;
  const end=endBoundary<today?endBoundary:today;
  if(date>today||end<start)fail("invalid-argument");
  const days=[];
  for(let cursor=new Date(start+"T00:00:00Z");cursor<=new Date(end+"T00:00:00Z");
      cursor.setUTCDate(cursor.getUTCDate()+1))
   days.push(cursor.toISOString().slice(0,10));
  if(days.length<1||days.length>31)fail("resource-exhausted");
  const [hub,relations,visibility,mapping,publicCatalog]=await Promise.all([
   db.collection("companies").doc(hubId).get(),
   db.collection("partnerRelations").where("hubCompanyId","==",hubId).limit(101).get(),
   collection(hubId,"rankingProductVisibility").doc("shared").get(),
   collection(hubId,"rankingSkuMappings").doc("shared").get(),
   collection(hubId,"rankingCountPublicCatalog").doc("shared").get()
  ]);
  const hubCompany=hub.data()||{},ownerUid=hubCompany.ownerUid;
  if(!hub.exists||!ID.test(ownerUid||"")||hubCompany.active===false||
     (hubCompany.companyKind!=null&&!["internal","direct"].includes(hubCompany.companyKind))||
     relations.size>100||!visibility.exists||!mapping.exists||
     !publicCatalog.exists)fail("failed-precondition");
  const publicState=publicCatalog.data()||{};
  if(publicState.schema!=="nico-reviewed-count-public-catalog-v1"||
     publicState.hubCompanyId!==hubId||publicState.ownerUid!==ownerUid||
     publicState.version!==visibility.data()?.version||
     !Array.isArray(publicState.products)||publicState.products.length>1000)
   fail("failed-precondition");
  // This source is a separate Owner-approved whitelist; this service NEVER
  // queries original money-bearing "products" or "records" collections.
  const productRows=publicState.products;
  const approved=[];
  for(const relDoc of relations.docs){
   const rel=relDoc.data()||{},cid=relDoc.id;
   if(!ID.test(cid)||rel.partnerCompanyId!==cid||rel.hubCompanyId!==hubId)
    fail("data-loss");
   // The active, server-verified hub/partner relationship is the existing
   // count-sharing authorization. The hub Owner controls published products
   // separately through the reviewed visibility + SKU mapping above.
   // No NEW bilateral ranking consent forms or documents are required.
   if(rel.active!==true||rel.countSharingApproved!==true)continue;
   const companyDoc=await db.collection("companies").doc(cid).get();
   const company=companyDoc.data()||{};
   if(!companyDoc.exists||company.companyKind!=="partner"||
      company.hubCompanyId!==hubId||!validCompanyName(company.name)||
      (company.ownerUid!=null&&company.ownerUid!==""&&
       !ID.test(company.ownerUid)))fail("data-loss");
   // Hub-created company workspaces may legitimately have no ownerUid yet.
   // Never treat that as permission to impersonate an owner; the caller's
   // identity and company membership were already checked by scope().
   if(company.active!==true)continue;
   // Old public-name approvals are optional display evidence, never a new
   // condition for count sharing. Unconfirmed foreign names stay private.
   let publicNamesVerified=false;
   if(rel.individualNamesApprovedByHub===true&&rel.individualNamesApprovedByPartner===true&&
      ID.test(company.ownerUid||"")){
    const [left,right]=await Promise.all([
     collection(hubId,"rankingApprovals").doc(cid).get(),
     collection(cid,"rankingApprovals").doc(hubId).get()
    ]);
    const named=(snap,sourceCompany,owner)=>{
     const value=snap.exists?snap.data():null;
     return value?.companyId===sourceCompany&&value.hubCompanyId===hubId&&
      value.partnerCompanyId===cid&&value.approvedByUid===owner&&value.active===true&&
      value.scope==="combined_rank_only"&&value.individualNamesApproved===true&&
      Number.isSafeInteger(value.version)&&value.version>=1&&value.version<=999;
    };
    publicNamesVerified=named(left,hubId,ownerUid)&&named(right,cid,company.ownerUid);
   }
   approved.push({cid,name:company.name,publicNamesVerified});
  }
  // Require that a partner caller remains a currently approved participant.
  if(s.kind==="partner"&&!approved.some(x=>x.cid===s.cid))fail();
  if(approved.length===0)fail("failed-precondition");
  // Refuse incomplete pagination instead of publishing a partial leaderboard.
  if(approved.length>20)fail("resource-exhausted");
  const sources=[];
  for(let offset=0;offset<approved.length;offset+=3){
   const batch=await Promise.all(approved.slice(offset,offset+3).map(async row=>{
    const [ts,es,rs]=await Promise.all([
     collection(row.cid,"partnerWorkTeams").limit(151).get(),
     (period==="day"?
      collection(row.cid,"partnerWorkEntries").where("date","==",date):
      collection(row.cid,"partnerWorkEntries").where("date",">=",start)
       .where("date","<=",end)).limit(1001).get(),
     Promise.all(days.map(async day=>{
      const [staff,legacy]=await Promise.all([
       summaryRef(hubId,day,row.cid).get(),
       collection(hubId,"partnerQuickCountDays").doc(day)
        .collection("reports").doc(row.cid).get()
      ]);
      // Two independently saved sources on the same date have no verified
      // contract identity. Never silently discard the legacy count or add
      // it twice. An Owner must reconcile the originals before publishing.
      if(staff.exists&&legacy.exists)fail("failed-precondition");
      if(staff.exists)return {date:day,data:staff.data()};
      if(!legacy.exists)return {date:day,data:null};
      const raw=legacy.data()||{};
      if(hasIndividualLedger(raw))fail("failed-precondition");
      if(raw.hubCompanyId!==hubId||raw.partnerCompanyId!==row.cid||
         raw.date!==day||!Number.isSafeInteger(raw.version)||
         raw.version<1||raw.version>999)fail("data-loss");
      // Legacy company-only report: zero staff attribution, never fabricated
      // as a person or team and never double-added with the newer staff day.
      return {date:day,data:{source:"quick-counts-v1",
       hubCompanyId:hubId,partnerCompanyId:row.cid,date:day,
       counts:raw.counts,totalCount:raw.totalCount}};
     }))
    ]);
    if(ts.size>150||es.size>1000)fail("resource-exhausted");
    // Turning the input gate OFF after a save must not turn a partial legacy
    // rank into a complete one, including companies with all products OFF.
    if(es.docs.some(doc=>hasIndividualLedger(doc.data()||{}))||
       rs.some(row=>row.data&&hasIndividualLedger(row.data)))fail("failed-precondition");
    const categories=(()=>{
     try{return allowedPartnerCategories({
      hubId,cid:row.cid,ownerUid,
      visibility:visibility.data(),mapping:mapping.data(),products:productRows
     })}catch{fail("failed-precondition")}
    })();
    const teams=ts.docs.map(doc=>{
     const x=doc.data()||{};
     if(!ID.test(doc.id)||x.companyId!==row.cid||!validName(x.name))fail("data-loss");
     return {id:doc.id,name:x.name};
    });
    return {cid:row.cid,name:row.name,approved:true,allowedCategories:categories,
     teams,
     entries:es.docs.map(doc=>({id:doc.id,data:doc.data()})),
     reports:rs};
   }));
   sources.push(...batch);
  }
  let result;
  try{result=buildApprovedPartnerCountStandings({hubId,start,end,sources})}
  catch{fail("data-loss")}
  const viewerNameProof=s.kind==="hub"||approved.some(row=>row.cid===s.cid&&row.publicNamesVerified);
  const namedCompanies=new Set(approved.filter(row=>row.cid===s.cid||
   viewerNameProof&&row.publicNamesVerified).map(row=>crypto.createHash("sha256")
    .update("company\n"+hubId+"\n"+row.cid).digest("hex")));
  result={...result,people:result.people.map(person=>namedCompanies.has(person.companyKey)?person:
   {...person,name:"担当者（名称非公開）"})};
  return {role:s.kind,date,period,...result};
 }

 async function view(request){
  const d=request?.data||{};
  const setupOnly=d.ownerSetupCompaniesOnly===true;
  const a=await (setupOnly?readOwnerSetup(request):actor(request));
  const date=validDate(d.date);
  // Owner-only setup cannot select a secondary company or reuse partner roles.
  const s=await scope(a.uid,null,d.workspaceCompanyId);
  if(setupOnly){
   if(Object.keys(d).sort().join("|")!=="date|ownerSetupCompaniesOnly"||
      s.kind!=="hub"||s.role!=="owner")fail();
   // Return only registered partner IDs/names and the active count relation.
   // No bilateral approval, team/staff/count collection or monetary query.
   const relations=await db.collection("partnerRelations")
    .where("hubCompanyId","==",s.cid).limit(101).get();
   if(relations.size>100)fail("resource-exhausted");
   const registeredCompanies=[];
   for(const sn of relations.docs){
    const rel=sn.data()||{};
    if(!ID.test(sn.id)||rel.partnerCompanyId!==sn.id||
       rel.hubCompanyId!==s.cid)fail("data-loss");
    const cs=await db.collection("companies").doc(sn.id).get();
    const company=cs.data()||{};
    if(!cs.exists||company.companyKind!=="partner"||
       company.hubCompanyId!==s.cid||!validCompanyName(company.name))
      fail("data-loss");
    registeredCompanies.push({
     partnerCompanyId:sn.id,name:clean(company.name),
     active:rel.active===true&&rel.countSharingApproved===true&&company.active===true
    });
   }
   registeredCompanies.sort((x,y)=>x.name.localeCompare(y.name,"ja"));
   return {role:"hub",date,registeredCompanies};
  }
  if(d.sharedCountRankings!==undefined){
   if(d.sharedCountRankings!==true||
      (d.rankingPeriod!==undefined&&
       !["day","week","month"].includes(d.rankingPeriod))||
      d.partnerCompanyId!==undefined||d.includeTeamStatus!==undefined)
    fail("invalid-argument");
   return loadSharedPartnerRankings(s,date,d.rankingPeriod||"day");
  }
  if(s.kind==="hub"){
   // Registered companies appear before their first daily count report.
   // Unapproved company remains listed but cannot be invited into.
   const relations=await db.collection("partnerRelations").where("hubCompanyId","==",s.cid).limit(101).get();
   if(relations.size>100)fail("resource-exhausted");
   const registeredCompanies=[];
   for(const sn of relations.docs){
    const rel=sn.data()||{};
    if(!ID.test(sn.id)||rel.partnerCompanyId!==sn.id||rel.hubCompanyId!==s.cid)
     fail("data-loss");
    const cs=await db.collection("companies").doc(sn.id).get(),c=cs.data()||{};
    if(!cs.exists||c.hubCompanyId!==s.cid||c.companyKind!=="partner"||
       !validCompanyName(c.name))fail("data-loss");
    const active=rel.active===true&&rel.countSharingApproved===true&&c.active===true;
    const teams=[];
    if(active){
     const teamSnaps=await collection(sn.id,"partnerWorkTeams").limit(151).get();
     if(teamSnaps.size>150)fail("resource-exhausted");
     for(const team of teamSnaps.docs){
      const item=team.data()||{};
      if(!ID.test(team.id)||item.companyId!==sn.id||!validName(item.name)||
         typeof item.active!=="boolean")fail("data-loss");
      if(item.active)teams.push({id:team.id,name:clean(item.name)});
     }
     teams.sort((a,b)=>a.name.localeCompare(b.name,"ja"));
    }
    registeredCompanies.push({partnerCompanyId:sn.id,name:clean(c.name),active,teams});
   }
   registeredCompanies.sort((a,b)=>a.name.localeCompare(b.name,"ja"));
   // Explicitly scoped, on-demand shared-count breakdown. Never read
   // financial originals, private products, or reveal staff identities.
   let partnerTeamDetails=null;
   const selectedPartnerId=clean(d.partnerCompanyId);
   if(selectedPartnerId){
    if(!ID.test(selectedPartnerId))fail("invalid-argument");
    const chosen=registeredCompanies.find(x=>x.partnerCompanyId===selectedPartnerId);
    if(!chosen||chosen.active!==true)fail();
    const [teamSnaps,entrySnaps]=await Promise.all([
     collection(selectedPartnerId,"partnerWorkTeams").limit(151).get(),
     collection(selectedPartnerId,"partnerWorkEntries").where("date","==",date).limit(201).get()
    ]);
    if(teamSnaps.size>150||entrySnaps.size>200)fail("resource-exhausted");
    const rows=new Map();
    for(const sn of teamSnaps.docs){
     const t=sn.data()||{};
     if(!ID.test(sn.id)||t.companyId!==selectedPartnerId||
        !validName(t.name)||typeof t.active!=="boolean")fail("data-loss");
     if(t.active)rows.set(sn.id,{
      teamId:sn.id,name:clean(t.name),
      counts:Object.fromEntries(KEYS.map(k=>[k,0])),
      totalCount:0,reportedStaffCount:0
     });
    }
    let unverifiedTeamCount=0,verifiedSharedCount=0;
    for(const sn of entrySnaps.docs){
     const e=sn.data()||{};
     if(e.companyId!==selectedPartnerId||e.hubCompanyId!==s.cid||
        e.date!==date||!ID.test(e.staffId||"")||
        !Number.isSafeInteger(e.version)||e.version<1)fail("data-loss");
     const item=validateCounts(e.counts);
     if(item.total!==e.totalCount)fail("data-loss");
     const row=rows.get(e.teamIdSnapshot||"");
     if(!row){
      // Never fabricate an old team based on someone's current membership.
      unverifiedTeamCount+=item.total;
      continue;
     }
     row.reportedStaffCount++;
     row.totalCount+=item.total;
     verifiedSharedCount+=item.total;
     for(const k of KEYS)row.counts[k]+=item.counts[k];
    }
    partnerTeamDetails={
     partnerCompanyId:selectedPartnerId,companyName:chosen.name,date,
     teams:[...rows.values()].sort((a,b)=>a.name.localeCompare(b.name,"ja")),
     verifiedSharedCount,unverifiedTeamCount,scope:"shared_counts_only"
    };
   }
   const qs=await collection(s.cid,"partnerWorkCountDays").doc(date)
    .collection("reports").limit(201).get();
   if(qs.size>200)fail("resource-exhausted");
   const partners=[];
   for(const sn of qs.docs){
    const x=sn.data()||{};
    if(x.hubCompanyId!==s.cid||x.partnerCompanyId!==sn.id||
       !ID.test(sn.id)||!validCompanyName(x.partnerName)||!Number.isSafeInteger(x.totalCount)||
       x.totalCount<0)fail("data-loss");
    const {counts,total}=validateCounts(x.counts);
    if(total!==x.totalCount)fail("data-loss");
    // A partner may revoke count-sharing after this daily report was saved.
    // Never disclose that saved data without current server-owned approval.
    const relSnap=await db.collection("partnerRelations").doc(sn.id).get();
    const rel=relSnap.data()||{};
    if(!relSnap.exists||rel.hubCompanyId!==s.cid||
       rel.partnerCompanyId!==sn.id||rel.active!==true||
       rel.countSharingApproved!==true)continue;
    partners.push({partnerCompanyId:sn.id,name:x.partnerName,totalCount:total,counts});
   }
   partners.sort((x,y)=>x.name.localeCompare(y.name,"ja"));
   if(partnerTeamDetails){
    const report=partners.find(x=>x.partnerCompanyId===partnerTeamDetails.partnerCompanyId);
    partnerTeamDetails.unreconciledWithCompanyReport=Boolean(report&&
     report.totalCount!==partnerTeamDetails.verifiedSharedCount+
       partnerTeamDetails.unverifiedTeamCount);
   }
   // Extra Firestore reads are opt-in. Default report/dashboard calls retain
   // their existing cost. Only approved hub Owner can invoke this branch.
   let teamReports;
   if(d.includeTeamStatus===true){
    const selectedCompany=clean(d.partnerCompanyId);
    if(selectedCompany&&!ID.test(selectedCompany))fail("invalid-argument");
    const targets=registeredCompanies.filter(x=>x.active&&
      (!selectedCompany||x.partnerCompanyId===selectedCompany));
    if(selectedCompany&&targets.length!==1)fail();
    if(targets.length>20)fail("resource-exhausted");
    teamReports=[];
    for(const company of targets){
     const cid=company.partnerCompanyId;
     const [staffSnap,entriesSnap]=await Promise.all([
      collection(cid,"partnerWorkStaff").limit(151).get(),
      collection(cid,"partnerWorkEntries").where("date","==",date).limit(201).get()
     ]);
     if(staffSnap.size>150||entriesSnap.size>200)fail("resource-exhausted");
     const status=new Map(company.teams.map(t=>[t.id,{
      id:t.id,name:t.name,staffCount:0,reportedStaffCount:0,
      totalCount:0,counts:Object.fromEntries(KEYS.map(k=>[k,0]))
     }]));
     for(const doc of staffSnap.docs){
      const person=doc.data()||{};
      if(!ID.test(doc.id)||person.companyId!==cid)fail("data-loss");
      if(person.active===true&&status.has(person.teamId))
       status.get(person.teamId).staffCount++;
     }
     const seenStaff=new Set();
     let unattributedEntries=0,reportedTotal=0;
     for(const doc of entriesSnap.docs){
      const row=doc.data()||{};
      if(!ID.test(doc.id)||!ID.test(row.staffId||"")||
         row.companyId!==cid||row.date!==date||
         seenStaff.has(row.staffId))fail("data-loss");
      seenStaff.add(row.staffId);
      const normalized=validateCounts(row.counts);
      if(row.totalCount!==normalized.total)fail("data-loss");
      reportedTotal+=normalized.total;
      const team=status.get(row.teamIdSnapshot);
      if(!team){unattributedEntries++;continue;}
      // A saved zero-count row counts as submitted, not missing.
      team.reportedStaffCount++;
      team.totalCount+=normalized.total;
      for(const key of KEYS)team.counts[key]+=normalized.counts[key];
     }
     const aggregate=partners.find(p=>p.partnerCompanyId===cid);
     const consistent=unattributedEntries===0 &&
      (aggregate?aggregate.totalCount===reportedTotal:seenStaff.size===0);
     const teams=[...status.values()].map(team=>({
      ...team,status:team.reportedStaffCount>0?"submitted":
       !consistent?"unverified":
       team.staffCount>0?"missing":"not_expected"
     }));
     teamReports.push({partnerCompanyId:cid,name:company.name,
      date,verified:consistent,unattributedEntries,teams});
    }
   }
   return {role:"hub",date,partners,registeredCompanies,categories:KEYS,
    ...(partnerTeamDetails?{partnerTeamDetails}:{}),
    ...(teamReports?{teamReports,teamStatusComplete:true}:{})};
  }
  // Company-wide partner breakdown is reserved for a verified internal hub
  // Owner; do not silently ignore forged hub options in a partner session.
  if(d.includeTeamStatus===true||d.partnerCompanyId!=null)fail();
  const [teams,staff,entries,privateProducts]=await Promise.all([
    collection(s.cid,"partnerWorkTeams").limit(151).get(),
    collection(s.cid,"partnerWorkStaff").limit(151).get(),
    collection(s.cid,"partnerWorkEntries").where("date","==",date).limit(201).get(),
    collection(s.cid,"partnerPrivateProducts").limit(101).get()
  ]);
  if(teams.size>150||staff.size>150||entries.size>200||privateProducts.size>100)fail("resource-exhausted");
  const productList=privateProducts.docs.map(sn=>{
   const x=sn.data()||{};
   if(!ID.test(sn.id)||x.companyId!==s.cid||x.origin!=="partner_custom"||
      x.visibility!=="private"||!validPrivateLabel(x.name)||typeof x.active!=="boolean")
     fail("data-loss");
   return {id:sn.id,name:hasMoneyLabel(x.name)?"協力店専用商材（名称非公開）":clean(x.name),active:x.active};
  });
  const privateIdSet=new Set(productList.map(x=>x.id));
  const allowed=new Map();
  for(const sn of staff.docs){
   const x=sn.data()||{};
   if(x.companyId!==s.cid||!ID.test(sn.id))fail("data-loss");
   if(!canStaff(s,x))continue;
   allowed.set(sn.id,{id:sn.id,name:clean(x.name),teamId:x.teamId,
     kind:x.kind,role:x.role,uid:x.uid||null,active:x.active===true});
  }
  const rows=[],individualRows=new Map();
  for(const sn of entries.docs){
   const x=sn.data()||{};
   if(x.companyId!==s.cid||x.date!==date||!ID.test(x.staffId||""))fail("data-loss");
   if(!allowed.has(x.staffId))continue;
   const {counts,total}=validateCounts(x.counts);
   if(total!==x.totalCount)fail("data-loss");
   if(hasIndividualLedger(x)){
    if(!individualOn())fail("failed-precondition");
    individualRows.set(x.staffId,readIndividualLedger(x));
   }
   // Return only saved, immutable attribution metadata from the original entry.
   // Never infer a historical team from the member's current teamId.
   // Old entries without a snapshot stay unverified in the dashboard.
   const teamIdSnapshot=ID.test(x.teamIdSnapshot||"")?x.teamIdSnapshot:null;
   const privateCounts=validatePrivateCounts(x.privateCounts||{});
   if(Object.keys(privateCounts.counts).some(id=>!privateIdSet.has(id))||
      (x.privateTotalCount??0)!==privateCounts.total)fail("data-loss");
   const workLocation=x.workLocation??"";
   if(typeof workLocation!=="string"||workLocation.length>100||
      /[\x00-\x1f\x7f]/.test(workLocation)||hasMoneyLabel(workLocation))
    fail("data-loss");
   rows.push({staffId:x.staffId,counts,totalCount:total,version:x.version,
     teamIdSnapshot,workLocation,
     privateCounts:privateCounts.counts,privateTotalCount:privateCounts.total});
  }
  const visibleTeams=teams.docs.map(sn=>({id:sn.id,name:clean(sn.data().name),active:sn.data().active===true}))
   .filter(team=>["owner","leader"].includes(s.role)||team.id===s.teamId);
  // Keep the saved OFF category values untouched, but do not send them to
  // the partner browser when publication is enabled. Read the EXACT policy
  // from the same trusted server guard as the transactional submit path.
  let enabledCategories,individualProducts;
  if(submissionPublicationEnabled()===true){
   const blank=Object.fromEntries(KEYS.map(k=>[k,0]));
   try{
    const policy=await verifySubmissionPublication({
     tx:{get:ref=>ref.get()},
     scope:{verifiedByServer:true,kind:s.kind,uid:a.uid,cid:s.cid,hubId:s.hubId},
     previousCounts:blank,nextCounts:blank,
     ...(individualOn()?{individual:{previous:{}}}:{})
    });
    enabledCategories=policy.enabledCategories;
    individualProducts=policy.individual?.publishedProducts;
   }catch{fail("failed-precondition");}
  }
  const safeRecords=enabledCategories===undefined?rows:rows.map(row=>{
   const on=new Set(enabledCategories);
   const visible=Object.fromEntries(KEYS.map(k=>[k,on.has(k)?row.counts[k]:0]));
   const prior=individualRows.get(row.staffId)?.counts??{};
   const visibleIndividual=individualProducts===undefined?undefined:
    Object.fromEntries(individualProducts.map(p=>[p.id,prior[p.id]??0]));
   return {...row,counts:visible,
    totalCount:KEYS.reduce((n,k)=>n+visible[k],0),
    ...(visibleIndividual===undefined?{}:{ownerProductCounts:visibleIndividual,
     ownerProductTotalCount:Object.values(visibleIndividual).reduce((a,b)=>a+b,0)})};
  });
  return {role:s.role,date,companyName:clean(s.companyName),teamId:s.teamId,
    teams:visibleTeams,staff:[...allowed.values()],records:safeRecords,categories:KEYS,
    ...(enabledCategories===undefined?{}:{enabledCategories}),
    ...(individualProducts===undefined?{}:{ownerProducts:individualProducts,
     sharedCatalogMode:"owner-products-count-only-v1",sharedCatalogVerified:true}),
    privateProducts:productList};
 }

 // Owner correction v3, READ and WRITE are separately hard-OFF by default.
 // The authenticated hub Owner owns the session. Neither a partner account,
 // a selected workspaceCompanyId nor any browser role/finance flag grants access.
 const ownerCorrectionShape=d=>d&&typeof d==="object"&&!Array.isArray(d)&&
  Object.keys(d).sort().join("|")==="date|partnerCompanyId";
 // Old combined counts remain unclassified. If an earlier approved writer
 // did store a breakdown, preserve it exactly; never infer or erase it.
 const sbParts=["SB光","SB AIR","旧未分類"];
 const unknownSb=n=>({"SB光":0,"SB AIR":0,"旧未分類":n});
 const verifiedSb=(n,raw,code="data-loss")=>{
  if(!Number.isSafeInteger(n)||n<0)fail(code);
  if(raw===undefined||raw===null)return unknownSb(n);
  if(typeof raw!=="object"||Array.isArray(raw)||
     Object.keys(raw).sort().join("|")!=="SB AIR|SB光|旧未分類"||
     sbParts.some(k=>!Number.isSafeInteger(raw[k])||raw[k]<0)||
     sbParts.reduce((sum,k)=>sum+raw[k],0)!==n)fail(code);
  return Object.fromEntries(sbParts.map(k=>[k,raw[k]]));
 };
 const savedSb=(row,previous,next)=>{
  const before=verifiedSb(previous,row.sbBreakdown);
  const unclassified=next-before["SB光"]-before["SB AIR"];
  if(!Number.isSafeInteger(unclassified)||unclassified<0)fail("failed-precondition");
  return {before,after:{...before,"旧未分類":unclassified}};
 };
 const sbUpdates=(row,daily,previous,next,aggregateBefore,aggregateAfter)=>{
  const {before,after}=savedSb(row,previous,next);
  if(row.sbBreakdown==null&&daily.sbBreakdown==null)return {before,after,tracked:false};
  const current=verifiedSb(aggregateBefore,daily.sbBreakdown);
  const updated={};
  for(const k of sbParts){
   if(current[k]<before[k])fail("data-loss");
   updated[k]=current[k]-before[k]+after[k];
  }
  verifiedSb(aggregateAfter,updated);
  return {before,after,tracked:true,updated};
 };
 const validOwnerReason=x=>typeof x==="string"&&x.trim()===x&&
  x.length>=6&&x.length<=120&&!/[\r\n\x00-\x1f\x7f]/.test(x)&&
  !money.test(x.normalize("NFKC"));
 const guardOwnerScope=async(uid,tx,companyId)=>{
  const s=await scope(uid,tx);
  if(s.kind!=="hub"||s.role!=="owner"||s.cid===companyId)fail();
  const rel=await hubPartner(tx,s.cid,companyId);
  if(!rel.active)fail("failed-precondition");
  return s;
 };
 // Authorization comes exclusively from guardOwnerScope in this transaction.
 // This read uses the same approved count-only catalog as partner submissions.
 const readOwnerIndividualPolicy=async(tx,hub,uid,partnerId)=>{
  if(!individualOn()||hub.kind!=="hub"||hub.role!=="owner"||hub.uid!==uid)fail();
  const root=db.collection("companies").doc(hub.cid);
  if(requireOwnerProductSelection===false){
   const [company,partner,relation]=await Promise.all([
    tx.get(root),tx.get(db.collection("companies").doc(partnerId)),
    tx.get(db.collection("partnerRelations").doc(partnerId))
   ]);
   const c=company.data(),p=partner.data(),r=relation.data();
   if(!company.exists||c?.ownerUid!==uid||c?.active!==true||
      (c.companyKind!=null&&!["internal","direct"].includes(c.companyKind))||
      !partner.exists||p?.companyKind!=="partner"||p?.active!==true||p?.hubCompanyId!==hub.cid||
      !relation.exists||r?.hubCompanyId!==hub.cid||r?.partnerCompanyId!==partnerId||
      r?.active!==true||r?.countSharingApproved!==true)fail("failed-precondition");
   return {scope:{verifiedByServer:true,kind:"hub_owner",role:"owner",uid,
    cid:partnerId,hubId:hub.cid,ownerUid:uid},
    sharedProducts:await readSharedCountProducts({tx,db,hubId:hub.cid})};
  }
  const [company,visibility,catalog]=await Promise.all([
   tx.get(root),tx.get(root.collection("rankingProductVisibility").doc("shared")),
   tx.get(root.collection("rankingCountPublicCatalog").doc("shared"))
  ]);
  if(!company.exists||company.data()?.ownerUid!==uid||
     company.data()?.active!==true||!visibility.exists||!catalog.exists)fail("failed-precondition");
  return {scope:{verifiedByServer:true,kind:"hub_owner",role:"owner",uid,
   cid:partnerId,hubId:hub.cid,ownerUid:uid},visibility:visibility.data(),publicCatalog:catalog.data()};
 };
 const ownerIndividualReconcile=(policy,previous,requested)=>{
  try{return reconcileOwnerApprovedIndividualCounts({...policy,previous,requested});}
  catch{fail("failed-precondition");}
 };
 async function listHubPartnerCounts(request){
  if(ownerCorrectionReadEnabled()!==true)fail("unavailable");
  const a=await actor(request),d=request?.data||{};
  if(!ownerCorrectionShape(d)||!ID.test(d.partnerCompanyId||""))
   fail("invalid-argument");
  const date=validDate(d.date);
  return db.runTransaction(async tx=>{
   const hub=await guardOwnerScope(a.uid,tx,d.partnerCompanyId);
   const query=collection(d.partnerCompanyId,"partnerWorkEntries")
    .where("date","==",date).limit(201);
   const entries=await tx.get(query);
   if(entries.size>200)fail("resource-exhausted");
   const individualPolicy=individualOn()?await readOwnerIndividualPolicy(tx,hub,a.uid,d.partnerCompanyId):null;
   const individualProducts=individualPolicy?ownerIndividualReconcile(individualPolicy,{}).publishedProducts:undefined;
   const rows=[];
   for(const snap of entries.docs){
    const x=snap.data()||{};
    if(snap.id!==date+"__"+x.staffId||
       x.companyId!==d.partnerCompanyId||x.hubCompanyId!==hub.cid||
       x.date!==date||!ID.test(x.staffId||"")||
       !Number.isSafeInteger(x.version)||x.version<1||x.version>999)
     fail("data-loss");
    const {counts,total}=validateCounts(x.counts);
    if(total!==x.totalCount)fail("data-loss");
    const staffName=x.staffNameSnapshot??"登録者（名称未確認）";
    if(!validName(staffName))fail("data-loss");
    const teamIdSnapshot=x.teamIdSnapshot??null;
    if(teamIdSnapshot!==null&&!ID.test(teamIdSnapshot))fail("data-loss");
    // Keep old SB光・AIR together and mark its breakdown unclassified.
    // Never infer a split into SB光 and SB AIR from a combined legacy total.
    if(hasIndividualLedger(x)&&!individualPolicy)fail("failed-precondition");
    const individual=individualPolicy?ownerIndividualReconcile(individualPolicy,readIndividualLedger(x).counts):null;
    rows.push({staffId:x.staffId,staffName,teamIdSnapshot,
     counts,totalCount:total,version:x.version,
     ...(individual?{ownerProductCounts:individual.visibleCounts,
      ownerProductTotalCount:Object.values(individual.visibleCounts).reduce((n,v)=>n+v,0)}:{}),
     sbBreakdown:verifiedSb(counts["SB光・AIR"],x.sbBreakdown)});
   }
   rows.sort((x,y)=>x.staffId.localeCompare(y.staffId));
   return {role:"hub",scope:"existing-partner-counts-only",
    date,partnerCompanyId:d.partnerCompanyId,entries:rows,
    ...(individualProducts===undefined?{}:{ownerProducts:individualProducts,sharedCatalogMode:"owner-products-count-only-v1",sharedCatalogVerified:true}),
    sbBreakdownSchema:"sb-separated-v1",containsFinance:false};
  });
 }
 async function correctHubPartnerCounts(request){
  if(ownerCorrectionReadEnabled()!==true||
     ownerCorrectionWriteEnabled()!==true)fail("unavailable");
  const a=await actor(request),d=request?.data||{};
  const individualRequest=Object.hasOwn(d,"ownerProductCounts");
  if(individualRequest&&!individualMutationOn())fail("failed-precondition");
  const keys=individualRequest?"correctionReason|counts|date|expectedVersion|ownerProductCounts|partnerCompanyId|sbBreakdown|staffId":
   "correctionReason|counts|date|expectedVersion|partnerCompanyId|sbBreakdown|staffId";
  if(!d||typeof d!=="object"||Array.isArray(d)||
     Object.keys(d).sort().join("|")!==keys||
     !ID.test(d.partnerCompanyId||"")||!ID.test(d.staffId||"")||
     !Number.isSafeInteger(d.expectedVersion)||d.expectedVersion<1||
     d.expectedVersion>=999||!validOwnerReason(d.correctionReason))
   fail("invalid-argument");
  const date=validDate(d.date),{counts,total}=validateCounts(d.counts);
  // Do not classify old combined counts or overwrite any recorded split.
  // Only the unclassified remainder may change in a legacy correction.
  if(d.sbBreakdown==null)fail("failed-precondition");
  const sb=verifiedSb(counts["SB光・AIR"],d.sbBreakdown,"failed-precondition");
  return db.runTransaction(async tx=>{
   const hub=await guardOwnerScope(a.uid,tx,d.partnerCompanyId);
   const er=entryRef(d.partnerCompanyId,date,d.staffId);
   const summary=summaryRef(hub.cid,date,d.partnerCompanyId);
   const [oldSnap,totalSnap,staffSnap]=await Promise.all([
    tx.get(er),tx.get(summary),tx.get(staffRef(d.partnerCompanyId,d.staffId))
   ]);
   const old=oldSnap.data()||{},daily=totalSnap.data()||{},staff=staffSnap.data()||{};
   if(!oldSnap.exists||!totalSnap.exists||!staffSnap.exists||
      old.companyId!==d.partnerCompanyId||old.hubCompanyId!==hub.cid||
      old.date!==date||old.staffId!==d.staffId||
      staff.companyId!==d.partnerCompanyId||
      !ID.test(old.teamIdSnapshot||"")&&old.teamIdSnapshot!==null&&
        old.teamIdSnapshot!==undefined)
    fail("failed-precondition");
   if(old.version!==d.expectedVersion)fail("aborted");
   const preservedIndividual=preservedLegacyIndividual(old,daily,individualRequest);
   if(daily.source!=="staff-entries-v1"||daily.hubCompanyId!==hub.cid||
      daily.partnerCompanyId!==d.partnerCompanyId||daily.date!==date||
      !validCompanyName(daily.partnerName))fail("failed-precondition");
   const {counts:prior,total:previousTotal}=validateCounts(old.counts);
   const {counts:companyCounts,total:companyTotal}=validateCounts(daily.counts);
   if(old.totalCount!==previousTotal||daily.totalCount!==companyTotal)
    fail("data-loss");
   const updatedCounts={};let updatedTotal=0;
   for(const key of KEYS){
    const n=companyCounts[key]+counts[key]-prior[key];
    if(!Number.isSafeInteger(n)||n<0||n>2000000)fail("data-loss");
    updatedCounts[key]=n;updatedTotal+=n;
   }
   if(updatedTotal!==companyTotal+total-previousTotal||
      !Number.isSafeInteger(updatedTotal))fail("data-loss");
   const split=sbUpdates(old,daily,prior["SB光・AIR"],counts["SB光・AIR"],
    companyCounts["SB光・AIR"],updatedCounts["SB光・AIR"]);
   if(sbParts.some(k=>sb[k]!==split.after[k]))fail("failed-precondition");
   let individual=null,individualPrior=null,individualDaily=null;
   if(individualRequest){
    // No simultaneous change to the original nine-category ledger.
    if(KEYS.some(key=>counts[key]!==prior[key])||!d.ownerProductCounts||
       typeof d.ownerProductCounts!=="object"||Array.isArray(d.ownerProductCounts))fail("failed-precondition");
    const policy=await readOwnerIndividualPolicy(tx,hub,a.uid,d.partnerCompanyId);
    individualPrior=readIndividualLedger(old);
    individual=ownerIndividualReconcile(policy,individualPrior.counts,d.ownerProductCounts);
    if(!individual.changed)fail("failed-precondition");
    individualDaily=mergeIndividualDaily(readIndividualLedger(daily,true),individualPrior,individual);
   }else if(KEYS.every(key=>counts[key]===prior[key]))fail("failed-precondition");
   const nextVersion=d.expectedVersion+1,stamp=FieldValue.serverTimestamp();
   const rowChanges={counts,totalCount:total,version:nextVersion,
    ...(old.sbBreakdown==null?{}:{sbBreakdown:split.after}),
    ...(individual?{ownerProductCounts:individual.counts,ownerProductTotalCount:individual.total}:{}),
    updatedByUid:a.uid,updatedAt:stamp};
   tx.update(er,rowChanges);
   tx.update(summary,{counts:updatedCounts,totalCount:updatedTotal,updatedAt:stamp,
    ...(split.tracked?{sbBreakdown:split.updated}:{}),
    ...(individualDaily?{ownerProductCounts:individualDaily.counts,ownerProductTotalCount:individualDaily.total}:{})});
   const audit=collection(d.partnerCompanyId,"partnerWorkAudits")
    .doc(date+"__"+d.staffId+"__v"+nextVersion);
   // Never spread an arbitrary saved entry into a new audit document.
   // Only known count-ledger fields may leave this restricted correction.
   // Protect private counts as unchanged signed snapshots, not as edits.
   const savedPrivate=validatePrivateCounts(old.privateCounts||{});
   if((old.privateTotalCount??0)!==savedPrivate.total)fail("data-loss");
   const recordedName=old.staffNameSnapshot??null;
   if(recordedName!==null&&!validName(recordedName))fail("data-loss");
   const recordedLocation=old.workLocation??"";
   if(typeof recordedLocation!=="string"||recordedLocation.length>100||
      /[\x00-\x1f\x7f]/.test(recordedLocation)||
      hasMoneyLabel(recordedLocation))fail("data-loss");
   tx.create(audit,{companyId:d.partnerCompanyId,hubCompanyId:hub.cid,
    staffId:d.staffId,date,staffNameSnapshot:recordedName,
    teamIdSnapshot:old.teamIdSnapshot??null,
    workLocation:recordedLocation,
    counts,totalCount:total,version:nextVersion,
    privateCounts:savedPrivate.counts,privateTotalCount:savedPrivate.total,
    updatedByUid:a.uid,updatedAt:stamp,
    previousCounts:prior,previousPrivateCounts:savedPrivate.counts,
    ...(split.tracked?{previousSbBreakdown:split.before,sbBreakdown:split.after}:{}),
    ...(individual?{ownerProductCounts:individual.counts,ownerProductTotalCount:individual.total,
     previousOwnerProductCounts:individualPrior.counts}:preservedIndividual?{
     ownerProductCounts:preservedIndividual.counts,ownerProductTotalCount:preservedIndividual.total,
     previousOwnerProductCounts:preservedIndividual.counts}:{}),
    correctionReason:d.correctionReason,correctedByOwnerUid:a.uid,
    correctionKind:"hub_owner_existing_count_v3",createdAt:stamp});
   return {saved:true,scope:"hub-owner-existing-only",
    partnerCompanyId:d.partnerCompanyId,staffId:d.staffId,date,
    version:nextVersion,totalCount:total,containsFinance:false,
    ...(individual?{ownerProductCounts:individual.visibleCounts,
     ownerProductTotalCount:Object.values(individual.visibleCounts).reduce((n,v)=>n+v,0)}:{})};
  });
 }
 async function submit(request){
  const a=await actor(request),d=request?.data||{},date=validDate(d.date),staffId=clean(d.staffId);
  if(!ID.test(staffId)||!Number.isSafeInteger(d.expectedVersion)||d.expectedVersion<0)fail("invalid-argument");
  const {counts,total}=validateCounts(d.counts);
  const individualRequest=Object.hasOwn(d,"ownerProductCounts");
  // This staged save/read connection is intentionally not enabled in index.js.
  // Do not acknowledge an unsupported payload as saved.
  if(individualRequest&&!individualMutationOn())fail("failed-precondition");
  const hasPrivateCounts=Object.prototype.hasOwnProperty.call(d,"privateCounts");
  const requestedPrivate=hasPrivateCounts?validatePrivateCounts(d.privateCounts).counts:null;
  // A count-only API must never silently accept and discard CB-tier entries.
  // These are not verified count data and may reveal financial classification.
  if(submissionPublicationEnabled()===true&&
     Object.prototype.hasOwnProperty.call(d,"cbCounts"))fail("failed-precondition");
  const requestedLocation=d.workLocation;
  if(requestedLocation!==undefined&&
     (typeof requestedLocation!=="string"||requestedLocation.length>100||
      /[\x00-\x1f\x7f]/.test(requestedLocation)||hasMoneyLabel(requestedLocation)))
   fail("invalid-argument");
  const requestedTeamId=d.workTeamId;
  if(requestedTeamId!==undefined&&(!ID.test(requestedTeamId)||
     requestedTeamId!==clean(requestedTeamId)))fail("invalid-argument");
  const s=await scope(a.uid,null,d.workspaceCompanyId);
  if(s.kind!=="partner")fail();
  return db.runTransaction(async tx=>{
   const fresh=await scope(a.uid,tx,d.workspaceCompanyId);
   if(fresh.kind!=="partner"||fresh.cid!==s.cid)fail();
   const sr=staffRef(s.cid,staffId),ss=await tx.get(sr),person=ss.data()||{};
   if(!ss.exists||person.active!==true||person.companyId!==s.cid||
      !validName(person.name)||!canStaff(fresh,person))fail();
   const er=entryRef(s.cid,date,staffId),summary=summaryRef(s.hubId,date,s.cid);
   const privateProductIds=Object.keys(requestedPrivate||{});
   // All reads happen before writes. Do not infer product ownership from IDs.
   const [oldSnap,totalSnap,...productSnapshots]=await Promise.all([
    tx.get(er),tx.get(summary),
    ...privateProductIds.map(id=>tx.get(privateProductRef(s.cid,id)))
   ]);
   for(let i=0;i<privateProductIds.length;i++){
    const doc=productSnapshots[i],x=doc?.data()||{};
    if(!doc?.exists||x.companyId!==s.cid||x.origin!=="partner_custom"||
       x.visibility!=="private"||(x.active!==true&&requestedPrivate[privateProductIds[i]]>0))
      fail("failed-precondition");
   }
   const old=oldSnap.data()||{},existing=totalSnap.data()||{};
   if(oldSnap.exists&&old.version!==d.expectedVersion||!oldSnap.exists&&d.expectedVersion!==0)
     fail("aborted");
   if(d.expectedVersion>=999)fail("resource-exhausted");
   // Never mix per-person entries with the earlier one-total-per-partner UI.
   if(totalSnap.exists&&existing.source!=="staff-entries-v1")fail("failed-precondition");
   const previousPrivate=oldSnap.exists?validatePrivateCounts(old.privateCounts||{}).counts:{};
   const privateNext={...previousPrivate,...(requestedPrivate||{})};
   const privateValidated=validatePrivateCounts(privateNext);
   const prior=oldSnap.exists?validateCounts(old.counts).counts:
     Object.fromEntries(KEYS.map(key=>[key,0]));
   const previous=totalSnap.exists?validateCounts(existing.counts).counts:
     Object.fromEntries(KEYS.map(key=>[key,0]));
   // STAGING / hard OFF. The browser sends zero for disabled SKUs,
   // while the server restores their immutable saved historical numbers
   // within this SAME authenticated count transaction. This permits ON-only
   // edits without deleting OFF history or altering the old company sum.
   let effectiveCounts=counts,effectiveTotal=total,individualResult,individualPrior,individualDaily;
   const preservedIndividual=preservedLegacyIndividual(old,existing,individualRequest);
   if(submissionPublicationEnabled()===true){
    // Private counts belong to the retired input scheme. Owner approval may
    // publish historic counts but cannot authorize writes through that scheme.
    if(Object.entries(requestedPrivate??{}).some(([id,count])=>
       !Object.hasOwn(previousPrivate,id)||previousPrivate[id]!==count))
     fail("failed-precondition");
    try{
     const policy=await verifySubmissionPublication({tx,
      scope:{verifiedByServer:true,kind:fresh.kind,uid:a.uid,cid:fresh.cid,hubId:fresh.hubId},
      previousCounts:prior,nextCounts:prior,
      ...(individualRequest?{individual:{
       previous:readIndividualLedger(old).counts,requested:d.ownerProductCounts
      }}:{})});
     if(individualRequest){
      individualPrior=readIndividualLedger(old);
      individualResult=policy.individual;
      if(!individualResult||individualResult.publishedProducts.length===0||
         !d.ownerProductCounts||typeof d.ownerProductCounts!=="object"||
         Array.isArray(d.ownerProductCounts))fail("failed-precondition");
      // New individual entry is not an edit to a historical combined count.
      if(KEYS.some(key=>counts[key]!==0&&counts[key]!==prior[key]))fail("failed-precondition");
      effectiveCounts={...prior};
      effectiveTotal=KEYS.reduce((sum,key)=>sum+prior[key],0);
      individualDaily=mergeIndividualDaily(readIndividualLedger(existing,true),
       individualPrior,individualResult);
     }else{
     if(policy.enabledCategories.length===0)fail("failed-precondition");
     const on=new Set(policy.enabledCategories);
     effectiveCounts={...counts};
     for(const key of KEYS)if(!on.has(key)){
      if(counts[key]!==0)fail("failed-precondition");
      effectiveCounts[key]=prior[key];
     }
     effectiveTotal=KEYS.reduce((sum,key)=>sum+effectiveCounts[key],0);
     }
    }catch{fail("failed-precondition");}
   }
   const aggregate={};let aggregateTotal=0;
   for(const key of KEYS){
    const n=previous[key]+effectiveCounts[key]-prior[key];
    if(!Number.isSafeInteger(n)||n<0)fail("data-loss");
    aggregate[key]=n;aggregateTotal+=n;
   }
   if(totalSnap.exists&&existing.totalCount!==Object.values(previous).reduce((x,y)=>x+y,0))
     fail("data-loss");
   const split=sbUpdates(old,existing,prior["SB光・AIR"],effectiveCounts["SB光・AIR"],
    previous["SB光・AIR"],aggregate["SB光・AIR"]);
   // An existing report's team attribution is immutable. On the FIRST save
   // only, a selected working team must be an existing active team in this
   // verified partner company. Members cannot choose another person's team.
   if(oldSnap.exists&&requestedTeamId!==undefined)fail("failed-precondition");
   let teamIdSnapshot=oldSnap.exists?
     (Object.prototype.hasOwnProperty.call(old,"teamIdSnapshot")?old.teamIdSnapshot:null):
     person.teamId;
   if(!oldSnap.exists&&requestedTeamId!==undefined){
    if(fresh.role==="member"&&requestedTeamId!==person.teamId)fail();
    const chosen=await tx.get(teamRef(s.cid,requestedTeamId));
    const team=chosen.data()||{};
    if(!chosen.exists||team.companyId!==s.cid||team.active!==true||
       !validName(team.name))fail("failed-precondition");
    teamIdSnapshot=requestedTeamId;
   }
   const oldLocation=old.workLocation??"";
   if(typeof oldLocation!=="string"||oldLocation.length>100||
      /[\x00-\x1f\x7f]/.test(oldLocation)||hasMoneyLabel(oldLocation))
    fail("data-loss");
   const workLocation=requestedLocation===undefined?oldLocation:
     requestedLocation.trim();
   const staffNameSnapshot=oldSnap.exists?
     (Object.prototype.hasOwnProperty.call(old,"staffNameSnapshot")?old.staffNameSnapshot:null):
     person.name;
   if(teamIdSnapshot!==null&&!ID.test(teamIdSnapshot))fail("data-loss");
   if(staffNameSnapshot!==null&&!validName(staffNameSnapshot))fail("data-loss");
   const visibleIndividual=individualResult===undefined?{}:{
    ownerProductCounts:individualResult.visibleCounts,
    ownerProductTotalCount:Object.values(individualResult.visibleCounts).reduce((a,b)=>a+b,0)};
   if(individualResult&&!individualResult.changed&&oldSnap.exists&&
      hasIndividualLedger(old)&&workLocation===oldLocation)
    return {saved:true,staffId,date,version:d.expectedVersion,totalCount:total,
     privateTotalCount:privateValidated.total,...visibleIndividual};
   const nowStamp=FieldValue.serverTimestamp(),nextVersion=d.expectedVersion+1;
   const row={companyId:s.cid,hubCompanyId:s.hubId,staffId,date,
     counts:effectiveCounts,totalCount:effectiveTotal,
     privateCounts:privateValidated.counts,privateTotalCount:privateValidated.total,
     ...(old.sbBreakdown==null?{}:{sbBreakdown:split.after}),
     ...(individualResult?{ownerProductCounts:individualResult.counts,
      ownerProductTotalCount:individualResult.total}:{}),
     version:nextVersion,staffNameSnapshot,teamIdSnapshot,workLocation,
     updatedByUid:a.uid,updatedAt:nowStamp};
   if(oldSnap.exists)tx.update(er,row);else tx.create(er,{...row,createdAt:nowStamp});
   const sum={source:"staff-entries-v1",hubCompanyId:s.hubId,partnerCompanyId:s.cid,
     partnerName:clean(s.companyName),date,counts:aggregate,totalCount:aggregateTotal,
     ...(split.tracked?{sbBreakdown:split.updated}:{}),
     ...(individualDaily?{ownerProductCounts:individualDaily.counts,
      ownerProductTotalCount:individualDaily.total}:{}),
     updatedAt:nowStamp};
   if(!validCompanyName(sum.partnerName))fail();
   if(totalSnap.exists)tx.update(summary,sum);else tx.create(summary,{...sum,createdAt:nowStamp});
   const audit=collection(s.cid,"partnerWorkAudits").doc(date+"__"+staffId+"__v"+nextVersion);
   tx.create(audit,{...row,previousCounts:prior,previousPrivateCounts:previousPrivate,
     ...(split.tracked?{previousSbBreakdown:split.before,sbBreakdown:split.after}:{}),
     ...(individualPrior?{previousOwnerProductCounts:individualPrior.counts}:preservedIndividual?{
      ownerProductCounts:preservedIndividual.counts,ownerProductTotalCount:preservedIndividual.total,
      previousOwnerProductCounts:preservedIndividual.counts}:{}),
     createdAt:nowStamp});
   return {saved:true,staffId,date,version:nextVersion,totalCount:total,
     privateTotalCount:privateValidated.total,...visibleIndividual};
  });
 }
 return Object.freeze({manage,accept,view,submit,listHubPartnerCounts,correctHubPartnerCounts});
}
module.exports={makeWorkspace,KEYS};
