'use strict';

// T5B managed-AGY transport: the narrow bridge from an authorized ECC
// assignment to the accepted managed AGY adapter (agy-bridge).
//
// This module never signals a process. It launches the accepted adapter
// (`agy-review start|cancel|status|view`), reads its durable evidence, and
// forwards cancellation. ECC remains the single execution authority; the
// adapter remains the single settlement authority for the managed execution.
//
// It is synchronous for the same reason the existing Herdr transport is: the
// routing adapter is a bounded CLI client (herdr.js:96-105).

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const { RoutingError } = require('./decision');
const { verifyAssignmentResult } = require('./verdict');
const agyModels = require('./agy-models');
const externalAdmission = require('./external-admission');

const MANAGED_AGY_VERSION = 1;
const EXECUTION_ID_RE = /^agy-[0-9a-f]{16}$/;
const DEFAULT_ADMISSION_TIMEOUT_MS = 10_000;
const DEFAULT_CLI_TIMEOUT_MS = 30_000;
const DEFAULT_AGY_TIMEOUT_SEC = 30 * 60;
// The owner's instruction-level preference: at most two active subagents.
const DEFAULT_CONCURRENCY_LIMIT = externalAdmission.DEFAULT_CONCURRENCY_LIMIT;
const ADAPTER_IDENTITY_FILES = Object.freeze([
  'bin/agy-review.ts',
  'src/managed-review.ts',
  'src/canonical-events.ts',
  'src/live-stream-viewer.ts',
  'src/live-stream-source.ts',
  'src/live-stream-pump.ts',
  'bin/agy-live.ts',
]);
const SETTLED_TERMINAL_STATUSES = externalAdmission.SETTLED_TERMINAL_STATUSES;
// One committed-journal interpreter, shared with the owner watchdog.
const readCommittedWireLines = externalAdmission.readCommittedWireLines;
const terminalCleanupConfirmed = externalAdmission.terminalCleanupConfirmed;

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function sha256File(file) {
  return sha256(fs.readFileSync(file));
}

function nowIso() {
  return new Date().toISOString();
}

function sleepSync(ms) {
  // Synchronous bounded wait, matching the existing synchronous routing adapter.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
}

function ensurePrivateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
}

function writePrivateJson(file, value) {
  ensurePrivateDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.fchmodSync(fd, 0o600);
    fs.writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function managedRunsDir({ stateDir }) {
  return path.join(stateDir, 'managed-runs');
}

function mappingPath({ stateDir, runId }) {
  return path.join(managedRunsDir({ stateDir }), `${runId}.json`);
}

/**
 * One deterministic, path-safe managed execution identity per ECC run,
 * assignment and repository. The ECC identity is never stripped: the full
 * association is stored in the mapping record.
 */
function managedExecutionId({ runId, assignmentId, repository }) {
  for (const [name, value] of Object.entries({ runId, assignmentId, repository })) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', `managed execution identity requires ${name}`);
    }
  }
  const digest = sha256(`${path.resolve(repository)}\u0000${runId}\u0000${assignmentId}`);
  return `agy-${digest.slice(0, 16)}`;
}

function readMapping({ stateDir, runId }) {
  return readJson(mappingPath({ stateDir, runId }));
}

function writeMapping({ stateDir, runId, mapping }) {
  writePrivateJson(mappingPath({ stateDir, runId }), { mappingVersion: MANAGED_AGY_VERSION, runId, ...mapping });
}

function recordPathFor({ runDir }) {
  return path.join(runDir, 'authorization.json');
}

function recordSha256(recordPath) {
  try {
    return sha256(fs.readFileSync(recordPath));
  } catch {
    return undefined;
  }
}

/**
 * The identity of the accepted adapter and executable this execution is bound
 * to. File hashes, not just existence: a different adapter is a different
 * authority.
 */
function adapterIdentity({ bridgeRoot }) {
  if (typeof bridgeRoot !== 'string' || bridgeRoot.trim() === '') {
    throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'The agy-bridge root is required for managed AGY dispatch.');
  }
  let root;
  try {
    root = fs.realpathSync(path.resolve(bridgeRoot));
  } catch {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `The agy-bridge root does not exist: ${bridgeRoot}`);
  }
  const files = {};
  for (const rel of ADAPTER_IDENTITY_FILES) {
    const file = path.join(root, rel);
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `The agy-bridge root does not contain ${rel}.`);
    }
    if (!stat.isFile()) {
      throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `The agy-bridge ${rel} is not a regular file.`);
    }
    files[rel] = sha256File(file);
  }
  return { root, files, digest: sha256(JSON.stringify(files)) };
}

function agyIdentity({ agyPath }) {
  if (typeof agyPath !== 'string' || agyPath.trim() === '') {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', 'The AGY binary path is required.');
  }
  let resolved;
  try {
    resolved = fs.realpathSync(path.resolve(agyPath));
  } catch {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `The AGY binary does not exist: ${agyPath}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new RoutingError('ROUTING_ARTIFACT_UNAVAILABLE', `The AGY binary is not a regular file: ${resolved}`);
  }
  return { path: resolved, sha256: sha256File(resolved) };
}

function canonicalStateDir({ stateDir }) {
  if (typeof stateDir !== 'string' || stateDir.trim() === '') {
    throw new RoutingError('ROUTING_ASSIGNMENT_INVALID', 'The trusted state directory is required.');
  }
  const resolved = path.resolve(stateDir);
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  return fs.realpathSync(resolved);
}

/**
 * The complete managed transport decision. Every entry is bound into the
 * prepared-run digest, so the transport selected at dispatch is the one the
 * owner confirmed.
 */
function buildManagedBinding({ bridgeRoot, agyPath, ownerSessionId, stateDir, repository }) {
  if (typeof ownerSessionId !== 'string' || ownerSessionId.trim() === '') {
    throw new RoutingError('ROUTING_SESSION_MISMATCH', 'The owning session identity is required for managed AGY dispatch.');
  }
  const repo = fs.realpathSync(path.resolve(repository));
  return {
    transport: 'managed-agy',
    ownerSessionId,
    stateDir: canonicalStateDir({ stateDir }),
    repository: repo,
    adapter: adapterIdentity({ bridgeRoot }),
    agy: agyIdentity({ agyPath }),
  };
}

function sameJson(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** A confirmed binding is immutable: any difference refuses the launch. */
function assertManagedBinding({ bound, actual }) {
  if (!bound || typeof bound !== 'object') {
    throw new RoutingError('ROUTING_AUTHORIZATION_MISMATCH', 'The authorization does not carry a managed transport binding.');
  }
  const fields = ['transport', 'ownerSessionId', 'stateDir', 'repository', 'adapter', 'agy'];
  for (const field of fields) {
    if (!(field in actual)) continue;
    if (!sameJson(bound[field], actual[field])) {
      throw new RoutingError('ROUTING_AUTHORIZATION_MISMATCH', `The managed binding ${field} changed after confirmation.`, {
        field,
      });
    }
  }
  return bound;
}

/**
 * Re-check the ECC authorization invariants the managed path depends on.
 * Expected values are explicit caller-supplied facts, never read back from the
 * authorization object being checked.
 */
function assertManagedAuthorization(authorization, expected) {
  const fail = (code, message, details) => {
    throw new RoutingError(code, message, details);
  };
  if (!authorization || typeof authorization !== 'object') {
    fail('ROUTING_OWNER_AUTHORIZATION_REQUIRED', 'No owner authorization was supplied.');
  }
  if (authorization.authorized !== true) {
    fail('ROUTING_OWNER_AUTHORIZATION_REQUIRED', 'The owner authorization is not an explicit authorization.');
  }
  for (const field of ['repository', 'scope', 'command', 'role', 'assignmentId', 'ownerSessionId', 'transport']) {
    if (typeof expected[field] !== 'string' || expected[field].trim() === '') {
      fail('ROUTING_ASSIGNMENT_INVALID', `The expected ${field} is required.`);
    }
    if (authorization[field] !== expected[field]) {
      fail('ROUTING_AUTHORIZATION_MISMATCH', `The authorization does not match the expected ${field}.`, { field });
    }
  }
  if (typeof expected.bindingSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(expected.bindingSha256)) {
    fail('ROUTING_ASSIGNMENT_INVALID', 'The expected binding digest is required.');
  }
  if (authorization.bindingSha256 !== expected.bindingSha256) {
    fail('ROUTING_AUTHORIZATION_MISMATCH', 'The authorization binding digest does not match the confirmed digest.', {
      field: 'bindingSha256',
    });
  }
  if (expected.adapter !== undefined || expected.agy !== undefined || expected.stateDir !== undefined) {
    assertManagedBinding({
      bound: authorization.managedBinding,
      actual: { adapter: expected.adapter, agy: expected.agy, stateDir: expected.stateDir },
    });
  }
  return authorization;
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error && error.code === 'EPERM';
  }
}

function readLock(runDir) {
  const lock = readJson(path.join(runDir, 'active.lock'));
  return lock && typeof lock === 'object' ? lock : undefined;
}

function readMeta(runDir) {
  const meta = readJson(path.join(runDir, 'meta.json'));
  return meta && typeof meta === 'object' ? meta : undefined;
}

function readLaunchReceipt(runDir) {
  const launch = readJson(path.join(runDir, 'launch.json'));
  return launch && typeof launch === 'object' ? launch : undefined;
}

/** Distinct, honest lifecycle stages. A supervisor lock is never a reviewer start. */
function readExecutionStages(runDir) {
  const executionId = path.basename(runDir);
  const launch = readLaunchReceipt(runDir);
  const lock = readLock(runDir);
  const meta = readMeta(runDir);
  const journal = readCommittedWireLines(runDir);
  const admitted = Boolean(lock && typeof lock.executionId === 'string' && pidAlive(lock.pid));
  const attemptReserved = journal.attempts.length > 0;
  const reviewerPid = meta && Number.isInteger(meta.agyPid) ? meta.agyPid : undefined;
  const reviewerStarted = reviewerPid !== undefined && pidAlive(reviewerPid)
    ? 'verified'
    : attemptReserved ? 'unverified' : false;
  return {
    launcherStarted: Boolean(launch && Number.isInteger(launch.supervisorPid)),
    supervisorAdmitted: admitted,
    preflightPending: admitted && !attemptReserved,
    attemptReserved,
    reviewerStarted,
    terminal: journal.terminal || null,
    durableTerminal: Boolean(journal.terminal),
    cleanupConfirmed: terminalCleanupConfirmed(journal.terminal, meta, {
      executionId,
      runDir,
      journalExecutionId: journal.executionId,
      identityMismatch: journal.identityMismatch,
    }),
    journalRecords: journal.records,
    identityMismatch: journal.identityMismatch,
  };
}

/**
 * Active managed allocations derived from existing adapter evidence, not a new
 * allocation store. A lock whose owner is gone but whose journal has no
 * confirmed-cleanup terminal is an unknown cleanup and still occupies a slot.
 */
function activeManagedExecutions({ runRoot }) {
  const active = [];
  const unknown = [];
  let entries = [];
  try {
    entries = fs.readdirSync(runRoot, { withFileTypes: true });
  } catch {
    return { active, unknown };
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const runDir = path.join(runRoot, entry.name);
    const lock = readLock(runDir);
    const meta = readMeta(runDir);
    const journal = readCommittedWireLines(runDir);
    if (terminalCleanupConfirmed(journal.terminal, meta, {
      executionId: entry.name,
      runDir,
      journalExecutionId: journal.executionId,
      identityMismatch: journal.identityMismatch,
    })) continue;
    const hasEvidence = Boolean(lock) || journal.records > 0 || Boolean(meta) || Boolean(readLaunchReceipt(runDir));
    if (!hasEvidence) continue;
    const item = { executionId: entry.name, pid: lock ? lock.pid ?? null : null, runDir };
    if (lock && pidAlive(lock.pid)) active.push(item);
    else unknown.push(item);
  }
  return { active, unknown };
}

/** Run ids already owned by the managed domain, so they are never counted twice. */
function managedRunIds({ stateDir }) {
  const ids = new Set();
  let entries = [];
  try {
    entries = fs.readdirSync(managedRunsDir({ stateDir }), { withFileTypes: true });
  } catch {
    return ids;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const mapping = readJson(path.join(managedRunsDir({ stateDir }), entry.name));
    if (mapping && typeof mapping.runId === 'string') ids.add(mapping.runId);
  }
  return ids;
}

/**
 * Only explicit applicable lifecycle records occupy the Herdr share of the
 * domain: a prepared (pending) or consuming run. Historical `.result.json`,
 * `.consumed`, managed-domain runs and the run being dispatched never do.
 */
function activeHerdrRuns({ stateDir, excludeRunId }) {
  const active = [];
  let entries = [];
  try {
    entries = fs.readdirSync(stateDir, { withFileTypes: true });
  } catch {
    return active;
  }
  const managed = managedRunIds({ stateDir });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    if (name.endsWith('.result.json') || name.endsWith('.consumed')) continue;
    let runId;
    if (name.endsWith('.consuming')) runId = name.slice(0, -'.consuming'.length);
    else if (name.endsWith('.json')) runId = name.slice(0, -'.json'.length);
    else continue;
    if (runId === excludeRunId || managed.has(runId)) continue;
    active.push(runId);
  }
  return active;
}

/**
 * Bounded external accounting at the ECC authority boundary. Scope: one ECC
 * state dir (one repository). Native subagent activity is not observable from
 * this process, so a mixed-runtime total maximum is NOT claimed.
 */
function evaluateCapacity({ stateDir, runRoot, limit = DEFAULT_CONCURRENCY_LIMIT, excludeRunId }) {
  const managed = activeManagedExecutions({ runRoot });
  const herdr = activeHerdrRuns({ stateDir, excludeRunId });
  const reservations = externalAdmission.readReservations({ stateDir });
  const allocations = new Set();
  for (const item of [...managed.active, ...managed.unknown]) allocations.add(externalAdmission.allocationKey('managed-agy', item.executionId));
  for (const runId of herdr) allocations.add(externalAdmission.allocationKey('herdr', runId));
  for (const reservation of reservations) {
    allocations.add(reservation.invalid
      ? `invalid:${reservation.reservationId}`
      : externalAdmission.allocationKey(reservation.transport, reservation.transport === 'herdr' ? reservation.runId : reservation.executionId));
  }
  const occupied = allocations.size;
  return {
    allowed: occupied < limit,
    limit,
    scope: 'repository-ecc-state-dir',
    occupied,
    managedActive: managed.active.length,
    managedUnknown: managed.unknown.length,
    reservations: reservations.length,
    herdrActive: herdr.length,
    nativeParticipation: 'not-observable',
    mixedRuntimeTotalClaimed: false,
  };
}

/**
 * Reconciliation-only disposition for one reservation. It reads existing
 * evidence and never launches, retries or respawns anything.
 */
function reservationDisposition({ stateDir, runRoot, reservation }) {
  if (!reservation || reservation.invalid) return null;
  if (reservation.transport === 'managed-agy') {
    const stages = readExecutionStages(path.join(runRoot, reservation.executionId));
    return stages.cleanupConfirmed ? { released: true, disposition: 'managed-cleanup-confirmed' } : null;
  }
  if (reservation.transport === 'herdr') {
    const consumed = path.join(stateDir, `${reservation.runId}.consumed`);
    const consuming = path.join(stateDir, `${reservation.runId}.consuming`);
    if (fs.existsSync(consumed) && !fs.existsSync(consuming)) return { released: true, disposition: 'herdr-settled' };
  }
  return null;
}

/**
 * Atomic shared admission. The occupancy read and the reservation write happen
 * under one ECC-owned critical section, so a distinct execution cannot pass the
 * same check before the first reservation is visible.
 */
function acquireExternalAdmission({ stateDir, runId, executionId, transport, limit = DEFAULT_CONCURRENCY_LIMIT }) {
  const runRoot = path.join(stateDir, 'managed-runs', 'executions');
  return externalAdmission.acquireAdmission({
    stateDir,
    runId,
    executionId,
    transport,
    limit,
    collectOccupants: () => ({
      managed: (() => {
        const managed = activeManagedExecutions({ runRoot });
        return [...managed.active, ...managed.unknown].map(item => ({ executionId: item.executionId }));
      })(),
      herdr: activeHerdrRuns({ stateDir, excludeRunId: runId }).map(item => ({ runId: item })),
    }),
    resolveReservation: (reservation) => reservationDisposition({ stateDir, runRoot, reservation }),
  });
}

function releaseExternalAdmission({ stateDir, reservation, disposition }) {
  return externalAdmission.releaseAdmission({ stateDir, reservation, disposition });
}

function runCli(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env || process.env,
    encoding: 'utf8',
    timeout: options.timeoutMs || DEFAULT_CLI_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
    shell: false,
  });
  return {
    code: result.status,
    signal: result.signal || null,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

function parseJsonOutput(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function adapterArgs(bridgeRoot, ...args) {
  return [path.join(bridgeRoot, 'bin', 'agy-review.ts'), ...args];
}

function runnerCommand() {
  // The accepted adapter is a Bun entrypoint (shebang `bun`); invoke it with the
  // installed Bun explicitly so PATH resolution is not part of the contract.
  return process.env.ECC_BUN || 'bun';
}

/**
 * The trusted execution record projection. Only the adapter's authority fields
 * are copied; everything else stays bound in the ECC mapping record.
 */
function buildExecutionRecord({ executionId, workspace, agyPath, runRoot, prompt, timeoutSec, model, variant }) {
  // The adapter derives its run dir as <runRoot>/<executionId>; runRoot is the
  // trusted root, never the run dir itself. Requested model/variant are part of
  // the record/plan; the adapter re-validates model against `agy models` before
  // spawning and records requested vs observed honestly.
  const record = {
    executionId,
    workspace,
    agyPath,
    runRoot,
    prompt,
    model: typeof model === 'string' && model.trim() !== '' ? model : null,
    variant: typeof variant === 'string' && variant.trim() !== '' ? variant : null,
  };
  if (timeoutSec !== undefined) record.timeoutSec = timeoutSec;
  return record;
}

/**
 * One authorized managed dispatch. Stages are explicit so a launcher exit can
 * never be reported as reviewer start or completion. A reservation acquired by
 * the shared dispatch seam is reused; a direct caller still gets atomic
 * admission inside this function.
 */
function dispatchManagedAgy(options = {}) {
  const {
    runId,
    assignment,
    authorization,
    repository,
    ownerSessionId,
    stateDir,
    bridgeRoot,
    agyPath,
    workspace,
    prompt,
    timeoutSec,
    model = null,
    variant = null,
    admissionTimeoutMs = DEFAULT_ADMISSION_TIMEOUT_MS,
    pollMs = 100,
    launchImpl,
    sleepImpl = sleepSync,
    now = nowIso,
    signal,
    deps = {},
    reservation: suppliedReservation,
    command,
    role,
    scope,
    expectedBindingSha256,
    startWatchdog = deps.startWatchdog,
  } = options;

  const stages = {
    authorizationAccepted: false,
    dispatchReserved: false,
    launcherStarted: false,
    supervisorAdmitted: false,
    preflightPending: false,
    attemptReserved: false,
    reviewerStarted: false,
    reviewerStartState: 'none',
    terminalObserved: false,
    durableTerminal: false,
    resultVerified: false,
  };
  const fail = (code, message, details = {}, context = {}) => ({ ok: false, code, message, stages, details, ...context });

  try {
    if (!assignment || typeof assignment !== 'object' || typeof assignment.assignmentId !== 'string') {
      return fail('ROUTING_ASSIGNMENT_INVALID', 'A prepared ECC assignment is required.');
    }
    if (typeof runId !== 'string' || runId.trim() === '') {
      return fail('ROUTING_ASSIGNMENT_INVALID', 'A run id is required.');
    }
    if (typeof ownerSessionId !== 'string' || ownerSessionId.trim() === '') {
      return fail('ROUTING_ASSIGNMENT_INVALID', 'The owning session identity is required.');
    }
    if (typeof repository !== 'string' || repository.trim() === '') {
      return fail('ROUTING_ASSIGNMENT_INVALID', 'The repository root is required.');
    }
    const repo = fs.realpathSync(path.resolve(repository));
    const adapter = adapterIdentity({ bridgeRoot });
    const agy = agyIdentity({ agyPath });
    const trustedStateDir = canonicalStateDir({ stateDir });
    const ws = fs.realpathSync(path.resolve(workspace || repo));
    const requestedModel = model === undefined || model === null || model === '' ? null : model;
    const requestedVariant = variant === undefined || variant === null || variant === '' ? null : variant;
    if (requestedModel !== null && (typeof requestedModel !== 'string' || requestedModel.trim() === '')) {
      return fail('ROUTING_ASSIGNMENT_INVALID', 'The requested model must be a non-empty string or null.');
    }
    if (requestedVariant !== null && (typeof requestedVariant !== 'string' || requestedVariant.trim() === '')) {
      return fail('ROUTING_ASSIGNMENT_INVALID', 'The requested variant must be a non-empty string or null.');
    }

    // Every expected value is a caller-supplied fact. Reading them back from
    // the authorization being checked would make the check circular.
    assertManagedAuthorization(authorization, {
      repository: repo,
      scope,
      command,
      role,
      assignmentId: assignment.assignmentId,
      ownerSessionId,
      transport: 'managed-agy',
      bindingSha256: expectedBindingSha256,
      adapter,
      agy,
      stateDir: trustedStateDir,
    });
    stages.authorizationAccepted = true;

    const executionId = managedExecutionId({ runId, assignmentId: assignment.assignmentId, repository: repo });
    if (!EXECUTION_ID_RE.test(executionId)) {
      return fail('ROUTING_ASSIGNMENT_INVALID', 'The managed execution identity is not path-safe.');
    }
    const existing = readMapping({ stateDir: trustedStateDir, runId });
    if (existing) {
      if (existing.managedExecutionId !== executionId) {
        return fail('ROUTING_CONFIRMATION_MISMATCH', 'This run id is already mapped to another managed execution.');
      }
      if (existing.ownerSessionId !== ownerSessionId) {
        return fail('ROUTING_SESSION_MISMATCH', 'Another owning session already claimed this managed execution.');
      }
      const existingJournal = readCommittedWireLines(existing.runDir);
      if (existing.consumed === true || terminalCleanupConfirmed(existingJournal.terminal, readMeta(existing.runDir), {
        executionId: existing.managedExecutionId,
        runDir: existing.runDir,
        journalExecutionId: existingJournal.executionId,
        identityMismatch: existingJournal.identityMismatch,
      })) {
        return fail('ROUTING_CONFIRMATION_CONSUMED', 'This managed execution is already settled and cannot be relaunched.');
      }
      const lock = readLock(existing.runDir);
      if (lock && pidAlive(lock.pid)) {
        return fail('ROUTING_CONFIRMATION_REQUIRED', 'This managed execution is already admitted.');
      }
      // A crashed execution with an open journal is never respawned: its identity
      // is consumed and an explicit recovery/reconciliation is required.
      if (existingJournal.records > 0 && !existingJournal.terminal) {
        return fail(
          'ROUTING_RECOVERY_REQUIRED',
          'A prior managed execution has an open journal; nothing is respawned automatically.',
        );
      }
    }

    // Validate the requested model against the bound binary's own `agy models`
    // listing before reserving or writing anything. A missing listing or an
    // unknown model refuses dispatch instead of letting AGY ignore `--model`.
    let modelSelection = { ok: true, requested: requestedModel, selected: null, models: null };
    if (requestedModel !== null) {
      modelSelection = agyModels.validateAgyModel({
        agyPath: agy.path,
        model: requestedModel,
        run: deps.runModelList,
      });
      if (!modelSelection.ok) {
        return fail(modelSelection.code, modelSelection.message, {
          model: requestedModel,
          ...(modelSelection.models ? { availableModels: modelSelection.models } : {}),
        });
      }
    }

    const runRoot = path.join(trustedStateDir, 'managed-runs', 'executions');
    const runDir = path.join(runRoot, executionId);
    let reservation = suppliedReservation;
    if (!reservation) {
      const admitted = acquireExternalAdmission({ stateDir: trustedStateDir, runId, executionId, transport: 'managed-agy' });
      if (!admitted.ok) {
        return {
          ...fail(admitted.code, admitted.capacity ? 'The approved external allocation limit is reached.' : admitted.message, {}),
          capacity: admitted.capacity,
        };
      }
      reservation = admitted.reservation;
    }
    stages.dispatchReserved = true;

    const record = buildExecutionRecord({
      executionId,
      workspace: ws,
      agyPath: agy.path,
      runRoot,
      prompt: typeof prompt === 'string' && prompt.trim() !== '' ? prompt : (assignment.prompt || 'Review the authorized assignment.'),
      timeoutSec: timeoutSec === undefined ? DEFAULT_AGY_TIMEOUT_SEC : timeoutSec,
      model: requestedModel,
      variant: requestedVariant,
    });
    ensurePrivateDir(runDir);
    const recordPath = recordPathFor({ runDir });
    writePrivateJson(recordPath, record);
    // Sealed after the single write: the launcher and supervisor only read it.
    fs.chmodSync(recordPath, 0o400);
    const recordHash = recordSha256(recordPath);
    writeMapping({
      stateDir: trustedStateDir,
      runId,
      mapping: {
        managedExecutionId: executionId,
        runDir,
        repository: repo,
        assignmentId: assignment.assignmentId,
        ownerSessionId,
        bindingSha256: expectedBindingSha256,
        adapterRoot: adapter.root,
        adapterDigest: adapter.digest,
        agyPath: agy.path,
        executionRecordSha256: recordHash,
        requestedModel,
        requestedVariant,
        selectedModel: modelSelection.selected,
        modelObserved: 'unverified',
        variantObserved: 'unverified',
        reservationId: reservation.reservationId,
        createdAt: now(),
        consumed: false,
      },
    });
    // Lifecycle ownership begins BEFORE the potentially unowned launch: the
    // watchdog is a child of this dispatch, so pending admission is covered
    // too. A watchdog that cannot be established is an honest failure, never
    // an unqualified lifecycle-managed success.
    let watchdog = null;
    if (typeof startWatchdog === 'function') {
      try {
        watchdog = startWatchdog({ ownerPid: process.pid, runDir, bridgeRoot: adapter.root, repository: repo, executionId });
      } catch {
        watchdog = null;
      }
    } else if (deps.watchdog !== false) {
      try {
        const { startOwnerWatchdog } = require('./owner-watchdog');
        watchdog = startOwnerWatchdog({ ownerPid: process.pid, runDir, bridgeRoot: adapter.root, repository: repo, executionId });
      } catch {
        watchdog = null;
      }
    }
    const stopWatchdog = () => {
      if (watchdog && typeof watchdog.stop === 'function') watchdog.stop();
    };
    if (deps.watchdog !== false && !watchdog) {
      releaseExternalAdmission({ stateDir: trustedStateDir, reservation, disposition: 'ownership-unestablished' });
      return fail(
        'ROUTING_OWNERSHIP_UNESTABLISHED',
        'The lifecycle watchdog could not be established; nothing was launched.',
        { reservationId: reservation.reservationId },
        { managedRunDir: runDir, managedExecutionId: executionId, reservation },
      );
    }
    if (signal && signal.aborted) {
      stopWatchdog();
      releaseExternalAdmission({ stateDir: trustedStateDir, reservation, disposition: 'cancelled-before-launch' });
      return fail(
        'ROUTING_CONFIRMATION_CONSUMED',
        'The dispatch was cancelled before launch.',
        { reservationId: reservation.reservationId },
        { managedRunDir: runDir, managedExecutionId: executionId, reservation },
      );
    }
    const launch = launchImpl || ((command, args, opts) => runCli(command, args, opts));
    // Final pre-launch verification: the record consumed by the launcher is the
    // exact record that was confirmed. Under the documented trusted-caller
    // model ECC never rewrites it after this point.
    if (recordSha256(recordPath) !== recordHash) {
      stopWatchdog();
      releaseExternalAdmission({ stateDir: trustedStateDir, reservation, disposition: 'authorization-changed-before-launch' });
      return fail(
        'ROUTING_AUTHORIZATION_CHANGED',
        'The authorization record changed before launch; nothing was started.',
        { reservationId: reservation.reservationId },
        { managedRunDir: runDir, managedExecutionId: executionId, reservation },
      );
    }
    let launcher;
    let launchState;
    try {
      launcher = launch(runnerCommand(), adapterArgs(adapter.root, 'start', '--authorization', recordPath), {
        cwd: repo,
        detached: true,
        stdio: 'ignore',
        env: process.env,
        timeoutMs: DEFAULT_CLI_TIMEOUT_MS,
      });
      launchState = 'launched';
      stages.launcherStarted = true;
    } catch (error) {
      // A thrown launch does not establish definite absence. Preserve ownership
      // and reconciliation state instead of releasing the allocation.
      return fail(
        'ROUTING_BACKEND_UNAVAILABLE',
        `The managed adapter launch outcome is unknown: ${error.message}`,
        { reservationId: reservation.reservationId },
        {
          managedRunDir: runDir,
          managedExecutionId: executionId,
          reservation,
          launchState: 'unknown',
          reconciliation: { required: true, reason: 'launch-exception' },
        },
      );
    }
    if (launcher && launcher.error) {
      // A spawn error means the process was never created: definite absence.
      stopWatchdog();
      releaseExternalAdmission({ stateDir: trustedStateDir, reservation, disposition: 'launcher-spawn-failed' });
      return fail(
        'ROUTING_BACKEND_UNAVAILABLE',
        `The managed adapter launcher failed: ${launcher.error.message}`,
        { reservationId: reservation.reservationId },
        { managedRunDir: runDir, managedExecutionId: executionId, reservation, launchState: 'not-launched' },
      );
    }

    // The authorization record is re-read by the detached supervisor. Under the
    // documented same-user trust model a hostile writer is out of scope, but an
    // accidental mutation must be detected before we wait, and an uncertain
    // execution is reconciled rather than left untracked.
    if (recordSha256(recordPath) !== recordHash) {
      const reconciled = cancelManagedExecution({
        runId,
        stateDir: trustedStateDir,
        repository: repo,
        ownerSessionId,
        bridgeRoot: adapter.root,
        deps,
        now,
      });
      if (reconciled.ok && reconciled.cleanupConfirmed) {
        stopWatchdog();
        releaseExternalAdmission({ stateDir: trustedStateDir, reservation, disposition: 'authorization-changed-cancelled' });
        return {
          ...fail('ROUTING_AUTHORIZATION_CHANGED', 'The authorization record changed during handoff; the execution was cancelled.', { reservationId: reservation.reservationId }, { managedRunDir: runDir, managedExecutionId: executionId, reservation }),
          cancel: reconciled,
        };
      }
      return {
        ...fail('ROUTING_RECOVERY_REQUIRED', 'The authorization record changed during handoff and cancellation is unconfirmed; the allocation is retained.', { reservationId: reservation.reservationId }, {
          managedRunDir: runDir,
          managedExecutionId: executionId,
          reservation,
          reconciliation: { required: true, reason: 'authorization-changed-cancel-unconfirmed' },
        }),
        cancel: reconciled,
      };
    }

    const deadline = Date.now() + admissionTimeoutMs;
    let lock;
    while (Date.now() < deadline) {
      if (signal && signal.aborted) break;
      lock = readLock(runDir);
      if (lock && lock.executionId === executionId && pidAlive(lock.pid)) break;
      sleepImpl(pollMs);
    }
    if (recordSha256(recordPath) !== recordHash) {
      const reconciled = cancelManagedExecution({
        runId,
        stateDir: trustedStateDir,
        repository: repo,
        ownerSessionId,
        bridgeRoot: adapter.root,
        deps,
        now,
      });
      if (reconciled.ok && reconciled.cleanupConfirmed) {
        stopWatchdog();
        releaseExternalAdmission({ stateDir: trustedStateDir, reservation, disposition: 'authorization-changed-cancelled' });
        return {
          ...fail('ROUTING_AUTHORIZATION_CHANGED', 'The authorization record changed during admission; the execution was cancelled.', { reservationId: reservation.reservationId }, { managedRunDir: runDir, managedExecutionId: executionId, reservation }),
          cancel: reconciled,
        };
      }
      return {
        ...fail('ROUTING_RECOVERY_REQUIRED', 'The authorization record changed during admission and cancellation is unconfirmed; the allocation is retained.', { reservationId: reservation.reservationId }, {
          managedRunDir: runDir,
          managedExecutionId: executionId,
          reservation,
          reconciliation: { required: true, reason: 'authorization-changed-cancel-unconfirmed' },
        }),
        cancel: reconciled,
      };
    }
    if ((signal && signal.aborted) || !lock || lock.executionId !== executionId || !pidAlive(lock.pid)) {
      // Absence of a lock at one instant is not proof that a detached supervisor
      // cannot admit later. Reconcile through the accepted cancel consumer and
      // keep the allocation unless settlement is confirmed.
      const reconciled = cancelManagedExecution({
        runId,
        stateDir: trustedStateDir,
        repository: repo,
        ownerSessionId,
        bridgeRoot: adapter.root,
        deps,
        now,
      });
      const cancelSettled = Boolean(reconciled.ok && reconciled.cleanupConfirmed);
      if (cancelSettled) {
        stopWatchdog();
        releaseExternalAdmission({ stateDir: trustedStateDir, reservation, disposition: 'startup-cancelled' });
      }
      const code = signal && signal.aborted ? 'ROUTING_CANCELLED' : 'ROUTING_ADMISSION_UNCONFIRMED';
      const message = signal && signal.aborted
        ? 'The dispatch was cancelled during startup; cancellation disposition is reported.'
        : 'No admitted supervisor was observed; the launch is reconciled, not declared absent.';
      return {
        ...fail(code, message, { reservationId: reservation.reservationId }, {
          managedRunDir: runDir,
          managedExecutionId: executionId,
          reservation,
          ...(cancelSettled ? {} : { reconciliation: { required: true, reason: 'pending-admission-unconfirmed' } }),
        }),
        cancel: reconciled,
        pendingAdmission: true,
        watchdog: watchdog ? { pid: watchdog.pid || null, bounded: true } : null,
      };
    }

    const live = readExecutionStages(runDir);
    stages.supervisorAdmitted = true;
    stages.preflightPending = live.preflightPending;
    stages.attemptReserved = live.attemptReserved;
    stages.reviewerStarted = live.reviewerStarted === 'verified';
    stages.reviewerStartState = typeof live.reviewerStarted === 'string' ? live.reviewerStarted : (live.reviewerStarted ? 'verified' : 'none');

    return {
      ok: true,
      code: null,
      message: null,
      launchState: 'launched',
      stages,
      managedExecutionId: executionId,
      runDir,
      reservation,
      supervisor: { pid: lock.pid, instance: lock.instance || null },
      watchdog: watchdog ? { pid: watchdog.pid || null, bounded: true } : null,
      model: {
        requested: requestedModel,
        selected: modelSelection.selected,
        observed: 'unverified',
      },
      variant: {
        requested: requestedVariant,
        observed: 'unverified',
        applied: false,
      },
    };
  } catch (error) {
    if (error instanceof RoutingError) return fail(error.code, error.message, error.details);
    throw error;
  }
}

/**
 * Cancellation. Ordinary cancellation requires the verified owning session;
 * an owner/operator recovery override is a distinct, explicit path and is
 * recorded as such. A missing identity is never treated as ownership.
 */
function cancelManagedExecution(options = {}) {
  const {
    runId,
    stateDir,
    repository,
    ownerSessionId,
    operatorOverride = false,
    bridgeRoot,
    deps = {},
    timeoutMs = DEFAULT_CLI_TIMEOUT_MS,
    now = nowIso,
  } = options;
  const trustedStateDir = canonicalStateDir({ stateDir });
  const mapping = readMapping({ stateDir: trustedStateDir, runId });
  if (!mapping) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'No managed execution is mapped to this run.' };
  }
  if (typeof repository !== 'string' || repository.trim() === '') {
    return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'The repository identity is required for cancellation.' };
  }
  if (fs.realpathSync(path.resolve(repository)) !== mapping.repository) {
    return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'The managed execution belongs to another repository.' };
  }
  if (!operatorOverride) {
    if (typeof ownerSessionId !== 'string' || ownerSessionId.trim() === '') {
      return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'The owning session identity is required for cancellation.' };
    }
    if (mapping.ownerSessionId !== ownerSessionId) {
      return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'Another owning session cannot cancel this managed execution.' };
    }
  }
  const adapter = adapterIdentity({ bridgeRoot });
  if ((mapping.adapterRoot && path.resolve(mapping.adapterRoot) !== adapter.root)
    || (mapping.adapterDigest && mapping.adapterDigest !== adapter.digest)) {
    return { ok: false, code: 'ROUTING_AUTHORIZATION_MISMATCH', message: 'The approved adapter identity changed since dispatch.' };
  }
  const run = deps.run || runCli;
  const result = run(runnerCommand(), adapterArgs(adapter.root, 'cancel', '--run-dir', mapping.runDir), {
    cwd: mapping.repository,
    timeoutMs,
  });
  const output = parseJsonOutput(result.stdout);
  const base = { operatorOverride, at: now() };
  if (result.code !== 0 && !output) {
    return { ok: false, code: 'ROUTING_BACKEND_UNAVAILABLE', message: 'The managed cancel command failed.', stderr: result.stderr.slice(0, 400), ...base };
  }
  const verified = output && (output.status === 'cancelled' || output.status === 'succeeded' || output.status === 'failed' || output.status === 'blocked');
  const unknown = output && output.status === 'unknown';
  if (verified) {
    // Cleanup comes from the committed durable terminal, not from the CLI label
    // alone: the reported settlement must match the journal projection, the
    // meta record must carry no unresolved-cleanup flags, and every one of
    // those records must belong to this exact execution.
    const projection = readCommittedWireLines(mapping.runDir);
    const meta = readMeta(mapping.runDir);
    const cleanupConfirmed = terminalCleanupConfirmed(projection.terminal, meta, {
      executionId: mapping.managedExecutionId,
      runDir: mapping.runDir,
      journalExecutionId: projection.executionId,
      identityMismatch: projection.identityMismatch,
      cancellation: output,
    });
    return {
      ok: true,
      code: null,
      status: output.status,
      completion: output.completion,
      reason: output.reason || null,
      cleanupConfirmed,
      runDir: mapping.runDir,
      output,
      ...base,
    };
  }
  if (unknown) {
    return {
      ok: false,
      code: 'ROUTING_CANCEL_UNCONFIRMED',
      message: 'The managed execution could not be confirmed cancelled.',
      status: output.status,
      completion: output.completion,
      reason: output.reason || null,
      cleanupConfirmed: false,
      runDir: mapping.runDir,
      output,
      ...base,
    };
  }
  return { ok: false, code: 'ROUTING_BACKEND_UNAVAILABLE', message: 'The managed cancel command returned no settlement.', cleanupConfirmed: false, runDir: mapping.runDir, output, ...base };
}

/**
 * The narrow ECC-side structured-result consumer. It reads only committed
 * journal wire lines, applies the accepted canonical result semantics, and
 * returns the reviewer's final response for the existing ECC verifier. The
 * rendered viewer text is presentation and is never parsed for a verdict.
 */
function readStructuredReviewResult({ runDir }) {
  const projection = readCommittedWireLines(runDir);
  if (projection.identityMismatch) {
    return {
      ok: false,
      code: 'ROUTING_CONFIRMATION_MISMATCH',
      message: 'The committed journal mixes execution identities; no reviewer result is attributable.',
      unverified: true,
    };
  }
  if (projection.executionId === undefined) {
    return { ok: false, code: 'ROUTING_TERMINAL_MISSING', message: 'No committed journal evidence exists.', unverified: true };
  }
  const conversationIds = new Set();
  const results = [];
  for (const line of projection.lines) {
    let root;
    try {
      root = JSON.parse(line);
    } catch {
      return { ok: false, code: 'RESULT_UNSTRUCTURED', message: 'A committed line is not valid JSON.', unverified: true };
    }
    if (!root || typeof root !== 'object' || Array.isArray(root)) {
      return { ok: false, code: 'RESULT_UNSTRUCTURED', message: 'A committed line is not a canonical event object.', unverified: true };
    }
    const kind = typeof root.event === 'string' ? root.event : undefined;
    if (!kind) {
      return { ok: false, code: 'RESULT_UNSTRUCTURED', message: 'A committed line carries no event name.', unverified: true };
    }
    const candidates = [root, root.init, root.step_update, root.result];
    for (const candidate of candidates) {
      if (candidate && typeof candidate === 'object' && typeof candidate.conversation_id === 'string' && candidate.conversation_id.trim()) {
        conversationIds.add(candidate.conversation_id.trim());
      }
    }
    if (kind === 'result') {
      const result = root.result;
      if (!result || typeof result !== 'object') {
        return { ok: false, code: 'RESULT_UNSTRUCTURED', message: 'The result envelope is malformed.', unverified: true };
      }
      const status = typeof result.status === 'string' ? result.status : undefined;
      if (!['SUCCESS', 'ERROR', 'FAILED', 'CANCELLED'].includes(status)) {
        return { ok: false, code: 'RESULT_UNSTRUCTURED', message: 'The result envelope has no accepted status.', unverified: true };
      }
      results.push({ status, response: typeof result.response === 'string' ? result.response : undefined });
    }
  }
  if (conversationIds.size > 1) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The committed evidence mixes conversation identities.', unverified: true };
  }
  if (results.length === 0) {
    return { ok: false, code: 'RESULT_UNSTRUCTURED', message: 'No committed result event exists.', unverified: true };
  }
  if (results.length > 1) {
    return { ok: false, code: 'RESULT_CONFLICT', message: 'More than one committed result event exists; the reviewer output is ambiguous.', unverified: true };
  }
  const [result] = results;
  if (result.status !== 'SUCCESS') {
    return { ok: false, code: 'ROUTING_TERMINAL_NOT_SUCCESS', message: `The reviewer result status is ${result.status}.`, resultStatus: result.status, unverified: true };
  }
  if (typeof result.response !== 'string' || result.response.trim() === '') {
    return { ok: false, code: 'RESULT_UNSTRUCTURED', message: 'The reviewer result carries no response text.', resultStatus: result.status, unverified: true };
  }
  return {
    ok: true,
    response: result.response,
    resultStatus: result.status,
    conversationId: conversationIds.size === 1 ? [...conversationIds][0] : undefined,
    executionId: projection.executionId,
    records: projection.records,
    terminal: projection.terminal || null,
    partialTail: projection.partialTail,
  };
}

/**
 * Standalone observation: the accepted CLI's journal-aware status and view.
 * Opening or closing this view never changes allocations or spawns a reviewer.
 * Observation is an owner operation: a foreign repository or session cannot
 * read the mapped execution.
 */
function observeManagedExecution(options = {}) {
  const {
    runId,
    stateDir,
    repository,
    ownerSessionId,
    deps = {},
    timeoutMs = DEFAULT_CLI_TIMEOUT_MS,
    expectedExecutionId,
    bridgeRoot,
  } = options;
  const trustedStateDir = canonicalStateDir({ stateDir });
  const mapping = readMapping({ stateDir: trustedStateDir, runId });
  if (!mapping) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_REQUIRED', message: 'No managed execution is mapped to this run.' };
  }
  if (typeof repository !== 'string' || repository.trim() === '') {
    return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'The repository identity is required for observation.' };
  }
  let repositoryRoot;
  try {
    repositoryRoot = fs.realpathSync(path.resolve(repository));
  } catch {
    return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'The observation repository does not exist.' };
  }
  if (repositoryRoot !== mapping.repository) {
    return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'The managed execution belongs to another repository.' };
  }
  if (typeof ownerSessionId !== 'string' || ownerSessionId.trim() === '' || mapping.ownerSessionId !== ownerSessionId) {
    return { ok: false, code: 'ROUTING_SESSION_MISMATCH', message: 'Another owning session cannot observe this managed execution.' };
  }
  if (expectedExecutionId !== undefined && expectedExecutionId !== mapping.managedExecutionId) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The selected execution does not match the ECC mapping.', unverified: true };
  }
  const adapter = adapterIdentity({ bridgeRoot });
  if ((mapping.adapterRoot && path.resolve(mapping.adapterRoot) !== adapter.root)
    || (mapping.adapterDigest && mapping.adapterDigest !== adapter.digest)) {
    return { ok: false, code: 'ROUTING_AUTHORIZATION_MISMATCH', message: 'The approved adapter identity changed since dispatch.', unverified: true };
  }
  const run = deps.run || runCli;
  const status = run(runnerCommand(), adapterArgs(adapter.root, 'status', '--run-dir', mapping.runDir), { cwd: mapping.repository, timeoutMs });
  const view = run(runnerCommand(), adapterArgs(adapter.root, 'view', '--run-dir', mapping.runDir), { cwd: mapping.repository, timeoutMs });
  const statusJson = parseJsonOutput(status.stdout);
  const journal = readCommittedWireLines(mapping.runDir);
  if (!statusJson) {
    return { ok: false, code: 'ROUTING_ARTIFACT_UNAVAILABLE', message: 'The managed status could not be read.', unverified: true };
  }
  if (journal.identityMismatch) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The journal mixes execution identities.', unverified: true };
  }
  if (journal.executionId !== undefined && journal.executionId !== mapping.managedExecutionId) {
    return { ok: false, code: 'ROUTING_CONFIRMATION_MISMATCH', message: 'The journal belongs to another execution.', unverified: true };
  }
  return {
    ok: true,
    managedExecutionId: mapping.managedExecutionId,
    runDir: mapping.runDir,
    status: statusJson.status,
    completion: statusJson.completion,
    reason: statusJson.reason || null,
    model: statusJson.model || 'unverified',
    requestedModel: statusJson.requestedModel !== undefined ? statusJson.requestedModel : (mapping.requestedModel ?? null),
    selectedModel: statusJson.selectedModel !== undefined ? statusJson.selectedModel : (mapping.selectedModel ?? null),
    variant: statusJson.variant || 'unverified',
    requestedVariant: statusJson.requestedVariant !== undefined ? statusJson.requestedVariant : (mapping.requestedVariant ?? null),
    terminal: statusJson.journal ? statusJson.journal.terminal : (journal.terminal || null),
    records: journal.records,
    lastSeq: journal.lastSeq,
    partialTail: journal.partialTail,
    // Presentation only. Never an input to the result verifier.
    activity: view.stdout,
    activityExit: view.code,
    diagnostics: view.stderr.trim() === '' ? [] : view.stderr.trim().split('\n').slice(-5),
  };
}

/**
 * Verified handoff: durable terminal first, then the accepted assignment
 * verifier over the structured committed reviewer result. Runtime SUCCESS and
 * rendered activity alone are never review acceptance.
 */
function collectManagedHandoff(options = {}) {
  const {
    runId,
    stateDir,
    repository,
    ownerSessionId,
    assignment,
    mode = 'advisory',
    deps = {},
    timeoutMs,
    expectedReviewedSha256,
    bridgeRoot,
    waitMs = 0,
    pollMs = 100,
    sleepImpl = sleepSync,
  } = options;
  const deadline = Date.now() + waitMs;
  let observed;
  for (;;) {
    observed = observeManagedExecution({ runId, stateDir, repository, ownerSessionId, deps, timeoutMs, bridgeRoot });
    if (!observed.ok || observed.terminal || Date.now() >= deadline) break;
    sleepImpl(pollMs);
  }
  if (!observed.ok) {
    return { ok: false, code: observed.code, message: observed.message, decisionEligible: false, authority: 'advisory-evidence-only' };
  }
  if (!observed.terminal) {
    return {
      ok: false,
      code: 'ROUTING_TERMINAL_MISSING',
      message: 'No durable terminal record exists; no handoff is possible.',
      observed,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  if (observed.terminal.status !== 'succeeded' || observed.terminal.completion === 'unknown') {
    return {
      ok: false,
      code: 'ROUTING_TERMINAL_NOT_SUCCESS',
      message: `The durable terminal is ${observed.terminal.status} (${observed.terminal.completion || 'no completion'}).`,
      observed,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  if (expectedReviewedSha256 !== undefined && assignment && assignment.reviewedSha256 !== expectedReviewedSha256) {
    return {
      ok: false,
      code: 'RESULT_ARTIFACT_CHANGED',
      message: 'The reviewed bytes changed during execution.',
      observed,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  const structured = readStructuredReviewResult({ runDir: observed.runDir });
  if (!structured.ok) {
    return {
      ok: false,
      code: structured.code,
      message: structured.message,
      observed,
      structuredResult: structured,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  if (structured.executionId !== observed.managedExecutionId) {
    return {
      ok: false,
      code: 'ROUTING_CONFIRMATION_MISMATCH',
      message: 'The reviewer result does not belong to the mapped execution.',
      observed,
      structuredResult: structured,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  // The response and the durable terminal must come from ONE consistent
  // committed projection. An earlier status snapshot cannot establish success
  // when the final structured evidence no longer contains that terminal.
  if (structured.partialTail) {
    return {
      ok: false,
      code: 'ROUTING_EVIDENCE_PARTIAL',
      message: 'The committed journal has a quarantined tail; no verified handoff is possible.',
      observed,
      structuredResult: structured,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  if (!structured.terminal) {
    return {
      ok: false,
      code: 'ROUTING_TERMINAL_MISSING',
      message: 'The final structured evidence contains no durable terminal; the earlier status is not authoritative.',
      observed,
      structuredResult: structured,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  const sameTerminal = structured.terminal.status === observed.terminal.status
    && (structured.terminal.completion || null) === (observed.terminal.completion || null)
    && (structured.terminal.endedAt || null) === (observed.terminal.endedAt || null);
  if (!sameTerminal) {
    return {
      ok: false,
      code: 'ROUTING_CONFIRMATION_MISMATCH',
      message: 'The durable terminal changed between status observation and structured-result extraction.',
      observed,
      structuredResult: structured,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  const verified = verifyAssignmentResult(structured.response, {
    assignmentId: assignment.assignmentId,
    artifactSha256: assignment.reviewedSha256,
    mode,
  });
  if (!verified.ok) {
    return {
      ok: false,
      code: verified.code,
      message: verified.message,
      details: verified.details,
      observed,
      structuredResult: structured,
      decisionEligible: false,
      authority: 'advisory-evidence-only',
    };
  }
  const mandatory = mode === 'mandatory';
  return {
    ok: true,
    code: null,
    observed,
    terminal: observed.terminal,
    structuredResult: {
      executionId: structured.executionId,
      conversationId: structured.conversationId,
      records: structured.records,
      resultStatus: structured.resultStatus,
    },
    result: {
      assignmentId: verified.assignmentId,
      verdict: verified.verdict,
      reviewedSha256: verified.reviewedSha256,
      blockersOpen: verified.blockersOpen,
      findings: verified.findings,
      advisory: !mandatory,
      mandatory,
      authority: mandatory ? 'mandatory-specialist-review' : 'advisory-evidence-only',
      evidenceSource: 'committed-journal-structured-result',
    },
    model: {
      requestedModel: observed.requestedModel ?? null,
      selectedModel: observed.selectedModel ?? null,
      observedModel: observed.model || 'unverified',
      requestedVariant: observed.requestedVariant ?? null,
      observedVariant: observed.variant || 'unverified',
    },
    decisionEligible: mandatory,
    authority: mandatory ? 'mandatory-specialist-review' : 'advisory-evidence-only',
  };
}

module.exports = {
  ADAPTER_IDENTITY_FILES,
  DEFAULT_ADMISSION_TIMEOUT_MS,
  DEFAULT_CONCURRENCY_LIMIT,
  MANAGED_AGY_VERSION,
  agyModels,
  acquireExternalAdmission,
  activeHerdrRuns,
  activeManagedExecutions,
  adapterIdentity,
  agyIdentity,
  assertManagedAuthorization,
  assertManagedBinding,
  buildExecutionRecord,
  buildManagedBinding,
  cancelManagedExecution,
  collectManagedHandoff,
  dispatchManagedAgy,
  evaluateCapacity,
  managedExecutionId,
  mappingPath,
  observeManagedExecution,
  readCommittedWireLines,
  readExecutionStages,
  readMapping,
  readStructuredReviewResult,
  releaseExternalAdmission,
  reservationDisposition,
  terminalCleanupConfirmed,
};
