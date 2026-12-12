/**
 * Multi-runtime workflow state utility for ECC-OPL.
 *
 * Provides isolated state tracking, concurrency locks, and clobber guards
 * across Antigravity CLI and OpenCode runtimes.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_TTL_SECONDS = 43200; // 12 hours
const DEFAULT_LOCK_TIMEOUT_MS = 5000;
const STALE_LOCK_TIMEOUT_MS = 30000; // 30 seconds
const LOCK_WRITE_GRACE_MS = 1000; // window for openSync('wx') -> writeSync payload

const ERRORS = Object.freeze({
  E_LOCK_CONTENTION: 'E_LOCK_CONTENTION',
  E_CROSS_RUNTIME_CLOBBER: 'E_CROSS_RUNTIME_CLOBBER',
  E_CROSS_WORKTREE_CLOBBER: 'E_CROSS_WORKTREE_CLOBBER',
  E_CROSS_CONVERSATION_CLOBBER: 'E_CROSS_CONVERSATION_CLOBBER',
  E_INVALID_STATE: 'E_INVALID_STATE',
});

function createWorkflowError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Resolves the path to active.json based on projectRoot and target.
 */
function resolveWorkflowStatePath({ projectRoot = process.cwd(), target = 'antigravity-cli', customPath } = {}) {
  if (customPath) {
    return path.resolve(projectRoot, customPath);
  }
  if (target === 'opencode') {
    return path.join(projectRoot, '.opencode', 'workflows', 'active.json');
  }
  // Default to Antigravity CLI isolated namespace
  return path.join(projectRoot, '.agents', 'ecc-opl', 'workflows', 'active.json');
}

/**
 * Returns the corresponding lockfile path for an active.json path.
 */
function resolveWorkflowLockPath(statePath) {
  return `${statePath}.lock`;
}

/**
 * Checks whether a process is alive.
 */
function isProcessAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM'; // Exists but no permission to signal
  }
}

/**
 * Acquires an exclusive file lock on lockPath.
 */
function acquireWorkflowLock(lockPath, { lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS, staleTimeoutMs = STALE_LOCK_TIMEOUT_MS } = {}) {
  const lockDir = path.dirname(lockPath);
  fs.mkdirSync(lockDir, { recursive: true });

  const startTime = Date.now();

  while (true) {
    try {
      // 'wx' flag fails if file exists
      const fd = fs.openSync(lockPath, 'wx');
      try {
        const lockPayload = JSON.stringify({
          pid: process.pid,
          createdAt: Date.now(),
        });
        fs.writeSync(fd, lockPayload);
      } finally {
        fs.closeSync(fd);
      }
      return; // Lock successfully acquired
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }

      // Lockfile exists, inspect if stale
      try {
        const raw = fs.readFileSync(lockPath, 'utf8');
        const lockData = JSON.parse(raw);
        const age = Date.now() - (lockData.createdAt || 0);

        // Age alone must never evict a paused live writer.
        const isStale = !isProcessAlive(lockData.pid);
        if (isStale) {
          try {
            fs.unlinkSync(lockPath);
            continue; // Retry acquisition immediately
          } catch {
            // Another worker might have unlinked or recreated it
          }
        }
      } catch {
        // Corrupt/empty lockfile: may be mid-write by another process between
        // openSync('wx') and writeSync. Only reclaim if older than the grace
        // window, otherwise treating it as stale would unlink a live lock and
        // let two workers hold it at once (TOCTOU race).
        try {
          const stat = fs.statSync(lockPath);
          if (Date.now() - stat.mtimeMs > LOCK_WRITE_GRACE_MS) {
            fs.unlinkSync(lockPath);
            continue;
          }
        } catch {
          // Already removed by another worker; retry.
        }
      }

      if (Date.now() - startTime >= lockTimeoutMs) {
        throw createWorkflowError(
          ERRORS.E_LOCK_CONTENTION,
          `Workflow state lock contention at ${lockPath} (timed out after ${lockTimeoutMs}ms)`
        );
      }

      // Sleep without pegging a CPU core during contention. Atomics.wait is
      // available synchronously in Node's main thread.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

/**
 * Releases the lockfile.
 */
function releaseWorkflowLock(lockPath) {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8');
    const lockData = JSON.parse(raw);
    // Only unlink a lock we own. If another process reclaimed it as stale and
    // replaced it, deleting it here would clobber that process's active lock.
    if (lockData && lockData.pid === process.pid) {
      fs.unlinkSync(lockPath);
    }
  } catch {
    // Missing or unreadable lockfile: nothing to release.
  }
}

/**
 * Whether a state object is past its TTL.
 */
function isStateExpired(state, statePath) {
  const ttlSeconds = typeof state.ttl === 'number' ? state.ttl : DEFAULT_TTL_SECONDS;
  const updatedAtTime = state.updatedAt ? new Date(state.updatedAt).getTime() : 0;
  const timestampTime = state.timestamp ? new Date(state.timestamp).getTime() : 0;
  let mtimeMs = 0;
  if (statePath && fs.existsSync(statePath)) {
    mtimeMs = fs.statSync(statePath).mtimeMs;
  }
  const baseTime = updatedAtTime || timestampTime || mtimeMs;
  return (Date.now() - baseTime) > ttlSeconds * 1000;
}

/**
 * Reads workflow state.
 */
function readWorkflowState({ projectRoot, target, customPath, includeExpired = false } = {}) {
  const statePath = resolveWorkflowStatePath({ projectRoot, target, customPath });
  if (!fs.existsSync(statePath)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const state = JSON.parse(raw);
    const isExpired = isStateExpired(state, statePath);

    if (isExpired) {
      if (includeExpired) {
        return { ...state, isExpired: true };
      }
      return null;
    }

    return state;
  } catch {
    return null;
  }
}

/**
 * Writes workflow state with concurrency lock and clobber guards.
 */
function writeWorkflowState({
  projectRoot = process.cwd(),
  target = 'antigravity-cli',
  customPath,
  state,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  handoff = false,
  force = false,
  skipLock = false,
} = {}) {
  if (!state || typeof state !== 'object') {
    throw createWorkflowError(ERRORS.E_INVALID_STATE, 'State must be an object');
  }

  const statePath = resolveWorkflowStatePath({ projectRoot, target, customPath });
  const lockPath = resolveWorkflowLockPath(statePath);

  if (!skipLock) {
    acquireWorkflowLock(lockPath, { lockTimeoutMs });
  }

  try {
    // Check existing state for clobber guards
    if (fs.existsSync(statePath) && !force && !handoff) {
      try {
        const rawExisting = fs.readFileSync(statePath, 'utf8');
        const existing = JSON.parse(rawExisting);

        // A completed or expired state must not permanently block other
        // runtimes/worktrees; only active state warrants a handoff guard.
        const existingIsTerminal = existing.phase === 'done' || isStateExpired(existing, statePath);

        // Guard 1: Cross-runtime clobbering (active state only)
        if (!existingIsTerminal && existing.target && existing.target !== target) {
          throw createWorkflowError(
            ERRORS.E_CROSS_RUNTIME_CLOBBER,
            `Existing workflow state belongs to runtime "${existing.target}". Explicit handoff required to switch to "${target}".`
          );
        }

        // Guard 2: Cross-worktree clobbering (active state only). An untagged
        // incoming write must not silently clobber an active worktree's state.
        if (
          !existingIsTerminal &&
          existing.worktreeId &&
          existing.worktreeId !== state.worktreeId
        ) {
          throw createWorkflowError(
            ERRORS.E_CROSS_WORKTREE_CLOBBER,
            `Existing workflow state belongs to worktree "${existing.worktreeId}". Explicit handoff required to switch to "${state.worktreeId}".`
          );
        }

        // Guard 3: Cross-conversation clobbering (active state only). Two
        // conversations in the same worktree share one state file; the one
        // that did not open the workflow must not overwrite it. An untagged
        // write must not slip past by omitting conversationId.
        if (
          !existingIsTerminal &&
          existing.conversationId &&
          existing.conversationId !== state.conversationId
        ) {
          throw createWorkflowError(
            ERRORS.E_CROSS_CONVERSATION_CLOBBER,
            `Existing workflow state belongs to conversation "${existing.conversationId}". Explicit handoff required to switch to ${
              state.conversationId ? `"${state.conversationId}"` : 'an untagged conversation'
            }.`
          );
        }
      } catch (err) {
        if (
          err.code === ERRORS.E_CROSS_RUNTIME_CLOBBER
          || err.code === ERRORS.E_CROSS_WORKTREE_CLOBBER
          || err.code === ERRORS.E_CROSS_CONVERSATION_CLOBBER
        ) {
          throw err;
        }
        // If file was corrupt, allow overwrite
      }
    }

    const nowIso = new Date().toISOString();
    const payload = {
      ...state,
      target,
      projectRoot,
      updatedAt: state.updatedAt || nowIso,
      timestamp: state.timestamp || nowIso,
      ttl: typeof state.ttl === 'number' ? state.ttl : DEFAULT_TTL_SECONDS,
    };

    const targetDir = path.dirname(statePath);
    fs.mkdirSync(targetDir, { recursive: true });

    // Atomic write via tmp file rename
    const tmpPath = `${statePath}.tmp.${process.pid}.${Date.now()}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
    fs.renameSync(tmpPath, statePath);

    return payload;
  } finally {
    if (!skipLock) {
      releaseWorkflowLock(lockPath);
    }
  }
}

/**
 * Updates partial fields in workflow state. The read-merge-write sequence is
 * performed under a single lock so two concurrent updates cannot clobber each
 * other (read-modify-write race).
 */
function updateWorkflowState({
  projectRoot = process.cwd(),
  target = 'antigravity-cli',
  customPath,
  updates,
  lockTimeoutMs = DEFAULT_LOCK_TIMEOUT_MS,
  handoff = false,
  force = false,
} = {}) {
  const statePath = resolveWorkflowStatePath({ projectRoot, target, customPath });
  const lockPath = resolveWorkflowLockPath(statePath);

  acquireWorkflowLock(lockPath, { lockTimeoutMs });

  try {
    const current = readWorkflowState({ projectRoot, target, customPath, includeExpired: true }) || {};
    const merged = {
      ...current,
      ...updates,
      updatedAt: new Date().toISOString(),
    };
    // AF-01: the completion contract is enforced by the one validator while the
    // workflow lock is held, so a caller cannot write an incomplete `done`.
    // AR2-01: the merged (proposed) state is validated, and the host root is
    // passed so evidence recorded outside this repository cannot complete it.
    // AR2-F01: this writer is the only completion transition (the gate refuses raw
    // completion writes). Bounded limitation: this process has no host session, so
    // ownership is checked against the host root only; the gate, which sees the
    // session, additionally checks the session id.
    if (merged.phase === 'done') validateCompletion(merged, { host: { root: projectRoot } });
    return writeWorkflowState({
      projectRoot,
      target,
      customPath,
      state: merged,
      lockTimeoutMs,
      handoff,
      force,
      skipLock: true, // lock already held by this read-merge-write
    });
  } finally {
    releaseWorkflowLock(lockPath);
  }
}

function targetIdSet(evidence) {
  const ids = Array.isArray(evidence?.test_ids) ? evidence.test_ids : [];
  return new Set(ids.filter(id => typeof id === 'string' && id.trim() !== '').map(id => id.trim()));
}

function sameTargetSet(red, green) {
  const a = targetIdSet(red);
  const b = targetIdSet(green);
  if (a.size === 0 || b.size === 0 || a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

const EVIDENCE_DISPOSITIONS = Object.freeze(['PASS', 'RED_VALID', 'UNVERIFIED']);
// AR2-F01: the canonical terminal dispositions, as declared by the state types.
// NOT_MEASURED is a legitimate coverage answer; an unknown value is not.
const AC_DISPOSITIONS = Object.freeze(['VERIFIED', 'NOT_APPLICABLE']);
const COVERAGE_DISPOSITIONS = Object.freeze(['MEASURED', 'NOT_MEASURED']);

function nonEmptyText(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function validTimestamp(value) {
  return typeof value === 'string' && value.trim() !== '' && Number.isFinite(Date.parse(value));
}

/** A known disposition is required: an absent or unknown outcome is never a pass. */
function dispositionProblem(label, evidence) {
  if (!evidence || typeof evidence !== 'object') return `${label} has no disposition (outcome)`;
  const outcome = nonEmptyText(evidence.outcome);
  if (outcome === null) return `${label} has no disposition (outcome)`;
  if (!EVIDENCE_DISPOSITIONS.includes(outcome)) {
    return `${label} has an unknown disposition "${outcome}"`;
  }
  return null;
}

/**
 * AR2-F01 / FINAL-01: ownership of one evidence record. Only what is actually
 * recorded is checked: the recorded owning conversation of the workflow, the
 * host session (when the caller is the host), and the host root. A caller that
 * cannot see the host session never claims one; the recorded owner still governs.
 */
function ownershipProblems(label, evidence, host, recordedOwner = null) {
  const problems = [];
  if ((!host && !recordedOwner) || !evidence || typeof evidence !== 'object') return problems;
  const evidenceSession = nonEmptyText(evidence.session_id);
  const owner = nonEmptyText(recordedOwner);
  if (owner !== null && evidenceSession !== null && evidenceSession !== owner) {
    problems.push(`${label} belongs to another conversation ("${evidenceSession}"), not the recorded owner ("${owner}")`);
  }
  const sessionId = nonEmptyText(host?.sessionId);
  if (sessionId) {
    if (evidenceSession !== null && evidenceSession !== sessionId) {
      problems.push(`${label} belongs to another host session ("${evidenceSession}")`);
    }
  }
  const root = nonEmptyText(host?.root);
  const cwd = nonEmptyText(evidence.cwd);
  if (root && cwd !== null) {
    const base = path.resolve(root);
    const resolved = path.resolve(base, cwd);
    const relative = path.relative(base, resolved);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      problems.push(`${label} was recorded outside the host repository (cwd "${cwd}")`);
    }
  }
  return problems;
}

/**
 * AF-01 / AR2-01 / AR2-F01: the one completion validator. It covers task identity, target
 * identity, evidence ordering, characterization baseline, pending tasks, acceptance criteria
 * and coverage. A missing task, timestamp or disposition is refused, so is evidence that
 * belongs to another host session or outside the host repository, and so is an unknown
 * criterion or coverage disposition. Applicable plan tasks reconcile against the bookkeeping.
 *
 * `context.host` is optional: `{ sessionId, root }` when the caller is the host that owns the
 * run. The locked writer and the workflow gate both call this function instead of keeping
 * their own copies.
 */
function completionProblems(state, context = {}) {
  const problems = [];
  const s = state || {};
  const host = context.host && typeof context.host === 'object' ? context.host : null;
  const taskId = nonEmptyText(s.current_task);
  const red = s.red_evidence;
  const green = s.green_evidence;
  const charAuth =
    s.mode === 'CHARACTERIZATION_REFACTOR' &&
    s.mode_authorization?.mode === 'CHARACTERIZATION_REFACTOR' &&
    typeof s.mode_authorization?.confirmed_by === 'string' &&
    s.mode_authorization.confirmed_by.trim() !== '';

  if (taskId === null) problems.push('no current task identity (current_task is required)');

  const greenDisposition = dispositionProblem('green_evidence', green);
  if (greenDisposition) {
    problems.push(greenDisposition);
  } else if (green.outcome !== 'PASS') {
    problems.push(`green_evidence disposition is "${green.outcome}", not PASS`);
  } else {
    const greenTask = nonEmptyText(green.task_id);
    if (greenTask === null) problems.push('green_evidence is missing its task identity');
    else if (taskId !== null && greenTask !== taskId) {
      problems.push(`green_evidence belongs to "${greenTask}", not "${taskId}"`);
    }
    if (!validTimestamp(green.at)) problems.push('green_evidence is missing a valid timestamp (at)');

    if (charAuth) {
      const baselineDisposition = dispositionProblem('baseline_evidence', s.baseline_evidence);
      if (baselineDisposition) problems.push(baselineDisposition);
      else if (s.baseline_evidence.outcome !== 'PASS') {
        problems.push(`baseline_evidence disposition is "${s.baseline_evidence.outcome}", not PASS`);
      }
      const baselineTask = nonEmptyText(s.baseline_evidence?.task_id);
      if (baselineTask === null) problems.push('baseline_evidence is missing its task identity');
      else if (taskId !== null && baselineTask !== taskId) {
        problems.push(`baseline_evidence belongs to "${baselineTask}", not "${taskId}"`);
      }
      if (!validTimestamp(s.baseline_evidence?.at)) {
        problems.push('baseline_evidence is missing a valid timestamp (at)');
      }
      if (!sameTargetSet(s.baseline_evidence, green)) {
        problems.push('characterization green_evidence does not match a task-bound PASS baseline (matching non-empty test ids required)');
      }
    } else {
      const redDisposition = dispositionProblem('red_evidence', red);
      if (redDisposition) problems.push(redDisposition);
      else if (red.outcome !== 'RED_VALID') {
        problems.push(`red_evidence disposition is "${red.outcome}", not RED_VALID`);
      } else {
        const redTask = nonEmptyText(red.task_id);
        if (redTask === null) problems.push('red_evidence is missing its task identity');
        else if (taskId !== null && redTask !== taskId) {
          problems.push(`red_evidence belongs to "${redTask}", not "${taskId}"`);
        }
      }
      if (red?.outcome !== 'RED_VALID' || !sameTargetSet(red, green)) {
        problems.push('green_evidence has no verifiable RED target identity (matching non-empty test ids required)');
      }
      if (!validTimestamp(red?.at)) {
        problems.push('red_evidence is missing a valid timestamp (at)');
      } else if (validTimestamp(green.at) && Date.parse(green.at) < Date.parse(red.at)) {
        problems.push('green_evidence is older than red_evidence (stale GREEN)');
      }
    }

    // Host identity: the evidence and the state must belong to the host that is
    // closing the run, and to the conversation the workflow records as owner.
    // Only what is actually recorded is checked.
    const recordedOwner = nonEmptyText(s.conversationId);
    if (host) {
      const sessionId = nonEmptyText(host.sessionId);
      if (sessionId) {
        if (recordedOwner !== null && recordedOwner !== sessionId) {
          problems.push(`the workflow state belongs to another host session ("${recordedOwner}")`);
        }
      }
    }
    problems.push(...ownershipProblems('green_evidence', green, host, recordedOwner));
    if (charAuth) problems.push(...ownershipProblems('baseline_evidence', s.baseline_evidence, host, recordedOwner));
    else problems.push(...ownershipProblems('red_evidence', red, host, recordedOwner));
  }

  if (Array.isArray(s.pending_tasks) && s.pending_tasks.length > 0) {
    problems.push(`${s.pending_tasks.length} task(s) still pending`);
  }
  // AR2-F01: the applicable plan tasks reconcile. When the run declares the steps
  // it applies (the plan tasks), every step is completed or pending - a step that
  // is in neither was silently dropped - and the bookkeeping cannot name a task
  // the run does not apply to.
  const applicableSteps = Array.isArray(s.steps) ? s.steps.map(nonEmptyText).filter(Boolean) : [];
  if (applicableSteps.length > 0) {
    const completed = new Set((Array.isArray(s.completed_tasks) ? s.completed_tasks : []).map(nonEmptyText).filter(Boolean));
    const pending = new Set((Array.isArray(s.pending_tasks) ? s.pending_tasks : []).map(nonEmptyText).filter(Boolean));
    const unreconciled = applicableSteps.filter(step => !completed.has(step) && !pending.has(step));
    if (unreconciled.length > 0) problems.push(`plan task(s) not reconciled: ${unreconciled.join(', ')}`);
    const applicable = new Set(applicableSteps);
    const foreign = [...new Set([...completed, ...pending])].filter(step => !applicable.has(step));
    if (foreign.length > 0) problems.push(`task bookkeeping is not in the applicable plan tasks: ${foreign.join(', ')}`);
    // FINAL-01: the selected task is part of the same bookkeeping. A current task
    // that the applicable plan tasks do not contain cannot be the one being closed.
    if (taskId !== null && !applicable.has(taskId)) {
      problems.push(`current task "${taskId}" is not in the applicable plan tasks: ${applicableSteps.join(', ')}`);
    }
  }
  const acEntries = Object.entries(s.ac_status || {});
  if (acEntries.length === 0) problems.push('no acceptance criteria were recorded');
  for (const [id, status] of acEntries) {
    const value = nonEmptyText(status);
    if (value === null || value === 'NOT_VERIFIED') {
      problems.push(`acceptance criterion ${id} is not verified`);
    } else if (!AC_DISPOSITIONS.includes(value)) {
      problems.push(`acceptance criterion ${id} has an unknown disposition "${value}"`);
    }
  }
  const coverageStatus = nonEmptyText(s.coverage?.status);
  if (coverageStatus === null) {
    problems.push('coverage status was not recorded (use NOT_MEASURED when no tool ran)');
  } else if (!COVERAGE_DISPOSITIONS.includes(coverageStatus)) {
    problems.push(`coverage has an unknown disposition "${coverageStatus}" (use MEASURED or NOT_MEASURED)`);
  }
  return problems;
}

function validateCompletion(state, context = {}) {
  const problems = completionProblems(state, context);
  if (problems.length > 0) throw new Error(`Completion refused: ${problems.join('; ')}`);
  return true;
}

/**
 * F1.4: the closing payload contract, shared by the coordinator CLI and any
 * reader that needs to know whether a `done` state is evidence-complete.
 */
function assertClosingPayload(state) {
  return validateCompletion(state);
}

/**
 * Clears or deactivates workflow state.
 */
function clearWorkflowState({ projectRoot, target, customPath, archive = false } = {}) {
  const statePath = resolveWorkflowStatePath({ projectRoot, target, customPath });
  if (!fs.existsSync(statePath)) {
    return;
  }

  if (archive) {
    updateWorkflowState({
      projectRoot,
      target,
      customPath,
      updates: { phase: 'done', current: -1 },
    });
  } else {
    const lockPath = resolveWorkflowLockPath(statePath);
    acquireWorkflowLock(lockPath);
    try {
      const current = readWorkflowState({ projectRoot, target, customPath, includeExpired: true }) || {};
      const payload = {
        ...current,
        phase: 'done',
        updatedAt: new Date().toISOString(),
      };
      const tmpPath = `${statePath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
      fs.renameSync(tmpPath, statePath);
    } finally {
      releaseWorkflowLock(lockPath);
    }
  }
}

/**
 * Determines whether a workflow is currently active (exists, not expired, phase !== 'done').
 */
function isWorkflowActive({ projectRoot, target, customPath } = {}) {
  const state = readWorkflowState({ projectRoot, target, customPath, includeExpired: false });
  if (!state) return false;
  return state.phase !== 'done';
}

module.exports = {
  resolveWorkflowStatePath,
  resolveWorkflowLockPath,
  acquireWorkflowLock,
  releaseWorkflowLock,
  readWorkflowState,
  writeWorkflowState,
  updateWorkflowState,
  clearWorkflowState,
  isWorkflowActive,
  assertClosingPayload,
  completionProblems,
  validateCompletion,
  DEFAULT_TTL_SECONDS,
  ERRORS,
};

// Coordinator entry point: uses the same ownership guards and lock as library callers.
if (require.main === module) {
  try {
    const argv = process.argv.slice(2);
    const merge = argv.includes('--merge');
    const targetIndex = argv.indexOf('--target');
    const target = targetIndex !== -1 && argv[targetIndex + 1] ? argv[targetIndex + 1] : undefined;
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (merge) {
      // F1.4/P7: closing is a read-merge-write, so the recorded RED/GREEN
      // evidence, acceptance criteria and coverage survive. An incomplete
      // `done` payload is refused before anything is written.
      const updates = input && typeof input === 'object' && input.state && typeof input.state === 'object'
        ? input.state
        : input;
      const current = readWorkflowState({ target, includeExpired: true }) || {};
      const merged = { ...current, ...updates };
      if (merged.phase === 'done') assertClosingPayload(merged);
      process.stdout.write(`${JSON.stringify(updateWorkflowState({ target, updates }))}\n`);
    } else {
      if (input.force || input.handoff || input.skipLock || input.customPath) throw new Error('Privileged writer options are not supported by the coordinator CLI');
      process.stdout.write(`${JSON.stringify(writeWorkflowState({ target, ...input }))}\n`);
    }
  } catch (error) {
    console.error(`Workflow initialization failed: ${error.message}`);
    process.exitCode = 1;
  }
}
