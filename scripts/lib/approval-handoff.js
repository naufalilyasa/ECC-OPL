'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const workflow = require('./workflow-state');
const nativeConfirmation = require('./native-confirmation');

// Confirmation evidence is a COOPERATIVE IDENTITY LABEL, not authenticated
// identity. The digests below prove a referenced file still matches what the
// caller hashed; they carry no signature and prove nothing about *who* produced
// the assertion. The whole handoff is a cooperative check between the runtime
// state and files the operator controls — never a proof of identity.
//
// Evidence is strict and structured: each record must carry exact affirmative
// `key: value` lines. Free prose that merely mentions an approval token is not
// an affirmative assertion, and a changed value is a changed (rejected) record.
const HEX64 = /^[a-f0-9]{64}$/;
const EVIDENCE_LINE_RE = /^([A-Za-z0-9_]+)\s*:\s*(.*)$/;

function contained(root, relative) {
  if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) throw new Error('Invalid relative path');
  const base = fs.realpathSync(root);
  const resolved = path.resolve(base, relative);
  const parts = path.relative(base, resolved).split(path.sep);
  if (parts.includes('..')) throw new Error('Path outside project');
  let current = base;
  for (const part of parts) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Symlink not allowed');
  }
  const file = fs.realpathSync(path.resolve(base, relative));
  const rel = path.relative(base, file);
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) throw new Error('Path outside project');
  if (!fs.statSync(file).isFile()) throw new Error('Not a regular file');
  return file;
}

// The plan must resolve inside this work item's own plan/ directory. The item's
// plan directory must canonicalize to itself: a symlinked
// `.ecc-opl/work-items/<item>/plan` would let a plan that actually lives in
// another item (or outside the project) pass the containment check while still
// carrying this item's path prefix — the canonical item symlink escape.
function containedPlanDir(root, plan, item) {
  const file = contained(root, plan);
  const planDir = path.join(fs.realpathSync(root), '.ecc-opl', 'work-items', item, 'plan');
  let canonicalPlanDir;
  try {
    canonicalPlanDir = fs.realpathSync(planDir);
  } catch {
    throw new Error('Item plan directory missing');
  }
  if (canonicalPlanDir !== planDir) throw new Error('Item plan directory is a symlink');
  const rel = path.relative(canonicalPlanDir, file);
  if (!rel || rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) throw new Error('Plan outside item plan directory');
  return file;
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// Parse strict `key: value` lines and
// require every expected pair to match exactly. Anything else — a bare mention,
// an ambiguous sentence, or a changed value — fails closed.
function readEvidence(root, ref, { fields, label }) {
  const file = contained(root, ref);
  const bytes = fs.readFileSync(file);
  const text = bytes.toString('utf8');
  const values = new Map();
  for (const raw of text.split(/\r?\n/)) {
    const match = EVIDENCE_LINE_RE.exec(raw.trim());
    if (!raw.trim()) continue;
    if (!match || values.has(match[1])) throw new Error(`${label} evidence malformed`);
    values.set(match[1], match[2].trim());
  }
  if (values.size !== fields.length) throw new Error(`${label} evidence has unexpected fields`);
  for (const [key, value] of fields) {
    if (values.get(key) !== value) throw new Error(`${label} evidence missing exact '${key}: ${value}'`);
  }
  return { file, text, digest: crypto.createHash('sha256').update(bytes).digest('hex') };
}

// A claim hash is required and must be a digest of the referenced evidence. An
// absent hash is an unsupported claim and is refused, not defaulted to OK.
function requireEvidenceDigest(provided, actual, label) {
  if (typeof provided !== 'string' || !HEX64.test(provided)) throw new Error(`${label} evidence digest required`);
  if (provided !== actual) throw new Error(`${label} evidence digest mismatch`);
}

function checkEvidenceOwner(root, file, item) {
  const rel = path.relative(fs.realpathSync(root), file).split(path.sep);
  if (!item) {
    if (rel[0] === '.ecc-opl') throw new Error('Unbound evidence cannot reference work items');
    return;
  }
  if (rel[0] !== '.ecc-opl' || rel[1] !== 'work-items' || rel[2] !== item || rel.length < 4) throw new Error('Evidence outside work item');
}

function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// A state timestamp must parse to a finite, fresh time. A missing or unparseable
// time yields NaN, which silently passes a naive comparison — so require a
// finite value before the TTL check.
function assertFreshState(state) {
  const ttlSeconds = state.ttl === undefined ? workflow.DEFAULT_TTL_SECONDS : state.ttl;
  if (typeof ttlSeconds !== 'number' || !Number.isFinite(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > workflow.DEFAULT_TTL_SECONDS) throw new Error('Invalid state TTL');
  const times = [state.updatedAt, state.timestamp].filter(value => value !== undefined);
  if (!times.length) throw new Error('Stale workflow state');
  for (const value of times) {
    const ms = typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
    if (!Number.isFinite(ms) || Date.now() - ms > ttlSeconds * 1000 || ms - Date.now() > 300000) throw new Error('Stale workflow state');
  }
}

function recordApproval(input) {
  const { root, item, plan, sha, revision, scope, review, confirmation, conversationId } = input || {};
  const bindingProblems = [];
  if (!root) bindingProblems.push('root is required');
  if (item != null && !/^WI-\d{8}-\d{3}-[a-z0-9-]+$/.test(item)) bindingProblems.push(`work item "${item}" must match WI-YYYYMMDD-NNN-slug`);
  if (!isNonEmptyString(revision)) bindingProblems.push('revision is required');
  if (!isNonEmptyString(scope)) bindingProblems.push('scope is required');
  if (!isNonEmptyString(conversationId)) bindingProblems.push('conversationId is required');
  if (!HEX64.test(sha || '')) bindingProblems.push('sha must be a 64-character SHA-256');
  if (typeof plan !== 'string') bindingProblems.push('plan path is required');
  if (bindingProblems.length > 0) throw new Error(`Missing binding: ${bindingProblems.join('; ')}.`);

  if (item ? !plan.startsWith(`.ecc-opl/work-items/${item}/plan/`) : !plan.startsWith('docs/plans/')) {
    throw new Error(
      `Foreign plan "${plan}": ` +
        (item
          ? `a bound plan must live under ".ecc-opl/work-items/${item}/plan/".`
          : 'a standalone plan must live under "docs/plans/".'),
    );
  }
  const statePath = workflow.resolveWorkflowStatePath({ projectRoot: root, target: 'opencode' });
  contained(root, path.relative(path.resolve(root), statePath));
  const lock = workflow.resolveWorkflowLockPath(statePath);
  workflow.acquireWorkflowLock(lock);
  try {
    contained(root, path.relative(path.resolve(root), statePath));
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    const ownershipKeys = ['workItemId', 'workItem', 'work_item']
      .filter(key => state[key] !== undefined && state[key] !== null);
    const ownershipValid = item
      ? ownershipKeys.length > 0 && ownershipKeys.every(key => state[key] === item)
      : ownershipKeys.length === 0;
    const ownershipProblems = [];
    if (state.workflow !== 'plan') ownershipProblems.push(`workflow is "${state.workflow}" (expected "plan")`);
    if (!['review', 'awaiting-approval'].includes(state.phase)) ownershipProblems.push(`phase is "${state.phase}" (expected "review" or "awaiting-approval")`);
    if (!ownershipValid) {
      ownershipProblems.push(item
        ? `ownership keys ${ownershipKeys.length > 0 ? ownershipKeys.join(', ') : '(none found)'} must all equal "${item}"`
        : `standalone approval requires no ownership keys (found ${ownershipKeys.join(', ') || 'none'})`);
    }
    if (state.target !== 'opencode') ownershipProblems.push(`target is "${state.target}" (expected "opencode")`);
    if (state.conversationId !== conversationId) ownershipProblems.push(`conversationId is "${state.conversationId}" (expected "${conversationId}")`);
    if (ownershipProblems.length > 0) throw new Error(`State ownership mismatch: ${ownershipProblems.join('; ')}.`);

    const metadataProblems = [];
    if (!state.plan) {
      metadataProblems.push('state.plan is missing');
    } else {
      const expectedPlan = { path: plan, sha256: sha, revision, scope };
      for (const [key, expected] of Object.entries(expectedPlan)) {
        if (state.plan[key] !== expected) {
          metadataProblems.push(`${key} is ${JSON.stringify(state.plan[key])} (expected ${JSON.stringify(expected)})`);
        }
      }
      if (state.plan.readiness !== 'READY_FOR_EXECUTION') {
        metadataProblems.push(`readiness is ${JSON.stringify(state.plan.readiness)} (expected "READY_FOR_EXECUTION")`);
      }
      if (!Object.hasOwn(state.plan, 'upstream')) {
        metadataProblems.push('upstream is absent (declare it explicitly; null is allowed)');
      }
    }
    if (metadataProblems.length > 0) throw new Error(`Invalid plan metadata: ${metadataProblems.join('; ')}.`);
    // A state past its TTL (or with an unparseable timestamp) is stale and must
    // not be promoted to approved.
    assertFreshState(state);
    const file = item ? containedPlanDir(root, plan, item) : contained(root, plan);
    if (sha256File(file) !== sha) throw new Error('Plan changed');
    const planContent = fs.readFileSync(file, 'utf8');
    const header = require('../preflight-plan').parsePlanHeader(planContent);
    const headerProblems = [];
    if (!header.revision) headerProblems.push('Revision is missing from the first 50 lines');
    if (!header.scope) headerProblems.push('Scope is missing from the first 50 lines');
    if (header.readiness !== 'READY_FOR_EXECUTION') {
      headerProblems.push(`Readiness is ${header.readiness ? `"${header.readiness}"` : 'missing'} (expected "READY_FOR_EXECUTION")`);
    }
    if (headerProblems.length > 0) {
      throw new Error(`Plan header requires revision, scope and executable readiness: ${headerProblems.join('; ')}.`);
    }
    if (!Array.isArray(state.prerequisites ?? state.plan.prerequisites)) {
      throw new Error('Plan prerequisites must be explicitly declared as an array (set state.prerequisites or plan.prerequisites; [] is valid).');
    }
    const reviewProblems = [];
    if (!review) reviewProblems.push('no review record');
    else {
      if (review.verdict !== 'APPROVE') reviewProblems.push(`verdict is ${JSON.stringify(review.verdict)} (expected "APPROVE")`);
      if (review.blockers_open !== 0) reviewProblems.push(`blockers_open is ${JSON.stringify(review.blockers_open)} (expected 0)`);
      if (review.reviewed_plan_sha256 !== sha) reviewProblems.push(`reviewed_plan_sha256 is ${JSON.stringify(review.reviewed_plan_sha256)} (expected "${sha}")`);
    }
    if (reviewProblems.length > 0) throw new Error(`Review invalid: ${reviewProblems.join('; ')}.`);
    const confirmationProblems = [];
    if (!confirmation) confirmationProblems.push('no confirmation record');
    else {
      if (confirmation.kind !== 'IMPLEMENTATION_PLAN') confirmationProblems.push(`kind is ${JSON.stringify(confirmation.kind)} (expected "IMPLEMENTATION_PLAN")`);
      if (confirmation.status !== undefined && confirmation.status !== 'APPROVED') confirmationProblems.push(`status is ${JSON.stringify(confirmation.status)} (expected "APPROVED")`);
      if (confirmation.approved_plan_sha256 !== sha) confirmationProblems.push(`approved_plan_sha256 is ${JSON.stringify(confirmation.approved_plan_sha256)} (expected "${sha}")`);
    }
    if (confirmationProblems.length > 0) throw new Error(`Confirmation invalid: ${confirmationProblems.join('; ')}.`);
    // Review and confirmation must be two distinct pieces of evidence, each a
    // strict structured affirmative assertion bound to the exact plan digest.
    const evReview = readEvidence(root, review.evidence_ref, {
      label: 'Review',
      fields: [['verdict', 'APPROVE'], ['reviewed_plan_sha256', sha]],
    });
    const evConfirmation = readEvidence(root, confirmation.evidence_ref, {
      label: 'Confirmation',
      fields: [['record_type', 'IMPLEMENTATION_PLAN'], ['status', 'APPROVED'], ['approved_plan_sha256', sha], ...(confirmation.approved_at === undefined ? [] : [['approved_at', confirmation.approved_at]])],
    });
    checkEvidenceOwner(root, evReview.file, item);
    checkEvidenceOwner(root, evConfirmation.file, item);
    if (evReview.file === evConfirmation.file) throw new Error('Review and confirmation evidence must be distinct files');
    // Check the caller's evidence digests at recording time.
    requireEvidenceDigest(review.evidence_sha256, evReview.digest, 'Review');
    requireEvidenceDigest(confirmation.evidence_sha256, evConfirmation.digest, 'Confirmation');
    if (sha256File(contained(root, review.evidence_ref)) !== evReview.digest || sha256File(contained(root, confirmation.evidence_ref)) !== evConfirmation.digest) throw new Error('Evidence changed');
    if (sha256File(file) !== sha) throw new Error('Plan changed');
    // Owner implementation confirmation must be an actual user-role message in
    // the native session store, not an assistant-written evidence file. The
    // token is bound to the plan digest and, when bound, the work item.
    const reviewMtime = fs.statSync(evReview.file).mtimeMs;
    const stateUpdated = Date.parse(state.updatedAt);
    if (!Number.isFinite(stateUpdated)) throw new Error('Stale workflow state');
    const native = nativeConfirmation.readUserConfirmation({
      root,
      sessionId: conversationId,
      sha256: sha,
      workItemId: item || undefined,
      // File mtimes carry sub-millisecond precision; the native row stores
      // integer milliseconds. Floor the mtime so an in-the-same-millisecond
      // confirmation is not rejected.
      after: Math.max(stateUpdated, Math.floor(reviewMtime)),
    });
    const nativeTime = new Date(native.createdAt).toISOString();
    if (confirmation.approved_at !== undefined) {
      const supplied = Date.parse(confirmation.approved_at);
      if (!Number.isFinite(supplied) || Math.abs(supplied - native.createdAt) > 1000) {
        throw new Error('Confirmation timestamp mismatch');
      }
    }
    const planRef = path.relative(fs.realpathSync(root), file).split(path.sep).join('/');
    const nowIso = new Date().toISOString();
    const candidate = {
        ...state,
        phase: 'approved',
        evidence_integrity: 'sha256-v1',
        // The plan header binds the canonical reference, digest, revision, and
        // scope that downstream execution is authorized to run.
        plan: { ...state.plan, path: planRef },
        plan_ref: { path: planRef, revision, scope, sha256: sha },
        ...(item ? { workItem: item } : {}),
        gates: { ...state.gates, approved: true },
        review: { verdict: review.verdict, reviewed_plan_sha256: review.reviewed_plan_sha256, blockers_open: review.blockers_open, evidence_ref: review.evidence_ref, evidence_sha256: evReview.digest },
        approval: {
          approved_at: nativeTime,
          approved_by: 'opencode-owner-user-message',
          confirmation_source: nativeConfirmation.NATIVE_CONFIRMATION_SOURCE,
          confirmation_session_id: native.sessionId,
          confirmation_message_id: native.messageId,
          confirmation_at: nativeTime,
          confirmation_text_sha256: native.textSha256,
          status: 'APPROVED',
          record_type: 'IMPLEMENTATION_PLAN',
          approved_plan_sha256: sha,
          plan_ref: planRef,
          revision,
          scope,
          evidence_ref: confirmation.evidence_ref,
          evidence_sha256: evConfirmation.digest,
          review_evidence_ref: review.evidence_ref,
          review_evidence_sha256: evReview.digest,
        },
        // Refresh both timestamps so downstream staleness checks see a fresh
        // state regardless of which field they read.
        updatedAt: nowIso,
        timestamp: nowIso,
      };
    const result = require('../preflight-plan').verifyPlanPreflight({ root, planPath: planRef, stateSnapshot: candidate });
    if (!result.valid) throw new Error(`Preflight rejected handoff: ${result.errors.join('; ')}`);
    return workflow.writeWorkflowState({ projectRoot: root, target: 'opencode', skipLock: true, state: candidate });
  } finally {
    workflow.releaseWorkflowLock(lock);
  }
}

/**
 * F4: the one reader for an approval binding. The workflow gate and the
 * recorder must agree on what a recorded IMPLEMENTATION_PLAN approval is;
 * otherwise a revoked or mismatched approval can be valid in one place and
 * invalid in the other.
 *
 * @param {object|null} approval - the recorded approval binding
 * @param {string|null} planSha256 - the plan digest it must be bound to
 * @returns {string[]} problems; empty means the binding is valid
 */
function approvalBindingProblems(approval, planSha256) {
  if (!approval || typeof approval !== 'object') return ['approval record is missing'];
  const problems = [];
  if (approval.status !== 'APPROVED') problems.push(`approval status is ${JSON.stringify(approval.status)} (expected "APPROVED")`);
  if (approval.record_type !== 'IMPLEMENTATION_PLAN') {
    problems.push(`record_type is ${JSON.stringify(approval.record_type)} (expected "IMPLEMENTATION_PLAN")`);
  }
  if (!planSha256 || approval.approved_plan_sha256 !== planSha256) {
    problems.push('approved_plan_sha256 does not match the plan digest');
  }
  return problems;
}

module.exports = { recordApproval, approvalBindingProblems };

if (require.main === module) {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    process.stdout.write(`${JSON.stringify(recordApproval(input))}\n`);
  } catch (error) {
    console.error(`Approval handoff failed: ${error.message}`);
    process.exitCode = 1;
  }
}
