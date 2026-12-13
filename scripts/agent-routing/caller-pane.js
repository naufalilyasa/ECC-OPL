'use strict';

/**
 * Caller-pane binding for external Herdr assignments.
 *
 * Ownership first: an injected or inherited `HERDR_ENV`/`HERDR_PANE_ID`, the
 * focused pane, and a matching cwd are NOT proof that a pane belongs to this
 * process. The only proof available from inside it is an exact agent-session
 * identity: exactly one live pane whose `agent_session.value` equals this
 * process's session id. When that is unsupported the binding stays blocked
 * instead of guessing, and inherited identity can never override the answer.
 *
 * The probe (`herdr agent list`) is run with the inherited Herdr identity
 * stripped from its environment, so a parent pane id cannot steer it.
 */

const path = require('node:path');
const { spawnSync } = require('node:child_process');

const DEFAULT_TIMEOUT_MS = 10 * 1000;
const IDENTITY_KEYS = Object.freeze(['HERDR_ENV', 'HERDR_PANE_ID', 'HERDR_WORKSPACE_ID', 'HERDR_TAB_ID']);

class CallerPaneError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'CallerPaneError';
    this.code = code;
    this.details = details;
  }
}

function text(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/** The child environment used by the probe: host env, requested overrides, identity removed. */
function probeChildEnv(env, base = process.env) {
  const child = { ...(base && typeof base === 'object' ? base : {}), ...(env && typeof env === 'object' ? env : {}) };
  for (const key of IDENTITY_KEYS) delete child[key];
  return child;
}

function defaultRun(binary, args, { timeoutMs = DEFAULT_TIMEOUT_MS, env = process.env } = {}) {
  // The effective environment is computed once by the caller (host env plus
  // overrides, inherited Herdr identity removed); this runner must not
  // re-derive it, so probe and transport cannot diverge.
  return spawnSync(binary, args, { encoding: 'utf8', timeout: timeoutMs, env });
}

/** Accept the CLI JSON envelope or a bare agents array; null when unusable. */
function parseAgents(stdout) {
  let parsed;
  try {
    parsed = JSON.parse(String(stdout || ''));
  } catch {
    return null;
  }
  const agents = parsed && parsed.result && parsed.result.agents !== undefined
    ? parsed.result.agents
    : parsed && parsed.agents !== undefined ? parsed.agents : null;
  return Array.isArray(agents) ? agents : null;
}

function usableAgent(agent) {
  if (!agent || typeof agent !== 'object' || Array.isArray(agent)) return false;
  if (typeof agent.pane_id !== 'string' || agent.pane_id.trim() === '') return false;
  return typeof agent.cwd === 'string' && agent.cwd.trim() !== '';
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
  const sessionId = text(environment.OPENCODE_SESSION_ID);
  const environmentPaneId = text(environment.HERDR_PANE_ID);
  // One effective environment for the probe, the returned binding, and every
  // transport built from it: a partial env is completed from the host, and
  // inherited Herdr identity is removed.
  const probeEnv = probeChildEnv(environment);

  let result;
  try {
    result = run(binary, ['agent', 'list'], { timeoutMs, env: probeEnv });
  } catch (error) {
    throw new CallerPaneError(
      'ROUTING_HERDR_BINDING_UNAVAILABLE',
      `Cannot probe the live Herdr panes: ${error.message}`,
    );
  }
  if (!result || result.status !== 0) {
    const detail = result && (result.error && result.error.message || result.stderr || `exit ${result.status}`);
    throw new CallerPaneError(
      'ROUTING_HERDR_BINDING_UNAVAILABLE',
      `Cannot probe the live Herdr panes: ${String(detail || 'no answer').trim()}`,
    );
  }
  const agents = parseAgents(result.stdout);
  if (!agents) {
    throw new CallerPaneError(
      'ROUTING_HERDR_PANE_STALE',
      'Herdr answered without a usable agent list; refusing a stale binding.',
    );
  }

  const matching = sessionId
    ? agents.filter(agent => usableAgent(agent)
      && agent.agent_session && agent.agent_session.value === sessionId)
    : [];
  if (matching.length !== 1) {
    const reason = sessionId
      ? matching.length === 0
        ? `no live pane carries session "${sessionId}"`
        : `${matching.length} live panes carry session "${sessionId}"`
      : 'no session identity is available';
    throw new CallerPaneError(
      'ROUTING_HERDR_OWNERSHIP_UNVERIFIED',
      `Cannot prove which pane calls: ${reason}. An injected or inherited HERDR_PANE_ID, the focused pane, and a matching cwd are not ownership proof.`,
      { sessionId, matches: matching.length },
    );
  }

  const pane = matching[0];
  const paneId = pane.pane_id.trim();
  const paneCwd = path.resolve(pane.cwd);
  if (paneCwd !== expectedRepository) {
    throw new CallerPaneError(
      'ROUTING_HERDR_PANE_MISMATCH',
      `Herdr pane ${paneId} belongs to "${paneCwd}", not "${expectedRepository}"; refusing to bind across projects.`,
      { paneId, paneCwd, repositoryRoot: expectedRepository },
    );
  }
  if (environmentPaneId !== null && environmentPaneId !== paneId) {
    throw new CallerPaneError(
      'ROUTING_HERDR_PANE_STALE',
      `HERDR_PANE_ID "${environmentPaneId}" disagrees with the proven pane "${paneId}"; refusing a stale identity.`,
      { envPaneId: environmentPaneId, provenPaneId: paneId },
    );
  }
  return {
    paneId,
    cwd: paneCwd,
    source: 'agent-session',
    verified: true,
    agentSession: sessionId,
    tabId: typeof pane.tab_id === 'string' ? pane.tab_id : null,
    workspaceId: typeof pane.workspace_id === 'string' ? pane.workspace_id : null,
    agent: typeof pane.agent === 'string' ? pane.agent : null,
    // The endpoint the probe actually used, with every inherited Herdr identity
    // removed: downstream transport and provisioning reuse this, not process.env.
    env: probeEnv,
  };
}

module.exports = { CallerPaneError, parseAgents, probeChildEnv, resolveCallerPane };
