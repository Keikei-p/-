// Offline checklist only. No API calls, approvals, command execution or journal writes.
// Input: unchanged JSON from the fixed compatible status command.
// Output is guidance only; it never authorizes a release or replaces an authenticated receipt.
const stages = [
  ["getPartnerPublishedTabs", "tabPolicyRead", true],
  ["getOwnerPartnerTabPublication", "ownerTabRead", true],
  ["setOwnerPartnerTabPublication", "ownerTabAuthorization", true],
  ["getPartnerPublishedOptionalTab", "optionalReportsDailyHistoryGoals", false],
  ["getVerifiedJointCountRanking", "jointRankingProductPersonTeam", false],
  ["listHubPartnerCounts", "ownerCountListParity", false],
  ["getPartnerWorkspace", "sharedCountReadParity", false],
  ["submitPartnerWorkspaceCounts", "regularSaveReadback", false],
  ["correctHubPartnerCounts", "correctionReaggregation", false],
  ["submitPartnerWorkspaceCounts", "individualSaveReadback", true],
  ["correctHubPartnerCounts", "individualCorrectionReaggregation", true]
];
const binding = "a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c";
const commonReceiptChecks = ["existingLogin", "selfRead", "partnerCountRead", "financeBoundary"];

function stageEvidence(stage, kind) {
  const base = {
    stage,
    kind,
    perStageIndependentReviewRequiredWhen: "structured source-to-image provenance is absent",
    ownerResidualRiskAcceptanceRequiredWhen: "unsigned fallback evidence is used",
    supplementalCloudBuildLogsAreSupportingEvidenceOnly: true
  };
  if (kind === "combined") {
    return {
      ...base,
      exactPlannedArchiveBytesRequired: true,
      beforeAndAfterArchivePinsRequired: true,
      structuredSourceAndImageProofPreferred: true,
      unsignedFallbackRisk: "same-build-window independent image upload is not excluded"
    };
  }
  return {
    ...base,
    exactBeforeAndAfterArchiveBytesMustMatch: true,
    sourceObjectIdentityMustBePreserved: true,
    sourceGenerationMustNotRegress: true,
    newFunctionRevisionAnd100PercentTrafficMustBeVerified: true
  };
}

export function describeNextWork(status) {
  const result = (action, details = {}) => ({
    action,
    ...details,
    releaseAuthorized: false,
    writes: 0
  });

  if (!status || status.attemptBindingSha256 !== binding || status.total !== 11 ||
      !Number.isInteger(status.completed) || status.completed < 0 || status.completed > 11 ||
      !["idle", "running"].includes(status.phase) ||
      !/^[1-9]\d*$/.test(status.generation ?? "") ||
      !/^[a-f0-9]{64}$/.test(status.journalSha256 ?? "") || status.writes !== 0) {
    return result("RECHECK_STATUS");
  }

  if (status.phase === "running" || status.pending != null || status.claimId != null || status.operation != null) {
    return result("RECONCILE_EXISTING_CLAIM", {
      completed: status.completed,
      pending: status.pending ?? null
    });
  }
  if (status.rules !== "RULES_VERIFIED") return result("STOP_RULES_NOT_VERIFIED");
  if (status.hosting != null) return result("CHECK_EXISTING_HOSTING_STATE");

  const completed = status.completed;
  const receipt = completed === 0 ? null : {
    stage: completed,
    checks: [
      ...commonReceiptChecks,
      stages[completed - 1][1],
      ...(completed === 9 ? [
        "legacySaveAfterCompatibility",
        "legacyCorrectionAfterCompatibility",
        "compatibleReadersAndRankings"
      ] : [])
    ],
    mustBeObservedAfterCheckpoint: true,
    requiresRealActor: true
  };

  if (completed === 11) {
    return result("PREPARE_FINAL_HOSTING_REVIEW", {
      receipt,
      requiresFinalInventorySha256: true,
      hostingUsesSeparateApprovalAndExistingWorkflow: true
    });
  }

  const nextStage = completed + 1;
  const [name, receiptKey, sourceGenerationRisk] = stages[completed];
  const kind = sourceGenerationRisk ? "flags" : "combined";
  return result("PREPARE_NEXT_STAGE", {
    stage: nextStage,
    name,
    kind,
    receipt,
    requiresAuthenticatedBusinessReceiptAfterCheckpoint: true,
    requiresExistingManualGate: true,
    // The approved uncapped RR006 cost authority is reused. The runner still
    // revalidates its exact hashes, scope and budget immediately before writes.
    requiresFreshCostApproval: false,
    requiresExistingCostApprovalValidation: true,
    costApprovalReissueOnlyIf: "plan, budget authority, risk scope, or pinned cost evidence changes or current validation fails",
    technicalEvidence: stageEvidence(nextStage, kind),
    ...(nextStage === 10 ? {
      writerExposure: {
        firstIndividualWriterExposure: true,
        exposureMarkerPersistedBeforePatch: true,
        legacySourceRollbackForbiddenAfterExposure: true,
        requiredBeforeExposure: [
          "legacySaveAfterCompatibility",
          "legacyCorrectionAfterCompatibility",
          "compatibleReadersAndRankings"
        ]
      }
    } : {}),
    ...(nextStage === 11 ? {
      writerExposure: {
        individualWriterAlreadyExposed: true,
        legacySourceRollbackForbidden: true
      }
    } : {}),
    requiredBusinessReceiptKey: receiptKey,
    sourceGenerationRisk
  });
}
