'use strict';

/**
 * A-10 minimum — amendment impact analysis (WI-20261210-003).
 *
 * Answers one practical question when a work item's plan is amended: for each
 * requirement in the NEW (amended) plan version, is the recorded verification
 * evidence still reusable (REUSE CANDIDATE), or must it be re-validated
 * (REVALIDATE)?
 *
 * Identity model (P2, reused from scripts/lib/work-item/{work-item,acceptance}.js):
 *   - requirement identity   — a requirement's canonical content digest
 *                              (`requirementDigest`), parsed from a plan version by
 *                              `parsePlanRequirements`. Compared base-vs-amended by id.
 *   - test identity           — the `test_sha256` recorded on the requirement's
 *                              acceptance evidence, re-hashed against the current test
 *                              file when a path is available.
 *   - implementation identity — the `implementation_sha256` recorded on the
 *                              acceptance evidence, re-hashed against the current
 *                              implementation file when a path is available.
 *
 * Classification (per requirement of the amended version):
 *   - REUSE CANDIDATE — requirement identity unchanged AND test identity AND
 *                       implementation identity are each provably unchanged.
 *   - REVALIDATE      — any identity changed, is missing, or cannot be proven from
 *                       files. Doubt ALWAYS falls to REVALIDATE, with a written reason.
 *
 * Every classification cites the identity evidence it checked (the compared
 * digests/values and the source file paths). A classification without evidence is
 * not valid, so each axis carries an `evidence` block or an explicit `unverifiable`
 * reason.
 *
 * Defined reuse boundary — this is the whole of what "reuse" means here:
 *   - Reuse is claimed ONLY for a requirement whose canonical content digest is
 *     unchanged, whose recorded `test_sha256` still matches the current test file, AND
 *     whose recorded `implementation_sha256` still matches the current implementation
 *     file. All three axes must be provable from files.
 *   - Any mismatch, any missing digest, and any unprovable axis falls to REVALIDATE.
 *     There is no "probably still fine" path and no partial reuse.
 *   - The boundary is per requirement, never per work item and never per test suite.
 *   - A material amendment (an added/reworded/removed requirement, or a changed
 *     acceptance criterion) changes at least the requirement identity, so it cannot
 *     reuse the old evidence; the scope delta is recorded as produced by the plan
 *     comparison rather than inferred. When the scope delta itself is not derivable
 *     from the two plan versions, the report states that limit instead of guessing.
 *
 * HARD RULES (WI-20261210-003 fences):
 *   - ANALYSIS ONLY. This module never writes to the target work item, never
 *     mutates acceptance/verificationStatus, never marks evidence as used, and
 *     never performs an automatic reuse. It only reads `.ecc-opl` and the supplied
 *     plan/evidence files and returns a report.
 *   - Reuse of the recorded P2 identity primitives keeps the semantics identical to
 *     acceptance validation; this module adds no new identity definition. In
 *     particular, it does not claim any mechanism (signing, attestation, runtime
 *     verification) that is not implemented here.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const { parsePlanRequirements, requirementDigest } = require('./work-item/work-item');

const ITEM_ID = /^[A-Z]{1,3}-\d{4}\d{2}\d{2}-\d{3}[a-z0-9-]*$/;
const WORK_ITEMS_DIR = path.join('.ecc-opl', 'work-items');
const ARCHIVE_DIR = path.join('.ecc-opl', 'archive');

const CLASSIFICATION = Object.freeze({
  REUSE: 'REUSE CANDIDATE',
  REVALIDATE: 'REVALIDATE',
});

class AmendmentImpactError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AmendmentImpactError';
  }
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Resolve a work item id to its directory under `.ecc-opl/work-items/` (active)
 * or `.ecc-opl/archive/`. Read-only; never creates or modifies anything.
 */
function resolveItemDir(root, id) {
  if (!ITEM_ID.test(id || '')) {
    throw new AmendmentImpactError(`invalid work item id: ${id}`);
  }
  for (const base of [path.join(root, WORK_ITEMS_DIR), path.join(root, ARCHIVE_DIR)]) {
    const direct = path.join(base, id);
    if (fs.existsSync(direct)) return direct;
    if (!fs.existsSync(base)) continue;
    const prefixed = fs.readdirSync(base).find(entry => entry.startsWith(`${id}-`));
    if (prefixed) return path.join(base, prefixed);
  }
  throw new AmendmentImpactError(`work item not found in .ecc-opl/work-items/ or .ecc-opl/archive/: ${id}`);
}

/**
 * Read the work item's recorded timeline events (same read path as the workflow
 * explorer/resume tools). Read-only.
 */
function readTimeline(itemDir) {
  const timelinePath = path.join(itemDir, 'timeline.jsonl');
  if (!fs.existsSync(timelinePath)) return [];
  const lines = fs.readFileSync(timelinePath, 'utf8').split(/\r?\n/u);
  const events = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const event = JSON.parse(line);
      if (isPlainObject(event)) events.push(event);
    } catch (error) {
      // A damaged line never hides the rest of the timeline.
    }
  }
  return events;
}

/** Acceptance events that bind a requirement to verification evidence. */
function acceptanceEvidence(events) {
  return events.filter(event => event.artifact === 'acceptance'
    && typeof event.requirement_id === 'string');
}

/**
 * A plan version can be recorded in two representations:
 *   - a plan/PRD markdown file, whose requirements are derived via
 *     `parsePlanRequirements` (id + content digest computed from the text); or
 *   - a requirements identity JSON file (a `requirements` array whose entries carry
 *     `id` + `contentSha256`, the shape P2 acceptance validates against).
 * Both reduce to the same requirement identity: an id and a canonical content
 * digest. This loader accepts either and normalises to `[{id, contentSha256}]`.
 */
function requirementsFromIdentityJson(bytes) {
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    return null;
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.requirements)) return null;
  const requirements = [];
  for (const entry of parsed.requirements) {
    if (!isPlainObject(entry) || typeof entry.id !== 'string') continue;
    const declared = typeof entry.contentSha256 === 'string' ? entry.contentSha256 : null;
    const derived = typeof entry.content === 'string' ? require('./work-item/work-item').requirementDigest(entry.content) : null;
    // Prefer the re-derived digest (P2 does not trust a declared digest over the
    // content); fall back to the declared one when no content is present.
    const contentSha256 = derived || (declared && /^[0-9a-f]{64}$/.test(declared) ? declared : null);
    requirements.push({ id: entry.id, contentSha256, declared, derived });
  }
  return requirements;
}

/**
 * Load a plan version file and derive its requirement identities. Returns the
 * file path, its whole-file digest, the parsed requirement identities, and the
 * representation that was detected.
 */
function loadPlanVersion(planPath) {
  const absolute = path.resolve(planPath);
  if (!fs.existsSync(absolute)) {
    throw new AmendmentImpactError(`plan version file not found: ${planPath}`);
  }
  const bytes = fs.readFileSync(absolute);
  const wholeFileSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  const fromIdentity = requirementsFromIdentityJson(bytes);
  if (fromIdentity) {
    return {
      path: absolute,
      wholeFileSha256,
      requirements: fromIdentity,
      representation: 'requirements-identity-json',
      parseError: null,
    };
  }
  let requirements = [];
  let parseError = null;
  try {
    requirements = parsePlanRequirements(bytes.toString('utf8'));
  } catch (error) {
    parseError = error.message;
  }
  return {
    path: absolute,
    wholeFileSha256,
    requirements,
    representation: 'plan-markdown',
    parseError,
  };
}

/**
 * Compare the requirement identity across the base and amended versions.
 * Evidence cites the two content digests and their source plan files.
 */
function compareRequirementIdentity(id, base, amended) {
  const amendedEntry = amended.requirements.find(requirement => requirement.id === id);
  const baseEntry = base.requirements.find(requirement => requirement.id === id);
  const evidence = {
    axis: 'requirement',
    requirementId: id,
    amended: { contentSha256: amendedEntry ? amendedEntry.contentSha256 : null, source: amended.path },
    base: { contentSha256: baseEntry ? baseEntry.contentSha256 : null, source: base.path },
  };
  if (!baseEntry) {
    return { status: 'new', provablyUnchanged: false, evidence,
      reason: `requirement ${id} has no baseline identity in the base plan version` };
  }
  if (baseEntry.contentSha256 === amendedEntry.contentSha256) {
    return { status: 'unchanged', provablyUnchanged: true, evidence,
      reason: `requirement ${id} content digest is identical across base and amended versions` };
  }
  return { status: 'changed', provablyUnchanged: false, evidence,
    reason: `requirement ${id} content changed: base ${baseEntry.contentSha256} -> amended ${amendedEntry.contentSha256}` };
}

/**
 * Compare a recorded evidence digest (test or implementation) against the current
 * file. A recorded digest without a resolvable current file is NEVER treated as
 * reused: doubt falls to REVALIDATE.
 */
function compareSourceIdentity(kind, digestField, requirementId, evidenceEvent, currentPath) {
  const recorded = evidenceEvent ? evidenceEvent[digestField] : null;
  const hasRecorded = typeof recorded === 'string' && /^[0-9a-f]{64}$/.test(recorded);
  const evidence = {
    axis: kind,
    requirementId,
    recordedDigest: hasRecorded ? recorded : null,
    recordedSource: evidenceEvent ? `acceptance event ${evidenceEvent.event_id || '(no event_id)'}` : null,
    currentFile: currentPath || null,
    currentDigest: null,
  };
  if (!evidenceEvent) {
    return { status: 'missing', provablyUnchanged: false, evidence,
      reason: `no acceptance evidence binds ${kind} identity for requirement ${requirementId}` };
  }
  if (!hasRecorded) {
    return { status: 'missing', provablyUnchanged: false, evidence,
      reason: `acceptance evidence for requirement ${requirementId} records no ${kind} digest` };
  }
  if (!currentPath) {
    return { status: 'unverifiable', provablyUnchanged: false, evidence,
      reason: `${kind} digest ${recorded} is recorded but no current ${kind} file was supplied to re-verify it` };
  }
  const absolute = path.resolve(currentPath);
  if (!fs.existsSync(absolute)) {
    evidence.currentFile = absolute;
    return { status: 'unverifiable', provablyUnchanged: false, evidence,
      reason: `${kind} file recorded for requirement ${requirementId} no longer exists: ${absolute}` };
  }
  const currentDigest = sha256File(absolute);
  evidence.currentFile = absolute;
  evidence.currentDigest = currentDigest;
  if (currentDigest === recorded) {
    return { status: 'unchanged', provablyUnchanged: true, evidence,
      reason: `${kind} identity unchanged: current ${currentDigest} matches recorded ${recorded}` };
  }
  return { status: 'changed', provablyUnchanged: false, evidence,
    reason: `${kind} identity changed: recorded ${recorded} -> current ${currentDigest}` };
}

/**
 * Build the amendment impact report for one work item. READ-ONLY: reads the work
 * item timeline, the two plan version files, and (optionally) the current test /
 * implementation files. Writes nothing anywhere.
 *
 * `options.itemDir` may override item resolution to point at any work-item
 * directory (e.g. a nested recorded item such as the P2 reference fixture under
 * WI-20261209-004's integrated-acceptance evidence). When omitted, the item is
 * resolved by id under `.ecc-opl/work-items/` or `.ecc-opl/archive/`.
 */
function analyzeAmendmentImpact(options = {}) {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const itemId = options.itemId;
  if (!itemId) throw new AmendmentImpactError('analyzeAmendmentImpact requires itemId');

  const itemDir = options.itemDir
    ? path.resolve(options.itemDir)
    : resolveItemDir(root, itemId);
  if (!fs.existsSync(path.join(itemDir, 'timeline.jsonl'))) {
    throw new AmendmentImpactError(`no timeline.jsonl in work item directory: ${itemDir}`);
  }
  const base = loadPlanVersion(options.basePath);
  const amended = loadPlanVersion(options.amendedPath);

  const events = readTimeline(itemDir);
  const evidence = acceptanceEvidence(events);
  const evidenceByRequirement = new Map();
  for (const event of evidence) {
    // Latest acceptance event per requirement wins (the most recent verification).
    evidenceByRequirement.set(event.requirement_id, event);
  }

  const testPath = options.testPath ? path.resolve(options.testPath) : null;
  const implementationPath = options.implementationPath ? path.resolve(options.implementationPath) : null;

  const requirementAnalyses = amended.requirements.map(requirement => {
    const id = requirement.id;
    const requirementAxis = compareRequirementIdentity(id, base, amended);
    const bound = evidenceByRequirement.get(id) || null;
    const testAxis = compareSourceIdentity('test', 'test_sha256', id, bound, testPath);
    const implementationAxis = compareSourceIdentity('implementation', 'implementation_sha256', id, bound, implementationPath);

    const axes = [requirementAxis, testAxis, implementationAxis];
    const reuse = axes.every(axis => axis.provablyUnchanged);
    const reasons = axes.filter(axis => !axis.provablyUnchanged).map(axis => axis.reason);

    return {
      requirementId: id,
      classification: reuse ? CLASSIFICATION.REUSE : CLASSIFICATION.REVALIDATE,
      reasons,
      axes: {
        requirement: requirementAxis,
        test: testAxis,
        implementation: implementationAxis,
      },
    };
  });

  const reuseCount = requirementAnalyses.filter(analysis => analysis.classification === CLASSIFICATION.REUSE).length;
  const revalidateCount = requirementAnalyses.length - reuseCount;

  return {
    tool: 'ecc-amendment-impact',
    mode: 'analysis-only (read-only; no reuse performed, no acceptance mutated)',
    workItem: { id: itemId, dir: itemDir },
    baseVersion: { path: base.path, wholeFileSha256: base.wholeFileSha256, requirementCount: base.requirements.length, representation: base.representation, parseError: base.parseError },
    amendedVersion: { path: amended.path, wholeFileSha256: amended.wholeFileSha256, requirementCount: amended.requirements.length, representation: amended.representation, parseError: amended.parseError },
    recordedAcceptanceEvidence: evidence.map(event => ({
      eventId: event.event_id || null,
      requirementId: event.requirement_id,
      requirementSha256: event.requirement_sha256 || null,
      testSha256: event.test_sha256 || null,
      implementationSha256: event.implementation_sha256 || null,
      source: 'timeline.jsonl',
    })),
    reverifyInputs: { testPath, implementationPath },
    summary: {
      requirementsInAmendedVersion: requirementAnalyses.length,
      reuseCandidates: reuseCount,
      revalidate: revalidateCount,
      rule: 'doubt always falls to REVALIDATE',
    },
    requirements: requirementAnalyses,
  };
}

module.exports = {
  analyzeAmendmentImpact,
  resolveItemDir,
  readTimeline,
  acceptanceEvidence,
  loadPlanVersion,
  AmendmentImpactError,
  CLASSIFICATION,
};
