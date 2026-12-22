'use strict';

/**
 * Public surface for the P3 native and Herdr routing adapter.
 *
 * Consumers should require this entry point rather than the individual modules,
 * so the installed location has one stable contract.
 */

const decision = require('./decision');
const herdr = require('./herdr');
const verdict = require('./verdict');
const workflow = require('./workflow-bridge');

module.exports = {
  // Decision layer
  COMMAND_CLASSES: decision.COMMAND_CLASSES,
  EXTERNAL_ROLES: decision.EXTERNAL_ROLES,
  EXTERNAL_ROLE_BY_CLASS: decision.EXTERNAL_ROLE_BY_CLASS,
  MANDATORY_ROLE: decision.MANDATORY_ROLE,
  MANDATORY_SCOPE: decision.MANDATORY_SCOPE,
  SPECIALIST_ROLES: decision.SPECIALIST_ROLES,
  SPECIALIST_ROLE_BY_COMMAND: decision.SPECIALIST_ROLE_BY_COMMAND,
  PEER_KIND: decision.PEER_KIND,
  ROLE_LABEL: decision.ROLE_LABEL,
  ROUTING_ERROR_CODES: decision.ROUTING_ERROR_CODES,
  ROUTING_SCOPE: decision.ROUTING_SCOPE,
  RoutingError: decision.RoutingError,
  ASSIGNMENT_ID_RE: decision.ASSIGNMENT_ID_RE,
  assertAssignmentId: decision.assertAssignmentId,
  buildAssignmentPrompt: decision.buildAssignmentPrompt,
  normalizeCommand: decision.normalizeCommand,
  resolveRoutingDecision: decision.resolveRoutingDecision,
  selectPeer: decision.selectPeer,
  validateAssignmentRecord: decision.validateAssignmentRecord,

  // Bounded transport
  DEFAULT_TIMEOUT_MS: herdr.DEFAULT_TIMEOUT_MS,
  READ_LINES: herdr.READ_LINES,
  createHerdrTransport: herdr.createHerdrTransport,
  dispatchExternalAssignment: herdr.dispatchExternalAssignment,
  peerModelOf: herdr.peerModelOf,
  peerSessionOf: herdr.peerSessionOf,

  // T5B managed AGY transport (ECC remains the execution authority)
  managedAgy: require('./managed-agy'),
  agyModels: require('./agy-models'),
  codebuddy: require('./codebuddy'),
  delegateRole: require('./delegate-role'),
  externalAdmission: require('./external-admission'),
  ownerWatchdog: require('./owner-watchdog'),

  // Structured result verification
  VERDICTS: verdict.VERDICTS,
  verifyAssignmentResult: verdict.verifyAssignmentResult,

  // P4a/P4b workflow bridge
  DEFAULT_RUN_TTL_SECONDS: workflow.DEFAULT_TTL_SECONDS,
  REVIEW_SCOPE_VERSION: workflow.REVIEW_SCOPE_VERSION,
  buildReviewScope: workflow.buildReviewScope,
  buildRuntimeCatalog: workflow.buildRuntimeCatalog,
  dispatchConfirmedAssignment: workflow.dispatchConfirmedAssignment,
  planMandatoryReview: workflow.planMandatoryReview,
  planSupplementalReview: workflow.planSupplementalReview,
  prepareRun: workflow.prepareRun,
  recordAdvisoryEvidence: workflow.recordAdvisoryEvidence,
  recordEvidence: workflow.recordEvidence,
  recordMandatoryEvidence: workflow.recordMandatoryEvidence,
  resolveArtifact: workflow.resolveArtifact,
  resolveReviewScope: workflow.resolveReviewScope,
  verifyReviewScopeSnapshot: workflow.verifyReviewScopeSnapshot,
};
