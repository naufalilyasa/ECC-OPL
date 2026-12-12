'use strict';

/**
 * Common decision facts shared by the work-item summary, the Explorer and the
 * resume brief: kind, scope, revision, digest, applicability and supersession.
 *
 * The facts are read from what a record actually says. A missing field is
 * reported as missing (`null`, rendered `not-recorded`), never filled from a
 * neighbouring record, a later revision, or a guess. Native authorization is
 * not a fact and is never inherited from a predecessor record.
 */

const MISSING = 'not-recorded';
const HEX64 = /^[a-f0-9]{64}$/i;

/**
 * AR2-04: the one applicability vocabulary. Every surface (summary, Explorer,
 * resume) reports one of these values, or a value a record literally declared.
 */
const APPLICABILITY = Object.freeze({
  APPLICABLE: 'applicable',
  PENDING: 'pending',
  REPORTED: 'reported',
  SUPERSEDED: 'superseded',
  EXPIRED: 'expired',
  REVOKED: 'revoked',
  UNLINKED: 'unlinked',
  FIXTURE: 'fixture',
});

// Least applicable wins when recorded facts contradict each other. A successor
// or a revocation outranks a claim of applicability; nothing outranks supersession.
const APPLICABILITY_RANK = Object.freeze({
  [APPLICABILITY.APPLICABLE]: 10,
  [APPLICABILITY.REPORTED]: 20,
  [APPLICABILITY.PENDING]: 30,
  [APPLICABILITY.UNLINKED]: 40,
  [APPLICABILITY.EXPIRED]: 50,
  [APPLICABILITY.REVOKED]: 60,
  [APPLICABILITY.FIXTURE]: 70,
  [APPLICABILITY.SUPERSEDED]: 80,
});

function present(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
}

/**
 * Resolve one applicability from what a record says, with no surface-specific
 * override: a successor always makes it `superseded`, a recorded state outranks
 * a declaration, and a declaration that claims more than the recorded state is
 * refused. Unknown declared values are kept verbatim only when nothing else is
 * recorded, so a contradiction never silently upgrades a decision.
 *
 * @param {{declared?: string|null, supersededBy?: string|null, state?: string|null}} [facts]
 * @returns {string|null}
 */
function applicabilityFacts({ declared = null, supersededBy = null, state = null } = {}) {
  const said = present(declared);
  const successor = present(supersededBy);
  const recorded = present(state);
  const mapped = recorded === 'valid' ? APPLICABILITY.APPLICABLE : recorded;
  const candidates = [said, mapped, successor ? APPLICABILITY.SUPERSEDED : null]
    .filter(value => value !== null && APPLICABILITY_RANK[value] !== undefined);
  if (candidates.length === 0) return said ?? mapped ?? (successor ? APPLICABILITY.SUPERSEDED : null);
  return candidates.reduce((worst, value) => (
    APPLICABILITY_RANK[value] > APPLICABILITY_RANK[worst] ? value : worst
  ));
}

function digest(value) {
  const text = present(value);
  return text && HEX64.test(text) ? text.toLowerCase() : null;
}

function recordData(record) {
  return record && typeof record === 'object' && record.data && typeof record.data === 'object' && !Array.isArray(record.data)
    ? record.data
    : record || {};
}

/**
 * Normalize one recorded decision into the six common facts.
 *
 * @param {object} record - a timeline event, approval entry, summary decision or Explorer row
 * @param {string|null} [source] - the recorded source when it is not on the record itself
 * @param {string|null} [state] - the recorded state the surface derived (e.g. `valid`, `revoked`)
 * @returns {{kind: string|null, scope: string|null, revision: string|null, digest: string|null,
 *   applicability: string|null, supersession: {supersedes: string|null, supersededBy: string|null,
 *   at: string|null}, source: string|null}}
 */
function decisionFacts(record = {}, source = null, state = null) {
  const data = recordData(record);
  const supersedes = present(data.supersedes ?? record.supersedes);
  const supersededBy = present(data.supersededBy ?? data.superseded_by ?? record.supersededBy);
  const supersededAt = present(data.supersededAt ?? data.superseded_at ?? record.supersededAt);
  const declared = present(data.applicability ?? record.applicability);
  // Applicability is resolved once, from every recorded fact that bears on it:
  // supersession, the derived state and the declaration. A missing fact never
  // becomes a claim, and a claim never outranks a successor or a state.
  const applicability = applicabilityFacts({ declared, supersededBy, state });
  return Object.freeze({
    kind: present(data.kind ?? data.artifact ?? record.kind ?? record.artifact),
    scope: present(data.scope ?? record.scope),
    revision: present(data.revision ?? record.revision),
    digest: digest(
      data.plan_sha256 ?? data.sha256 ?? data.digest
      ?? record.plan_sha256 ?? record.sha256 ?? record.digest,
    ),
    applicability,
    supersession: Object.freeze({ supersedes, supersededBy, at: supersededAt }),
    source: present(source ?? data.source ?? record.source),
  });
}

/** One-line rendering: every absent fact is printed as `not-recorded`. */
function factsLine(facts) {
  const value = facts || {};
  const supersession = value.supersession || {};
  return [
    `kind=${value.kind ?? MISSING}`,
    `scope=${value.scope ?? MISSING}`,
    `revision=${value.revision ?? MISSING}`,
    `digest=${value.digest ?? MISSING}`,
    `applicability=${value.applicability ?? MISSING}`,
    `supersedes=${supersession.supersedes ?? MISSING}`,
    `superseded-by=${supersession.supersededBy ?? MISSING}`,
    `source=${value.source ?? MISSING}`,
  ].join(' · ');
}

/**
 * Authorization facts. A recorded approval is a digest-scoped record, never
 * native owner identity, and no record inherits an earlier record's
 * authorization. Only an owner confirmation written on THIS record is counted,
 * and even that is an owner confirmation, not a native authorization.
 */
function authorizationFacts(record = {}) {
  const data = recordData(record);
  const confirmedHere = present(
    data.confirmation_source
    ?? data.confirmationSha256
    ?? data.owner_confirmation
    ?? record.confirmation_source,
  ) !== null;
  return Object.freeze({ native: false, inherited: false, ownerConfirmedHere: confirmedHere });
}

module.exports = { APPLICABILITY, MISSING, applicabilityFacts, decisionFacts, factsLine, authorizationFacts };
