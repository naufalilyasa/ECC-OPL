'use strict';

/**
 * P3 routing decision layer.
 *
 * This module is pure: it reads the unified configuration through the closed P1
 * resolver and returns a typed routing decision. It performs no I/O of its own,
 * never contacts Herdr, and never returns a dispatch authorization boolean.
 *
 * A routing decision is not owner authorization. The decision says what the
 * configuration asks for and what the governing command class permits; the
 * transport entry point in `./herdr` requires a separate owner authorization
 * record before it writes anything to a peer.
 */

const { resolveAgentConfig } = require('../lib/agent-config/resolver');
const { selectionFromResolved, applicationMode, applicationStatus } = require('../lib/agent-config/selection');
const { RUNTIMES, isKnownRuntime } = require('./runtime-vocabulary');
// `mandatory-review` is an internal capability and authority role, never a
// user-configured role. It is listed with the external roles so the runtime
// catalogue can advertise the capability.
const EXTERNAL_ROLES = Object.freeze(['advisory-review', 'evidence-only', 'mandatory-review']);
const MANDATORY_ROLE = 'mandatory-review';
const SPECIALIST_ROLE_BY_COMMAND = Object.freeze({
  plan: 'plan-reviewer',
  'code-review-quick': 'code-reviewer',
});
const SPECIALIST_ROLES = Object.freeze(Object.values(SPECIALIST_ROLE_BY_COMMAND));
const MANDATORY_ROLE_BY_COMMAND = Object.freeze({
  plan: MANDATORY_ROLE,
  'code-review-quick': MANDATORY_ROLE,
});
const ROUTING_SCOPE = 'supplemental-advisory-review';
const MANDATORY_SCOPE = 'mandatory-specialist-review';

/**
 * The six managed command/role delegations the doctor and the routing CLI must
 * agree on. This is the one definition: the doctor diagnostics and the routing
 * decision layer both read it instead of keeping parallel lists.
 */
const MANAGED_DELEGATIONS = Object.freeze([
  Object.freeze({ command: 'plan', role: 'planner', capability: null }),
  Object.freeze({ command: 'plan', role: 'plan-reviewer', capability: MANDATORY_ROLE }),
  Object.freeze({ command: 'code-review-quick', role: 'code-reviewer', capability: MANDATORY_ROLE }),
  Object.freeze({ command: 'tdd', role: 'tdd-guide', capability: null }),
  Object.freeze({ command: 'e2e', role: 'e2e-runner', capability: null }),
  Object.freeze({ command: 'update-docs', role: 'doc-updater', capability: null }),
]);

// AR2-F02: the canonical role vocabulary. Every managed delegation plus the
// external roles - a caller that resolves one managed role does not have to
// know the others by name, and the CLI and the doctor agree by construction.
const KNOWN_ROLES = Object.freeze([...EXTERNAL_ROLES, ...MANAGED_DELEGATIONS.map(entry => entry.role)]);

// Herdr reports the Antigravity CLI agent as `agy`, not as the install target id.
const PEER_KIND = Object.freeze({
  opencode: 'opencode',
  'antigravity-cli': 'agy',
});

// R4 command classes. Class A may receive an optional supplemental external
// review, class B may supply evidence only, class C is never decided externally,
// and class D keeps its existing owner-approval requirement.
const COMMAND_CLASSES = Object.freeze({
  plan: 'A',
  'code-review-quick': 'A',
  verify: 'A',
  'update-docs': 'A',
  'deep-research': 'A',
  e2e: 'B',
  'performance-audit': 'B',
  'design-build': 'B',
  'plan-prd': 'B',
  tdd: 'C',
  'refactor-clean': 'C',
  'security-audit': 'C',
  typography: 'D',
});

const EXTERNAL_ROLE_BY_CLASS = Object.freeze({
  A: 'advisory-review',
  B: 'evidence-only',
  C: null,
  D: null,
});

// The template's ROLE field only admits three labels; the two external roles map
// onto two of them.
const ROLE_LABEL = Object.freeze({
  'advisory-review': 'advisory reviewer',
  'evidence-only': 'verifier',
  'mandatory-review': 'mandatory reviewer',
});

const ROUTING_ERROR_CODES = Object.freeze([
  'ROUTING_RUNTIME_UNKNOWN',
  'ROUTING_RUNTIME_MISMATCH',
  'ROUTING_ROLE_NOT_ELIGIBLE',
  'ROUTING_MODEL_UNKNOWN',
  'ROUTING_VARIANT_UNKNOWN',
  'ROUTING_MODEL_CATALOGUE_MISSING',
  'ROUTING_VARIANT_CATALOGUE_MISSING',
  'ROUTING_MODEL_UNVERIFIABLE',
  'ROUTING_VARIANT_UNVERIFIABLE',
  'ROUTING_MODEL_MISMATCH',
  'ROUTING_VARIANT_MISMATCH',
  'ROUTING_COMMAND_REQUIRED',
  'ROUTING_COMMAND_UNKNOWN',
  'ROUTING_COMMAND_NOT_PERMITTED',
  'ROUTING_EXTERNAL_ROLE_MISMATCH',
  'ROUTING_OWNER_AUTHORIZATION_REQUIRED',
  'ROUTING_AUTHORIZATION_MISMATCH',
  'ROUTING_MODE_NOT_EXTERNAL',
  'ROUTING_ASSIGNMENT_INVALID',
  'ROUTING_HERDR_ENV_MISSING',
  'ROUTING_HERDR_PANE_MISSING',
  'ROUTING_PROVISIONING_REQUIRED',
  'ROUTING_PROVISIONING_UNCERTAIN',
  'ROUTING_CLEANUP_REFUSED',
  'HERDR_CLI_UNAVAILABLE',
  'HERDR_CLI_ERROR',
  'HERDR_PEER_NOT_FOUND',
  'HERDR_PEER_AMBIGUOUS',
  'HERDR_PEER_IDENTITY_MISMATCH',
  'HERDR_PEER_NOT_READY',
  'HERDR_PEER_SESSION_CHANGED',
  'HERDR_PEER_SESSION_UNVERIFIABLE',
  'HERDR_BLOCKED',
  'HERDR_TIMEOUT',
  'HERDR_PROMPT_STALLED',
  'OPENCODE_SESSION_ID_MISSING',
  'OPENCODE_SESSION_REPOSITORY_MISSING',
  'OPENCODE_SESSION_EXPORT_UNAVAILABLE',
  'OPENCODE_SESSION_EXPORT_FAILED',
  'OPENCODE_SESSION_EXPORT_INVALID',
  'OPENCODE_SESSION_IDENTITY_MISMATCH',
  'OPENCODE_SESSION_DIRECTORY_MISMATCH',
  'OPENCODE_SESSION_BOUNDARY_MISSING',
  'RESULT_UNSTRUCTURED',
  'RESULT_MISSING_FIELD',
  'RESULT_DUPLICATE_FIELD',
  'RESULT_CONFLICT',
  'RESULT_INVALID_VERDICT',
  'RESULT_INVALID_DIGEST',
  'RESULT_DIGEST_MISMATCH',
  'RESULT_INVALID_BLOCKERS',
  'RESULT_INCONSISTENT_BLOCKERS',
  'RESULT_ASSIGNMENT_MISMATCH',
  'RESULT_INCOMPLETE',
  'RESULT_EMPTY_FINDINGS',
  'RESULT_ARTIFACT_CHANGED',
  'ROUTING_CONFIRMATION_REQUIRED',
  'ROUTING_CONFIRMATION_CONSUMED',
  'ROUTING_CONFIRMATION_MISMATCH',
  'ROUTING_ARTIFACT_UNAVAILABLE',
  'ROUTING_ARTIFACT_OUT_OF_SCOPE',
  'ROUTING_ARTIFACT_MISMATCH',
  'ROUTING_RESULT_UNRECORDED',
  'ROUTING_MANDATORY_OPT_IN_REQUIRED',
  'ROUTING_MANDATORY_ROLE_INTERNAL',
  'ROUTING_STANDALONE_EVIDENCE_UNSUPPORTED',
  'ROUTING_REVIEW_SCOPE_INVALID',
  'ROUTING_EVIDENCE_UNAVAILABLE',
  'RESULT_AUTHORITY_MISMATCH',
]);

class RoutingError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'RoutingError';
    this.code = code;
    this.details = details;
  }
}

function normalizeCommand(command) {
  if (typeof command !== 'string') return null;
  const trimmed = command.trim().replace(/^\/+/, '');
  return trimmed === '' ? null : trimmed;
}

function catalogueFor(runtimeCatalog, runtime) {
  if (!runtimeCatalog || typeof runtimeCatalog !== 'object') return null;
  const entry = runtimeCatalog[runtime];
  return entry && typeof entry === 'object' ? entry : null;
}

function validatePreference(kind, value, catalogue) {
  if (value === null || value === undefined) return 'inherited';
  const key = kind === 'model' ? 'models' : 'variants';
  const list = catalogue && Array.isArray(catalogue[key]) ? catalogue[key] : null;
  if (!list) {
    throw new RoutingError(
      kind === 'model' ? 'ROUTING_MODEL_CATALOGUE_MISSING' : 'ROUTING_VARIANT_CATALOGUE_MISSING',
      `An explicit ${kind} preference requires a "${key}" catalogue for the selected runtime.`,
      { kind },
    );
  }
  if (!list.includes(value)) {
    throw new RoutingError(
      kind === 'model' ? 'ROUTING_MODEL_UNKNOWN' : 'ROUTING_VARIANT_UNKNOWN',
      `Unknown ${kind} "${value}" for the selected runtime.`,
      { kind, value },
    );
  }
  return 'known';
}

/**
 * Resolve one routing decision from the unified configuration.
 *
 * @param {object} options
 * @param {string} options.role
 * @param {string} options.currentRuntime
 * @param {string[]} [options.knownRoles]
 * @param {object} [options.runtimeCatalog] - { [runtime]: { models?, variants?, roles? } }
 * @param {string|null} [options.command] - governing command id, e.g. "code-review-quick"
 * @param {string} [options.homeDir]
 * @param {string} [options.projectRoot]
 * @returns {object} typed decision, never an authorization boolean
 */
function resolveRoutingDecision({
  role,
  currentRuntime,
  knownRoles = [],
  runtimeCatalog = {},
  command = null,
  capability = null,
  homeDir,
  projectRoot,
  env,
} = {}) {
  // `mandatory-review` is an internal capability, never a configurable role.
  // Refuse it before P1 so a direct request gets the specific diagnostic rather
  // than ROLE_UNKNOWN.
  if (role === MANDATORY_ROLE) {
    throw new RoutingError(
      'ROUTING_MANDATORY_ROLE_INTERNAL',
      'The "mandatory-review" identifier is an internal capability and authority role; configure the governing specialist role ("plan-reviewer" or "code-reviewer") instead.',
      { role },
    );
  }
  // P1 is the only preference resolver. AgentConfigError propagates unchanged so
  // callers see one established error family for configuration problems.
  const resolved = resolveAgentConfig({ role, currentRuntime, knownRoles, homeDir, projectRoot, env });

  if (!RUNTIMES.includes(resolved.runtime)) {
    throw new RoutingError('ROUTING_RUNTIME_UNKNOWN', `Unsupported resolved runtime "${resolved.runtime}".`);
  }

  const runtime = resolved.runtime;
  const catalogue = catalogueFor(runtimeCatalog, runtime);
  const commandId = normalizeCommand(command);
  const commandClass = commandId ? COMMAND_CLASSES[commandId] || null : null;
  const selection = selectionFromResolved({ resolved, runtimeCatalog });
  const base = {
    ok: true,
    role: resolved.role,
    runtime,
    peerKind: PEER_KIND[runtime],
    requested: { model: resolved.model, variant: resolved.variant },
    selection,
    modelApplication: {
      mode: applicationMode(runtime),
      status: applicationStatus({ runtime, selection, proof: null }),
    },
    command: commandId,
    commandClass,
    externalRole: commandClass ? EXTERNAL_ROLE_BY_CLASS[commandClass] : null,
    mandatory: false,
    capability: null,
    specialistRole: null,
    resolver: {
      runtime: resolved.runtime,
      model: resolved.model,
      variant: resolved.variant,
      delegation: resolved.delegation,
      requiresOwnerOptIn: resolved.requiresOwnerOptIn,
      authorizedToDispatch: resolved.authorizedToDispatch,
    },
    sources: resolved.sources,
    warnings: resolved.warnings,
  };

  const modelStatus = validatePreference('model', resolved.model, catalogue);
  const variantStatus = validatePreference('variant', resolved.variant, catalogue);
  const status = { model: modelStatus, variant: variantStatus };

  if (resolved.delegation === 'none') {
    return {
      ...base,
      mode: 'none',
      transport: 'none',
      status,
      authorizationRequired: false,
      authorizationKind: null,
      requiresPeerModelVerification: false,
    };
  }

  if (resolved.delegation === 'native') {
    if (runtime !== currentRuntime) {
      throw new RoutingError(
        'ROUTING_RUNTIME_MISMATCH',
        `Native delegation requires the target runtime to equal the current runtime `
          + `("${currentRuntime}"), but the configuration resolved to "${runtime}".`,
        { currentRuntime, runtime },
      );
    }
    return {
      ...base,
      mode: 'native',
      transport: 'caller',
      status,
      authorizationRequired: false,
      authorizationKind: null,
      requiresPeerModelVerification: false,
    };
  }

  // delegation === 'herdr': an external, one-hop assignment. The advisory path
  // and the mandatory capability path are deliberately separate; a specialist
  // role is never an advisory role and `mandatory-review` is never a configured
  // role.
  const mandatoryRequested = capability === MANDATORY_ROLE;
  if (resolved.role === MANDATORY_ROLE) {
    throw new RoutingError(
      'ROUTING_MANDATORY_ROLE_INTERNAL',
      'The "mandatory-review" identifier is an internal capability and authority role; configure the governing specialist role ("plan-reviewer" or "code-reviewer") instead.',
      { role: resolved.role },
    );
  }
  if (!commandId) {
    throw new RoutingError(
      'ROUTING_COMMAND_REQUIRED',
      'An external assignment requires the governing command so its R4 class can be evaluated.',
    );
  }
  if (!commandClass) {
    throw new RoutingError('ROUTING_COMMAND_UNKNOWN', `Unknown governing command "${commandId}".`, { command: commandId });
  }

  if (mandatoryRequested) {
    const specialistRole = SPECIALIST_ROLE_BY_COMMAND[commandId];
    const mappedCapability = MANDATORY_ROLE_BY_COMMAND[commandId];
    if (!specialistRole || mappedCapability !== MANDATORY_ROLE) {
      throw new RoutingError(
        'ROUTING_COMMAND_NOT_PERMITTED',
        `Command "${commandId}" has no authorized mandatory specialist-role mapping.`,
        { command: commandId },
      );
    }
    if (commandClass !== 'A') {
      throw new RoutingError(
        'ROUTING_COMMAND_NOT_PERMITTED',
        `Command "${commandId}" is class ${commandClass}; an external mandatory specialist is only permitted for class A.`,
        { command: commandId, commandClass },
      );
    }
    if (resolved.role !== specialistRole) {
      throw new RoutingError(
        'ROUTING_EXTERNAL_ROLE_MISMATCH',
        `Command "${commandId}" requires the configured "${specialistRole}" role for a mandatory external review, not "${resolved.role}".`,
        { command: commandId, expectedRole: specialistRole, role: resolved.role },
      );
    }
    const peerRoles = catalogue && Array.isArray(catalogue.roles) ? catalogue.roles : [];
    if (!peerRoles.includes(MANDATORY_ROLE)) {
      throw new RoutingError(
        'ROUTING_ROLE_NOT_ELIGIBLE',
        `The "${runtime}" backend does not advertise the "${MANDATORY_ROLE}" capability.`,
        { role: MANDATORY_ROLE, runtime, reason: 'peer-role-catalogue' },
      );
    }
    return {
      ...base,
      mode: 'external',
      transport: 'herdr',
      status,
      authorizationRequired: true,
      authorizationKind: 'owner-mandatory-review',
      mandatory: true,
      capability: MANDATORY_ROLE,
      externalRole: MANDATORY_ROLE,
      specialistRole,
      requiresPeerModelVerification: resolved.model !== null || resolved.variant !== null,
    };
  }

  if (SPECIALIST_ROLES.includes(resolved.role)) {
    throw new RoutingError(
      'ROUTING_MANDATORY_OPT_IN_REQUIRED',
      `Role "${resolved.role}" is a mandatory specialist role; it requires the explicit mandatory path and its per-run owner token.`,
      { role: resolved.role, reason: 'mandatory-specialist-role' },
    );
  }
  if (!EXTERNAL_ROLES.includes(resolved.role)) {
    throw new RoutingError(
      'ROUTING_ROLE_NOT_ELIGIBLE',
      `Role "${resolved.role}" cannot be delegated externally. Only ${EXTERNAL_ROLES.join(' and ')} may carry an external assignment.`,
      { role: resolved.role, reason: 'external-role-required' },
    );
  }
  const externalRole = EXTERNAL_ROLE_BY_CLASS[commandClass];
  if (!externalRole) {
    throw new RoutingError(
      'ROUTING_COMMAND_NOT_PERMITTED',
      `Command "${commandId}" is class ${commandClass}; an external actor is never the deciding role for it.`,
      { command: commandId, commandClass },
    );
  }
  if (externalRole !== resolved.role) {
    throw new RoutingError(
      'ROUTING_EXTERNAL_ROLE_MISMATCH',
      `Command "${commandId}" (class ${commandClass}) permits the external role "${externalRole}", not "${resolved.role}".`,
      { command: commandId, commandClass, expectedRole: externalRole, role: resolved.role },
    );
  }
  const peerRoles = catalogue && Array.isArray(catalogue.roles) ? catalogue.roles : [];
  if (!peerRoles.includes(resolved.role)) {
    throw new RoutingError(
      'ROUTING_ROLE_NOT_ELIGIBLE',
      `Role "${resolved.role}" is not declared as eligible for the "${runtime}" backend.`,
      { role: resolved.role, runtime, reason: 'peer-role-catalogue' },
    );
  }

  return {
    ...base,
    mode: 'external',
    transport: 'herdr',
    status,
    authorizationRequired: true,
    authorizationKind: 'owner-external-assignment',
    requiresPeerModelVerification: resolved.model !== null || resolved.variant !== null,
  };
}

/**
 * Select exactly one eligible peer: same repository cwd, intended agent kind, and
 * not the calling pane. Zero or more than one match aborts; nothing is guessed.
 */
function selectPeer({ agents, repositoryRoot, peerKind, selfPaneId } = {}) {
  if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
    throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'repositoryRoot is required to select a peer.');
  }
  const wantedCwd = require('node:path').resolve(repositoryRoot);
  const list = Array.isArray(agents) ? agents : [];
  const matches = list.filter(entry => {
    if (!entry || typeof entry !== 'object') return false;
    if (typeof entry.pane_id !== 'string' || entry.pane_id === '') return false;
    if (entry.pane_id === selfPaneId) return false;
    if (entry.agent !== peerKind) return false;
    return typeof entry.cwd === 'string' && require('node:path').resolve(entry.cwd) === wantedCwd;
  });
  if (matches.length === 0) {
    throw new RoutingError(
      'HERDR_PEER_NOT_FOUND',
      `No eligible "${peerKind}" peer in "${wantedCwd}" that is not the calling pane.`,
      { peerKind, repositoryRoot: wantedCwd, selfPaneId },
    );
  }
  if (matches.length > 1) {
    throw new RoutingError(
      'HERDR_PEER_AMBIGUOUS',
      `Ambiguous peer selection: ${matches.length} eligible "${peerKind}" peers in "${wantedCwd}".`,
      { peerKind, repositoryRoot: wantedCwd, panes: matches.map(entry => entry.pane_id) },
    );
  }
  return matches[0];
}

function assertSingleLine(name, value) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', `${name} is required.`, { field: name });
  }
  // C0, DEL, C1 (including NEL \u0085) and the Unicode line/paragraph separators
  // are all rendered as line breaks by some consumer, so none may survive into a
  // column-zero contract line.
  if (/[\r\n\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(value)) {
    throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', `${name} must be a single line without control characters.`, { field: name });
  }
}

const ASSIGNMENT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const HEX64 = /^[a-f0-9]{64}$/i;

function assertAssignmentId(value) {
  if (typeof value !== 'string' || !ASSIGNMENT_ID_RE.test(value)) {
    throw new RoutingError(
      'ROUTING_ASSIGNMENT_INVALID',
      'assignmentId must match ^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$ so it can be bound and echoed back.',
      { field: 'assignmentId' },
    );
  }
}

/**
 * Normalize and validate one assignment record once, before any transport work.
 * Every later stage uses the normalized value, so an identity that cannot be
 * verified can never reach a prompt.
 */
function validateAssignmentRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'An assignment record is required.');
  }
  assertAssignmentId(record.assignmentId);
  assertSingleLine('objective', record.objective);
  const artifactPath = record.artifactPath === undefined || record.artifactPath === null ? null : record.artifactPath;
  if (artifactPath !== null) assertSingleLine('artifactPath', artifactPath);
  const declared = record.artifactSha256 === undefined || record.artifactSha256 === null
    ? null
    : String(record.artifactSha256).trim().toLowerCase();
  const reviewedDeclared = record.reviewedSha256 === undefined || record.reviewedSha256 === null
    ? null
    : String(record.reviewedSha256).trim().toLowerCase();
  if (reviewedDeclared !== null && reviewedDeclared !== 'n/a' && !HEX64.test(reviewedDeclared)) {
    throw new RoutingError(
      'ROUTING_ASSIGNMENT_INVALID',
      'reviewedSha256 must be a 64-hex digest or "n/a".',
      { field: 'reviewedSha256' },
    );
  }
  if (artifactPath === null) {
    if (declared !== null && declared !== 'n/a') {
      throw new RoutingError(
        'ROUTING_ASSIGNMENT_INVALID',
        'artifactSha256 must be absent or "n/a" when artifactPath is null.',
        { field: 'artifactSha256' },
      );
    }
    if (reviewedDeclared !== null && reviewedDeclared !== 'n/a') {
      throw new RoutingError(
        'ROUTING_ASSIGNMENT_INVALID',
        'reviewedSha256 must be absent or "n/a" when artifactPath is null.',
        { field: 'reviewedSha256' },
      );
    }
    return {
      assignmentId: record.assignmentId,
      objective: record.objective,
      artifactPath: null,
      artifactSha256: 'n/a',
      reviewedSha256: 'n/a',
    };
  }
  if (!HEX64.test(declared || '')) {
    throw new RoutingError(
      'ROUTING_ASSIGNMENT_INVALID',
      'artifactSha256 must be a 64-hex digest when artifactPath is set.',
      { field: 'artifactSha256' },
    );
  }
  const reviewed = reviewedDeclared === null || reviewedDeclared === 'n/a' ? declared : reviewedDeclared;
  return {
    assignmentId: record.assignmentId,
    objective: record.objective,
    artifactPath,
    artifactSha256: declared,
    reviewedSha256: reviewed,
  };
}

/**
 * Build the R4 external-assignment prompt. Every operative constraint travels in
 * the prompt: the peer is not assumed to have read any policy file.
 */
function buildAssignmentPrompt({ decision, authorization, assignment, repositoryRoot } = {}) {
  const mandatory = Boolean(decision) && decision.mandatory === true;
  const validMandatory = mandatory
    && decision.mode === 'external'
    && decision.capability === MANDATORY_ROLE
    && decision.externalRole === MANDATORY_ROLE
    && decision.specialistRole === SPECIALIST_ROLE_BY_COMMAND[decision.command]
    && decision.role === decision.specialistRole;
  const validAdvisory = !mandatory
    && Boolean(decision)
    && decision.mode === 'external'
    && decision.role !== MANDATORY_ROLE
    && EXTERNAL_ROLES.includes(decision.role);
  if (!validMandatory && !validAdvisory) {
    throw new RoutingError(
      'ROUTING_MODE_NOT_EXTERNAL',
      'Only an external decision with a valid advisory role or the internal mandatory capability can build an assignment prompt.',
    );
  }
  const record = validateAssignmentRecord(assignment);
  if (authorization && authorization.assignmentId !== record.assignmentId) {
    throw new RoutingError('ROUTING_AUTHORIZATION_MISMATCH', 'Authorization does not cover this assignment.', {
      field: 'assignmentId',
    });
  }
  const root = require('node:path').resolve(String(repositoryRoot || ''));
  assertSingleLine('repositoryRoot', root);
  const common = [
    `ASSIGNMENT: ${record.assignmentId}`,
    `REPOSITORY: ${root}`,
    `WORKING DIRECTORY: ${root}`,
  ];
  const constraints = [
    'READ-ONLY: do not create, edit, delete, move, or format any file.',
    'NO MUTATION: do not write workflow state, registries, or metadata.',
    'NO RECURSION: do not delegate to another agent, pane, or runtime.',
    'SINGLE HOP: this assignment is one hop; return to the assigning pane only.',
    'NO DIALOGS: do not answer approval, permission, or trust dialogs; stop and report.',
  ];
  const stop = 'STOP: if the digest differs, the request is ambiguous, or you are blocked, stop and report exactly why.';

  if (mandatory) {
    return [
      ...common,
      `ROLE: ${ROLE_LABEL[MANDATORY_ROLE]}`,
      `SPECIALIST: ${decision.specialistRole}`,
      `CAPABILITY: ${decision.capability}`,
      `OBJECTIVE: ${record.objective}`,
      `ARTIFACT: ${record.artifactPath === null ? 'none' : record.artifactPath}`,
      `ARTIFACT SHA-256: ${record.artifactSha256}`,
      `REVIEWED SNAPSHOT SHA-256: ${record.reviewedSha256}`,
      'MANDATORY SPECIALIST REVIEW: this output is the mandatory review decision for this assignment only; it never approves implementation, never flips gates, and never answers a host prompt.',
      ...constraints,
      'MANDATORY AUTHORITY: your completed result is decision-eligible for this review step only; it is never an implementation approval.',
      'STRUCTURED OUTPUT: reply with these column-zero lines (omit the "> " markers):',
      'Output only the structured block; do not add prose before or after it.',
      '> ASSIGNMENT: <the assignment id>',
      '> AUTHORITY: MANDATORY_SPECIALIST_REVIEW',
      '> VERDICT: <APPROVE|REQUEST_CHANGES|BLOCKED>',
      '> REVIEWED_SHA256: <the exact REVIEWED SNAPSHOT SHA-256 above>',
      '> BLOCKERS_OPEN: <non-negative integer>',
      '> FINDINGS: <bullets with file:line, or "none">',
      '> RESULT: COMPLETE',
      stop,
    ].join('\n');
  }

  const roleLabel = ROLE_LABEL[decision.role] || decision.role;
  return [
    ...common,
    `ROLE: ${roleLabel}`,
    `OBJECTIVE: ${record.objective}`,
    `ARTIFACT: ${record.artifactPath === null ? 'none' : record.artifactPath}`,
    `ARTIFACT SHA-256: ${record.artifactSha256}`,
    ...constraints,
    'ADVISORY ONLY: output is evidence, never approval; it cannot change gates.',
    'STRUCTURED OUTPUT: reply with these column-zero lines (omit the "> " markers):',
    'Output only the structured block; do not add prose before or after it.',
    '> ASSIGNMENT: <the assignment id>',
    '> VERDICT: <APPROVE|REQUEST_CHANGES|BLOCKED>',
    '> REVIEWED_SHA256: <64-hex digest or n/a>',
    '> BLOCKERS_OPEN: <non-negative integer>',
    '> FINDINGS: <bullets with file:line, or "none">',
    '> RESULT: COMPLETE',
    stop,
  ].join('\n');
}

module.exports = {
  ASSIGNMENT_ID_RE,
  COMMAND_CLASSES,
  EXTERNAL_ROLES,
  EXTERNAL_ROLE_BY_CLASS,
  HEX64,
  KNOWN_ROLES,
  MANDATORY_ROLE,
  MANDATORY_ROLE_BY_COMMAND,
  MANDATORY_SCOPE,
  MANAGED_DELEGATIONS,
  PEER_KIND,
  ROLE_LABEL,
  ROUTING_ERROR_CODES,
  ROUTING_SCOPE,
  RUNTIMES,
  SPECIALIST_ROLES,
  SPECIALIST_ROLE_BY_COMMAND,
  RoutingError,
  assertAssignmentId,
  assertSingleLine,
  buildAssignmentPrompt,
  isKnownRuntime,
  normalizeCommand,
  resolveRoutingDecision,
  selectPeer,
  validateAssignmentRecord,
};
