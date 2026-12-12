'use strict';

/**
 * One-shot worker reuse and provisioning for the existing P1 resolver, P3
 * transport and P4 workflow bridge.
 *
 * This module adds no daemon, scheduler, registry, provider gateway or second
 * assignment path. It discovers an eligible Herdr worker, reuses exactly one, or
 * provisions at most one task-owned worker when the caller supplies explicit
 * task-scoped provisioning permission. It never answers a trust, permission or
 * question dialog.
 */

const crypto = require('node:crypto');
const os = require('node:os');
const path = require('node:path');

const {
  RoutingError,
  resolveRoutingDecision,
} = require('./decision');
const {
  createHerdrTransport,
  peerModelOf,
  peerSessionOf,
} = require('./herdr');
const { buildRuntimeCatalog } = require('./workflow-bridge');
const { resolveCallerPane } = require('./caller-pane');

const READY_STATES = new Set(['idle', 'done']);
const DEFAULT_START_TIMEOUT_MS = 30000;
const INIT_PROMPT = 'Reply with OK. No assignment is pending.';

function unavailable(code, message, details = {}) {
  return { ok: false, code, message, details, action: 'none' };
}

function workerOf(entry, { taskOwned = false } = {}) {
  return {
    paneId: entry.pane_id,
    agent: entry.agent,
    cwd: entry.cwd,
    worktree: entry.cwd,
    session: peerSessionOf(entry),
    interactiveReady: entry.interactive_ready !== false,
    taskOwned,
  };
}

function checkModel(decision, entry) {
  if (decision.requested.model === null && decision.requested.variant === null) return null;
  const actual = peerModelOf(entry);
  if (decision.requested.model !== null) {
    if (actual.model === undefined || actual.model === null) {
      return unavailable(
        'ROUTING_MODEL_UNVERIFIABLE',
        'The requested model cannot be verified on the selected worker.',
        { model: decision.requested.model, paneId: entry.pane_id },
      );
    }
    if (actual.model !== decision.requested.model) {
      return unavailable('ROUTING_MODEL_MISMATCH', 'The selected worker uses a different model.', {
        expected: decision.requested.model,
        actual: actual.model,
        paneId: entry.pane_id,
      });
    }
  }
  if (decision.requested.variant !== null) {
    if (actual.variant === undefined || actual.variant === null) {
      return unavailable(
        'ROUTING_VARIANT_UNVERIFIABLE',
        'The requested variant cannot be verified on the selected worker.',
        { variant: decision.requested.variant, paneId: entry.pane_id },
      );
    }
    if (actual.variant !== decision.requested.variant) {
      return unavailable('ROUTING_VARIANT_MISMATCH', 'The selected worker uses a different variant.', {
        expected: decision.requested.variant,
        actual: actual.variant,
        paneId: entry.pane_id,
      });
    }
  }
  return null;
}

function eligiblePeers(agents, decision, repositoryRoot, selfPaneId) {
  return (Array.isArray(agents) ? agents : []).filter(entry => {
    if (!entry || typeof entry !== 'object') return false;
    const paneId = typeof entry.pane_id === 'string' ? entry.pane_id.trim() : '';
    if (paneId === '' || paneId === selfPaneId) return false;
    if (entry.agent !== decision.peerKind) return false;
    if (!READY_STATES.has(entry.agent_status)) return false;
    if (entry.interactive_ready === false) return false;
    if (typeof entry.cwd !== 'string' || path.resolve(entry.cwd) !== path.resolve(repositoryRoot)) return false;
    const session = peerSessionOf(entry);
    if (!session) return false;
    if (session.agent !== decision.peerKind) return false;
    return true;
  });
}

function verifyStartedWorker(transport, paneId, decision, repositoryRoot, timeoutMs) {
  let state = transport.getAgent(paneId);
  if (!state) {
    return unavailable('HERDR_PEER_NOT_FOUND', 'The started worker disappeared before verification.', { paneId });
  }
  if (state.pane_id !== paneId || state.agent !== decision.peerKind) {
    return unavailable('HERDR_PEER_IDENTITY_MISMATCH', 'The started worker identity changed.', {
      paneId,
      actualPaneId: state.pane_id,
      actualAgent: state.agent,
    });
  }
  if (path.resolve(state.cwd) !== path.resolve(repositoryRoot)) {
    return unavailable('HERDR_PEER_IDENTITY_MISMATCH', 'The started worker is in a different repository worktree.', {
      paneId,
      expected: repositoryRoot,
      actual: state.cwd,
    });
  }
  if (state.agent_status === 'blocked') {
    return unavailable('HERDR_BLOCKED', 'The worker is waiting at an approval or question dialog.', { paneId });
  }
  if (state.agent_status === 'working') {
    transport.wait(paneId, { timeout: timeoutMs });
    state = transport.getAgent(paneId);
    if (!state) {
      return unavailable('HERDR_PEER_NOT_FOUND', 'The started worker disappeared while becoming ready.', { paneId });
    }
  }
  if (state.agent_status === 'blocked') {
    return unavailable('HERDR_BLOCKED', 'The worker is waiting at an approval or question dialog.', { paneId });
  }
  if (!READY_STATES.has(state.agent_status) || state.interactive_ready === false) {
    return unavailable('HERDR_PEER_NOT_READY', 'The started worker did not become ready.', {
      paneId,
      status: state.agent_status,
      interactiveReady: state.interactive_ready,
    });
  }
  let initializationPromptCalls = 0;
  let session = peerSessionOf(state);
  if (!session) {
    const promptOutcome = transport.prompt(paneId, INIT_PROMPT, { wait: true, timeout: timeoutMs });
    if (promptOutcome && promptOutcome.status === 'agent_blocked') {
      return unavailable('HERDR_BLOCKED', 'The worker is waiting at a dialog during initialization.', { paneId });
    }
    initializationPromptCalls += 1;
    state = promptOutcome && promptOutcome.agent && promptOutcome.agent.pane_id === paneId
      ? promptOutcome.agent
      : transport.getAgent(paneId);
    if (!state) {
      return unavailable('HERDR_PEER_NOT_FOUND', 'The worker disappeared after initialization.', { paneId });
    }
    session = peerSessionOf(state);
  }
  if (!session) {
    return unavailable(
      'HERDR_PEER_SESSION_UNVERIFIABLE',
      'The worker exposes no structured session identity after initialization.',
      { paneId },
    );
  }
  return {
    ok: true,
    worker: { ...workerOf(state, { taskOwned: true }), session },
    initializationPromptCalls,
  };
}

function closeCreatedPane(transport, paneId) {
  try {
    transport.closePane(paneId);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ensure one eligible worker for a command-scoped task.
 *
 * @returns {object} { ok, action, mode, peerRuntime, worker, code, message,
 *   details, initializationPromptCalls }
 */
function ensureWorker(options = {}) {
  const {
    role,
    command,
    capability = null,
    currentRuntime,
    repositoryRoot,
    homeDir = os.homedir(),
    projectRoot = repositoryRoot || process.cwd(),
    provisionAuthorized = false,
    transport,
    env = process.env,
    timeoutMs = DEFAULT_START_TIMEOUT_MS,
    name,
    priorWorker = null,
    priorSubmission = 'possible',
    direction = 'right',
    knownRoles,
    callerPaneRun,
  } = options;

  if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
    return unavailable('ROUTING_ASSIGNMENT_INVALID', 'repositoryRoot is required.');
  }

  let decision;
  try {
    decision = resolveRoutingDecision({
      role,
      capability,
      command,
      currentRuntime,
      knownRoles: knownRoles || [role],
      runtimeCatalog: buildRuntimeCatalog({ currentRuntime, repositoryRoot, homeDir }),
      homeDir,
      projectRoot,
    });
  } catch (error) {
    return unavailable(
      error && typeof error.code === 'string' ? error.code : 'ROUTING_DECISION_FAILED',
      error && error.message ? error.message : String(error),
    );
  }

  if (decision.mode === 'native' || decision.mode === 'none') {
    return {
      ok: true,
      action: 'none',
      mode: decision.mode,
      peerRuntime: decision.runtime,
      worker: null,
      decision,
      initializationPromptCalls: 0,
    };
  }
  if (decision.mode !== 'external') {
    return unavailable('ROUTING_MODE_NOT_EXTERNAL', `The configuration resolves to "${decision.mode}".`);
  }
  if (env.HERDR_ENV !== '1') {
    // No injected identity: bind the caller through the live socket instead of
    // requiring a global environment or a manual export.
    let bound;
    try {
      bound = resolveCallerPane({ repositoryRoot, env, run: callerPaneRun });
    } catch (error) {
      return unavailable(
        error && typeof error.code === 'string' ? error.code : 'ROUTING_HERDR_BINDING_UNAVAILABLE',
        error && error.message ? error.message : String(error),
      );
    }
    return ensureWorker({ ...options, env: { ...env, HERDR_ENV: '1', HERDR_PANE_ID: bound.paneId } });
  }
  if (env.HERDR_ENV !== '1') {
    return unavailable('ROUTING_HERDR_ENV_MISSING', 'HERDR_ENV must be "1"; this process is not inside Herdr.');
  }
  const selfPaneId = typeof env.HERDR_PANE_ID === 'string' ? env.HERDR_PANE_ID.trim() : '';
  if (selfPaneId === '') {
    return unavailable('ROUTING_HERDR_PANE_MISSING', 'HERDR_PANE_ID is required to exclude the caller.');
  }

  if (priorWorker && priorSubmission !== 'none') {
    return unavailable(
      'ROUTING_PROVISIONING_UNCERTAIN',
      'A replacement worker cannot be prepared after a possible submission.',
      { priorSubmission, priorPaneId: priorWorker.paneId || null },
    );
  }

  const actualTransport = transport || createHerdrTransport({ env, timeoutMs });
  for (const method of ['listAgents', 'getAgent', 'wait', 'prompt']) {
    if (typeof actualTransport[method] !== 'function') {
      throw new TypeError(`transport.${method} must be a function`);
    }
  }

  const peers = eligiblePeers(actualTransport.listAgents(), decision, repositoryRoot, selfPaneId);
  if (peers.length === 1) {
    const modelFailure = checkModel(decision, peers[0]);
    if (modelFailure) return { ...modelFailure, decision };
    return {
      ok: true,
      action: 'reused',
      mode: decision.mode,
      peerRuntime: decision.runtime,
      worker: workerOf(peers[0], { taskOwned: false }),
      decision,
      initializationPromptCalls: 0,
    };
  }
  if (peers.length > 1) {
    return unavailable(
      'HERDR_PEER_AMBIGUOUS',
      `Ambiguous worker selection: ${peers.length} eligible peers. Ask the owner to choose or close one.`,
      { panes: peers.map(entry => entry.pane_id) },
    );
  }

  if (!provisionAuthorized) {
    return unavailable(
      'ROUTING_PROVISIONING_REQUIRED',
      'No eligible worker exists and task-scoped provisioning permission was not supplied.',
      { role: decision.role, peerRuntime: decision.runtime },
    );
  }
  if (decision.requested.model !== null || decision.requested.variant !== null) {
    return unavailable(
      decision.requested.model !== null ? 'ROUTING_MODEL_UNVERIFIABLE' : 'ROUTING_VARIANT_UNVERIFIABLE',
      'An explicit model or variant cannot be verified on a newly provisioned worker.',
      { model: decision.requested.model, variant: decision.requested.variant },
    );
  }
  for (const method of ['splitPane', 'startAgent', 'closePane']) {
    if (typeof actualTransport[method] !== 'function') {
      throw new TypeError(`transport.${method} must be a function for provisioning`);
    }
  }

  const workerName = typeof name === 'string' && name !== ''
    ? name
    : `ecc-w-${crypto.randomBytes(4).toString('hex')}`;
  let split;
  try {
    split = actualTransport.splitPane({ cwd: repositoryRoot, direction });
  } catch (error) {
    return unavailable(
      error && typeof error.code === 'string' ? error.code : 'HERDR_CLI_ERROR',
      error && error.message ? error.message : String(error),
    );
  }
  const paneId = split && split.paneId;
  if (typeof paneId !== 'string' || paneId === '') {
    return unavailable('HERDR_CLI_ERROR', 'The split pane returned no pane id.');
  }
  try {
    actualTransport.startAgent(workerName, {
      kind: decision.peerKind,
      paneId,
      timeout: timeoutMs,
    });
  } catch (error) {
    const cliCode = error && error.details && error.details.cliCode;
    if (cliCode === 'agent_not_ready' || (error && error.code === 'HERDR_BLOCKED')) {
      return {
        ...unavailable('HERDR_BLOCKED', 'The worker is waiting at a dialog during startup.', { paneId }),
        worker: { paneId, agent: decision.peerKind, cwd: repositoryRoot, session: null, interactiveReady: false, taskOwned: true },
      };
    }
    closeCreatedPane(actualTransport, paneId);
    return unavailable(
      error && typeof error.code === 'string' ? error.code : 'HERDR_CLI_ERROR',
      error && error.message ? error.message : String(error),
      { paneId },
    );
  }

  let verified;
  try {
    verified = verifyStartedWorker(actualTransport, paneId, decision, repositoryRoot, timeoutMs);
  } catch (error) {
    const code = error && typeof error.code === 'string' ? error.code : 'HERDR_CLI_ERROR';
    const blocked = code === 'HERDR_BLOCKED'
      || Boolean(error && error.details && (
        error.details.cliCode === 'agent_not_ready' || error.details.cliCode === 'agent_blocked'
      ));
    if (!blocked) closeCreatedPane(actualTransport, paneId);
    return {
      ...unavailable(
        code,
        error && error.message ? error.message : String(error),
        { paneId, ...(error && error.details ? error.details : {}) },
      ),
      worker: {
        paneId,
        agent: decision.peerKind,
        cwd: repositoryRoot,
        session: null,
        interactiveReady: false,
        taskOwned: true,
      },
    };
  }
  if (!verified.ok) {
    if (verified.code !== 'HERDR_BLOCKED') closeCreatedPane(actualTransport, paneId);
    return {
      ...verified,
      worker: verified.worker || {
        paneId,
        agent: decision.peerKind,
        cwd: repositoryRoot,
        session: null,
        interactiveReady: false,
        taskOwned: true,
      },
    };
  }
  return {
    ok: true,
    action: 'provisioned',
    mode: decision.mode,
    peerRuntime: decision.runtime,
    worker: verified.worker,
    decision,
    initializationPromptCalls: verified.initializationPromptCalls,
  };
}

/**
 * Close only a worker this task created. Reused and owner workers are refused.
 */
function cleanupWorker({ worker, transport } = {}) {
  if (!worker || worker.taskOwned !== true || typeof worker.paneId !== 'string') {
    return unavailable('ROUTING_CLEANUP_REFUSED', 'Only a task-owned worker may be cleaned up.');
  }
  if (!transport || typeof transport.getAgent !== 'function' || typeof transport.closePane !== 'function') {
    throw new TypeError('transport.getAgent and transport.closePane must be functions');
  }
  const current = transport.getAgent(worker.paneId);
  if (!current) return { ok: true, action: 'cleanup', paneId: worker.paneId, alreadyGone: true };
  if (current.agent_status === 'blocked') {
    return unavailable('HERDR_BLOCKED', 'The task-owned pane is waiting at a dialog; leaving it for the owner.', {
      paneId: worker.paneId,
    });
  }
  if (current.pane_id !== worker.paneId || (worker.agent && current.agent !== worker.agent)) {
    return unavailable('HERDR_PEER_IDENTITY_MISMATCH', 'The task-owned pane identity changed; refusing to close it.', {
      paneId: worker.paneId,
    });
  }
  const session = peerSessionOf(current);
  if (!session || !worker.session || session.value !== worker.session.value) {
    return unavailable('HERDR_PEER_SESSION_CHANGED', 'The task-owned pane session changed; refusing to close it.', {
      paneId: worker.paneId,
    });
  }
  transport.closePane(worker.paneId);
  return { ok: true, action: 'cleanup', paneId: worker.paneId, closed: true };
}

function parseFlags(argv) {
  const flags = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg.startsWith('--')) {
      const key = arg.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      const next = argv[index + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        index += 1;
      }
    } else {
      flags._.push(arg);
    }
  }
  return flags;
}

function print(value, flags) {
  if (flags.json) process.stdout.write(`${JSON.stringify(value)}\n`);
  else process.stdout.write(`${typeof value === 'string' ? value : JSON.stringify(value, null, 2)}\n`);
}

function main(argv = process.argv.slice(2)) {
  const flags = parseFlags(argv);
  const command = flags._[0];
  try {
    if (command === 'ensure') {
      const repositoryRoot = flags.repository;
      if (typeof repositoryRoot !== 'string' || repositoryRoot.trim() === '') {
        print({ available: false, code: 'CLI_USAGE', reason: '--repository is required' }, flags);
        return 1;
      }
      const result = ensureWorker({
        role: flags.role,
        command: flags.command,
        capability: flags.capability || null,
        currentRuntime: flags.currentRuntime,
        repositoryRoot,
        homeDir: flags.home || os.homedir(),
        projectRoot: flags.project || repositoryRoot,
        provisionAuthorized: flags.provisionWorker === true,
        env: process.env,
        timeoutMs: flags.timeout === undefined ? DEFAULT_START_TIMEOUT_MS : Number(flags.timeout),
        name: flags.name,
        priorWorker: flags.replace ? { paneId: flags.replace } : null,
        priorSubmission: flags.priorSubmission || 'possible',
        direction: flags.direction || 'right',
      });
      print(flags.json ? result : JSON.stringify(result, null, 2), flags);
      return result.ok ? 0 : 2;
    }
    if (command === 'cleanup') {
      if (typeof flags.pane !== 'string' || typeof flags.session !== 'string') {
        print({ available: false, code: 'CLI_USAGE', reason: '--pane and --session are required' }, flags);
        return 1;
      }
      const worker = {
        paneId: flags.pane,
        agent: flags.agent,
        session: { value: flags.session },
        taskOwned: true,
      };
      const result = cleanupWorker({ worker, transport: createHerdrTransport({ env: process.env }) });
      print(flags.json ? result : JSON.stringify(result, null, 2), flags);
      return result.ok ? 0 : 2;
    }
    print({ available: false, code: 'CLI_USAGE', reason: 'usage: worker-provisioning.js ensure|cleanup' }, flags);
    return 1;
  } catch (error) {
    const result = error instanceof RoutingError
      ? { ok: false, code: error.code, message: error.message, details: error.details }
      : { ok: false, code: 'ROUTING_DECISION_FAILED', message: error.message };
    print(flags.json ? result : JSON.stringify(result, null, 2), flags);
    return 2;
  }
}

if (require.main === module) process.exitCode = main();

module.exports = {
  DEFAULT_START_TIMEOUT_MS,
  INIT_PROMPT,
  cleanupWorker,
  eligiblePeers,
  ensureWorker,
  main,
};
