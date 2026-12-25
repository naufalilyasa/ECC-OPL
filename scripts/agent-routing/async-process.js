'use strict';

/**
 * Shared non-blocking subprocess launcher with POSIX process-group cleanup.
 *
 * Used by delegate-role.js, codebuddy.js, freepi-cli.js, and reconcile-orphans.js
 * so long-running external dispatches never block the OpenCode server event loop
 * and AbortSignal / timeout kills reach child + descendant process groups cleanly.
 */

const { spawn } = require('node:child_process');

const DEFAULT_KILL_GRACE_MS = 1_500;
const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024;

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === 'EPERM');
  }
}

function sendSignalToGroup(pid, signal) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, signal);
      return;
    } catch (error) {
      if (error && error.code === 'ESRCH') {
        // Fallback to direct PID in case child moved process groups.
      }
    }
  }
  try {
    process.kill(pid, signal);
  } catch {
    // Process already exited.
  }
}

function sleepAsync(ms, signal = null) {
  const wait = Math.max(0, Number(ms) || 0);
  if (signal && signal.aborted) {
    return Promise.resolve({ aborted: true });
  }
  return new Promise((resolve) => {
    let timer = null;
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      resolve({ aborted: true });
    };
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    timer = setTimeout(() => {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      resolve({ aborted: false });
    }, wait);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

function spawnProcessAsync(command, args = [], options = {}) {
  const {
    cwd = process.cwd(),
    env = process.env,
    timeoutMs = 180_000,
    maxBuffer = DEFAULT_MAX_BUFFER,
    signal = null,
    killGraceMs = DEFAULT_KILL_GRACE_MS,
    onSpawn = null,
  } = options;

  if (signal && signal.aborted) {
    return Promise.resolve({
      status: null,
      signal: null,
      stdout: '',
      stderr: '',
      pid: null,
      dispatched: false,
      aborted: true,
      timedOut: false,
      cleanupConfirmed: true,
      error: null,
    });
  }

  return new Promise((resolve) => {
    let settled = false;
    let exited = false;
    let aborted = false;
    let timedOut = false;
    let shutdownStarted = false;
    let child = null;
    let timeoutTimer = null;
    let graceTimer = null;
    let forceSettleTimer = null;
    let stdoutLen = 0;
    let stderrLen = 0;
    const stdoutChunks = [];
    const stderrChunks = [];

    const clearTimers = () => {
      if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
      if (graceTimer) { clearTimeout(graceTimer); graceTimer = null; }
      if (forceSettleTimer) { clearTimeout(forceSettleTimer); forceSettleTimer = null; }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimers();
      resolve(result);
    };

    const terminateGroup = (triggerError = null) => {
      if (shutdownStarted || !child || !child.pid) return;
      shutdownStarted = true;
      const pid = child.pid;
      sendSignalToGroup(pid, 'SIGTERM');
      graceTimer = setTimeout(() => {
        if (!exited) sendSignalToGroup(pid, 'SIGKILL');
        forceSettleTimer = setTimeout(() => {
          const dead = !isPidAlive(pid);
          try { child.stdout && child.stdout.destroy(); } catch {}
          try { child.stderr && child.stderr.destroy(); } catch {}
          settle({
            status: null,
            signal: 'SIGKILL',
            stdout: Buffer.concat(stdoutChunks).toString('utf8'),
            stderr: Buffer.concat(stderrChunks).toString('utf8'),
            pid,
            dispatched: true,
            aborted,
            timedOut,
            cleanupConfirmed: dead,
            error: triggerError || (timedOut ? Object.assign(new Error('ETIMEDOUT'), { code: 'ETIMEDOUT' }) : null),
          });
        }, Math.max(50, Math.min(500, killGraceMs)));
        if (typeof forceSettleTimer.unref === 'function') forceSettleTimer.unref();
      }, Math.max(50, killGraceMs));
      if (typeof graceTimer.unref === 'function') graceTimer.unref();
    };

    const onAbort = () => {
      if (settled) return;
      aborted = true;
      terminateGroup();
    };

    try {
      child = spawn(command, args, {
        cwd,
        env,
        detached: process.platform !== 'win32',
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      settle({
        status: null,
        signal: null,
        stdout: '',
        stderr: '',
        pid: null,
        dispatched: false,
        aborted: false,
        timedOut: false,
        cleanupConfirmed: true,
        error,
      });
      return;
    }

    const pid = Number.isInteger(child.pid) && child.pid > 0 ? child.pid : null;
    if (pid && typeof onSpawn === 'function') {
      try { onSpawn(pid); } catch {}
    }

    if (signal) {
      if (signal.aborted) {
        aborted = true;
        terminateGroup();
      } else if (typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timeoutTimer = setTimeout(() => {
        if (settled) return;
        timedOut = true;
        terminateGroup(Object.assign(new Error(`Timed out after ${timeoutMs}ms`), { code: 'ETIMEDOUT' }));
      }, timeoutMs);
      if (typeof timeoutTimer.unref === 'function') timeoutTimer.unref();
    }

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        stdoutLen += chunk.length;
        if (stdoutLen > maxBuffer) {
          terminateGroup(Object.assign(new Error('spawn stdout maxBuffer exceeded'), { code: 'ENOBUFS' }));
          return;
        }
        stdoutChunks.push(chunk);
      });
    }

    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        stderrLen += chunk.length;
        if (stderrLen > maxBuffer) {
          terminateGroup(Object.assign(new Error('spawn stderr maxBuffer exceeded'), { code: 'ENOBUFS' }));
          return;
        }
        stderrChunks.push(chunk);
      });
    }

    child.on('error', (error) => {
      exited = true;
      settle({
        status: null,
        signal: null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        pid,
        dispatched: Boolean(pid) && error.code !== 'ENOENT',
        aborted,
        timedOut,
        cleanupConfirmed: !pid || !isPidAlive(pid),
        error,
      });
    });

    child.on('exit', () => {
      exited = true;
    });

    child.on('close', (code, sig) => {
      exited = true;
      const dead = !pid || !isPidAlive(pid);
      settle({
        status: code,
        signal: sig || null,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        pid,
        dispatched: true,
        aborted,
        timedOut,
        cleanupConfirmed: dead,
        error: timedOut ? Object.assign(new Error(`Timed out after ${timeoutMs}ms`), { code: 'ETIMEDOUT' }) : undefined,
      });
    });
  });
}

module.exports = {
  DEFAULT_KILL_GRACE_MS,
  DEFAULT_MAX_BUFFER,
  isPidAlive,
  sendSignalToGroup,
  sleepAsync,
  spawnProcessAsync,
};
