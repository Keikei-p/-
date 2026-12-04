#!/usr/bin/env node
/**
 * Derived only from the exact 2026-12-03 published V6 source.
 * Expose why the same-tab handoff failed; do not change access or proof gates.
 * This is a staging generator, not a publisher.
 */
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import path from "node:path";
export const REVIEWED_BLOB="c06426dfc757aca7b4241746bbf6314434a383e0";
const reviewed=()=>readFileSync(new URL("./reviewed-live-20261203.html",import.meta.url),"utf8");
const blob=s=>createHash("sha1").update("blob "+Buffer.byteLength(s)+"\0").update(s).digest("hex");
const one=(s,a,b,name)=>{
 if(s.split(a).length!==2)throw Error("PROTECTED_PROBE_SOURCE_"+name);
 return s.replace(a,b);
};
export function buildProtectedDiagnostic(source=reviewed()){
 if(blob(source)!==REVIEWED_BLOB)throw Error("PROTECTED_PROBE_UNREVIEWED_SOURCE");
 let html=source;
 html=one(html,'<h2>検証結果</h2>',
  '<h2>検証結果</h2>\n<div class="output"><span>切替用の所属・原票引継ぎ</span><span id="handoff">未確認</span></div>\n<div class="output"><span>業務停止前の本人診断</span><span id="preflight" class="unknown">未確認</span></div>',"STATUS_ROW");
 html=one(html,'let lastAuthUid=null,probeEpoch=0;',
  'let lastAuthUid=null,probeEpoch=0;\nconst dayFormat=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"});\nconst businessDate=()=>{\n  const parts=Object.fromEntries(dayFormat.formatToParts(new Date()).map(part=>[part.type,part.value]));\n  return parts.year+"-"+parts.month+"-"+parts.day;\n};',"BUSINESS_DATE");
 html=one(html,'  const probeUid=auth.currentUser?.uid,epoch=probeEpoch;',
  '  label("preflight","本人診断中・切替不可");\n  const probeUid=auth.currentUser?.uid,epoch=probeEpoch,date=businessDate();',"PROBE_START");
 html=one(html,'if(probeEpoch!==epoch||auth.currentUser?.uid!==probeUid)throw Error("STALE_AUTH_PROBE");',
  'if(probeEpoch!==epoch||auth.currentUser?.uid!==probeUid)throw Error("STALE_AUTH_PROBE");\n    if(businessDate()!==date){ownerHandoff=null;throw Error("DIAGNOSTIC_DATE_CHANGED");}',"PROBE_DATE_GUARD");
 html=one(html,`    const parts=Object.fromEntries(new Intl.DateTimeFormat("en-CA",{
      timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"
    }).formatToParts(new Date()).map(x=>[x.type,x.value]));
    const date=parts.year+"-"+parts.month+"-"+parts.day;\n`,'',"SINGLE_PROBE_DATE");
 html=one(html,'    if(account.role==="owner")ownerHandoff=null;',
  '    if(account.role==="owner"){ownerHandoff=null;label("handoff","Owner引継ぎ確認中");}',"RESET_OWNER");
 html=one(html,'    let countVerified=false;',
  '    let countVerified=false;\n    let handoffReason="";\n    if(account.role==="unknown"){\n      if(workspace)handoffReason="兼務用の所属確認が必要";\n      else if(!ownerHandoff)handoffReason="同じタブのOwner引継ぎなし";\n      else if(ownerHandoff.date!==date)handoffReason="日付変更・Owner引継ぎ期限切れ";\n      else if(!ownerHandoff.partnerIds?.includes(account.company))handoffReason="Owner確認済みの有効協力店に該当しない";\n      else handoffReason="協力店件数APIで所属未確認";\n    }',"REASON");
 html=one(html,'          countVerified=true;\n          previousCompany=account.company;',
  '          countVerified=true;\n          label("handoff","本人所属・同一タブ引継ぎ確認済み","pass");\n          previousCompany=account.company;',"PARTNER_READY");
 html=one(html,'      $("status").textContent="同じタブでのOwner診断による所属引継ぎ、または現在の協力店件数権限を確認できません。";',
  '      label("handoff",handoffReason||"所属確認保留","unknown");\n      label("preflight","切替不可・同じタブでOwner診断から確認");\n      $("status").textContent="切替停止："+(handoffReason||"所属未確認")+"。金額拒否・件数保存の合格ではありません。";',"BLOCKED");
 html=one(html,'      ownerHandoff=null;\n      if(Object.keys(ids).length>0){',
  '      ownerHandoff=null;\n      label("handoff","Owner原票・有効協力店一覧の照合未完了","unknown");\n      if(Object.keys(ids).length>0){',"OWNER_PENDING");
 html=one(html,'            if(new Set(allIds).size===allIds.length&&!allIds.includes(account.company))\n              ownerHandoff={company:account.company,ids,partnerIds,date};',
  '            if(new Set(allIds).size===allIds.length&&!allIds.includes(account.company)){\n              ownerHandoff={company:account.company,ids,partnerIds,date,ownerUid:user.uid};\n              if(Object.keys(ids).length===FINANCE_COLLECTIONS.length&&partnerIds.length>0)\n                label("handoff","Owner引継ぎ準備完了（本人の切替後確認は別）","pass");\n              else label("handoff","原票または有効協力店が不足・切替不可","unknown");\n            }',"OWNER_READY");
 html=one(html,'    if(account.role==="partner-verified"&&countVerified&&deniedEvery)',
  '    const completeHandoff=ownerHandoff?.company===account.company&&ownerHandoff.date===date&&\n      ownerHandoff.ownerUid!==user.uid&&ownerHandoff.partnerIds.includes(account.primaryCompany)&&\n      FINANCE_COLLECTIONS.every(name=>ID.test(ownerHandoff.ids[name]||""));\n    if(account.role==="partner-verified"&&countVerified&&deniedEvery&&completeHandoff)\n      label("preflight","別アカウントの所属・件数読取・4原票拒否確認","pass");\n    else label("preflight",account.role==="owner"?"同じタブで協力店本人の診断待ち":"切替不可・本人診断の証跡不足");\n    if(account.role==="partner-verified"&&countVerified&&deniedEvery)',"PREFLIGHT");
 html=one(html,'    $("status").textContent=account.role==="owner"&&!ownerHandoff?',
  '    $("status").textContent=account.role==="owner"&&(!ownerHandoff||Object.keys(ownerHandoff.ids).length!==FINANCE_COLLECTIONS.length||ownerHandoff.partnerIds.length===0)?',"OWNER_GUIDANCE");
 html=one(html,'    $("workspace").value="";\n    for(const name',
  '    $("workspace").value="";\n    label("preflight","ログイン変更・本人診断待ち");\n    label("handoff",ownerHandoff?"同じタブの引継ぎあり・本人確認待ち":"同じタブのOwner引継ぎなし","unknown");\n    for(const name',"AUTH_RESET");
 html=one(html,'    for(const name of [...FINANCE_COLLECTIONS,"counts","overall"])label(name,"未確認");',
  '    label("handoff","診断中断・切替不可","unknown");\n    label("preflight","診断中断・切替不可");\n    for(const name of [...FINANCE_COLLECTIONS,"counts","overall"])label(name,"未確認");',"ERROR_RESET");
 html=one(html,'onAuthStateChanged(auth,user=>{',
  'const expireHandoff=()=>{\n  if(!ownerHandoff||ownerHandoff.date===businessDate())return;\n  ownerHandoff=null;probeEpoch++;clearBinding();\n  for(const name of ["identity",...FINANCE_COLLECTIONS,"counts","overall"])label(name,"未確認");\n  label("handoff","日付変更・Owner引継ぎ期限切れ");\n  label("preflight","切替不可・Owner診断からやり直し");\n};\nsetInterval(expireHandoff,1000);\ndocument.addEventListener("visibilitychange",expireHandoff);\nonAuthStateChanged(auth,user=>{',"HANDOFF_EXPIRY");
 // Keep exact authorization predicates, masked operations and stale-session checks.
 if(!html.includes('ownerHandoff.partnerIds.includes(account.company)')||
    !html.includes('ownerHandoff.date===date')||
    !html.includes('if(account.role==="partner-verified"&&countVerified&&deniedEvery)')||
    !html.includes('mask.fieldPaths')||!html.includes('STALE_AUTH_PROBE')||
    /\b(?:setDoc|updateDoc|deleteDoc|writeBatch)\s*\(/.test(html))
  throw Error("PROTECTED_PROBE_READ_ONLY_CONTRACT");
 return html;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3||process.argv[2]!=="--check")throw Error("PROTECTED_PROBE_NO_DEPLOY");
 const html=buildProtectedDiagnostic();
 console.log("PROTECTED_DIAGNOSTIC_SHA256="+createHash("sha256").update(html).digest("hex"));
 console.log("PRODUCTION_WRITES=0");
}
