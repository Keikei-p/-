import test from 'node:test';
import assert from 'node:assert/strict';
import {describeNextWork} from '../tools/production/rr006-next-work-readonly.mjs';

const binding = 'a63265772103f10ef6293bd0d156cf13bd427daee0ea7cf7d618ee152f47449c';
const valid = (overrides = {}) => ({
  attemptBindingSha256: binding,
  total: 11,
  completed: 2,
  phase: 'idle',
  generation: '1797301548910091',
  journalSha256: 'a'.repeat(64),
  writes: 0,
  rules: 'RULES_VERIFIED',
  hosting: null,
  pending: null,
  claimId: null,
  operation: null,
  ...overrides
});

test('Stage 4 is presented as a combined archive update with Stage 3 business receipt', () => {
  const result = describeNextWork(valid({completed: 3}));
  assert.equal(result.action, 'PREPARE_NEXT_STAGE');
  assert.equal(result.stage, 4);
  assert.equal(result.name, 'getPartnerPublishedOptionalTab');
  assert.equal(result.kind, 'combined');
  assert.deepEqual(result.receipt.checks, [
    'existingLogin', 'selfRead', 'partnerCountRead', 'financeBoundary', 'ownerTabAuthorization'
  ]);
  assert.equal(result.technicalEvidence.exactPlannedArchiveBytesRequired, true);
  assert.equal(result.technicalEvidence.structuredSourceAndImageProofPreferred, true);
  assert.equal(result.releaseAuthorized, false);
  assert.equal(result.writes, 0);
});

test('Stages 4 through 9 map to the expected combined Functions operations', () => {
  const expected = [
    [4, 'getPartnerPublishedOptionalTab', 'optionalReportsDailyHistoryGoals'],
    [5, 'getVerifiedJointCountRanking', 'jointRankingProductPersonTeam'],
    [6, 'listHubPartnerCounts', 'ownerCountListParity'],
    [7, 'getPartnerWorkspace', 'sharedCountReadParity'],
    [8, 'submitPartnerWorkspaceCounts', 'regularSaveReadback'],
    [9, 'correctHubPartnerCounts', 'correctionReaggregation']
  ];
  for (const [stage, name, receiptKey] of expected) {
    const result = describeNextWork(valid({completed: stage - 1}));
    assert.equal(result.stage, stage);
    assert.equal(result.name, name);
    assert.equal(result.kind, 'combined');
    assert.equal(result.requiredBusinessReceiptKey, receiptKey);
    assert.equal(result.requiresAuthenticatedBusinessReceiptAfterCheckpoint, true);
  }
});

test('Stage 10 exposes the individual writer only after the three legacy compatibility proofs', () => {
  const result = describeNextWork(valid({completed: 9}));
  assert.equal(result.stage, 10);
  assert.equal(result.name, 'submitPartnerWorkspaceCounts');
  assert.equal(result.kind, 'flags');
  assert.equal(result.requiresFreshCostApproval, false);
  assert.equal(result.requiresExistingCostApprovalValidation, true);
  assert.deepEqual(result.writerExposure.requiredBeforeExposure, [
    'legacySaveAfterCompatibility', 'legacyCorrectionAfterCompatibility', 'compatibleReadersAndRankings'
  ]);
  for (const key of result.writerExposure.requiredBeforeExposure) {
    assert.ok(result.receipt.checks.includes(key));
  }
  assert.equal(result.writerExposure.exposureMarkerPersistedBeforePatch, true);
  assert.equal(result.writerExposure.legacySourceRollbackForbiddenAfterExposure, true);
  assert.equal(result.technicalEvidence.exactBeforeAndAfterArchiveBytesMustMatch, true);
});

test('Stage 11 is a flag-only individual correction step after writer exposure', () => {
  const result = describeNextWork(valid({completed: 10}));
  assert.equal(result.stage, 11);
  assert.equal(result.name, 'correctHubPartnerCounts');
  assert.equal(result.kind, 'flags');
  assert.equal(result.requiredBusinessReceiptKey, 'individualCorrectionReaggregation');
  assert.equal(result.writerExposure.individualWriterAlreadyExposed, true);
  assert.equal(result.writerExposure.legacySourceRollbackForbidden, true);
  assert.equal(result.technicalEvidence.exactBeforeAndAfterArchiveBytesMustMatch, true);
  assert.equal(result.technicalEvidence.sourceObjectIdentityMustBePreserved, true);
  assert.equal(result.technicalEvidence.sourceGenerationMustNotRegress, true);
});

test('Final hosting is prepared only after all eleven Functions checkpoints and final receipt', () => {
  const result = describeNextWork(valid({completed: 11}));
  assert.equal(result.action, 'PREPARE_FINAL_HOSTING_REVIEW');
  assert.equal(result.receipt.stage, 11);
  assert.equal(result.requiresFinalInventorySha256, true);
  assert.equal(result.hostingUsesSeparateApprovalAndExistingWorkflow, true);
  assert.equal(result.releaseAuthorized, false);
  assert.equal(result.writes, 0);
});

test('A current approved cost plan is validated, not needlessly reissued at every stage', () => {
  const result = describeNextWork(valid({completed: 4}));
  assert.equal(result.requiresFreshCostApproval, false);
  assert.equal(result.requiresExistingCostApprovalValidation, true);
  assert.match(result.costApprovalReissueOnlyIf, /changes or current validation fails/);
});

test('Running claims are reconciled rather than retried', () => {
  const result = describeNextWork(valid({phase: 'running', claimId: 'claim-1', operation: 'functions-apply'}));
  assert.equal(result.action, 'RECONCILE_EXISTING_CLAIM');
  assert.equal(result.releaseAuthorized, false);
});

test('Rules and Hosting blockers remain separate and unchanged', () => {
  assert.equal(describeNextWork(valid({rules: 'NOT_VERIFIED'})).action, 'STOP_RULES_NOT_VERIFIED');
  assert.equal(describeNextWork(valid({hosting: {pending: true}})).action, 'CHECK_EXISTING_HOSTING_STATE');
});

test('Malformed, stale, or non-read-only status is rejected', () => {
  assert.equal(describeNextWork(null).action, 'RECHECK_STATUS');
  assert.equal(describeNextWork(valid({attemptBindingSha256: 'b'.repeat(64)})).action, 'RECHECK_STATUS');
  assert.equal(describeNextWork(valid({completed: 12})).action, 'RECHECK_STATUS');
  assert.equal(describeNextWork(valid({writes: 1})).action, 'RECHECK_STATUS');
});
