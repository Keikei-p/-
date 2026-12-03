import test from "node:test";
import assert from "node:assert/strict";
import {protectedProbe,buildProtectedDiagnostic} from "../staging/finance-diagnostic-v6/build-protected-probe.mjs";

test("denied company read uses only the same-tab Owner target, never grants a partner role",()=>{
 const a={company:"partner123",role:"unknown",liveCompanyVerified:false};
 const p=protectedProbe(a,{company:"hub123",ids:{products:"p1"}});
 assert.equal(p.company,"hub123");
 assert.equal(p.primaryCompany,"partner123");
 assert.equal(p.role,"protected-probe");
 assert.equal(a.company,"partner123");
});
test("unverified or absent identity and missing target cannot be promoted",()=>{
 assert.equal(protectedProbe(null,{company:"hub"}),null);
 const a={company:"partner",role:"unknown",liveCompanyVerified:false};
 assert.equal(protectedProbe(a,null),a);
 assert.equal(protectedProbe(a,{company:"../bad"}),a);
 for(const role of ["owner","not-owner","partner-verified","partner-unverified"]){
  const p={company:"hub",role,liveCompanyVerified:true};
  assert.equal(protectedProbe(p,{company:"other"}),p);
 }
});
test("real generated page retains strict approval gate, masks, epoch guard and no writes",()=>{
 const html=buildProtectedDiagnostic();
 assert.match(html,/protectedProbe\(await readCompany/);
 assert.match(html,/account\.protectedProbe\?"protected-probe":"partner-verified"/);
 assert.match(html,/if\(account\.role==="partner-verified"&&countVerified&&deniedEvery\)/);
 assert.match(html,/account\.role!=="owner"&&anyMoneyReadable/);
 assert.match(html,/STALE_AUTH_PROBE/);
 assert.match(html,/mask\.fieldPaths/);
 assert.match(html,/件数API読取成功・対象所属は独立照合待ち/);
 assert.doesNotMatch(html,/\b(?:setDoc|updateDoc|deleteDoc|writeBatch)\s*\(/);
 assert.throws(()=>buildProtectedDiagnostic("unexpected"),/UNREVIEWED_SOURCE/);
});
