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
  '<h2>検証結果</h2>\n<div class="output"><span>切替用の所属・原票引継ぎ</span><span id="handoff">未確認</span></div>',"STATUS_ROW");
 html=one(html,'    if(account.role==="owner")ownerHandoff=null;',
  '    if(account.role==="owner"){ownerHandoff=null;label("handoff","Owner引継ぎ確認中");}',"RESET_OWNER");
 html=one(html,'    let countVerified=false;',
  '    let countVerified=false;\n    let handoffReason="";\n    if(account.role==="unknown"){\n      if(workspace)handoffReason="兼務用の所属確認が必要";\n      else if(!ownerHandoff)handoffReason="同じタブのOwner引継ぎなし";\n      else if(ownerHandoff.date!==date)handoffReason="日付変更・Owner引継ぎ期限切れ";\n      else if(!ownerHandoff.partnerIds?.includes(account.company))handoffReason="Owner確認済みの有効協力店に該当しない";\n      else handoffReason="協力店件数APIで所属未確認";\n    }',"REASON");
 html=one(html,'          countVerified=true;\n          previousCompany=account.company;',
  '          countVerified=true;\n          label("handoff","本人所属・同一タブ引継ぎ確認済み","pass");\n          previousCompany=account.company;',"PARTNER_READY");
 html=one(html,'      $("status").textContent="同じタブでのOwner診断による所属引継ぎ、または現在の協力店件数権限を確認できません。";',
  '      label("handoff",handoffReason||"所属確認保留","unknown");\n      $("status").textContent="切替停止："+(handoffReason||"所属未確認")+"。金額拒否・件数保存の合格ではありません。";',"BLOCKED");
 html=one(html,'      ownerHandoff=null;\n      if(Object.keys(ids).length>0){',
  '      ownerHandoff=null;\n      label("handoff","Owner原票・有効協力店一覧の照合未完了","unknown");\n      if(Object.keys(ids).length>0){',"OWNER_PENDING");
 html=one(html,'            if(new Set(allIds).size===allIds.length&&!allIds.includes(account.company))\n              ownerHandoff={company:account.company,ids,partnerIds,date};',
  '            if(new Set(allIds).size===allIds.length&&!allIds.includes(account.company)){\n              ownerHandoff={company:account.company,ids,partnerIds,date};\n              if(Object.keys(ids).length===FINANCE_COLLECTIONS.length&&partnerIds.length>0)\n                label("handoff","Owner引継ぎ準備完了（本人の切替後確認は別）","pass");\n              else label("handoff","原票または有効協力店が不足・切替不可","unknown");\n            }',"OWNER_READY");
 html=one(html,'    $("status").textContent=account.role==="owner"&&!ownerHandoff?',
  '    $("status").textContent=account.role==="owner"&&(!ownerHandoff||Object.keys(ownerHandoff.ids).length!==FINANCE_COLLECTIONS.length||ownerHandoff.partnerIds.length===0)?',"OWNER_GUIDANCE");
 html=one(html,'    $("workspace").value="";\n    for(const name',
  '    $("workspace").value="";\n    label("handoff",ownerHandoff?"同じタブの引継ぎあり・本人確認待ち":"同じタブのOwner引継ぎなし","unknown");\n    for(const name',"AUTH_RESET");
 html=one(html,'    for(const name of [...FINANCE_COLLECTIONS,"counts","overall"])label(name,"未確認");',
  '    label("handoff","診断中断・切替不可","unknown");\n    for(const name of [...FINANCE_COLLECTIONS,"counts","overall"])label(name,"未確認");',"ERROR_RESET");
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
