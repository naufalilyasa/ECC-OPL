#!/usr/bin/env node
'use strict';

/**
 * Dry-run-by-default orphan reconciler for external admission reservations and
 * start-only dispatch log entries.
 *
 * Safety invariants:
 * - Never touches a reservation whose ownerPid is still alive.
 * - Never releases a reservation whose recorded childPid is still alive.
 * - Never deletes or rewrites existing dispatch log lines: apply only marks
 *   verified dead reservations released and appends an end record with
 *   terminalStatus="UNKNOWN_OUTCOME", code="ORPHAN_RECONCILED", retryable=false.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { isPidAlive } = require('./async-process');
const {
  markReservationReleased,
  readReservations,
  withAdmissionLock,
} = require('./external-admission');

const DEFAULT_MIN_AGE_MS = 10 * 60 * 1000;

function parseDispatchPid(dispatchId) {
  if (typeof dispatchId !== 'string') return null;
  const m = /^d-(\d+)-/.exec(dispatchId.trim());
  if (!m) return null;
  const pid = Number.parseInt(m[1], 10);
  return Number.isInteger(pid) && pid > 0 ? pid : null;
}

function defaultStateRoot(env = process.env, homeDir = os.homedir()) {
  const base = env && typeof env.XDG_STATE_HOME === 'string' && path.isAbsolute(env.XDG_STATE_HOME)
    ? env.XDG_STATE_HOME
    : path.join(homeDir, '.local', 'state');
  return path.join(base, 'ecc-agent-routing');
}

function defaultLogPath(env = process.env, homeDir = os.homedir()) {
  if (env && typeof env.ECC_DISPATCH_LOG === 'string' && env.ECC_DISPATCH_LOG.trim() !== '') {
    return env.ECC_DISPATCH_LOG;
  }
  const cfg = env && typeof env.XDG_CONFIG_HOME === 'string' && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(homeDir, '.config');
  return path.join(cfg, 'ecc-opl', 'agy-main-dispatch.log');
}

function listStateDirs({ stateDir = null, stateRoot = null, env = process.env, homeDir = os.homedir() } = {}) {
  if (stateDir) return [stateDir];
  const root = stateRoot || defaultStateRoot(env, homeDir);
  if (!fs.existsSync(root)) return [];
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(d => d.isDirectory())
      .map(d => path.join(root, d.name));
  } catch {
    return [];
  }
}

function toSet(values, parseNum = false) {
  if (!values || (Array.isArray(values) && values.length === 0)) return null;
  const arr = values instanceof Set ? [...values] : (Array.isArray(values) ? values : [values]);
  const out = new Set();
  for (const v of arr) {
    if (v === undefined || v === null || v === '') continue;
    out.add(parseNum ? Number(v) : String(v));
  }
  return out.size > 0 ? out : null;
}

function evaluateReservation(res, { minAgeMs, nowMs, ownerPidSet, reservationIdSet }) {
  if (res.invalid) return { eligible: false, reason: 'invalid_json' };
  if (res.released === true) return { eligible: false, reason: 'already_released' };
  const ownerPid = res.ownerPid;
  if (!Number.isInteger(ownerPid) || ownerPid <= 0) return { eligible: false, reason: 'missing_owner_pid' };
  if (ownerPidSet && !ownerPidSet.has(ownerPid)) return { eligible: false, reason: 'filtered_owner_pid' };
  if (reservationIdSet && !reservationIdSet.has(res.reservationId)) return { eligible: false, reason: 'filtered_reservation_id' };
  if (isPidAlive(ownerPid)) return { eligible: false, reason: 'owner_pid_alive' };
  if (Number.isInteger(res.childPid) && res.childPid > 0 && isPidAlive(res.childPid)) {
    return { eligible: false, reason: 'child_pid_alive' };
  }
  const createdMs = Date.parse(res.createdAt || '');
  if (!Number.isFinite(createdMs)) return { eligible: false, reason: 'missing_created_at' };
  const ageMs = nowMs - createdMs;
  if (ageMs < minAgeMs) return { eligible: false, reason: 'below_min_age', ageMs };
  return { eligible: true, ageMs };
}

function scanDispatchLog(logPath, { minAgeMs, nowMs, ownerPidSet, dispatchIdSet }) {
  const candidates = [];
  const skipped = [];
  if (!logPath || !fs.existsSync(logPath)) return { candidates, skipped, missing: true };
  const raw = fs.readFileSync(logPath, 'utf8');
  const openStarts = new Map();
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let rec;
    try { rec = JSON.parse(trimmed); } catch { continue; }
    if (!rec || typeof rec !== 'object' || !rec.dispatchId) continue;
    if (rec.event === 'start') {
      openStarts.set(rec.dispatchId, rec);
    } else if (rec.event === 'end') {
      openStarts.delete(rec.dispatchId);
    }
  }
  for (const [dispatchId, rec] of openStarts.entries()) {
    const ownerPid = Number.isInteger(rec.ownerPid) ? rec.ownerPid : parseDispatchPid(dispatchId);
    if (dispatchIdSet && !dispatchIdSet.has(dispatchId)) {
      skipped.push({ dispatchId, reason: 'filtered_dispatch_id' });
      continue;
    }
    if (ownerPidSet && (!ownerPid || !ownerPidSet.has(ownerPid))) {
      skipped.push({ dispatchId, ownerPid, reason: 'filtered_owner_pid' });
      continue;
    }
    if (!ownerPid) {
      skipped.push({ dispatchId, reason: 'missing_owner_pid' });
      continue;
    }
    if (isPidAlive(ownerPid)) {
      skipped.push({ dispatchId, ownerPid, reason: 'owner_pid_alive' });
      continue;
    }
    if (Number.isInteger(rec.childPid) && rec.childPid > 0 && isPidAlive(rec.childPid)) {
      skipped.push({ dispatchId, ownerPid, childPid: rec.childPid, reason: 'child_pid_alive' });
      continue;
    }
    const startedMs = Date.parse(rec.at || rec.timestamp || '');
    if (!Number.isFinite(startedMs)) {
      skipped.push({ dispatchId, ownerPid, reason: 'missing_timestamp' });
      continue;
    }
    const ageMs = nowMs - startedMs;
    if (ageMs < minAgeMs) {
      skipped.push({ dispatchId, ownerPid, ageMs, reason: 'below_min_age' });
      continue;
    }
    candidates.push({ dispatchId, ownerPid, childPid: rec.childPid ?? null, ageMs, startRecord: rec });
  }
  return { candidates, skipped, missing: false };
}

function buildReconciledEndRecord(startRecord, { nowIso, ageMs }) {
  return {
    event: 'end',
    timestamp: nowIso,
    at: nowIso,
    dispatchId: startRecord.dispatchId,
    parentSessionRef: startRecord.parentSessionRef ?? null,
    childSessionRef: null,
    sessionId: null,
    repositoryRef: startRecord.repositoryRef ?? null,
    workItemRef: startRecord.workItemRef ?? null,
    mainRuntime: startRecord.mainRuntime ?? null,
    trigger: startRecord.trigger ?? 'unknown',
    role: startRecord.role ?? null,
    configuredRuntime: startRecord.configuredRuntime ?? null,
    effectiveRuntime: startRecord.effectiveRuntime ?? null,
    runtime: startRecord.runtime ?? null,
    requestedModel: startRecord.requestedModel ?? null,
    model: startRecord.model ?? null,
    observedModel: null,
    requestedVariant: startRecord.requestedVariant ?? null,
    variant: startRecord.variant ?? null,
    observedVariant: null,
    admissionDecision: 'reconciled',
    admissionHeld: false,
    dispatchStatus: 'reconciled',
    terminalStatus: 'UNKNOWN_OUTCOME',
    ok: false,
    code: 'ORPHAN_RECONCILED',
    durationMs: ageMs >= 0 ? ageMs : null,
    childPid: startRecord.childPid ?? null,
    resumeRequested: Boolean(startRecord.resumeRequested),
    resumeVerified: false,
    reconciled: true,
    retryable: false,
    message: 'ORPHAN_RECONCILED',
  };
}

function reconcileOrphans(options = {}) {
  const {
    stateDir = null,
    stateRoot = null,
    logPath = defaultLogPath(options.env, options.homeDir),
    minAgeMs = DEFAULT_MIN_AGE_MS,
    ownerPids = null,
    reservationIds = null,
    dispatchIds = null,
    apply = false,
    nowMs = Date.now(),
    env = process.env,
    homeDir = os.homedir(),
  } = options;

  const dryRun = apply !== true;
  const ownerPidSet = toSet(ownerPids, true);
  const reservationIdSet = toSet(reservationIds, false);
  const dispatchIdSet = toSet(dispatchIds, false);

  const dirs = listStateDirs({ stateDir, stateRoot, env, homeDir });
  const candidateReservations = [];
  const skippedReservations = [];
  const releasedReservations = [];

  for (const dir of dirs) {
    const preScan = readReservations({ stateDir: dir });
    if (preScan.length === 0) continue;

    for (const res of preScan) {
      const check = evaluateReservation(res, { minAgeMs, nowMs, ownerPidSet, reservationIdSet });
      if (!check.eligible) {
        skippedReservations.push({ stateDir: dir, reservationId: res.reservationId, ownerPid: res.ownerPid ?? null, reason: check.reason });
        continue;
      }
      candidateReservations.push({
        stateDir: dir,
        reservationId: res.reservationId,
        runId: res.runId,
        ownerPid: res.ownerPid,
        childPid: res.childPid ?? null,
        createdAt: res.createdAt,
        ageMs: check.ageMs,
        file: res.file,
      });
    }

    if (!dryRun) {
      withAdmissionLock({ stateDir: dir }, () => {
        const locked = readReservations({ stateDir: dir });
        for (const res of locked) {
          const check = evaluateReservation(res, { minAgeMs, nowMs: Date.now(), ownerPidSet, reservationIdSet });
          if (!check.eligible) continue;
          const out = markReservationReleased({
            stateDir: dir,
            reservation: res,
            disposition: 'reconciled-orphan-owner-dead',
          });
          if (out.released) {
            releasedReservations.push({ stateDir: dir, reservationId: res.reservationId, ownerPid: res.ownerPid, disposition: out.disposition });
          }
        }
      });
    }
  }

  const logScan = scanDispatchLog(logPath, { minAgeMs, nowMs, ownerPidSet, dispatchIdSet });
  const appendedLogEntries = [];
  if (!dryRun && logScan.candidates.length > 0 && logPath) {
    const nowIso = new Date().toISOString();
    const lines = [];
    for (const item of logScan.candidates) {
      // Re-verify PID liveness right before appending
      if (isPidAlive(item.ownerPid)) continue;
      if (Number.isInteger(item.childPid) && item.childPid > 0 && isPidAlive(item.childPid)) continue;
      const rec = buildReconciledEndRecord(item.startRecord, { nowIso, ageMs: item.ageMs });
      lines.push(JSON.stringify(rec));
      appendedLogEntries.push(rec);
    }
    if (lines.length > 0) {
      fs.appendFileSync(logPath, `${lines.join('\n')}\n`, { mode: 0o600 });
    }
  }

  return {
    dryRun,
    minAgeMs,
    scannedStateDirs: dirs.length,
    candidateReservations,
    skippedReservations,
    releasedReservations,
    logPath: logPath || null,
    candidateLogEntries: logScan.candidates.map(c => ({ dispatchId: c.dispatchId, ownerPid: c.ownerPid, childPid: c.childPid, ageMs: c.ageMs })),
    skippedLogEntries: logScan.skipped,
    appendedLogEntries,
  };
}

function parseArgs(argv) {
  const opts = { apply: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') opts.apply = true;
    else if (arg === '--dry-run') opts.apply = false;
    else if (arg === '--state-dir' && argv[i + 1]) opts.stateDir = argv[++i];
    else if (arg === '--state-root' && argv[i + 1]) opts.stateRoot = argv[++i];
    else if (arg === '--log-path' && argv[i + 1]) opts.logPath = argv[++i];
    else if (arg === '--min-age-ms' && argv[i + 1]) opts.minAgeMs = Number.parseInt(argv[++i], 10);
    else if (arg === '--owner-pid' && argv[i + 1]) opts.ownerPids = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (arg === '--reservation-id' && argv[i + 1]) opts.reservationIds = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
    else if (arg === '--dispatch-id' && argv[i + 1]) opts.dispatchIds = argv[++i].split(',').map(s => s.trim()).filter(Boolean);
  }
  return opts;
}

if (require.main === module) {
  const result = reconcileOrphans(parseArgs(process.argv.slice(2)));
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

module.exports = {
  DEFAULT_MIN_AGE_MS,
  buildReconciledEndRecord,
  parseDispatchPid,
  reconcileOrphans,
};
