// Offline checklist only. No API calls, approvals, command execution or journal writes.
// Input: unchanged JSON from the fixed compatible status command.
// Never use output as a deployment authorization or authenticated business receipt.
const stages = [
  [
    "getPartnerPublishedTabs",
    "tabPolicyRead",
    true
  ],
  [
    "getOwnerPartnerTabPublication",
    "ownerTabRead",
    true
  ],
  [
    "setOwnerPartnerTabPublication",
    "ownerTabAuthorization",
    true
  ],
  [
    "getPartnerPublishedOptionalTab",
    "optionalReportsDailyHistoryGoals",
    false
  ],
  [
    "getVerifiedJointCountRanking",
    "jointRankingProductPersonTeam",
    false
  ],
  [
    "listHubPartnerCounts",
    "ownerCountListParity",
    false
  ],
  [
    "getPartnerWorkspace",
    "sharedCountReadParity",
    false
  ],
  [
    "submitPartnerWorkspaceCounts",
    "regularSaveReadback",
    false
  ],
  [
    "correctHubPartnerCounts",
    "correctionReaggregation",
    false
  ],
  [
    "submitPartnerWorkspaceCounts",
    "individualSaveReadback",
    true
  ],
  [
    "correctHubPartnerCounts",
    "individualCorrectionReaggregation",
    true
  ]
];
const binding = "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c";
export function describeNextWork(status) {
  const result=(action,details={})=>({action,...details,releaseAuthorized:false,writes:0});
  if(!status||status.attemptBindingSha256!==binding||status.total!==11||!Number.isInteger(status.completed)||status.completed<0||status.completed>11||!["idle","running"].includes(status.phase)||!(/^[1-9]\d*$/.test(status.generation??""))||!(/^[a-f0-9]{64}$/.test(status.journalSha256??""))||status.writes!==0)return result("RECHECK_STATUS");
  if(status.phase==="running"||status.pending!=null||status.claimId!=null||status.operation!=null)return result("RECONCILE_EXISTING_CLAIM",{completed:status.completed,pending:status.pending??null});
  if(status.rules!=="RULES_VERIFIED")return result("STOP_RULES_NOT_VERIFIED");
  if(status.hosting!=null)return result("CHECK_EXISTING_HOSTING_STATE");
  const completed=status.completed;
  const common=["existingLogin","selfRead","partnerCountRead","financeBoundary"];
  const receipt=completed===0?null:{stage:completed,checks:[...common,stages[completed-1][1],...(completed===9?["legacySaveAfterCompatibility","legacyCorrectionAfterCompatibility","compatibleReadersAndRankings"]:[])],mustBeObservedAfterCheckpoint:true,requiresRealActor:true};
  if(completed===11)return result("PREPARE_FINAL_HOSTING_REVIEW",{receipt,requiresFinalInventorySha256:true});
  return result("PREPARE_NEXT_STAGE",{stage:completed+1,name:stages[completed][0],kind:stages[completed][2]?"flags":"combined",receipt,sourceGenerationRisk:stages[completed][2],requiresExistingManualGate:true,requiresFreshCostApproval:true});
}
