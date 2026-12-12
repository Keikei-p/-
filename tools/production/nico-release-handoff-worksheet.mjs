#!/usr/bin/env node
// Optional read-only worksheet. Not a release runner or additional safety gate.
// Reference: #835, #837, #839 and #841. No network, subprocess, or writes.
import {readFileSync} from "node:fs";
function handoff(bundle,journal) {
  const names=["getPartnerPublishedTabs","getOwnerPartnerTabPublication","setOwnerPartnerTabPublication","getPartnerPublishedOptionalTab","getVerifiedJointCountRanking","listHubPartnerCounts","getPartnerWorkspace","submitPartnerWorkspaceCounts","correctHubPartnerCounts"];
  const checks=["tabPolicyRead","ownerTabRead","ownerTabAuthorization","optionalReportsDailyHistoryGoals","jointRankingProductPersonTeam","ownerCountListParity","sharedCountReadParity","regularSaveReadback","correctionReaggregation"];
  const hash=/^[a-f0-9]{64}$/;
  const stages=bundle?.plan?.stages;
  if(!hash.test(bundle?.planHash??"")||journal?.planHash!==bundle.planHash||!Array.isArray(stages)||stages.length!==names.length||stages.some((s,i)=>typeof s?.name!=="string"||s.name.split("/").at(-1)!==names[i])||!Array.isArray(journal.done)||journal.done.length>names.length||journal.done.some((s,i)=>s?.name!==stages[i].name)) throw Error("PLAN_OR_JOURNAL_INTERFACE_MISMATCH");
  const n=journal.done.length;
  const state=journal.rules?.state??"NOT_STARTED";
  const common=["existingLogin","selfRead","partnerCountRead","financeBoundary"];
  const reference=[
    {phase:"RULES_START",args:["rules-start","<当日診断コメントID>","<正式Owner切替承認ID>"],proof:"既存ランナーで同日診断・費用・復旧・互換性を照合し、手動確認を実施"},
    {phase:"RULES_VERIFY",args:["rules-verify","<切替後正式Owner承認ID>"],proof:"切替後実アカウント証跡、独立UID、4原票保全、必要なMuse不存在判定"},
    ...names.map((name,i)=>({phase:`FUNCTION_${i+1}`,name,args:["function-stage","<Rules検証済みOwner承認ID>",...(i? [`<段階${i}の実測業務証跡コメントID>`]:[])],confirmation:`CONFIRM_NICO_FUNCTION_STAGE ${i+1} ${name} ${bundle.planHash}`,after:[...common,checks[i]],proof:"実際のrevision・inventorySha256・checkpointAt以降の認証済み業務証跡を収集"})),
    {phase:"HOSTING",args:["hosting","<最終Hosting承認ID>"],confirmation:"CONFIRM_NICO_HOSTING_RELEASE",proof:"9段階完了・最終実測業務証跡・現行Rules・費用・固定版照合。dispatchは公開確認ではない"},
    {phase:"POST_RELEASE",proof:"公式URLの実際の公開版・ログイン・入力・訂正・件数/ランキング・金額遮断・復旧可能性を確認"}
  ];
  let next;
  if(journal.pending) next="RECONCILE_PENDING_FIRST";
  else if(["ROLLED_BACK","BASELINE_ACTIVE_REVIEW_REQUIRED","ROLLBACK_PENDING","CREATING","CREATED","PATCH_PENDING"].includes(state)) next="STOP_AND_REVIEW_EXISTING_ATTEMPT";
  else if(state==="NOT_STARTED"&&n===0) next="RULES_START";
  else if(state==="AUTHENTICATED_PROOF_PENDING"&&n===0) next="RULES_VERIFY";
  else if(state==="RULES_VERIFIED") next=n===names.length?"HOSTING":"FUNCTION_"+(n+1);
  else next="STOP_UNKNOWN_OR_INCONSISTENT_STATE";
  return {mode:"OFFLINE_WORKSHEET_ONLY",productionVerified:false,releaseReady:false,networkCalls:0,documentWrites:0,observedJournal:{rules:state,functionsDone:n,pending:Boolean(journal.pending)},nextReference:next,reference,notes:["旧#835/#837/#839インターフェースの参考表。業務継続型後継ランナーの監査・承認・互換性検証に代わらない。","確認文字列は入力の参考のみ。自動送信・承認生成・デプロイ・journal更新を行わない。","ROLLED_BACKの試行から再公開しない。新試行の準備と承認は既存手順に従う。","入力可能な通常稼働と公開準備完了は別の実測証跡で確定する。"]};
}
function selfTest() {
  const names=["getPartnerPublishedTabs","getOwnerPartnerTabPublication","setOwnerPartnerTabPublication","getPartnerPublishedOptionalTab","getVerifiedJointCountRanking","listHubPartnerCounts","getPartnerWorkspace","submitPartnerWorkspaceCounts","correctHubPartnerCounts"];
  const plan={planHash:"a".repeat(64),plan:{stages:names.map(name=>({name:"projects/example/locations/example/functions/"+name}))}};
  const j=(state,n=0,pending=null)=>({planHash:plan.planHash,rules:{state},done:plan.plan.stages.slice(0,n).map(s=>({name:s.name})),pending});
  let count=0;
  function expect(ok){if(!ok)throw Error("SELF_TEST_FAILED_"+(count+1));count++;}
  expect(handoff(plan,j("NOT_STARTED")).nextReference==="RULES_START");
  expect(handoff(plan,j("AUTHENTICATED_PROOF_PENDING")).nextReference==="RULES_VERIFY");
  for(let n=0;n<9;n++)expect(handoff(plan,j("RULES_VERIFIED",n)).nextReference==="FUNCTION_"+(n+1));
  expect(handoff(plan,j("RULES_VERIFIED",9)).nextReference==="HOSTING");
  expect(handoff(plan,j("ROLLED_BACK")).nextReference==="STOP_AND_REVIEW_EXISTING_ATTEMPT");
  expect(handoff(plan,j("RULES_VERIFIED",3,{})).nextReference==="RECONCILE_PENDING_FIRST");
  expect(handoff(plan,j("NEW_UNKNOWN")).nextReference==="STOP_UNKNOWN_OR_INCONSISTENT_STATE");
  expect(handoff(plan,j("NOT_STARTED",1)).nextReference==="STOP_UNKNOWN_OR_INCONSISTENT_STATE");
  const all=handoff(plan,j("RULES_VERIFIED")).reference;
  expect(all.filter(x=>x.phase.startsWith("FUNCTION_")).length===9);
  expect(all.find(x=>x.phase==="FUNCTION_1").args.length===2);
  expect(all.find(x=>x.phase==="FUNCTION_9").args.length===3);
  expect(all.find(x=>x.phase==="FUNCTION_9").after.includes("correctionReaggregation"));
  for(const invalid of [{...j("RULES_VERIFIED"),planHash:"b".repeat(64)},{...j("RULES_VERIFIED",1),done:[{name:"wrong"}]}]){
    let threw=false;try{handoff(plan,invalid)}catch{threw=true}expect(threw);
  }
  expect(handoff(plan,j("RULES_VERIFIED",9)).productionVerified===false);
  return count;
}
try {
  const args=process.argv.slice(2);
  if(args.length===1&&args[0]==="--self-test")console.log("OFFLINE_WORKSHEET_TESTS_PASS="+selfTest());
  else if(args.length===2){
    const read=p=>JSON.parse(readFileSync(p,"utf8").replace(/^\uFEFF/,""));
    console.log(JSON.stringify(handoff(read(args[0]),read(args[1])),null,2));
  }else throw Error("USAGE: node nico-release-handoff-worksheet.mjs <functions-plan.json> <functions-journal.json> OR --self-test");
}catch(e){console.error("WORKSHEET_STOP: "+(e.message.startsWith("USAGE:")?e.message:"READ_OR_INTERFACE_UNVERIFIED"));process.exitCode=1;}
