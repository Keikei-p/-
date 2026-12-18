"use strict";
// Supplemental RR006 UI-only comparison against the deployed source candidate.
// NO DEPLOY. Not a substitute for existing CI, browser QA, review or approval.
const assert=require("node:assert/strict");
const {execFileSync}=require("node:child_process");
const {test}=require("node:test");
const fs=require("node:fs");
const BASE="243bf9cb9f27a8fef9c2c21c928e185e5b4c9b72";
const BASE_INDEX="e1da88b1159338830150d7d2c94331f6c660d5a9";
const git=(...args)=>execFileSync("git",args,{encoding:"utf8",maxBuffer:8*1024*1024});
function checkDelta(baseText,candidateText,changed) {
  const allowed=new Set(["index.html","tests/partner-owner-individual-browser.cjs","tests/rr006-published-ui-delta.test.cjs"]);
  const section=(text,a,b)=>{const start=text.indexOf(a),end=text.indexOf(b,start+a.length);if(start<0||end<=start||text.indexOf(a,start+a.length)>=0)throw Error("Missing or ambiguous protected source anchor: "+a);return text.slice(start,end);};
  const protectedRanges=[
    ["partner submission and verified readback",'pInline("pInlineSave").onclick=()=>partnerInlineRun(async()=>{','// Hub Owner-only partner count correction.'],
    ["source count keys and team classification",'const PARTNER_NURO_CB_TIERS=','function partnerInlineSelectedCb()'],
    ["self financial member details",'const goalProgress =\n    buildTeamGoalProgress(','const revenueGoalProgress =\n        buildTeamRevenueGoalProgress('],
    ["self product catalog query",'async function loadProducts(','function clearProductLongPress()'],
    ["self record form markup",'id="recordManagement"','id="dashboard"\n    class="dashboard-card"'],
    ["self dashboard markup",'id="dashboard"\n    class="dashboard-card"','id="dashboardDetailArea"']
  ];
  if(!Array.isArray(changed)||!changed.includes("index.html")||changed.some(x=>!allowed.has(x))||new Set(changed).size!==changed.length)throw Error("Unexpected UI change scope: "+JSON.stringify(changed));
  return protectedRanges.map(([name,a,b])=>{const original=section(baseText,a,b),next=section(candidateText,a,b);if(original!==next)throw Error("Protected source changed: "+name);return {name,characters:original.length};});
}
test("published UI baseline and protected source are unchanged",()=>{
  assert.equal(git("rev-parse",BASE+":index.html").trim(),BASE_INDEX);
  git("merge-base","--is-ancestor",BASE,"HEAD");
  assert.equal(git("status","--porcelain").trim(),"","Use a clean, isolated candidate checkout");
  const changed=git("diff","--name-only",BASE,"HEAD").trim().split("\n").filter(Boolean);
  const original=git("show",BASE+":index.html");
  const candidate=fs.readFileSync("index.html","utf8");
  assert.equal(candidate,git("show","HEAD:index.html"),"Worktree bytes differ from candidate");
  const checked=checkDelta(original,candidate,changed);
  assert.equal(checked.length,6);
  console.log(JSON.stringify({baseline:BASE,head:git("rev-parse","HEAD").trim(),protectedRanges:checked,changed,releaseApproved:false,deploy:false}));
  for(const file of ["firestore.rules","firebase.json","functions/index.js"])
    assert.throws(()=>checkDelta(original,candidate,[...changed,file]),/Unexpected UI change scope/);
  assert.throws(()=>checkDelta(original,candidate,["tests/partner-owner-individual-browser.cjs"]),/Unexpected UI change scope/);
  for(const anchor of ['pInline("pInlineSave").onclick=()=>partnerInlineRun(async()=>{','const PARTNER_NURO_CB_TIERS=','const goalProgress =\n    buildTeamGoalProgress(','async function loadProducts(','id="recordManagement"','id="dashboard"\n    class="dashboard-card"'])
    assert.throws(()=>checkDelta(original,candidate,candidate===original?[]:changed).length===6&&checkDelta(original,candidate.replace(anchor,anchor+"\n/* intentional mutation */"),changed));
});
