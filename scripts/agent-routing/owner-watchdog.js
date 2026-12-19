'use strict';

/**
 * Bounded owning-dispatch lifecycle watchdog.
 *
 * The detached AGY supervisor outlives the ECC/OpenCode dispatch process. If
 * the owning integration disappears (including SIGKILL, where no signal
 * handler can run), the reviewer must not keep running unowned. This watchdog
 * is a short-lived child of the owning dispatch: it polls the owner process
 * identity and, when the owner is gone, delivers the accepted adapter's own
 * `cancel` for the exact run directory. If the first request cannot establish
 * settlement (for example a pending supervisor is not yet visible), it keeps a
 * bounded retry/reconciliation loop instead of exiting, records a receipt, and
 * only stops on confirmed cleanup or at its honest lifetime boundary.
 *
 * It is not a daemon and not a scheduler: it lives at most for one execution
 * (bounded by --max-lifetime-ms), never signals a process itself, never spawns
 * a replacement reviewer, and never touches another execution. The accepted
 * supervisor remains the only settlement authority; this only delivers the
 * shutdown request.
 *
 * Settlement uses the same committed-journal projection as the managed
 * transport: a partial tail is never a terminal, and a normal cancellation is
 * confirmed cleanup only through the accepted cancelled/unknown contract with
 * no unresolved-cleanup flags.
 *
 * Usage (internal):
 *   node owner-watchdog.js --owner-pid <pid> --run-dir <dir> --bridge <root>
 *     --repository <dir> [--execution-id <id>] [--owner-instance <id>]
 *     [--poll-ms 250] [--cancel-retry-ms 2000] [--max-lifetime-ms 86400000]
 *     [--runner bun] [--adapter-script <path>] [--receipt <path>]
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {
  readCommittedWireLines,
  terminalCleanupConfirmed,
} = require('./external-admission');

const DEFAULT_POLL_MS = 250;
const DEFAULT_CANCEL_RETRY_MS = 2_000;
const DEFAULT_MAX_LIFETIME_MS = 24 * 60 * 60 * 1000;
const CANCEL_TIMEOUT_MS = 60_000;
const RECEIPT_FILE = 'owner-shutdown.json';

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.max(0, ms));
}

function parseArgs(argv) {
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[key] = true;
    } else {
      flags[key] = next;
      index += 1;
    }
  }
  return flags;
}

/** Process-instance identity: a pid alone can be reused. */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error) && error.code === 'EPERM';
  }
}

function processInstance(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  try {
    const out = spawnSync('ps', ['-p', String(pid), '-o', 'lstart='], { encoding: 'utf8' });
    const text = typeof out.stdout === 'string' ? out.stdout.trim() : '';
    return out.status === 0 && text !== '' ? text : undefined;
  } catch {
    return undefined;
  }
}

/**
 * 'alive' | 'gone' | 'uncertain'. Uncertain is never equated with verified
 * ownership or verified absence: the watchdog keeps waiting until a real
 * boundary and records an honest disposition.
 */
function ownerState({ ownerPid, expectedInstance }) {
  if (!pidAlive(ownerPid)) return 'gone';
  if (!expectedInstance) return 'uncertain';
  const current = processInstance(ownerPid);
  if (current === undefined) return 'uncertain';
  return current === expectedInstance ? 'alive' : 'gone';
}

/** A terminal with confirmed cleanup means there is nothing left to own. */
function settledTerminal(runDir, executionId, cancellation) {
  const projection = readCommittedWireLines(runDir);
  if (!projection.terminal) return undefined;
  let meta;
  try {
    meta = JSON.parse(fs.readFileSync(path.join(runDir, 'meta.json'), 'utf8'));
  } catch {
    meta = undefined;
  }
  return terminalCleanupConfirmed(projection.terminal, meta, {
    executionId,
    runDir,
    journalExecutionId: projection.executionId,
    identityMismatch: projection.identityMismatch,
    cancellation,
  }) ? projection.terminal : undefined;
}

function writeReceipt(receiptPath, value) {
  const dir = path.dirname(receiptPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${receiptPath}.${process.pid}.tmp`;
  const fd = fs.openSync(tmp, 'w', 0o600);
  try {
    fs.writeSync(fd, `${JSON.stringify(value, null, 2)}\n`);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, receiptPath);
}

function main(argv) {
  const flags = parseArgs(argv);
  const ownerPid = Number(flags['owner-pid']);
  const runDir = flags['run-dir'];
  const bridge = flags.bridge;
  const repository = flags.repository;
  if (!Number.isInteger(ownerPid) || ownerPid <= 0 || typeof runDir !== 'string' || typeof bridge !== 'string' || typeof repository !== 'string') {
    process.stderr.write('owner-watchdog: --owner-pid, --run-dir, --bridge and --repository are required\n');
    return 2;
  }
  // Exact execution association: the watched directory must be the admitted
  // execution's own directory, never a sibling or a parent.
  const executionId = typeof flags['execution-id'] === 'string' ? flags['execution-id'] : path.basename(runDir);
  if (path.basename(runDir) !== executionId) {
    process.stderr.write('owner-watchdog: --run-dir does not belong to the admitted execution\n');
    return 2;
  }
  const pollMs = Number(flags['poll-ms'] || DEFAULT_POLL_MS);
  const cancelRetryMs = Number(flags['cancel-retry-ms'] || DEFAULT_CANCEL_RETRY_MS);
  const maxLifetimeMs = Number(flags['max-lifetime-ms'] || DEFAULT_MAX_LIFETIME_MS);
  const runner = typeof flags.runner === 'string' ? flags.runner : (process.env.ECC_BUN || 'bun');
  const adapterScript = typeof flags['adapter-script'] === 'string'
    ? path.resolve(flags['adapter-script'])
    : path.join(path.resolve(bridge), 'bin', 'agy-review.ts');
  const receiptPath = typeof flags.receipt === 'string' ? flags.receipt : path.join(runDir, RECEIPT_FILE);
  const expectedInstance = typeof flags['owner-instance'] === 'string'
    ? flags['owner-instance']
    : processInstance(ownerPid);
  const startedAt = Date.now();

  let attempts = 0;

  /**
   * One cancellation request through the accepted adapter's own cancel path.
   * Delivery and cleanup are separate facts: the adapter may accept the request
   * while the pending supervisor is not yet visible. Cleanup is only confirmed
   * by a committed durable terminal with the accepted settlement contract.
   */
  const deliverCancellation = (reason) => {
    attempts += 1;
    const result = spawnSync(runner, [adapterScript, 'cancel', '--run-dir', runDir], {
      cwd: repository,
      encoding: 'utf8',
      timeout: CANCEL_TIMEOUT_MS,
      maxBuffer: 4 * 1024 * 1024,
    });
    let settlement;
    try {
      const output = JSON.parse(result.stdout || '');
      settlement = {
        status: output.status || null,
        completion: output.completion || null,
        reason: output.reason || null,
        settled: output.settled === false ? false : undefined,
      };
    } catch {
      settlement = null;
    }
    const terminal = settledTerminal(runDir, executionId, settlement);
    const cleanupConfirmed = Boolean(terminal);
    writeReceipt(receiptPath, {
      at: new Date().toISOString(),
      ownerPid,
      ownerInstance: expectedInstance || null,
      executionId,
      runDir,
      reason,
      disposition: cleanupConfirmed ? 'shutdown-delivered' : 'shutdown-unconfirmed',
      cancelInvoked: true,
      cancelDelivered: Boolean(settlement),
      cleanupConfirmed,
      attempts,
      terminal: terminal || null,
      exitCode: result.status,
      signal: result.signal || null,
      settlement,
      stderr: (result.stderr || '').trim().slice(-800),
    });
    return { cleanupConfirmed, settlement };
  };

  for (;;) {
    const terminal = settledTerminal(runDir, executionId);
    if (terminal) {
      writeReceipt(receiptPath, {
        at: new Date().toISOString(),
        ownerPid,
        ownerInstance: expectedInstance || null,
        executionId,
        runDir,
        disposition: attempts > 0 ? 'settled-after-cancel' : 'already-settled',
        terminal,
        cancelInvoked: attempts > 0,
        cleanupConfirmed: true,
        attempts,
      });
      return 0;
    }
    const state = ownerState({ ownerPid, expectedInstance });
    const expired = Date.now() - startedAt >= maxLifetimeMs;
    if (state === 'alive' && !expired) {
      sleepSync(pollMs);
      continue;
    }
    if (state === 'alive') {
      // The bounded watch ends while the owner is provably alive: ownership
      // stays with the owner and nothing is signalled.
      writeReceipt(receiptPath, {
        at: new Date().toISOString(),
        ownerPid,
        ownerInstance: expectedInstance || null,
        executionId,
        runDir,
        reason: 'lifetime-expired',
        ownerState: state,
        disposition: 'lifetime-expired-owner-alive',
        cancelInvoked: false,
        attempts,
      });
      return 0;
    }
    if (state === 'uncertain' && !expired) {
      // A process that cannot be proven alive or gone is not cancelled while
      // there is still lifetime to resolve it.
      sleepSync(pollMs);
      continue;
    }
    const reason = state === 'gone' ? 'owner-gone' : 'lifetime-expired-owner-uncertain';
    const last = deliverCancellation(reason);
    if (last.cleanupConfirmed) return 0;
    if (expired) {
      // The bounded lifetime ended without confirmed cleanup. This is not
      // permission to abandon: the reservation stays allocated, the last
      // receipt says so explicitly, and an operator reconciliation is required.
      writeReceipt(receiptPath, {
        at: new Date().toISOString(),
        ownerPid,
        ownerInstance: expectedInstance || null,
        executionId,
        runDir,
        reason,
        disposition: 'shutdown-unconfirmed',
        cancelInvoked: true,
        cancelDelivered: Boolean(last.settlement),
        cleanupConfirmed: false,
        attempts,
        boundedRetryExhausted: true,
        allocationRetained: true,
        reconciliationRequired: true,
      });
      return 1;
    }
    sleepSync(cancelRetryMs);
  }
}

/**
 * Start the watchdog for one managed execution. The returned handle stops it on
 * a confirmed settlement; if the owning process dies first, the watchdog
 * delivers the shutdown itself.
 */
function startOwnerWatchdog(options = {}) {
  const {
    ownerPid = process.pid,
    runDir,
    bridgeRoot,
    repository,
    executionId,
    ownerInstance,
    pollMs,
    cancelRetryMs,
    maxLifetimeMs,
    runner,
    adapterScript,
    receipt,
    env = process.env,
  } = options;
  const child = spawn(process.execPath, [
    __filename,
    '--owner-pid', String(ownerPid),
    '--run-dir', runDir,
    '--bridge', bridgeRoot,
    '--repository', repository,
    ...(executionId === undefined ? [] : ['--execution-id', String(executionId)]),
    ...(ownerInstance === undefined ? [] : ['--owner-instance', String(ownerInstance)]),
    ...(pollMs === undefined ? [] : ['--poll-ms', String(pollMs)]),
    ...(cancelRetryMs === undefined ? [] : ['--cancel-retry-ms', String(cancelRetryMs)]),
    ...(maxLifetimeMs === undefined ? [] : ['--max-lifetime-ms', String(maxLifetimeMs)]),
    ...(runner === undefined ? [] : ['--runner', String(runner)]),
    ...(adapterScript === undefined ? [] : ['--adapter-script', String(adapterScript)]),
    ...(receipt === undefined ? [] : ['--receipt', String(receipt)]),
  ], {
    detached: false,
    stdio: 'ignore',
    env,
  });
  child.unref();
  return {
    pid: child.pid,
    stop() {
      try {
        child.kill('SIGTERM');
      } catch {
        // already gone
      }
    },
  };
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { startOwnerWatchdog, settledTerminal, processInstance, ownerState };
