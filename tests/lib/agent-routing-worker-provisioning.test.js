'use strict';

// P6B worker reuse/provisioning: fake transport only. No live Herdr pane, no
// assignment dispatch, no dialog answering, no provider access.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { RoutingError, selectPeer, createHerdrTransport } = require('../../scripts/agent-routing');
const { ensureWorker, cleanupWorker } = require('../../scripts/agent-routing/worker-provisioning');

const HERDR_CONFIG = `{
  "version": 1,
  "roles": {
    "advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "plan-reviewer": { "runtime": "antigravity-cli", "delegation": "herdr" },
    "code-reviewer": { "runtime": "opencode", "delegation": "herdr" }
  }
}`;

const OPENCODE_CONFIG = `{
  "version": 1,
  "roles": {
    "advisory-review": { "runtime": "opencode", "delegation": "herdr" }
  }
}`;

const NATIVE_CONFIG = `{
  "version": 1,
  "roles": {
    "advisory-review": { "runtime": "antigravity-cli", "delegation": "native" }
  }
}`;

const MANDATORY_OPENCODE_CONFIG = `{
  "version": 1,
  "roles": {
    "plan-reviewer": { "runtime": "opencode", "delegation": "herdr" }
  }
}`;

function fixture(config = HERDR_CONFIG) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p6-worker-'));
  const home = path.join(base, 'home');
  const project = path.join(base, 'project');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(project, '.ecc-opl'), { recursive: true });
  fs.writeFileSync(path.join(project, '.ecc-opl', 'config.jsonc'), config);
  return {
    base,
    home,
    project,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

function agent(f, overrides = {}) {
  return {
    agent: 'agy',
    pane_id: 'w1:pE',
    cwd: fs.realpathSync(f.project),
    agent_status: 'idle',
    interactive_ready: true,
    agent_session: { agent: 'agy', kind: 'id', source: 'herdr:antigravity_cli', value: 'session-a' },
    ...overrides,
  };
}

function fakeTransport(f, { agents = [], provision = {} } = {}) {
  const state = {
    splitCalls: 0,
    startCalls: 0,
    closeCalls: 0,
    waitCalls: 0,
    promptCalls: 0,
    prompts: [],
    closed: [],
    started: null,
  };
  const byPane = new Map(agents.map(entry => [entry.pane_id, entry]));
  const transport = {
    state,
    listAgents: () => [...byPane.values()],
    getAgent: paneId => {
      if (provision.getError) throw provision.getError;
      return byPane.get(paneId) || null;
    },
    wait: () => {
      state.waitCalls += 1;
      if (provision.waitError) throw provision.waitError;
      return { status: 'idle' };
    },
    prompt: (target, text) => {
      state.promptCalls += 1;
      state.prompts.push({ target, text });
      if (provision.promptError) throw provision.promptError;
      if (provision.promptStatus) return { status: provision.promptStatus };
      if (provision.promptAgent && byPane.has(target)) {
        const current = byPane.get(target);
        return {
          status: 'ok',
          agent: {
            ...current,
            agent_session: { agent: current.agent, kind: 'id', source: 'herdr', value: 'session-prompt' },
          },
        };
      }
      if (provision.initSession && byPane.has(target)) {
        const current = byPane.get(target);
        byPane.set(target, {
          ...current,
          agent_session: { agent: current.agent, kind: 'id', source: 'herdr', value: 'session-init' },
        });
      }
      return { status: 'ok' };
    },
    read: () => '',
    readSession: () => { throw new Error('no session export in worker tests'); },
    splitPane: ({ cwd }) => {
      state.splitCalls += 1;
      const paneId = provision.paneId || 'w9:p1';
      state.splitCwd = cwd;
      return { paneId };
    },
    startAgent: (name, { kind, paneId }) => {
      state.startCalls += 1;
      state.started = { name, kind, paneId };
      if (provision.startError) throw provision.startError;
      if (provision.startBlocked) {
        throw new RoutingError('HERDR_CLI_ERROR', 'worker is blocked', { cliCode: 'agent_not_ready' });
      }
      const entry = agent(f, {
        pane_id: paneId,
        agent: kind,
        agent_status: provision.startStatus || 'idle',
        interactive_ready: provision.interactiveReady !== false,
        agent_session: provision.noSession
          ? undefined
          : { agent: kind, kind: 'id', source: 'herdr', value: 'session-new' },
      });
      byPane.set(paneId, entry);
      return { agent: entry };
    },
    closePane: paneId => {
      state.closeCalls += 1;
      state.closed.push(paneId);
      byPane.delete(paneId);
      return true;
    },
  };
  return transport;
}

function options(f, overrides = {}) {
  const { env: envOverride, callerPaneRun, ...rest } = overrides;
  const repositoryRoot = fs.realpathSync(f.project);
  const env = { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:pA', OPENCODE_SESSION_ID: 'ses_worker_owner', ...(envOverride || {}) };
  return {
    role: 'advisory-review',
    command: 'plan',
    currentRuntime: 'opencode',
    repositoryRoot,
    homeDir: f.home,
    projectRoot: f.project,
    callerPaneRun: callerPaneRun || (() => ({
      status: 0,
      stderr: '',
      stdout: JSON.stringify({
        result: {
          agents: [{
            pane_id: env.HERDR_PANE_ID,
            cwd: repositoryRoot,
            agent_session: { value: env.OPENCODE_SESSION_ID },
          }],
        },
      }),
    })),
    ...rest,
    env,
  };
}

test('an existing ready worker is reused and never closed', () => {
  const f = fixture();
  try {
    const peer = agent(f);
    const transport = fakeTransport(f, { agents: [peer] });
    const result = ensureWorker(options(f, { transport }));
    assert.equal(result.ok, true);
    assert.equal(result.action, 'reused');
    assert.equal(result.worker.paneId, peer.pane_id);
    assert.equal(result.worker.taskOwned, false);
    assert.equal(transport.state.splitCalls, 0);
    assert.equal(transport.state.closeCalls, 0);
    assert.equal(selectPeer({
      agents: [peer],
      repositoryRoot: fs.realpathSync(f.project),
      peerKind: result.decision.peerKind,
      selfPaneId: 'w1:pA',
    }).pane_id, peer.pane_id);
  } finally {
    f.cleanup();
  }
});

test('no worker and no provisioning permission returns a typed requirement', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f);
    const result = ensureWorker(options(f, { transport }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'ROUTING_PROVISIONING_REQUIRED');
    assert.equal(transport.state.splitCalls, 0);
    assert.equal(transport.state.startCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('one authorized provisioning creates exactly one verified task-owned worker', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, { provision: { paneId: 'w9:p1' } });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, true, `${result.code}: ${result.message}`);
    assert.equal(result.action, 'provisioned');
    assert.equal(transport.state.splitCalls, 1);
    assert.equal(transport.state.startCalls, 1);
    assert.equal(transport.state.splitCwd, fs.realpathSync(f.project));
    assert.equal(result.worker.paneId, 'w9:p1');
    assert.equal(result.worker.agent, 'agy');
    assert.equal(result.worker.taskOwned, true);
    assert.ok(result.worker.session);
  } finally {
    f.cleanup();
  }
});

test('multiple eligible workers are refused without arbitrary selection', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      agents: [agent(f, { pane_id: 'w1:p1' }), agent(f, { pane_id: 'w1:p2' })],
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_PEER_AMBIGUOUS');
    assert.deepEqual(result.details.panes, ['w1:p1', 'w1:p2']);
    assert.equal(transport.state.splitCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a foreign repository or different worktree is not reused', () => {
  const f = fixture();
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p6-worker-other-'));
  try {
    const transport = fakeTransport(f, {
      agents: [agent(f, { cwd: fs.realpathSync(other) })],
    });
    const result = ensureWorker(options(f, { transport }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'ROUTING_PROVISIONING_REQUIRED');
    assert.equal(transport.state.splitCalls, 0);
  } finally {
    fs.rmSync(other, { recursive: true, force: true });
    f.cleanup();
  }
});

test('a worker in a subdirectory is not reused because dispatch requires exact cwd', () => {
  const f = fixture();
  try {
    const subdir = path.join(f.project, 'pkg');
    fs.mkdirSync(subdir);
    const transport = fakeTransport(f, { agents: [agent(f, { cwd: subdir })] });
    const result = ensureWorker(options(f, { transport }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'ROUTING_PROVISIONING_REQUIRED');
    assert.equal(transport.state.splitCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a trust dialog during startup is reported and the pane is retained', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, { provision: { startBlocked: true } });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_BLOCKED');
    assert.equal(result.worker.taskOwned, true);
    assert.equal(transport.state.closeCalls, 0);
    assert.equal(transport.state.promptCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('a startup failure closes only the pane it created', () => {
  const f = fixture();
  try {
    const error = new RoutingError('HERDR_CLI_ERROR', 'startup failed', { cliCode: 'agent_start_failed' });
    const transport = fakeTransport(f, { provision: { startError: error } });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_CLI_ERROR');
    assert.equal(transport.state.closeCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a bounded readiness timeout fails and cleans the created pane', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      provision: { startStatus: 'working' },
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_PEER_NOT_READY');
    assert.equal(transport.state.waitCalls, 1);
    assert.equal(transport.state.closeCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a throwing readiness wait is typed and cleans the created pane', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      provision: {
        startStatus: 'working',
        waitError: new RoutingError('HERDR_TIMEOUT', 'wait timed out'),
      },
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_TIMEOUT');
    assert.equal(transport.state.closeCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a throwing getAgent during verification is typed and cleans the created pane', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      provision: { getError: new RoutingError('HERDR_PEER_NOT_FOUND', 'worker missing') },
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_PEER_NOT_FOUND');
    assert.equal(transport.state.closeCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a throwing initialization prompt is typed and cleans the created pane', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      provision: {
        noSession: true,
        promptError: new RoutingError('HERDR_CLI_UNAVAILABLE', 'prompt unavailable'),
      },
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_CLI_UNAVAILABLE');
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(transport.state.closeCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('a worker without a session gets exactly one harmless initialization prompt', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      provision: { noSession: true, initSession: true },
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, true, `${result.code}: ${result.message}`);
    assert.equal(result.initializationPromptCalls, 1);
    assert.equal(transport.state.promptCalls, 1);
    assert.match(transport.state.prompts[0].text, /No assignment is pending/);
    assert.ok(result.worker.session);
  } finally {
    f.cleanup();
  }
});

test('the initialization prompt response can supply the session when a later get lags', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      provision: { noSession: true, promptAgent: true },
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, true, `${result.code}: ${result.message}`);
    assert.equal(result.initializationPromptCalls, 1);
    assert.equal(result.worker.session.value, 'session-prompt');
  } finally {
    f.cleanup();
  }
});

test('a worker that still has no session after initialization is cleaned up', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f, {
      provision: { noSession: true, initSession: false },
    });
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'HERDR_PEER_SESSION_UNVERIFIABLE');
    assert.equal(transport.state.promptCalls, 1);
    assert.equal(transport.state.closeCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('replacement is allowed before submission and refused after a possible submission', () => {
  const f = fixture();
  try {
    const before = fakeTransport(f);
    const replaced = ensureWorker(options(f, {
      transport: before,
      provisionAuthorized: true,
      priorWorker: { paneId: 'w1:pX' },
      priorSubmission: 'none',
    }));
    assert.equal(replaced.ok, true);
    assert.equal(before.state.splitCalls, 1);

    const after = fakeTransport(f);
    const uncertain = ensureWorker(options(f, {
      transport: after,
      provisionAuthorized: true,
      priorWorker: { paneId: 'w1:pX' },
      priorSubmission: 'possible',
    }));
    assert.equal(uncertain.ok, false);
    assert.equal(uncertain.code, 'ROUTING_PROVISIONING_UNCERTAIN');
    assert.equal(after.state.splitCalls, 0);
    assert.equal(after.state.startCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('replacement without an explicit prior-submission value fails closed', () => {
  const f = fixture();
  try {
    const transport = fakeTransport(f);
    const result = ensureWorker(options(f, {
      transport,
      provisionAuthorized: true,
      priorWorker: { paneId: 'w1:pX' },
    }));
    assert.equal(result.ok, false);
    assert.equal(result.code, 'ROUTING_PROVISIONING_UNCERTAIN');
    assert.equal(transport.state.splitCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('cleanup closes only a task-owned worker and preserves reused or owner workers', () => {
  const f = fixture();
  try {
    const peer = agent(f);
    const transport = fakeTransport(f, { agents: [peer] });
    const reused = { ...peer, taskOwned: false };
    const refused = cleanupWorker({ worker: reused, transport });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, 'ROUTING_CLEANUP_REFUSED');
    assert.equal(transport.state.closeCalls, 0);

    const taskOwned = {
      paneId: peer.pane_id,
      agent: peer.agent,
      session: { value: peer.agent_session.value },
      taskOwned: true,
    };
    const cleaned = cleanupWorker({ worker: taskOwned, transport });
    assert.equal(cleaned.ok, true);
    assert.equal(transport.state.closeCalls, 1);
  } finally {
    f.cleanup();
  }
});

test('cleanup refuses a changed session on a task-owned pane', () => {
  const f = fixture();
  try {
    const peer = agent(f);
    const transport = fakeTransport(f, { agents: [peer] });
    const cleaned = cleanupWorker({
      worker: {
        paneId: peer.pane_id,
        agent: peer.agent,
        session: { value: 'different-session' },
        taskOwned: true,
      },
      transport,
    });
    assert.equal(cleaned.ok, false);
    assert.equal(cleaned.code, 'HERDR_PEER_SESSION_CHANGED');
    assert.equal(transport.state.closeCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('cleanup leaves a blocked task-owned pane for the owner', () => {
  const f = fixture();
  try {
    const peer = agent(f, { agent_status: 'blocked' });
    const transport = fakeTransport(f, { agents: [peer] });
    const cleaned = cleanupWorker({
      worker: {
        paneId: peer.pane_id,
        agent: peer.agent,
        session: { value: peer.agent_session.value },
        taskOwned: true,
      },
      transport,
    });
    assert.equal(cleaned.ok, false);
    assert.equal(cleaned.code, 'HERDR_BLOCKED');
    assert.equal(transport.state.closeCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('explicit model or variant preferences fail closed when unverifiable', () => {
  const f = fixture(`{
    "version": 1,
    "roles": {
      "advisory-review": { "runtime": "antigravity-cli", "delegation": "herdr", "model": "provider/model" }
    }
  }`);
  try {
    const transport = fakeTransport(f);
    const result = ensureWorker(options(f, { transport, provisionAuthorized: true }));
    assert.equal(result.ok, false);
    assert.ok(
      ['ROUTING_MODEL_UNVERIFIABLE', 'ROUTING_MODEL_CATALOGUE_MISSING'].includes(result.code),
      result.code,
    );
    assert.equal(transport.state.splitCalls, 0);
  } finally {
    f.cleanup();
  }
});

test('native configuration provisions nothing and works without Herdr', () => {
  const f = fixture(NATIVE_CONFIG);
  try {
    const result = ensureWorker(options(f, {
      currentRuntime: 'antigravity-cli',
      env: {},
      transport: fakeTransport(f),
    }));
    assert.equal(result.ok, true);
    assert.equal(result.action, 'none');
    assert.equal(result.mode, 'native');
    assert.equal(result.worker, null);
  } finally {
    f.cleanup();
  }
});

test('both runtime peer kinds are supported', () => {
  const agy = fixture(HERDR_CONFIG);
  const oc = fixture(OPENCODE_CONFIG);
  try {
    const agyResult = ensureWorker(options(agy, { transport: fakeTransport(agy, { agents: [agent(agy)] }) }));
    assert.equal(agyResult.ok, true);
    assert.equal(agyResult.decision.peerKind, 'agy');
    const ocResult = ensureWorker(options(oc, {
      transport: fakeTransport(oc, {
        agents: [agent(oc, { agent: 'opencode', agent_session: { agent: 'opencode', kind: 'id', source: 'herdr', value: 'ses_x' } })],
      }),
    }));
    assert.equal(ocResult.ok, true);
    assert.equal(ocResult.decision.peerKind, 'opencode');
  } finally {
    agy.cleanup();
    oc.cleanup();
  }
});

test('the real transport exposes the supported split, start and close commands', () => {
  const calls = [];
  const transport = createHerdrTransport({
    env: { HERDR_ENV: '1' },
    run: (args, commandOptions) => {
      calls.push({ args, commandOptions });
      if (args[0] === 'pane' && args[1] === 'split') {
        return { status: 0, stdout: JSON.stringify({ result: { pane: { pane_id: 'w1:pN' } } }) };
      }
      if (args[0] === 'agent' && args[1] === 'start') {
        return { status: 0, stdout: JSON.stringify({ result: { agent: { pane_id: 'w1:pN' } } }) };
      }
      return { status: 0, stdout: JSON.stringify({ result: { closed: true } }) };
    },
  });
  assert.deepEqual(transport.splitPane({ cwd: '/repo' }), {
    paneId: 'w1:pN',
    pane: { pane_id: 'w1:pN' },
  });
  transport.startAgent('ecc-w', { kind: 'agy', paneId: 'w1:pN' });
  transport.closePane('w1:pN');
  assert.deepEqual(calls[0].args, ['pane', 'split', '--current', '--direction', 'right', '--cwd', '/repo', '--no-focus']);
  assert.deepEqual(calls[1].args, ['agent', 'start', 'ecc-w', '--kind', 'agy', '--pane', 'w1:pN', '--timeout', '30000']);
  assert.deepEqual(calls[2].args, ['pane', 'close', 'w1:pN']);
});

test('mandatory provisioning works for both peer kinds', () => {
  const agy = fixture(HERDR_CONFIG);
  const oc = fixture(MANDATORY_OPENCODE_CONFIG);
  try {
    const agyTransport = fakeTransport(agy, { provision: { paneId: 'w9:p1' } });
    const agyResult = ensureWorker(options(agy, {
      role: 'plan-reviewer',
      capability: 'mandatory-review',
      transport: agyTransport,
      provisionAuthorized: true,
    }));
    assert.equal(agyResult.ok, true, `${agyResult.code}: ${agyResult.message}`);
    assert.equal(agyResult.action, 'provisioned');
    assert.equal(agyResult.decision.peerKind, 'agy');

    const ocTransport = fakeTransport(oc, { provision: { paneId: 'w9:p2' } });
    const ocResult = ensureWorker(options(oc, {
      role: 'plan-reviewer',
      capability: 'mandatory-review',
      transport: ocTransport,
      provisionAuthorized: true,
    }));
    assert.equal(ocResult.ok, true, `${ocResult.code}: ${ocResult.message}`);
    assert.equal(ocResult.action, 'provisioned');
    assert.equal(ocResult.decision.peerKind, 'opencode');
  } finally {
    agy.cleanup();
    oc.cleanup();
  }
});
