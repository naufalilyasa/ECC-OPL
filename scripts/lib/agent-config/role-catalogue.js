'use strict';

/**
 * Canonical v2 role catalogue (slice 001).
 *
 * The JSON Schema accepts role-shaped keys; this module is the catalogue
 * boundary that decides which roles actually exist in the canonical ECC
 * specialist set. The fifteen names are the accepted migration catalogue.
 *
 * Role configuration never grants execution permission. Security-related roles
 * stay inert configuration/schema coverage in this slice; their existing
 * execution safeguards are not broadened.
 */

const CANONICAL_ROLES = Object.freeze([
  'advisory-review',
  'architect',
  'code-simplifier',
  'code-reviewer',
  'database-reviewer',
  'doc-updater',
  'docs-lookup',
  'e2e-runner',
  'evidence-only',
  'plan-reviewer',
  'planner',
  'security-hunter',
  'security-reviewer',
  'security-verifier',
  'tdd-guide',
]);

const ROLE_RESTRICTIONS = Object.freeze({
  'advisory-review': Object.freeze({ kind: 'advisory-review', mandatoryReviewRole: false, securityRole: false }),
  architect: Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
  'code-simplifier': Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
  'code-reviewer': Object.freeze({
    kind: 'mandatory-review-specialist',
    mandatoryReviewRole: true,
    mandatoryOptInPreserved: true,
    securityRole: false,
    note: 'Existing mandatory owner opt-in path is preserved; a generic fixture result never satisfies mandatory review.',
  }),
  'database-reviewer': Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
  'doc-updater': Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
  'docs-lookup': Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
  'e2e-runner': Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
  'evidence-only': Object.freeze({
    kind: 'transport-evidence',
    mandatoryReviewRole: false,
    securityRole: false,
    note: 'Transport/evidence role only; not a general implementer, reviewer, or planner.',
  }),
  'plan-reviewer': Object.freeze({
    kind: 'mandatory-review-specialist',
    mandatoryReviewRole: true,
    mandatoryOptInPreserved: true,
    securityRole: false,
    note: 'Existing mandatory owner opt-in path is preserved; a generic fixture result never satisfies mandatory review.',
  }),
  planner: Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
  'security-hunter': Object.freeze({
    kind: 'security',
    mandatoryReviewRole: false,
    securityRole: true,
    automaticExternalDispatch: false,
    note: 'Inert configuration/schema coverage only in this slice; no autonomous security-testing or offensive execution.',
  }),
  'security-reviewer': Object.freeze({
    kind: 'security',
    mandatoryReviewRole: false,
    securityRole: true,
    automaticExternalDispatch: false,
    note: 'Inert configuration/schema coverage only in this slice; existing defensive review safeguards unchanged.',
  }),
  'security-verifier': Object.freeze({
    kind: 'security',
    mandatoryReviewRole: false,
    securityRole: true,
    automaticExternalDispatch: false,
    note: 'Inert configuration/schema coverage only in this slice; existing safeguards unchanged.',
  }),
  'tdd-guide': Object.freeze({ kind: 'specialist', mandatoryReviewRole: false, securityRole: false }),
});

const DEFAULT_RESTRICTION = Object.freeze({
  kind: 'specialist',
  mandatoryReviewRole: false,
  securityRole: false,
});

function isCanonicalRole(role) {
  return typeof role === 'string' && CANONICAL_ROLES.includes(role);
}

function restrictionFor(role) {
  return ROLE_RESTRICTIONS[role] || DEFAULT_RESTRICTION;
}

function validateRoleCatalogue(roles, { knownRoles = CANONICAL_ROLES } = {}) {
  const names = roles && typeof roles === 'object' && !Array.isArray(roles) ? Object.keys(roles) : [];
  const unknownRoles = names.filter(name => !knownRoles.includes(name));
  const diagnostics = unknownRoles.map(role => ({
    code: 'CONFIG_ROLE_UNKNOWN',
    severity: 'error',
    role,
    path: `/roles/${role}`,
    message: `Role "${role}" is not in the canonical v2 role catalogue.`,
  }));
  return { valid: unknownRoles.length === 0, unknownRoles, diagnostics };
}

module.exports = {
  CANONICAL_ROLES,
  DEFAULT_RESTRICTION,
  ROLE_RESTRICTIONS,
  isCanonicalRole,
  restrictionFor,
  validateRoleCatalogue,
};
