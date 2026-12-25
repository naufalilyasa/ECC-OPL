'use strict';

/**
 * Bounded external-review admission for the ECC dispatch seam.
 *
 * One atomic reservation boundary shared by the managed AGY transport and the
 * existing Herdr transport. It is not a scheduler: a third allocation is
 * refused, never queued. The reservation is a small JSON record created under
 * an O_EXCL critical section, so two distinct executions can never both read
 * "one slot free" and both launch.
 *
 * Scope: one canonical ECC repository state directory. Native subagent
 * activity is not observable from this process, so no aggregate runtime total
 * is claimed; the native limitation stays an explicit owner-level policy.
 *
 * Lifecycle of a reservation:
 *   - created before the reviewer is launched (pending launch occupies);
 *   - held while the execution is unresolved (unknown cleanup included);
 *   - released only on confirmed settlement or confirmed cleanup. A bounded
 *     reconciliation pass may release it, and that pass never launches.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ADMISSION_VERSION = 2;
const DEFAULT_CONCURRENCY_LIMIT = 2;
const MAX_CONCURRENCY_CAP = 2;
const LOCK_WAIT_MS = 5_000;
const LOCK_RETRY_MS = 10;
const SETTLED_TERMINAL_STATUSES = Object.freeze(['succeeded', 'cancelled']);

function nowIso() {
  return new Date().toISOString();
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
}

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

/**
 * Clamp any caller or environment concurrency setting to the owner hard cap (2).
 * Overrides may tighten the limit (e.g. 1) but may never raise it above 2.
 */
function clampConcurrencyLimit(requested) {
  const parsed = typeof requested === 'number'
    ? requested
    : Number.parseInt(String(requested ?? DEFAULT_CONCURRENCY_LIMIT), 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_CONCURRENCY_LIMIT;
  return Math.min(MAX_CONCURRENCY_CAP, Math.floor(parsed));
}

/**
 * Canonical repository/worktree root so symlinks and subdirectories inside the
 * same Git worktree map to one admission domain while separate worktrees stay
 * isolated.
 */
function resolveCanonicalRepository(input = process.cwd()) {
  const raw = typeof input === 'string' && input.trim() !== '' ? input.trim() : process.cwd();
  const abs = path.resolve(raw);
  let canonical = abs;
  try {
    canonical = fs.realpathSync(abs);
  } catch {
    // Non-existent path falls back to resolved path.
  }
  try {
    const git = spawnSync('git', ['-C', canonical, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      timeout: 3_000,
      stdio: ['ignore', 'pipe', 'ignore'],
      shell: false,
    });
    if (git && git.status === 0 && typeof git.stdout === 'string' && git.stdout.trim() !== '') {
      const top = git.stdout.trim();
      try {
        return fs.realpathSync(top);
      } catch {
        return path.resolve(top);
      }
    }
  } catch {
    // Not a git repository; canonical realpath suffices.
  }
  return canonical;
}

function resolveRoutingStateDir({ repository = process.cwd(), env = process.env, homeDir = os.homedir() } = {}) {
  const base = env && typeof env.XDG_STATE_HOME === 'string' && path.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME
    : path.join(homeDir, '.local', 'state');
  const canonical = resolveCanonicalRepository(repository);
  return path.join(base, 'ecc-agent-routing', sha256(canonical));
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function admissionRoot(stateDir) {
  return path.join(stateDir, 'admission');
}

function reservationsDir(stateDir) {
  return path.join(admissionRoot(stateDir), 'reservations');
}

function lockPath(stateDir) {
  return path.join(admissionRoot(stateDir), 'admission.lock');
}

function ensureDirs(stateDir) {
  fs.mkdirSync(reservationsDir(stateDir), { recursive: true, mode: 0o700 });
}

function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

/**
 * Run `fn` while holding the short admission mutex. The mutex only guards the
 * read-reserve decision; it is not held for the lifetime of a reviewer.
 *
 * Ownership rules:
 *   - no automatic stale-lock reclamation: an existing lock is never unlinked by
 *     an ordinary contender. Age or a dead recorded pid does not prove that the
 *     critical section ended, and a read/unlink pair is not atomic, so a second
 *     contender could remove a newly acquired live lock;
 *   - when the lock cannot be acquired, the caller waits for the bounded interval
 *     and then times out conservatively, retaining the lock and reporting the
 *     applicable recovery requirement;
 *   - a stale lock is handled by an explicitly authorized operator recovery
 *     procedure, outside ordinary admission;
 *   - release removes the lock only when it still carries this acquisition's
 *     own lock ID, so a waiter can never delete a newer holder's lock.
 */
function withAdmissionLock(options, fn) {
  const { stateDir, waitMs = LOCK_WAIT_MS, sleepImpl = sleepSync } = options;
  ensureDirs(stateDir);
  const file = lockPath(stateDir);
  const lockId = crypto.randomBytes(12).toString('hex');
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      const fd = fs.openSync(file, 'wx', 0o600);
      try {
        fs.writeSync(fd, JSON.stringify({ lockVersion: 1, lockId, pid: process.pid, at: nowIso() }));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      break;
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw error;
      if (Date.now() >= deadline) {
        return {
          ok: false,
          code: 'ROUTING_ADMISSION_TIMEOUT',
          message: 'The admission boundary is held and ownership cannot be established; refusing conservatively.',
        };
      }
      sleepImpl(LOCK_RETRY_MS);
    }
  }
  try {
    return fn();
  } finally {
    const current = readJson(file);
    if (current && current.lockId === lockId) {
      try {
        fs.unlinkSync(file);
      } catch {
        // already gone
      }
    }
  }
}

/**
 * Read every reservation. An unreadable or malformed record is one unresolved
 * allocation: invalid authority evidence must never become zero occupancy.
 */
function readReservations({ stateDir }) {
  const dir = reservationsDir(stateDir);
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const reservations = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const file = path.join(dir, entry.name);
    const value = readJson(file);
    if (value && typeof value === 'object' && value.released === true) continue;
    if (!value || typeof value !== 'object'
      || typeof value.reservationId !== 'string'
      || typeof value.executionId !== 'string') {
      reservations.push({ reservationId: entry.name, executionId: `invalid:${entry.name}`, invalid: true, file });
      continue;
    }
    reservations.push({ ...value, file });
  }
  return reservations;
}

/**
 * One allocation identity per distinct external execution, independent of how
 * many evidence sources describe it. A Herdr reservation and the same visible
 * Herdr run share one key; a managed reservation and its supervisor lock share
 * one key. Invalid evidence gets a unique key so it still occupies.
 */
function allocationKey(transport, identity, explicitKey = null) {
  if (typeof explicitKey === 'string' && explicitKey.trim() !== '') return explicitKey.trim();
  if (transport === 'herdr') return `herdr:${identity}`;
  if (transport === 'managed-agy') return `managed:${identity}`;
  if (transport === 'opencode-native') return `native:${identity}`;
  return `${transport || 'unknown'}:${identity}`;
}

function markReservationReleased({ stateDir, reservation, disposition, now = nowIso }) {
  const file = path.join(reservationsDir(stateDir), `${reservation.reservationId}.json`);
  const stored = readJson(file);
  if (!stored) return { released: false, reason: 'absent' };
  writeJsonAtomic(file, { ...stored, released: true, releasedAt: now(), disposition });
  return { released: true, disposition };
}

/**
 * Update a live native reservation identity (e.g. pending call -> child session ID)
 * atomically inside the admission lock so in-flight and child state never double-count.
 */
function rebindReservation({ stateDir, reservation, executionId, allocationId, transport, childPid, waitMs, sleepImpl } = {}) {
  if (!reservation || typeof reservation.reservationId !== 'string') {
    return { ok: false, reason: 'no-reservation' };
  }
  return withAdmissionLock({ stateDir, waitMs, sleepImpl }, () => {
    const file = path.join(reservationsDir(stateDir), `${reservation.reservationId}.json`);
    const stored = readJson(file);
    if (!stored || stored.released === true) return { ok: false, reason: 'absent-or-released' };
    const updated = {
      ...stored,
      ...(executionId ? { executionId } : {}),
      ...(allocationId ? { allocationId } : {}),
      ...(transport ? { transport } : {}),
      ...(Number.isInteger(childPid) && childPid > 0 ? { childPid } : {}),
    };
    writeJsonAtomic(file, updated);
    return { ok: true, reservation: updated };
  });
}

function releaseMatchingReservation({ stateDir, executionId, allocationId, disposition = 'settled', now = nowIso, waitMs, sleepImpl } = {}) {
  if (!stateDir) return { released: 0 };
  return withAdmissionLock({ stateDir, waitMs, sleepImpl }, () => {
    const active = readReservations({ stateDir });
    let count = 0;
    for (const res of active) {
      if (res.invalid) continue;
      if ((executionId && res.executionId === executionId) || (allocationId && res.allocationId === allocationId)) {
        const out = markReservationReleased({ stateDir, reservation: res, disposition, now });
        if (out.released) count += 1;
      }
    }
    return { released: count };
  });
}

/**
 * One atomic admission decision. `collectOccupants` is evaluated INSIDE the
 * critical section and returns the already-visible managed/Herdr allocations.
 * `resolveReservation` is an optional bounded, reconciliation-only callback:
 * it may report that a reservation's execution has confirmed cleanup, in which
 * case the reservation is released here. It never launches anything.
 */
function acquireAdmission(options = {}) {
  const {
    stateDir,
    runId,
    executionId,
    allocationId = null,
    transport,
    parentSessionId = null,
    limit = DEFAULT_CONCURRENCY_LIMIT,
    collectOccupants,
    resolveReservation,
    now = nowIso,
    waitMs,
    sleepImpl,
  } = options;
  const effectiveLimit = clampConcurrencyLimit(limit);
  if (typeof stateDir !== 'string' || stateDir.trim() === '') {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'The state directory is required for admission.' };
  }
  for (const [name, value] of Object.entries({ runId, executionId, transport })) {
    if (typeof value !== 'string' || value.trim() === '') {
      return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: `Admission requires ${name}.` };
    }
  }
  if (typeof collectOccupants !== 'function') {
    return { ok: false, code: 'ROUTING_ASSIGNMENT_INVALID', message: 'Admission requires an occupancy collector.' };
  }
  const decision = withAdmissionLock({ stateDir, waitMs, sleepImpl }, () => {
    let visible;
    try {
      visible = collectOccupants() || {};
    } catch {
      return {
        ok: false,
        code: 'ROUTING_ADMISSION_STATE_UNAVAILABLE',
        message: 'Failed to inspect live occupancy; refusing conservatively.',
      };
    }
    const allocations = new Map();
    for (const item of visible.managed || []) {
      allocations.set(allocationKey('managed-agy', item.executionId, item.allocationId), { ...item, source: 'managed' });
    }
    for (const item of visible.herdr || []) {
      allocations.set(allocationKey('herdr', item.runId, item.allocationId), { ...item, source: 'herdr' });
    }
    for (const item of visible.native || []) {
      const id = item.sessionId || item.executionId || item.runId;
      if (id) allocations.set(allocationKey('opencode-native', id, item.allocationId), { ...item, source: 'native' });
    }
    const reservations = readReservations({ stateDir });
    let reconciled = 0;
    for (const reservation of reservations) {
      if (!reservation.invalid && typeof resolveReservation === 'function') {
        let disposition;
        try {
          disposition = resolveReservation(reservation);
        } catch {
          disposition = null;
        }
        if (disposition && disposition.released) {
          markReservationReleased({ stateDir, reservation, disposition: disposition.disposition || 'reconciled-cleanup-confirmed', now });
          reconciled += 1;
          continue;
        }
      }
      const key = reservation.invalid
        ? `invalid:${reservation.reservationId}`
        : allocationKey(
            reservation.transport,
            reservation.transport === 'herdr' ? reservation.runId : reservation.executionId,
            reservation.allocationId,
          );
      if (!allocations.has(key)) {
        allocations.set(key, {
          executionId: reservation.executionId,
          runId: reservation.runId,
          transport: reservation.transport || null,
          source: 'reservation',
        });
      }
    }
    const keys = [...allocations.keys()];
    const occupied = keys.length;
    const nativeFromVisibleOrReservation = [...allocations.entries()]
      .filter(([k, v]) => k.startsWith('native:') || v?.transport === 'opencode-native')
      .length;
    const capacity = {
      limit: effectiveLimit,
      scope: 'repository-ecc-state-dir',
      occupied,
      managedActive: keys.filter(key => key.startsWith('managed:')).length,
      herdrActive: keys.filter(key => key.startsWith('herdr:')).length,
      nativeActive: nativeFromVisibleOrReservation,
      reservations: reservations.length,
      reconciledReservations: reconciled,
      invalidReservations: keys.filter(key => key.startsWith('invalid:')).length,
      nativeParticipation: visible.native ? 'observed-in-opencode' : 'reservation-backed',
      mixedRuntimeTotalClaimed: true,
    };
    const requestedKey = allocationKey(
      transport,
      transport === 'herdr' ? runId : executionId,
      allocationId,
    );
    const alreadyCounted = allocations.has(requestedKey);
    if (!alreadyCounted && occupied >= effectiveLimit) {
      return { ok: false, code: 'ROUTING_CONCURRENCY_LIMIT', capacity };
    }
    const reservationId = `${runId.replace(/[^A-Za-z0-9_.:-]/g, '_')}-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    const reservation = {
      admissionVersion: ADMISSION_VERSION,
      reservationId,
      runId,
      executionId,
      ...(allocationId ? { allocationId } : {}),
      ...(parentSessionId ? { parentSessionId } : {}),
      transport,
      ownerPid: process.pid,
      createdAt: now(),
      released: false,
    };
    writeJsonAtomic(path.join(reservationsDir(stateDir), `${reservationId}.json`), reservation);
    return {
      ok: true,
      reservation,
      capacity: { ...capacity, occupied: alreadyCounted ? occupied : occupied + 1 },
    };
  });
  return decision;
}

/**
 * Release one reservation. Only a confirmed settlement or confirmed cleanup
 * calls this; an unresolved execution keeps its slot.
 */
function releaseAdmission({ stateDir, reservation, disposition = 'settled', now = nowIso }) {
  if (!reservation || typeof reservation.reservationId !== 'string') {
    return { released: false, reason: 'no-reservation' };
  }
  return markReservationReleased({ stateDir, reservation, disposition, now });
}

/**
 * Committed journal projection. This is the single interpreter used by the
 * managed transport, the handoff and the owner watchdog: only newline-terminated
 * records with monotone sequence numbers and one execution identity are
 * committed. A partial tail is quarantined, never accepted.
 */
function readCommittedWireLines(runDir) {
  const file = path.join(runDir, 'journal.ndjson');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {
      lines: [],
      terminal: undefined,
      executionId: undefined,
      records: 0,
      attempts: [],
      lastSeq: 0,
      partialTail: false,
      identityMismatch: false,
    };
  }
  const parts = text.split('\n');
  const tail = parts.pop() ?? '';
  const lines = [];
  const attempts = [];
  let terminal;
  let executionId;
  let lastSeq = 0;
  let records = 0;
  let stopped = false;
  let identityMismatch = false;
  let quarantined = tail.length > 0;
  for (const part of parts) {
    if (!part.trim()) continue;
    if (stopped) {
      quarantined = true;
      continue;
    }
    let record;
    try {
      record = JSON.parse(part);
    } catch {
      stopped = true;
      quarantined = true;
      continue;
    }
    if (typeof record.seq !== 'number' || record.seq !== lastSeq + 1 || typeof record.executionId !== 'string' || terminal) {
      stopped = true;
      quarantined = true;
      continue;
    }
    if (executionId !== undefined && record.executionId !== executionId) {
      identityMismatch = true;
      stopped = true;
      quarantined = true;
      continue;
    }
    lastSeq = record.seq;
    records += 1;
    executionId = executionId || record.executionId;
    if (record.attempt && typeof record.attempt === 'object') attempts.push(record.attempt);
    if (typeof record.line === 'string') lines.push(record.line);
    if (record.terminal) terminal = record.terminal;
  }
  return { lines, terminal, executionId, records, attempts, lastSeq, partialTail: quarantined, identityMismatch };
}

/**
 * Cleanup is a different question from review completion. The accepted adapter
 * settles a normal cancellation as `cancelled/unknown/CANCELLED`: the process
 * group was confirmed dead, while the reviewer's result completion is unknown
 * by design. That exact contract, backed by a committed terminal and a matching
 * meta record with no unresolved-cleanup flags, is confirmed cleanup. It never
 * establishes a successful review.
 *
 * Unconfirmed cancellation, orphaned groups, unresolved preflight cleanup and
 * metadata-only claims stay unresolved and keep their allocation.
 *
 * Every piece of cleanup evidence must belong to the exact execution being
 * evaluated. `expected` carries that execution identity:
 *   executionId       exact execution (required; without it nothing confirms)
 *   runDir            its run directory (checked against executionId)
 *   journalExecutionId identity of the committed journal projection
 *   identityMismatch  the projection saw mixed execution records
 *   cancellation      adapter settlement used by the caller, when any
 * Evidence from another execution never confirms cleanup, settlement or
 * reservation release for the target.
 */
function terminalCleanupConfirmed(terminal, meta, expected = {}) {
  if (!terminal || typeof terminal !== 'object') return false;
  const executionId = expected && expected.executionId;
  if (typeof executionId !== 'string' || executionId === '') return false;
  if (expected.runDir !== undefined
    && (typeof expected.runDir !== 'string' || path.basename(path.resolve(expected.runDir)) !== executionId)) {
    return false;
  }
  if (expected.identityMismatch === true) return false;
  // The durable terminal record and the journal records that establish the
  // settlement must project one execution identity: this exact one.
  if (expected.journalExecutionId !== executionId) return false;
  if (meta && typeof meta === 'object' && meta.executionId !== undefined && meta.executionId !== executionId) return false;
  if (meta && (meta.cleanupUnresolved === true || meta.cancelUnconfirmed === true || meta.orphansRemain === true)) return false;
  if (terminal.status === 'unknown') return false;
  if (expected.cancellation && typeof expected.cancellation === 'object') {
    const cancellation = expected.cancellation;
    if (cancellation.executionId !== undefined && cancellation.executionId !== executionId) return false;
    if (cancellation.settled === false) return false;
    if (cancellation.status !== undefined && cancellation.status !== terminal.status) return false;
    if (cancellation.completion !== undefined && cancellation.completion !== terminal.completion) return false;
  }
  if (terminal.completion === 'unknown') {
    // Only the accepted normal-cancellation settlement can confirm process
    // cleanup while the review completion stays unknown. The metadata that
    // establishes it must carry the same execution identity.
    return terminal.status === 'cancelled'
      && terminal.reason === 'CANCELLED'
      && Boolean(meta)
      && meta.executionId === executionId
      && meta.status === 'cancelled'
      && meta.completion === 'unknown';
  }
  if (SETTLED_TERMINAL_STATUSES.includes(terminal.status)) return true;
  return (terminal.status === 'failed' || terminal.status === 'blocked')
    && typeof terminal.completion === 'string'
    && terminal.completion !== 'unknown';
}

function admissionPathFor(stateDir) {
  return admissionRoot(stateDir);
}

module.exports = {
  ADMISSION_VERSION,
  DEFAULT_CONCURRENCY_LIMIT,
  MAX_CONCURRENCY_CAP,
  SETTLED_TERMINAL_STATUSES,
  acquireAdmission,
  admissionPathFor,
  allocationKey,
  clampConcurrencyLimit,
  markReservationReleased,
  rebindReservation,
  readCommittedWireLines,
  readReservations,
  releaseAdmission,
  releaseMatchingReservation,
  reservationsDir,
  resolveCanonicalRepository,
  resolveRoutingStateDir,
  sha256,
  terminalCleanupConfirmed,
  withAdmissionLock,
};
