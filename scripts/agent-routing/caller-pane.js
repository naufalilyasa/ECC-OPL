'use strict';

/**
 * Caller-pane binding for external Herdr assignments.
 *
 * The routing chain needs to know which pane is calling so a peer is never the
 * caller itself. Herdr injects HERDR_ENV/HERDR_PANE_ID into managed panes, but
 * a launch chain can lose them (a shell started outside the injection, a
 * re-parented pty). The live socket (`herdr pane current --current`) still
 * knows the pane, so it is the verified fallback: no global environment and no
 * manual export are required.
 *
 * The socket answer is only accepted when it is usable and belongs to the
 * exact repository. A missing CLI, a malformed or stale answer, or a pane of
 * another project is refused; nothing is guessed.
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 10 * 1000;

class CallerPaneError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'CallerPaneError';
    this.code = code;
    this.details = details;
  }
}

function defaultRun(binary, args, { timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  // A partial routing environment must not erase the host PATH/HOME for the CLI.
  return spawnSync(binary, args, { encoding: 'utf8', timeout: timeoutMs, env: { ...process.env, ...(env || {}) } });
}

/** Accept the CLI JSON envelope or a bare pane object; return null when unusable. */
function parsePane(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdout || ''));
  } catch {
    return null;
  }
  const pane = parsed && parsed.result && parsed.result.pane
    ? parsed.result.pane
    : parsed && parsed.pane ? parsed.pane : parsed;
  if (!pane || typeof pane !== 'object' || Array.isArray(pane)) return null;
  const paneId = typeof pane.pane_id === 'string' ? pane.pane_id.trim() : '';
  const cwd = typeof pane.foreground_cwd === 'string' && pane.foreground_cwd
    ? pane.foreground_cwd
    : typeof pane.cwd === 'string' ? pane.cwd : '';
  if (!paneId || !cwd) return null;
  return {
    paneId,
    cwd: path.resolve(cwd),
    tabId: typeof pane.tab_id === 'string' ? pane.tab_id : null,
    workspaceId: typeof pane.workspace_id === 'string' ? pane.workspace_id : null,
    agent: typeof pane.agent === 'string' ? pane.agent : null,
    revision: Number.isInteger(pane.revision) ? pane.revision : null,
  };
}

function resolveCallerPane({
  repositoryRoot,
  env = process.env,
  binary = 'herdr',
  run = defaultRun,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
    throw new CallerPaneError('ROUTING_HERDR_BINDING_INVALID', 'repositoryRoot is required to bind the caller pane.');
  }
  const expectedRepository = path.resolve(repositoryRoot);
  const environment = env && typeof env === 'object' ? env : {};
  const envPaneId = typeof environment.HERDR_PANE_ID === 'string' ? environment.HERDR_PANE_ID.trim() : '';

  // A complete injected identity is the fast path: Herdr set it for this pane.
  if (environment.HERDR_ENV === '1' && envPaneId !== '') {
    return { paneId: envPaneId, cwd: expectedRepository, source: 'env', verified: false };
  }
  // A half-set environment is ambiguous, not authoritative: fall through to the
  // live socket and let the cross-check below refuse a disagreement.
  if (environment.HERDR_ENV === '1' && envPaneId === '') {
    throw new CallerPaneError('ROUTING_HERDR_PANE_MISSING', 'HERDR_ENV is "1" but HERDR_PANE_ID is empty.');
  }

  let result;
  try {
    result = run(binary, ['pane', 'current', '--current'], { timeoutMs, env: environment });
  } catch (error) {
    throw new CallerPaneError(
      'ROUTING_HERDR_BINDING_UNAVAILABLE',
      `Cannot bind the caller pane through Herdr: ${error.message}`,
    );
  }
  if (!result || result.status !== 0) {
    const detail = result && (result.error && result.error.message || result.stderr || `exit ${result.status}`);
    throw new CallerPaneError(
      'ROUTING_HERDR_BINDING_UNAVAILABLE',
      `Cannot bind the caller pane through Herdr: ${String(detail || 'no answer').trim()}`,
    );
  }

  const live = parsePane(result.stdout);
  if (!live) {
    throw new CallerPaneError(
      'ROUTING_HERDR_PANE_STALE',
      'Herdr answered without a usable pane identity (missing pane id or cwd); refusing a stale binding.',
    );
  }
  if (live.cwd !== expectedRepository) {
    throw new CallerPaneError(
      'ROUTING_HERDR_PANE_MISMATCH',
      `Herdr pane ${live.paneId} belongs to "${live.cwd}", not "${expectedRepository}"; refusing to bind across projects.`,
      { paneId: live.paneId, paneCwd: live.cwd, repositoryRoot: expectedRepository },
    );
  }
  if (envPaneId !== '' && envPaneId !== live.paneId) {
    throw new CallerPaneError(
      'ROUTING_HERDR_PANE_STALE',
      `HERDR_PANE_ID "${envPaneId}" disagrees with the live pane "${live.paneId}"; refusing a stale identity.`,
      { envPaneId, livePaneId: live.paneId },
    );
  }
  return { ...live, source: 'socket', verified: true };
}

module.exports = { CallerPaneError, parsePane, resolveCallerPane };
