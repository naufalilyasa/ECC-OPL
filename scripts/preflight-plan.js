#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const workflowState = require('./lib/workflow-state');
const nativeConfirmation = require('./lib/native-confirmation');

function computeSha256(filePathOrBuffer) {
  const buf = Buffer.isBuffer(filePathOrBuffer) ? filePathOrBuffer : fs.readFileSync(filePathOrBuffer);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// The newest of the plan and review evidence mtimes. A confirmation message
// older than either cannot have been sent in response to this revision, so a
// directly written state cannot replay an older token for the same digest.
function nativeConfirmationCutoff(root, state) {
  let cutoff = 0;
  const candidates = [];
  if (state && state.plan && typeof state.plan.path === 'string') candidates.push(state.plan.path);
  if (state && state.review && typeof state.review.evidence_ref === 'string') candidates.push(state.review.evidence_ref);
  for (const rel of candidates) {
    if (!rel) continue;
    try {
      const stat = fs.statSync(path.isAbsolute(rel) ? rel : path.resolve(root, rel));
      if (stat.isFile()) cutoff = Math.max(cutoff, Math.floor(stat.mtimeMs));
    } catch {
      // Missing evidence is reported separately; it contributes no cutoff.
    }
  }
  return cutoff;
}

// Any state file inside the OpenCode workflows directory is on the OpenCode
// authorization path. A textual check is not enough: on case-insensitive
// filesystems (macOS/Windows), `.OPENCODE/workflows/ACTIVE.JSON` is the same
// file as `.opencode/workflows/active.json`. Canonicalize both sides before
// deciding, so a case or symlink variant cannot skip the target rule.
function isOpenCodeWorkflowStatePath(root, statePath) {
  const workflowsDir = path.resolve(root, '.opencode', 'workflows');
  const resolved = path.resolve(statePath);
  const inside = (base, target) => {
    const rel = path.relative(base, target);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  };
  if (inside(workflowsDir, resolved)) return true;
  try {
    const realWorkflows = fs.realpathSync.native(workflowsDir);
    let realState;
    try {
      realState = fs.realpathSync.native(resolved);
    } catch {
      // The state file may not exist yet; canonicalize its parent instead.
      realState = path.join(fs.realpathSync.native(path.dirname(resolved)), path.basename(resolved));
    }
    return inside(realWorkflows, realState);
  } catch {
    return false;
  }
}

function normalizePath(p) {
  if (typeof p !== 'string') return '';
  return p.replace(/\\/g, '/');
}

function assertContainedFile(root, file) {
  const base = fs.realpathSync(root);
  const rel = path.relative(path.resolve(root), path.resolve(file));
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('Path outside project');
  let current = base;
  for (const part of rel.split(path.sep)) {
    current = path.join(current, part);
    if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Symlink not allowed');
  }
  if (!fs.statSync(current).isFile()) throw new Error('Not a regular file');
}

// Allows a not-yet-created state file while still rejecting symlinked or
// outside-project paths, including broken symlinks and symlinked parents.
function assertContainedStatePath(root, file) {
  const base = fs.realpathSync(root);
  const rel = path.relative(path.resolve(root), path.resolve(file));
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error('Path outside project');
  let current = base;
  for (const part of rel.split(path.sep)) {
    current = path.join(current, part);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error && error.code === 'ENOENT') return;
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error('Symlink not allowed');
  }
}

const ACTIVE_PLAN_PHASES = ['drafting', 'draft', 'review', 'awaiting-approval', 'approved'];

const REQUIRED_PLAN_APPROVAL_TYPE = 'IMPLEMENTATION_PLAN';

/**
 * Digest of the authorization-relevant subset of a workflow state.
 * Used to prove that nothing relevant changed between verification and commit (A03).
 * Deliberately excludes volatile fields (timestamp, updatedAt, gates) so a legitimate
 * progress update is not mistaken for an authorization change.
 */
function authorizationFingerprint(state) {
  const pick = (v) => (v === undefined ? null : v);
  const subset = {
    workflow: pick(state && state.workflow),
    phase: pick(state && state.phase),
    ownership: Object.fromEntries(['workItem', 'workItemId', 'work_item', 'conversationId', 'target', 'worktreeId'].map(key => [key, pick(state && state[key])])),
    evidence_integrity: pick(state && state.evidence_integrity),
    plan: {
      path: pick(state && state.plan && state.plan.path),
      revision: pick(state && state.plan && state.plan.revision),
      sha256: pick(state && state.plan && state.plan.sha256),
      scope: pick(state && state.plan && state.plan.scope),
      readiness: pick(state && state.plan && state.plan.readiness),
    },
    review: {
      verdict: pick(state && state.review && state.review.verdict),
      reviewed_plan_sha256: pick(state && state.review && state.review.reviewed_plan_sha256),
      blockers_open: pick(state && state.review && state.review.blockers_open),
      evidence_ref: pick(state && state.review && state.review.evidence_ref),
      evidence_sha256: pick(state && state.review && state.review.evidence_sha256),
    },
    approval: {
      status: pick(state && state.approval && state.approval.status),
      record_type: pick(state && state.approval && state.approval.record_type),
      approved_plan_sha256: pick(state && state.approval && state.approval.approved_plan_sha256),
      evidence_ref: pick(state && state.approval && state.approval.evidence_ref),
      evidence_sha256: pick(state && state.approval && state.approval.evidence_sha256),
      approved_at: pick(state && state.approval && state.approval.approved_at),
      confirmation_source: pick(state && state.approval && state.approval.confirmation_source),
      confirmation_session_id: pick(state && state.approval && state.approval.confirmation_session_id),
      confirmation_message_id: pick(state && state.approval && state.approval.confirmation_message_id),
      confirmation_at: pick(state && state.approval && state.approval.confirmation_at),
      confirmation_text_sha256: pick(state && state.approval && state.approval.confirmation_text_sha256),
    },
    upstream: pick(state && state.plan && state.plan.upstream),
    prerequisites: pick(
      (state && state.prerequisites) !== undefined
        ? state.prerequisites
        : state && state.plan && state.plan.prerequisites,
    ),
  };
  return crypto.createHash('sha256').update(JSON.stringify(subset)).digest('hex');
}

function parsePlanHeader(content) {
  const metadata = {
    status: null,
    revision: null,
    readiness: null,
    scope: null,
    openBlockers: [],
  };

  if (typeof content !== 'string') return metadata;

  const lines = content.split('\n');
  const maxHeaderLines = Math.min(lines.length, 50);

  for (let i = 0; i < maxHeaderLines; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('## ') && !trimmed.toLowerCase().includes('metadata') && !trimmed.toLowerCase().includes('status')) {
      // Reached body section after header
      break;
    }

    // Check status e.g. **Status**: DRAFT, **Status:** APPROVED, status: APPROVED
    const statusMatch = trimmed.match(/^\*{0,2}status[:\*]{1,3}\s*([a-z0-9_-]+)/i);
    if (statusMatch && !metadata.status) {
      metadata.status = statusMatch[1].toUpperCase();
    }

    // Check revision e.g. **Revision**: r1, **Revision:** r2, revision: r2
    const revMatch = trimmed.match(/^\*{0,2}revision[:\*]{1,3}\s*([a-z0-9_.-]+)/i);
    if (revMatch && !metadata.revision) {
      metadata.revision = revMatch[1];
    }

    // Check readiness e.g. **Readiness**: READY_FOR_PLANNING, **Readiness:** READY
    const readyMatch = trimmed.match(/^\*{0,2}readiness[:\*]{1,3}\s*([a-z0-9_-]+)/i);
    if (readyMatch && !metadata.readiness) {
      metadata.readiness = readyMatch[1].toUpperCase();
    }

    // Check scope / milestone e.g. **Selected Milestone**: Milestone 1, **Scope:** REQ-...
    const scopeMatch = trimmed.match(/^\*{0,2}(?:selected milestone|scope)[:\*]{1,3}\s*(.+)$/i);
    if (scopeMatch && !metadata.scope) {
      metadata.scope = scopeMatch[1].replace(/^\*+|\*+$/g, '').trim();
    }

    // Check for structured blocker patterns e.g. [BLK-01: OPEN], [M-17: OPEN - Blocked], [PREREQ-1: BLOCKING]
    const blockerTagMatch = trimmed.match(/\[([a-z0-9_.-]+)\s*[:=-]\s*([^\]]+)\]/i);
    if (blockerTagMatch) {
      const tagId = blockerTagMatch[1].toUpperCase();
      const tagStatus = blockerTagMatch[2].toUpperCase();
      const isReconciled = /\b(RESOLVED|CLOSED|RECONCILED|ATTESTED|SETTLED|DONE|APPROVED)\b/.test(tagStatus);
      const isOpen = /\b(OPEN|BLOCKING|OWNER_DECISION_REQUIRED|UNRESOLVED|FAILED|BLOCKED)\b/.test(tagStatus);
      if (isOpen && !isReconciled) {
        metadata.openBlockers.push(`${tagId} (${blockerTagMatch[2].trim()})`);
      }
    } else {
      // Also check prose lines with blocker tags
      if (/\b(M-17|BLK-\d+|BLOCKER-[a-z0-9_-]+)\b/i.test(trimmed)) {
        const isReconciled = /\b(RESOLVED|CLOSED|RECONCILED|ATTESTED|SETTLED)\b/i.test(trimmed);
        const isOpen = /\b(OPEN|BLOCKING|OWNER_DECISION_REQUIRED|UNRESOLVED|MISMATCH)\b/i.test(trimmed);
        if (isOpen && !isReconciled) {
          metadata.openBlockers.push(trimmed);
        }
      }
    }
  }

  return metadata;
}

const NON_EXECUTABLE_PLAN_STATUSES = new Set([
  'DRAFT', 'BLOCKED', 'CANCELLED', 'NEEDS_RESEARCH', 'NEEDS_CLARIFICATION', 'EXPLORATORY',
]);

/**
 * Strict, field-by-field header validation for freeze-time use.
 *
 * `parsePlanHeader` stays lenient because it also reads legacy artifacts. This
 * check is the narrow gate used before a plan digest is frozen into workflow
 * state: it names every missing or non-executable field so the planner can fix
 * the plan instead of discovering the gap at approval time.
 *
 * @param {string} content - whole plan file content
 * @param {{ requireExecutable?: boolean }} [options]
 * @returns {{ ok: boolean, header: object, errors: string[] }}
 */
function validatePlanHeader(content, options = {}) {
  const header = parsePlanHeader(content);
  if (typeof content !== 'string' || content.trim() === '') {
    return { ok: false, header, errors: ['Plan content is empty; no header can be parsed.'] };
  }

  const requireExecutable = options.requireExecutable !== false;
  const errors = [];

  if (!header.status) {
    errors.push('Missing **Status** in the first 50 lines (for example "**Status**: READY_FOR_REVIEW").');
  } else if (NON_EXECUTABLE_PLAN_STATUSES.has(header.status)) {
    errors.push(`Plan header **Status** is "${header.status}"; set a reviewable status such as READY_FOR_REVIEW before freeze.`);
  }

  if (!header.revision) {
    errors.push('Missing **Revision** in the first 50 lines (for example "**Revision**: r1").');
  }

  if (!header.scope) {
    errors.push('Missing **Scope** in the first 50 lines; state one exact sentence of what changes and what does not.');
  }

  if (!header.readiness) {
    errors.push('Missing **Readiness** in the first 50 lines; freeze requires "**Readiness**: READY_FOR_EXECUTION".');
  } else if (requireExecutable && header.readiness !== 'READY_FOR_EXECUTION') {
    errors.push(`Plan header **Readiness** is "${header.readiness}"; freeze requires READY_FOR_EXECUTION.`);
  }

  if (header.openBlockers.length > 0) {
    errors.push(`Plan header has unresolved blocker(s): ${header.openBlockers.join(', ')}. Reconcile each tag before freeze.`);
  }

  return { ok: errors.length === 0, header, errors };
}

/**
 * AR2-03: parse the `## Validation` section of a plan. Each runnable line may
 * pin the GREEN event it will produce:
 *
 *   node --test tests/x.test.js   # expected: exit 0; evidence: <path>; green: task=<id> tests=<ids> at=<ISO> sha256=<digest>
 *
 * The pin is read literally: no placeholder is substituted and no command text
 * is rewritten. A value that is not a placeholder is validated (`at` must be a
 * timestamp, `sha256` a 64-hex digest); a placeholder is kept verbatim so the
 * documented template itself round-trips.
 */
function parseValidationLines(content) {
  const lines = [];
  if (typeof content !== 'string') return lines;
  let inValidation = false;
  let inFence = false;
  for (const raw of content.split('\n')) {
    const trimmed = raw.trim();
    if (!inValidation) {
      if (/^##\s+Validation\b/i.test(trimmed)) inValidation = true;
      continue;
    }
    if (/^##\s+/.test(trimmed)) break;
    if (/^```/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence || trimmed === '' || trimmed.startsWith('#')) continue;
    const [commandPart, ...annotationParts] = raw.split('#');
    const command = commandPart.trim();
    if (command === '') continue;
    const annotation = annotationParts.join('#').trim();
    const greenMatch = /(?:^|[;\s])green:\s*(.+)$/i.exec(annotation);
    const green = {};
    if (greenMatch) {
      for (const token of greenMatch[1].trim().split(/\s+/)) {
        const pair = /^([a-z][a-z0-9_]*)=(.+)$/i.exec(token);
        if (pair) green[pair[1].toLowerCase()] = pair[2];
      }
    }
    lines.push({
      line: raw,
      command,
      annotation,
      green: greenMatch
        ? { task: green.task ?? null, tests: green.tests ?? null, at: green.at ?? null, sha256: green.sha256 ?? null }
        : null,
      problems: [],
    });
  }
  return lines;
}

const isPlaceholder = value => /^[<{].*[>}]$/.test(String(value).trim());

/**
 * FINAL-01: the applicable task inventory of an authorized plan. A task is one
 * `Task <n>` heading; its identity is `T<n>` (the same prefix the requirement ids
 * use) and its slug is the kebab-case title. A plan that declares no tasks has
 * no inventory, so the selected slug cannot be checked against one.
 */
const PLAN_TASK_RE = /^#{2,4}\s+Task\s+(\d+)\b[:\s-]*(.*)$/i;
const kebab = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

function applicablePlanTasks(planText) {
  const tasks = [];
  for (const line of String(planText ?? '').split(/\r?\n/)) {
    const match = PLAN_TASK_RE.exec(line);
    if (!match) continue;
    const title = match[2].replace(/\[REQ:[^\]]*\]/gi, '').trim();
    tasks.push({ id: `T${match[1]}`, number: Number(match[1]), title, slug: kebab(title) });
  }
  return tasks;
}

function taskSlugMatches(slug, task) {
  const value = String(slug ?? '').trim().toLowerCase();
  if (!value) return false;
  const n = task.number;
  return value === `t${n}` || value === `task-${n}` || value === task.slug
    || value === `task-${n}-${task.slug}`
    || value.startsWith(`t${n}-`) || value.startsWith(`task-${n}-`);
}

/** Problems that make a validation line unusable as a pinned GREEN event. */
function validationLineProblems(lines) {
  const problems = [];
  if (!Array.isArray(lines) || lines.length === 0) {
    problems.push('The Validation section has no runnable command line.');
    return problems;
  }
  for (const entry of lines) {
    if (!entry.green) {
      problems.push(`Validation line has no pinned GREEN event (green: task=... tests=... at=... sha256=...): ${entry.command}`);
      continue;
    }
    for (const field of ['task', 'tests', 'at', 'sha256']) {
      const value = entry.green[field];
      if (value === null || String(value).trim() === '') {
        problems.push(`GREEN pin is missing "${field}": ${entry.command}`);
      }
    }
    if (entry.green.at && !isPlaceholder(entry.green.at) && !Number.isFinite(Date.parse(entry.green.at))) {
      problems.push(`GREEN pin "at" is not a timestamp: ${entry.green.at}`);
    }
    if (entry.green.sha256 && !isPlaceholder(entry.green.sha256) && !/^[a-f0-9]{64}$/i.test(entry.green.sha256)) {
      problems.push(`GREEN pin "sha256" is not a 64-hex digest: ${entry.green.sha256}`);
    }
  }
  return problems;
}

/**
 * Deterministically verify plan preflight integrity.
 *
 * @param {object} options
 * @param {string} [options.root] - Project root directory (defaults to process.cwd())
 * @param {string} options.planPath - Path to target plan file
 * @param {string} [options.statePath] - Path to active.json workflow state
 * @returns {object} { valid: boolean, plan: object|null, review: object|null, approval: object|null, prerequisites: Array, errors: string[] }
 */
function verifyPlanPreflight(options = {}) {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const planPath = options.planPath;
  const statePath = options.statePath || path.join(root, '.opencode', 'workflows', 'active.json');
  const isOpenCodeStatePath = isOpenCodeWorkflowStatePath(root, statePath);

  const errors = [];

  // 1. Check planPath argument
  if (!planPath || typeof planPath !== 'string' || planPath.trim() === '') {
    errors.push('No plan path provided.');
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  // Resolve plan file and check existence
  const resolvedPlan = path.isAbsolute(planPath) ? path.normalize(planPath) : path.resolve(root, planPath);

  if (!fs.existsSync(resolvedPlan)) {
    errors.push(`Plan file does not exist: "${resolvedPlan}"`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  let stat;
  try {
    stat = fs.statSync(resolvedPlan);
  } catch (err) {
    errors.push(`Cannot stat plan file "${resolvedPlan}": ${err.message}`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  if (!stat.isFile()) {
    errors.push(`Plan path is not a regular file: "${resolvedPlan}"`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  if (stat.size === 0) {
    errors.push(`Plan file is empty (0 bytes): "${resolvedPlan}"`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  // Symlink & realpath containment check (anti-escape)
  try {
    const realRoot = fs.realpathSync(root);
    const realPlan = fs.realpathSync(resolvedPlan);
    const relReal = normalizePath(path.relative(realRoot, realPlan));
    if (relReal.startsWith('../') || path.isAbsolute(relReal)) {
      errors.push(`Plan path escapes project root via symlink or directory traversal: "${resolvedPlan}"`);
      return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
    }
  } catch (err) {
    errors.push(`Failed to resolve realpath for plan: ${err.message}`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  // Canonical relative path against project root
  const relPlanPath = normalizePath(path.relative(root, resolvedPlan));
  if (relPlanPath.startsWith('../') || path.isAbsolute(relPlanPath)) {
    errors.push(`Plan path is outside project root: "${resolvedPlan}"`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  // Read content in single buffer read
  let planBuf, planContent;
  try {
    planBuf = fs.readFileSync(resolvedPlan);
    planContent = planBuf.toString('utf8');
  } catch (err) {
    errors.push(`Cannot read plan file "${resolvedPlan}": ${err.message}`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  if (planContent.trim().length === 0) {
    errors.push(`Plan file contains only whitespace: "${resolvedPlan}"`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors };
  }

  const computedDigest = crypto.createHash('sha256').update(planBuf).digest('hex');
  const planHeaderMeta = parsePlanHeader(planContent);

  // Check plan-level status from header
  const invalidHeaderStatuses = ['DRAFT', 'BLOCKED', 'CANCELLED', 'NEEDS_RESEARCH', 'NEEDS_CLARIFICATION', 'EXPLORATORY'];
  if (planHeaderMeta.status && invalidHeaderStatuses.includes(planHeaderMeta.status)) {
    errors.push(`Plan artifact header status is "${planHeaderMeta.status}" (must be reviewed and approved before execution).`);
  }

  if (planHeaderMeta.readiness && ['BLOCKED', 'DRAFT', 'CANCELLED', 'NEEDS_RESEARCH', 'NOT_READY'].includes(planHeaderMeta.readiness)) {
    errors.push(`Plan artifact header readiness is "${planHeaderMeta.readiness}" (must be ready for execution).`);
  }

  // Check if open blockers exist in header
  if (planHeaderMeta.openBlockers.length > 0) {
    errors.push(`Plan contains unresolved blocker(s): ${planHeaderMeta.openBlockers.join(', ')}.`);
  }

  // 2. Check workflow state file
  if (options.stateSnapshot === undefined && !fs.existsSync(statePath)) {
    errors.push(`Workflow state file does not exist: "${statePath}"`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors, computedDigest, relPlanPath };
  }

  let rawState;
  try {
    rawState = options.stateSnapshot === undefined ? fs.readFileSync(statePath, 'utf8') : JSON.stringify(options.stateSnapshot);
  } catch (err) {
    errors.push(`Cannot read workflow state file "${statePath}": ${err.message}`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors, computedDigest, relPlanPath };
  }

  if (rawState.trim().length === 0) {
    errors.push(`Workflow state file is empty: "${statePath}"`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors, computedDigest, relPlanPath };
  }

  let state;
  try {
    state = JSON.parse(rawState);
  } catch (err) {
    errors.push(`Failed to parse workflow state JSON: ${err.message}`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors, computedDigest, relPlanPath };
  }

  // Check top-level type
  if (state === null || typeof state !== 'object' || Array.isArray(state)) {
    errors.push(`Workflow state must be a valid JSON object (found: ${state === null ? 'null' : Array.isArray(state) ? 'array' : typeof state}).`);
    return { valid: false, plan: null, review: null, approval: null, prerequisites: [], errors, computedDigest, relPlanPath };
  }

  // 3. Check workflow and phase for initial plan-linked execution
  if (!state.workflow || typeof state.workflow !== 'string') {
    errors.push('Workflow state lacks "workflow" property.');
  } else if (state.workflow !== 'plan') {
    errors.push(`Invalid workflow state: expected workflow "plan", found "${state.workflow}". Initial plan-linked start requires active "plan" workflow.`);
  }

  const unapprovedPhases = new Set(['drafting', 'draft', 'review', 'awaiting-approval', 'done', 'cancelled']);
  if (!state.phase || typeof state.phase !== 'string') {
    errors.push('Workflow state lacks "phase" property.');
  } else if (state.phase !== 'approved') {
    if (unapprovedPhases.has(state.phase)) {
      errors.push(`Workflow state phase is "${state.phase}" (expected "approved"). Plan must be reviewed and approved before execution start.`);
    } else {
      errors.push(`Invalid workflow phase: "${state.phase}". Expected "approved".`);
    }
  }

  // Check timestamp validity and staleness (12-hour limit)
  const timestampToCheck = state.timestamp || state.updatedAt;
  // A02: a future-dated state is not evidence of anything; allow only clock skew.
  const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
  const assertNotFuture = (iso, label) => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms) || ms - Date.now() <= MAX_CLOCK_SKEW_MS) return;
    errors.push(`${label} is in the future ("${iso}"). Future-dated timestamps are not accepted as approval evidence.`);
  };
  if (!timestampToCheck || typeof timestampToCheck !== 'string') {
    errors.push('Workflow state lacks valid "timestamp" property.');
  } else {
    const updatedMs = Date.parse(timestampToCheck);
    if (!Number.isFinite(updatedMs)) {
      errors.push(`Workflow state timestamp is malformed: "${timestampToCheck}".`);
    } else if (Date.now() - updatedMs > 12 * 60 * 60 * 1000) {
      errors.push('Workflow state is stale (> 12 hours since last update). Re-validation required.');
    } else {
      assertNotFuture(timestampToCheck, 'Workflow state timestamp');
    }
  }

  // 4. Check plan binding in state
  if (!state.plan || typeof state.plan !== 'object' || Array.isArray(state.plan)) {
    errors.push('Workflow state lacks "plan" metadata object.');
  } else {
    // Required path
    if (!state.plan.path || typeof state.plan.path !== 'string' || state.plan.path.trim() === '') {
      errors.push('Workflow state "plan.path" is missing or empty.');
    } else {
      const statePlanPath = normalizePath(state.plan.path.trim());
      // Strict canonical relative path equality — NO suffix matching
      if (statePlanPath !== relPlanPath) {
        errors.push(`State plan path mismatch: expected exact canonical path "${relPlanPath}", found "${statePlanPath}".`);
      }
    }

    // Required revision
    if (!state.plan.revision || typeof state.plan.revision !== 'string' || state.plan.revision.trim() === '') {
      errors.push('Workflow state "plan.revision" is missing or empty (cannot default revision).');
    } else if (planHeaderMeta.revision && planHeaderMeta.revision !== state.plan.revision) {
      errors.push(`Revision mismatch: plan artifact header states "${planHeaderMeta.revision}" while state declares "${state.plan.revision}".`);
    }

    // Required sha256 hex digest
    if (!state.plan.sha256 || typeof state.plan.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(state.plan.sha256)) {
      errors.push('Workflow state "plan.sha256" is missing or not a valid 64-character SHA-256 hex digest.');
    } else if (state.plan.sha256 !== computedDigest) {
      errors.push(`State plan digest mismatch: expected current on-disk hash "${computedDigest}", found state hash "${state.plan.sha256}".`);
    }

    // Required scope
    const declaredScope = state.plan.scope || planHeaderMeta.scope;
    if (!declaredScope || typeof declaredScope !== 'string' || declaredScope.trim() === '') {
      errors.push('Plan scope is missing. Explicit scope (e.g. milestone-1 or feature scope) is required.');
    } else if (planHeaderMeta.scope && typeof state.plan.scope === 'string'
      && planHeaderMeta.scope.trim().toLowerCase() !== state.plan.scope.trim().toLowerCase()) {
      // A02: the artifact and the state must agree on which milestone/scope is authorised.
      errors.push(
        `Scope contradiction: plan artifact header declares "${planHeaderMeta.scope.trim()}" ` +
        `while state declares "${state.plan.scope.trim()}".`,
      );
    }

    // Required readiness allowlist: only READY_FOR_EXECUTION
    const allowlistedReadiness = ['READY_FOR_EXECUTION'];
    if (!state.plan.readiness || typeof state.plan.readiness !== 'string') {
      errors.push('Workflow state lacks explicit "plan.readiness" (must be "READY_FOR_EXECUTION").');
    } else {
      const r = state.plan.readiness.trim().toUpperCase();
      if (!allowlistedReadiness.includes(r)) {
        errors.push(`Plan readiness in state is "${r}". Only "${allowlistedReadiness.join(', ')}" is eligible for execution start.`);
      }
    }

    // Upstream declaration check
    if (state.plan.upstream === undefined) {
      errors.push('Workflow state lacks explicit "plan.upstream" declaration (must declare upstream references or explicit null/none).');
    } else if (state.plan.upstream !== null && (typeof state.plan.upstream !== 'object' || Array.isArray(state.plan.upstream))) {
      errors.push('Plan upstream must be an object or explicit null.');
    } else if (state.plan.upstream && typeof state.plan.upstream === 'object') {
      for (const key of ['prd', 'research']) {
        if (state.plan.upstream[key] !== undefined && (typeof state.plan.upstream[key] !== 'string' || !state.plan.upstream[key].trim())) errors.push(`Invalid upstream ${key} reference.`);
      }
      // Check upstream PRD if declared
      if (state.plan.upstream.prd && typeof state.plan.upstream.prd === 'string') {
        const prdResolved = path.isAbsolute(state.plan.upstream.prd)
          ? state.plan.upstream.prd
          : path.resolve(root, state.plan.upstream.prd);

        if (!fs.existsSync(prdResolved)) {
          errors.push(`Referenced upstream PRD does not exist: "${state.plan.upstream.prd}".`);
        } else {
          try {
            const prdBuf = fs.readFileSync(prdResolved);
            const prdContent = prdBuf.toString('utf8');
            const prdDigest = crypto.createHash('sha256').update(prdBuf).digest('hex');

            if (state.plan.upstream.prd_sha256 && state.plan.upstream.prd_sha256 !== prdDigest) {
              errors.push(`Upstream PRD hash mismatch: expected "${prdDigest}", found "${state.plan.upstream.prd_sha256}".`);
            }

            // Check if upstream PRD is approved
            const prdStatusMatch = prdContent.match(/^\*{0,2}status[:\*]{1,3}\s*([a-z0-9_-]+)/im);
            if (prdStatusMatch) {
              const prdStatus = prdStatusMatch[1].toUpperCase();
              if (prdStatus !== 'APPROVED') {
                errors.push(`Upstream PRD status is "${prdStatus}" (must be "APPROVED" for execution start).`);
              }
            }
          } catch (err) {
            errors.push(`Failed to read upstream PRD "${state.plan.upstream.prd}": ${err.message}`);
          }
        }
      }

      // A02: a declared upstream research artifact must still permit execution. Blocked or
      // cancelled research that covers the plan's scope silently allowed implementation start.
      if (state.plan.upstream.research && typeof state.plan.upstream.research === 'string') {
        const researchResolved = path.isAbsolute(state.plan.upstream.research)
          ? state.plan.upstream.research
          : path.resolve(root, state.plan.upstream.research);

        if (!fs.existsSync(researchResolved)) {
          errors.push(`Referenced upstream research does not exist: "${state.plan.upstream.research}".`);
        } else {
          try {
            const researchContent = fs.readFileSync(researchResolved).toString('utf8');
            const researchStatusMatch = researchContent.match(/^\*{0,2}status[:\*]{1,3}\s*([a-z0-9_-]+)/im);
            if (researchStatusMatch) {
              const researchStatus = researchStatusMatch[1].toUpperCase();
              const blocking = ['BLOCKED', 'CANCELLED', 'NEEDS_RESEARCH'];
              if (blocking.includes(researchStatus)) {
                errors.push(
                  `Upstream research status is "${researchStatus}". ` +
                  `Execution start requires research that is not blocked for the plan's scope.`,
                );
              }
            }
            if (typeof state.plan.upstream.research_status === 'string') {
              const declared = state.plan.upstream.research_status.trim().toUpperCase();
              if (['BLOCKED', 'CANCELLED', 'NEEDS_RESEARCH'].includes(declared)) {
                errors.push(`State declares upstream research_status "${declared}", which blocks execution start.`);
              }
            }
          } catch (err) {
            errors.push(`Failed to read upstream research "${state.plan.upstream.research}": ${err.message}`);
          }
        }
      }
    }
  }

  // Legacy records without the marker or either hash retain existing checks.
  // Any partially hash-bound record must supply both hashes.
  const itemPath = /^\.ecc-opl\/work-items\/([^/]+)\/plan\//.exec(relPlanPath);
  const bindings = [state.workItem, state.workItemId, state.work_item].filter(value => value !== undefined);
  if (itemPath && (bindings.length === 0 || bindings.some(value => value !== itemPath[1]))) errors.push('Work-item plan binding missing or inconsistent.');
  const hashBound = Boolean(itemPath || bindings.length || state.evidence_integrity !== undefined || state.review?.evidence_sha256 !== undefined || state.approval?.evidence_sha256 !== undefined);
  if (state.evidence_integrity !== undefined && state.evidence_integrity !== 'sha256-v1') errors.push('Unknown evidence integrity mode.');
  const checkEvidenceDigest = (bytes, value, label) => {
    if (hashBound && (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value) || computeSha256(bytes) !== value)) {
      errors.push(`${label} evidence digest missing, malformed or mismatched.`);
    }
  };
  const readEvidenceBytes = ref => {
    if (hashBound) {
      if (typeof ref !== 'string' || path.isAbsolute(ref)) throw new Error('Evidence must be project-relative');
      const base = fs.realpathSync(root);
      const resolved = path.resolve(base, ref);
      const rel = normalizePath(path.relative(base, resolved));
      if (!rel || rel === '..' || rel.startsWith('../')) throw new Error('Evidence outside project');
      if (itemPath && !rel.startsWith(`.ecc-opl/work-items/${itemPath[1]}/`)) throw new Error('Evidence outside bound work item');
      let current = base;
      for (const part of rel.split('/')) {
        current = path.join(current, part);
        if (fs.lstatSync(current).isSymbolicLink()) throw new Error('Evidence symlink not allowed');
      }
      if (!fs.statSync(resolved).isFile()) throw new Error('Evidence is not a file');
      return fs.readFileSync(resolved);
    }
    return fs.readFileSync(path.isAbsolute(ref) ? ref : path.resolve(root, ref));
  };
  // 5. Check technical review record
  if (!state.review || typeof state.review !== 'object' || Array.isArray(state.review)) {
    errors.push('Workflow state lacks "review" object.');
  } else {
    // Verdict must be APPROVE
    if (!state.review.verdict || typeof state.review.verdict !== 'string') {
      errors.push('Workflow state lacks "review.verdict".');
    } else if (state.review.verdict !== 'APPROVE') {
      errors.push(`Plan review verdict is not APPROVE (found: "${state.review.verdict}"). Technical review must pass before execution.`);
    }

    // Reviewed digest must be present, valid, and match computedDigest
    if (!state.review.reviewed_plan_sha256 || typeof state.review.reviewed_plan_sha256 !== 'string' || state.review.reviewed_plan_sha256.trim() === '') {
      errors.push('Workflow state lacks "review.reviewed_plan_sha256".');
    } else if (state.review.reviewed_plan_sha256 !== computedDigest) {
      errors.push(`Reviewed plan digest does not match current plan bytes: expected "${computedDigest}", found "${state.review.reviewed_plan_sha256}".`);
    }

    // blockers_open must be integer zero
    if (state.review.blockers_open === undefined || state.review.blockers_open === null) {
      errors.push('Workflow state lacks "review.blockers_open".');
    } else if (typeof state.review.blockers_open !== 'number' || !Number.isInteger(state.review.blockers_open)) {
      errors.push(`"review.blockers_open" must be an integer (found: ${typeof state.review.blockers_open} "${state.review.blockers_open}").`);
    } else if (state.review.blockers_open !== 0) {
      errors.push(`Plan has ${state.review.blockers_open} unresolved material blocker(s). All material blockers must be resolved before execution.`);
    }

    // Review evidence is REQUIRED: a matching hash alone does not prove an APPROVE decision (A01).
    if (!state.review.evidence_ref || typeof state.review.evidence_ref !== 'string' || state.review.evidence_ref.trim() === '') {
      errors.push('Workflow state lacks "review.evidence_ref". Review evidence is required for plan-linked execution.');
    } else {
      const reviewDocPath = path.isAbsolute(state.review.evidence_ref)
        ? state.review.evidence_ref
        : path.resolve(root, state.review.evidence_ref);
      if (!fs.existsSync(reviewDocPath)) {
        errors.push(`Review evidence file does not exist: "${state.review.evidence_ref}".`);
      } else {
        try {
          const revBytes = readEvidenceBytes(state.review.evidence_ref);
          const revContent = revBytes.toString('utf8');
          checkEvidenceDigest(revBytes, state.review.evidence_sha256, 'Review');
          if (revContent.trim() === '') {
            errors.push(`Review evidence file "${state.review.evidence_ref}" is empty.`);
          }
          // A recorded non-APPROVE decision cannot be overridden by a matching hash.
          if (/\bREQUEST_CHANGES\b|\bREJECTED?\b/i.test(revContent)) {
            errors.push(`Review evidence file "${state.review.evidence_ref}" records a non-APPROVE decision (REQUEST_CHANGES/REJECTED).`);
          }
          // If the document cites any plan digest, it must cite the current one.
          const hashMatches = revContent.match(/[a-f0-9]{64}/gi) || [];
          if (hashMatches.length > 0 && !hashMatches.some(h => h.toLowerCase() === computedDigest.toLowerCase())) {
            errors.push(`Review evidence file "${state.review.evidence_ref}" does not reference current plan hash "${computedDigest}".`);
          }
        } catch (err) {
          errors.push(`Cannot read review evidence file "${state.review.evidence_ref}": ${err.message}`);
        }
      }
    }
  }

  // 6. Check owner approval record (NO legacy boolean synthesis)
  if (!state.approval || typeof state.approval !== 'object' || Array.isArray(state.approval)) {
    errors.push('Workflow state lacks "approval" metadata object. Legacy "gates.approved: true" alone cannot authorize plan-linked execution.');
  } else {
    // Approval status must be APPROVED
    if (!state.approval.status || typeof state.approval.status !== 'string') {
      errors.push('Workflow state lacks "approval.status".');
    } else if (state.approval.status !== 'APPROVED') {
      errors.push(`Plan approval status is not APPROVED (found: "${state.approval.status}"). Explicit owner approval is required.`);
    }

    // Approved plan digest must be present, valid, and match computedDigest
    if (!state.approval.approved_plan_sha256 || typeof state.approval.approved_plan_sha256 !== 'string' || state.approval.approved_plan_sha256.trim() === '') {
      errors.push('Workflow state lacks "approval.approved_plan_sha256".');
    } else if (state.approval.approved_plan_sha256 !== computedDigest) {
      errors.push(`Approved plan digest does not match current plan bytes: expected "${computedDigest}", found "${state.approval.approved_plan_sha256}". Plan was modified post-approval.`);
    }

    // Approval record type is REQUIRED (A01/A06): a PRD or product approval cannot authorize
    // plan-linked implementation, even when it carries a matching plan hash.
    if (!state.approval.record_type || state.approval.record_type !== REQUIRED_PLAN_APPROVAL_TYPE) {
      errors.push(`"approval.record_type" must be "${REQUIRED_PLAN_APPROVAL_TYPE}" (found: "${state.approval.record_type === undefined ? 'absent' : state.approval.record_type}"). A PRD or product approval cannot authorize plan-linked implementation.`);
    }

    // A02: approval timestamps must be real, parseable and not future-dated.
    if (state.approval.approved_at !== undefined) {
      if (typeof state.approval.approved_at !== 'string' || !Number.isFinite(Date.parse(state.approval.approved_at))) {
        errors.push(`"approval.approved_at" is not a valid timestamp (found: "${String(state.approval.approved_at)}").`);
      } else {
        assertNotFuture(state.approval.approved_at, 'Approval timestamp (approval.approved_at)');
      }
    }

    // Owner approval evidence is REQUIRED (A01).
    if (!state.approval.evidence_ref || typeof state.approval.evidence_ref !== 'string' || state.approval.evidence_ref.trim() === '') {
      errors.push('Workflow state lacks "approval.evidence_ref". Owner approval evidence is required for plan-linked execution.');
    } else {
      const appDocPath = path.isAbsolute(state.approval.evidence_ref)
        ? state.approval.evidence_ref
        : path.resolve(root, state.approval.evidence_ref);
      if (!fs.existsSync(appDocPath)) {
        errors.push(`Approval evidence file does not exist: "${state.approval.evidence_ref}".`);
      } else {
        try {
          const appBytes = readEvidenceBytes(state.approval.evidence_ref);
          const appContent = appBytes.toString('utf8');
          checkEvidenceDigest(appBytes, state.approval.evidence_sha256, 'Approval');
          if (appContent.trim() === '') {
            errors.push(`Approval evidence file "${state.approval.evidence_ref}" is empty.`);
          }
          // If the approval document cites a plan digest, it must cite the current one.
          const appHashes = appContent.match(/[a-f0-9]{64}/gi) || [];
          if (appHashes.length > 0 && !appHashes.some(h => h.toLowerCase() === computedDigest.toLowerCase())) {
            errors.push(`Approval evidence file "${state.approval.evidence_ref}" cites a different plan digest than "${computedDigest}".`);
          }
          // The approval document must identify THIS implementation plan. A generic approval,
          // or a PRD/product approval, carries none of these and cannot authorize linked coding.
          const citesDigest = appHashes.some(h => h.toLowerCase() === computedDigest.toLowerCase());
          const citesPath = typeof relPlanPath === 'string' && relPlanPath !== '' && appContent.includes(relPlanPath);
          const citesRevision =
            typeof state.plan.revision === 'string' &&
            state.plan.revision.trim() !== '' &&
            appContent.includes(state.plan.revision);
          if (!citesDigest && !citesPath && !citesRevision) {
            errors.push(`Approval evidence file "${state.approval.evidence_ref}" does not identify the implementation plan (none of: plan digest, plan path "${relPlanPath}", revision "${state.plan.revision}"). A PRD or generic approval cannot authorize plan-linked implementation.`);
          }
        } catch (err) {
          errors.push(`Cannot read approval evidence file "${state.approval.evidence_ref}": ${err.message}`);
        }
      }
    }

    // OpenCode implementation approval must be derived from an actual
    // user-role message in the native session store. A cooperative evidence
    // file alone, an assistant message, or a tool result is not sufficient.
    // The active state path is OpenCode's; an approved plan there must declare
    // its runtime target so an absent or foreign target cannot skip the check.
    if (state.approval.status === 'APPROVED' && (isOpenCodeStatePath || state.target === 'opencode')) {
      if (state.target !== 'opencode') {
        errors.push(
          `Approved plan state at the OpenCode state path must declare "target": "opencode" (found: ${state.target === undefined ? 'missing' : JSON.stringify(state.target)}).`,
        );
      } else {
        try {
          nativeConfirmation.verifyRecordedConfirmation({
            root,
            state,
            notBefore: nativeConfirmationCutoff(root, state),
          });
        } catch (err) {
          errors.push(`Native owner confirmation invalid: ${err.message}`);
        }
      }
    }
  }

  // 7. Check prerequisites collection
  let prereqs = null;
  if (state.prerequisites !== undefined && state.plan?.prerequisites !== undefined) {
    if (JSON.stringify(state.prerequisites) !== JSON.stringify(state.plan.prerequisites)) {
      errors.push('Conflicting prerequisite collections between state.prerequisites and state.plan.prerequisites.');
    }
  }
  prereqs = state.prerequisites || (state.plan && state.plan.prerequisites) || [];

  if (prereqs !== null) {
    if (!Array.isArray(prereqs)) {
      errors.push('Prerequisites collection must be an array.');
    } else {
      const seenIds = new Set();
      const validStages = ['execution', 'planning', 'production'];
      const validStatuses = ['OPEN', 'RESOLVED', 'BLOCKED', 'CLOSED'];

      for (let i = 0; i < prereqs.length; i++) {
        const item = prereqs[i];
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          errors.push(`Prerequisite at index ${i} is not a valid object.`);
          continue;
        }

        if (!item.id || typeof item.id !== 'string' || item.id.trim() === '') {
          errors.push(`Prerequisite at index ${i} lacks valid "id".`);
          continue;
        }

        const id = item.id.trim();
        if (seenIds.has(id)) {
          errors.push(`Duplicate prerequisite ID detected: "${id}".`);
        }
        seenIds.add(id);

        const stage = item.stage_blocked ? String(item.stage_blocked).toLowerCase() : 'execution';
        if (!validStages.includes(stage)) {
          errors.push(`Prerequisite "${id}" has invalid stage_blocked: "${item.stage_blocked}".`);
        }

        const status = item.status ? String(item.status).toUpperCase() : 'OPEN';
        if (!validStatuses.includes(status)) {
          errors.push(`Prerequisite "${id}" has invalid status: "${item.status}".`);
        }

        const isUnresolved = status === 'OPEN' || status === 'BLOCKED';
        const isExecutionBlocker = stage === 'execution' || stage === 'planning';
        if (isUnresolved && isExecutionBlocker) {
          errors.push(`Open execution prerequisite "${id}": ${item.description || 'unresolved prerequisite'}.`);
        }
      }
    }
  }

  const valid = errors.length === 0;

  return {
    valid,
    plan: valid
      ? {
          path: relPlanPath,
          sha256: computedDigest,
          revision: state.plan.revision,
          scope: state.plan.scope || planHeaderMeta.scope,
          readiness: state.plan.readiness,
          upstream: state.plan.upstream || null,
        }
      : null,
    review: valid ? state.review : null,
    approval: valid ? state.approval : null,
    prerequisites: valid ? (prereqs || []) : [],
    stateFingerprint: valid ? authorizationFingerprint(state) : null,
    errors,
  };
}

/**
 * Production state transition function: atomically moves active.json from approved plan to TDD RED phase.
 *
 * @param {object} options
 * @param {string} [options.root] - Project root directory
 * @param {string} options.planPath - Target plan file path
 * @param {string} [options.statePath] - Active workflow state file path
 * @returns {object} { success: boolean, state: object|null, errors: string[] }
 */
function transitionToTdd(options = {}) {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const statePath = options.statePath || path.join(root, '.opencode', 'workflows', 'active.json');
  const lockPath = workflowState.resolveWorkflowLockPath(statePath);
  workflowState.acquireWorkflowLock(lockPath);
  try {
    if (options.stateSnapshot !== undefined) throw new Error('Transition does not accept caller-supplied state snapshots');
    return transitionToTddLocked(options);
  } finally {
    workflowState.releaseWorkflowLock(lockPath);
  }
}

function transitionToTddLocked(options = {}) {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const planPath = options.planPath;
  const statePath = options.statePath || path.join(root, '.opencode', 'workflows', 'active.json');
  try {
    assertContainedFile(root, statePath);
    assertContainedFile(root, path.resolve(root, options.planPath || ''));
  } catch (error) { return { success: false, state: null, errors: [error.message] }; }

  // Step 1: Deterministic preflight verification of snapshot
  const preflight = verifyPlanPreflight({ root, planPath, statePath });
  if (!preflight.valid) {
    return {
      success: false,
      state: null,
      errors: preflight.errors,
    };
  }

  // Step 2: Concurrency check & re-read state before commit
  let currentStateRaw;
  try {
    currentStateRaw = fs.readFileSync(statePath, 'utf8');
  } catch (err) {
    return {
      success: false,
      state: null,
      errors: [`Cannot read state file prior to commit: ${err.message}`],
    };
  }

  let currentState;
  try {
    currentState = JSON.parse(currentStateRaw);
  } catch (err) {
    return {
      success: false,
      state: null,
      errors: [`Corrupted state file prior to commit: ${err.message}`],
    };
  }

  // Full authorization snapshot must be unchanged since verification (A03). Comparing only
  // `phase` + `plan.sha256` let a REVOKED approval or a REQUEST_CHANGES review through, after
  // which the commit restored the stale preflight snapshot.
  if (authorizationFingerprint(currentState) !== preflight.stateFingerprint) {
    return {
      success: false,
      state: null,
      errors: ['Authorization snapshot changed between verification and commit (plan, review, approval, scope, upstream or prerequisites). Transition aborted; no stale approval was restored.'],
    };
  }

  // Plan bytes must still match on disk, independently of what the state claims.
  let commitDigest;
  try {
    commitDigest = computeSha256(path.resolve(root, planPath));
  } catch (err) {
    return {
      success: false,
      state: null,
      errors: [`Cannot re-read plan prior to commit: ${err.message}`],
    };
  }
  if (commitDigest !== preflight.plan.sha256) {
    return {
      success: false,
      state: null,
      errors: [`Plan bytes changed between verification and commit (expected "${preflight.plan.sha256}", found "${commitDigest}").`],
    };
  }

  const finalCheck = verifyPlanPreflight({ root, planPath, statePath });
  if (!finalCheck.valid || finalCheck.stateFingerprint !== preflight.stateFingerprint) {
    return { success: false, state: null, errors: finalCheck.errors.length ? finalCheck.errors : ['Authorization changed before commit.'] };
  }

  // Step 3: Construct atomic TDD state preserving full durable plan_ref
  const nowIso = new Date().toISOString();
  const taskId = typeof options.taskId === 'string' ? options.taskId.trim() : '';
  // FINAL-01: the selected task must be one of the authorized plan's applicable
  // tasks. A plan that declares no task inventory cannot veto a slug, but a plan
  // that declares one never accepts a task it does not contain.
  if (taskId) {
    let planText;
    try {
      planText = fs.readFileSync(path.resolve(root, planPath), 'utf8');
    } catch (err) {
      return { success: false, state: null, errors: [`Cannot read the authorized plan to resolve the selected task: ${err.message}`] };
    }
    const tasks = applicablePlanTasks(planText);
    if (tasks.length > 0 && !tasks.some(task => taskSlugMatches(taskId, task))) {
      return {
        success: false,
        state: null,
        errors: [`Selected task "${taskId}" is not in the applicable plan tasks: ${tasks.map(task => `${task.id} (${task.title || 'untitled'})`).join(', ')}.`],
      };
    }
  }
  const tddState = {
    workflow: 'tdd',
    phase: 'red',
    ...(taskId ? { current_task: taskId, steps: [taskId] } : {}),
    ...(options.materialDeclared === true ? { material_declared: true } : {}),
    ...(currentState.evidence_integrity ? { evidence_integrity: currentState.evidence_integrity } : {}),
    ...Object.fromEntries(['workItem', 'workItemId', 'work_item', 'conversationId', 'target', 'worktreeId'].filter(key => currentState[key] !== undefined).map(key => [key, currentState[key]])),
    timestamp: nowIso,
    updatedAt: nowIso,
    plan_ref: {
      path: currentState.plan.path,
      revision: currentState.plan.revision,
      sha256: currentState.plan.sha256,
      scope: currentState.plan.scope || null,
      readiness: currentState.plan.readiness,
      upstream: currentState.plan.upstream || null,
      prerequisites: currentState.prerequisites || currentState.plan.prerequisites || [],
      review: {
        verdict: currentState.review.verdict,
        reviewed_plan_sha256: currentState.review.reviewed_plan_sha256,
        blockers_open: currentState.review.blockers_open,
        evidence_ref: currentState.review.evidence_ref,
        evidence_sha256: currentState.review.evidence_sha256,
      },
      approval: {
        status: currentState.approval.status,
        record_type: currentState.approval.record_type,
        approved_plan_sha256: currentState.approval.approved_plan_sha256,
        approved_by: currentState.approval.approved_by || 'owner',
        approved_at: currentState.approval.approved_at || currentState.approval.timestamp || nowIso,
        evidence_ref: currentState.approval.evidence_ref,
        evidence_sha256: currentState.approval.evidence_sha256,
      },
      redVerified: false,
    },
    gates: {
      planApproved: true,
      redVerified: false,
    },
  };

  // Step 4: Atomic write via temp file and rename in same directory
  const stateDir = path.dirname(statePath);
  if (!fs.existsSync(stateDir)) {
    fs.mkdirSync(stateDir, { recursive: true });
  }

  const tmpPath = path.join(stateDir, `active.json.tmp.${Date.now()}.${process.pid}`);
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(tddState, null, 2), 'utf8');
    fs.renameSync(tmpPath, statePath);
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try { fs.unlinkSync(tmpPath); } catch (_) {}
    }
    return {
      success: false,
      state: null,
      errors: [`Atomic state commit failed: ${err.message}`],
    };
  }

  return {
    success: true,
    state: tddState,
    errors: [],
  };
}

/**
 * Production entry into a STANDALONE TDD run (no plan_ref).
 *
 * A05-A: a standalone run must never silently overwrite an active plan workflow. The owner
 * must explicitly confirm cancellation of the specific plan being abandoned; that confirmation
 * is bound to the plan digest so a stale or generic "yes" cannot authorise a different plan.
 *
 * @param {object} options
 * @param {string} [options.root] - Project root directory
 * @param {string} [options.statePath] - Active workflow state file path
 * @param {string} [options.confirmCancelPlanSha256] - active plan digest, or "CANCEL" literal
 * @returns {object} { success: boolean, state: object|null, errors: string[] }
 */
function transitionToStandaloneTdd(options = {}) {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const statePath = options.statePath || path.join(root, '.opencode', 'workflows', 'active.json');
  const lock = workflowState.resolveWorkflowLockPath(statePath);
  workflowState.acquireWorkflowLock(lock);
  try { return transitionToStandaloneTddLocked(options); }
  finally { workflowState.releaseWorkflowLock(lock); }
}

function transitionToStandaloneTddLocked(options = {}) {
  const root = options.root ? path.resolve(options.root) : process.cwd();
  const statePath = options.statePath || path.join(root, '.opencode', 'workflows', 'active.json');
  const nowIso = new Date().toISOString();
  try {
    assertContainedStatePath(root, statePath);
  } catch (error) {
    return { success: false, state: null, errors: [error.message] };
  }

  let currentState = null;
  let raw = null;
  try {
    raw = fs.readFileSync(statePath, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return { success: false, state: null, errors: [`Cannot read state file: ${err.message}`] };
    }
  }
  if (raw) {
    try {
      currentState = JSON.parse(raw);
    } catch (err) {
      return { success: false, state: null, errors: [`Corrupted state file: ${err.message}`] };
    }
  }

  const activePlan =
    currentState &&
    currentState.workflow === 'plan' &&
    ACTIVE_PLAN_PHASES.includes(String(currentState.phase));

  if (activePlan) {
    const planDigest = currentState.plan && currentState.plan.sha256 ? currentState.plan.sha256 : null;
    const supplied =
      typeof options.confirmCancelPlanSha256 === 'string'
        ? options.confirmCancelPlanSha256.trim()
        : '';
    const matches = supplied === 'CANCEL' || (planDigest !== null && supplied === planDigest);
    if (!matches) {
      const describedPlan = currentState.plan && currentState.plan.path ? currentState.plan.path : 'unknown plan';
      return {
        success: false,
        state: null,
        errors: [
          `An active planning workflow is in progress (phase "${currentState.phase}", plan "${describedPlan}", sha256 "${planDigest || 'absent'}"). ` +
            'A standalone TDD run must not overwrite it. Obtain owner confirmation, then re-run with ' +
            '`--standalone --confirm-cancel-plan <plan sha256 | CANCEL>`.',
        ],
      };
    }
  }

  const tddState = {
    workflow: 'tdd',
    phase: 'red',
    ...(typeof options.taskId === 'string' && options.taskId.trim() ? { current_task: options.taskId.trim() } : {}),
    timestamp: nowIso,
    updatedAt: nowIso,
    plan_ref: null,
    ...(options.materialDeclared === true ? { material_declared: true } : {}),
    provenance: activePlan
      ? {
          cancelled_plan_ref: {
            path: (currentState.plan && currentState.plan.path) || null,
            revision: (currentState.plan && currentState.plan.revision) || null,
            sha256: (currentState.plan && currentState.plan.sha256) || null,
            scope: (currentState.plan && currentState.plan.scope) || null,
            phase_at_cancel: currentState.phase,
          },
          cancelled_at: nowIso,
          cancelled_by: 'owner',
        }
      : null,
    gates: {
      planApproved: false,
      redVerified: false,
    },
  };

  const stateDir = path.dirname(statePath);
  if (!fs.existsSync(stateDir)) {
    fs.mkdirSync(stateDir, { recursive: true });
  }

  const tmpPath = path.join(stateDir, `active.json.tmp.${Date.now()}.${process.pid}`);
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(tddState, null, 2), 'utf8');
    fs.renameSync(tmpPath, statePath);
  } catch (err) {
    if (fs.existsSync(tmpPath)) {
      try { fs.unlinkSync(tmpPath); } catch (_) {}
    }
    return { success: false, state: null, errors: [`Atomic state commit failed: ${err.message}`] };
  }

  return { success: true, state: tddState, errors: [] };
}

// Module exports
module.exports = {
  computeSha256,
  normalizePath,
  parsePlanHeader,
  parseValidationLines,
  validatePlanHeader,
  validationLineProblems,
  verifyPlanPreflight,
  transitionToTdd,
  transitionToStandaloneTdd,
  authorizationFingerprint,
};

// CLI Execution Support
if (require.main === module) {
  const args = process.argv.slice(2);
  let planPath = null;
  let statePath = null;
  let rootPath = null;
  let doTransition = false;
  let doValidateHeader = false;
  let doValidateValidation = false;
  let doStandalone = false;
  let confirmCancelPlan = null;
  let taskId = null;
  let materialDeclared = false;
  let jsonOutput = false;

  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--plan' || args[i] === '-p') && i + 1 < args.length) {
      planPath = args[++i];
    } else if ((args[i] === '--state' || args[i] === '-s') && i + 1 < args.length) {
      statePath = args[++i];
    } else if ((args[i] === '--root' || args[i] === '-r') && i + 1 < args.length) {
      rootPath = args[++i];
    } else if (args[i] === '--transition' || args[i] === '-t') {
      doTransition = true;
    } else if (args[i] === '--validate-header') {
      doValidateHeader = true;
    } else if (args[i] === '--validate-validation') {
      doValidateValidation = true;
    } else if (args[i] === '--standalone') {
      doStandalone = true;
    } else if (args[i] === '--confirm-cancel-plan' && i + 1 < args.length) {
      confirmCancelPlan = args[++i];
    } else if (args[i] === '--task' && i + 1 < args.length) {
      taskId = args[++i];
    } else if (args[i] === '--material') {
      materialDeclared = true;
    } else if (args[i] === '--json') {
      jsonOutput = true;
    } else if (args[i] === '--help' || args[i] === '-h') {
      console.log('Usage: preflight-plan --plan <path-to-plan> [--state <path-to-state>] [--root <project-root>] [--transition [--task <id>]] [--json]');
      console.log('       preflight-plan --validate-header --plan <path-to-plan> [--root <project-root>] [--json]');
      console.log('       preflight-plan --validate-validation --plan <path-to-plan> [--root <project-root>] [--json]');
      console.log('       preflight-plan --standalone [--confirm-cancel-plan <plan-sha256|CANCEL>] [--state <path>] [--root <path>] [--json]');
      process.exit(0);
    } else if (!planPath && !args[i].startsWith('--')) {
      planPath = args[i];
    }
  }

  if (doValidateHeader || doValidateValidation) {
    if (!planPath) {
      console.error('FAIL: --validate-header/--validate-validation requires --plan <path>.');
      process.exit(2);
    }
    const root = rootPath ? path.resolve(rootPath) : process.cwd();
    const resolved = path.isAbsolute(planPath) ? planPath : path.resolve(root, planPath);
    let content;
    try {
      content = fs.readFileSync(resolved, 'utf8');
    } catch (err) {
      console.error(`FAIL: cannot read plan "${resolved}": ${err.message}`);
      process.exit(1);
    }
    const header = doValidateHeader ? validatePlanHeader(content) : null;
    const validationLines = doValidateValidation ? parseValidationLines(content) : null;
    const validationErrors = doValidateValidation ? validationLineProblems(validationLines) : [];
    const ok = (header ? header.ok : true) && validationErrors.length === 0;
    if (jsonOutput) {
      console.log(JSON.stringify({
        plan: normalizePath(path.relative(root, resolved)),
        ...(header ? header : {}),
        ...(doValidateValidation
          ? { validation: { ok: validationErrors.length === 0, lines: validationLines.length, errors: validationErrors } }
          : {}),
        ok,
      }, null, 2));
    } else {
      if (header) {
        if (header.ok) {
          console.log(`PASS: Plan header is executable (revision ${header.header.revision}, scope "${header.header.scope}", readiness ${header.header.readiness}).`);
        } else {
          console.error(`FAIL: Plan header is not freezable (${header.errors.length} error(s)):`);
          for (const err of header.errors) console.error(`  - ${err}`);
        }
      }
      if (doValidateValidation) {
        if (validationErrors.length === 0) {
          console.log(`PASS: Validation section pins a GREEN event on ${validationLines.length} runnable line(s).`);
        } else {
          console.error(`FAIL: Validation section is not executable (${validationErrors.length} error(s)):`);
          for (const err of validationErrors) console.error(`  - ${err}`);
        }
      }
    }
    process.exit(ok ? 0 : 1);
  }

  if (doStandalone) {
    const result = transitionToStandaloneTdd({
      root: rootPath,
      statePath,
      confirmCancelPlanSha256: confirmCancelPlan,
      taskId,
      materialDeclared,
    });
    if (jsonOutput) {
      console.log(JSON.stringify(result, null, 2));
    } else if (result.success) {
      console.log('PASS: Standalone TDD RED phase armed (plan_ref: null).');
      if (result.state.provenance && result.state.provenance.cancelled_plan_ref) {
        console.log(`Cancelled plan: ${result.state.provenance.cancelled_plan_ref.path || 'unknown'} (${result.state.provenance.cancelled_plan_ref.sha256 || 'no digest'})`);
      }
    } else {
      console.error(`FAIL: Standalone TDD entry rejected with ${result.errors.length} error(s):`);
      for (const err of result.errors) {
        console.error(`  - ${err}`);
      }
    }
    process.exit(result.success ? 0 : 1);
  }

  if (doTransition) {
    const result = transitionToTdd({
      root: rootPath,
      planPath,
      statePath,
      taskId,
      materialDeclared,
    });
    if (jsonOutput) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      if (result.success) {
        console.log(`PASS: Plan transitioned to TDD RED phase successfully.`);
        console.log(`Plan Path: ${result.state.plan_ref.path}`);
        console.log(`Plan SHA-256: ${result.state.plan_ref.sha256}`);
      } else {
        console.error(`FAIL: Plan transition rejected with ${result.errors.length} error(s):`);
        for (const err of result.errors) {
          console.error(`  - ${err}`);
        }
      }
    }
    process.exit(result.success ? 0 : 1);
  } else {
    const result = verifyPlanPreflight({
      root: rootPath,
      planPath,
      statePath,
    });
    if (jsonOutput) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      if (result.valid) {
        console.log(`PASS: Plan preflight verified successfully.`);
        console.log(`Plan: ${result.plan.path} (${result.plan.revision})`);
        console.log(`SHA-256: ${result.plan.sha256}`);
        console.log(`Scope: ${result.plan.scope}`);
      } else {
        console.error(`FAIL: Plan preflight rejected with ${result.errors.length} error(s):`);
        for (const err of result.errors) {
          console.error(`  - ${err}`);
        }
      }
    }
    process.exit(result.valid ? 0 : 1);
  }
}
