#!/usr/bin/env node
/**
 * Staged read-only diagnostic repair. Never weakens Firestore Rules.
 * A denied company GET is not a membership proof. Use the Owner's
 * same-tab verified hub as a probe target, and the authenticated
 * count-only callable as a separate observation. A fallback result
 * cannot authorize a cutover: independent hub/UID proof remains required.
 */
import {financeAlertFour} from "../finance-diagnostic-v5/build-finance-alert.mjs";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import path from "node:path";
export function protectedProbe(account,handoff){
 const valid=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(x);
 if(!account||account.liveCompanyVerified!==false||
    !["unknown","partner-candidate"].includes(account.role)||
    !valid(account.company)||!valid(handoff?.company))return account;
 return {...account,primaryCompany:account.company,company:handoff.company,
   role:"protected-probe",protectedProbe:true};
}
const one=(s,a,b,name)=>{
 if(s.split(a).length!==2)throw Error("PROTECTED_PROBE_SOURCE_"+name);
 return s.replace(a,b);
};
export function buildProtectedDiagnostic(source=financeAlertFour()){
 if(source!==financeAlertFour())throw Error("PROTECTED_PROBE_UNREVIEWED_SOURCE");
 let html=source;
 html=one(html,'const readCompany=async(token,uid)=>{',
  protectedProbe.toString()+'\nconst readCompany=async(token,uid)=>{',"HELPER");
 html=one(html,'const account=await readCompany(token,user.uid);',
  'const account=protectedProbe(await readCompany(token,user.uid),ownerHandoff);',"TARGET");
 html=one(html,'if(account.role==="partner-unverified"||workspace){',
  'if(account.role==="partner-unverified"||workspace||account.protectedProbe===true){',"SERVER_PROBE");
 html=one(html,'...(account.role==="partner-unverified"?{}:{workspaceCompanyId:workspace})',
  '...((account.role==="partner-unverified"||account.protectedProbe)&&!workspace?{}:{workspaceCompanyId:workspace})',"EMPTY_WORKSPACE");
 html=one(html,'if(["owner","leader","member"].includes(reply?.data?.role)){',
  'if(reply?.data?.date===date&&["owner","leader","member"].includes(reply?.data?.role)){',"SERVER_DATE");
 // Both count-only callables have server-verified identity checks. A
 // successful response does not prove that an independently supplied
 // Owner handoff is the caller's actual hub. Keep fallback verdict held.
 const roleGrant='account.role="partner-verified";';
 if(html.split(roleGrant).length!==3)throw Error("PROTECTED_PROBE_ROLE_GRANTS");
 html=html.split(roleGrant).join('account.role=account.protectedProbe?"protected-probe":"partner-verified";');
 html=one(html,'if(!countVerified&&account.role==="partner-unverified"&&!workspace){',
  'if(!countVerified&&(account.role==="partner-unverified"||account.protectedProbe===true)&&!workspace){',"QUICK_FALLBACK");
 html=one(html,'(workspace&&account.role!=="partner-verified"))',
  '(workspace&&account.role!=="partner-verified"&&!account.protectedProbe))',"CONTINUE_MASKED");
 html=one(html,'account.role==="partner-verified"?"協力店所属をFunctionsで照合済み（UID監査は別）":',
  'account.protectedProbe?"会社GET拒否・Owner確認済み原票を診断（所属の独立照合は未完）":\n      account.role==="partner-verified"?"協力店所属をFunctionsで照合済み（UID監査は別）":',"IDENTITY");
 html=one(html,'const handoffId=account.role==="partner-verified"&&',
  'const handoffId=(account.role==="partner-verified"||account.protectedProbe===true)&&',"SAME_TAB_IDS");
 html=one(html,'if(countVerified)label("counts","協力店件数の読取成功","pass");',
  'if(countVerified&&account.protectedProbe)label("counts","件数API読取成功・対象所属は独立照合待ち","unknown");\n    else if(countVerified)label("counts","協力店件数の読取成功","pass");',"COUNT_VERDICT");
 // Existing strict overall gate still requires partner-verified.
 if(!html.includes('if(account.role==="partner-verified"&&countVerified&&deniedEvery)')||
    !html.includes('account.role!=="owner"&&anyMoneyReadable')||
    !html.includes('STALE_AUTH_PROBE')||
    !html.includes('mask.fieldPaths')||
    /localStorage|sessionStorage|console\\.log\\(|\\b(?:setDoc|updateDoc|deleteDoc|writeBatch)\\s*\\(/.test(html))
  throw Error("PROTECTED_PROBE_READ_ONLY_CONTRACT");
 return html;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv.length!==3||process.argv[2]!=="--check")
  throw Error("PROTECTED_PROBE_NO_DEPLOY");
 const html=buildProtectedDiagnostic();
 console.log("PROTECTED_DIAGNOSTIC_SHA256="+createHash("sha256").update(html).digest("hex"));
 console.log("PRODUCTION_WRITES=0");
}
