'use strict';

/**
 * ECC-CONFIG-CONSULT-001 stage 2, R03: caller binding is ownership-first.
 *
 * `HERDR_ENV`+`HERDR_PANE_ID` (injected or inherited), the focused pane, and a
 * matching cwd are not ownership proof. The only proof available from inside
 * the process is an exact agent-session identity: the live pane's
 * `agent_session.value` equal to this process's session id. When that is
 * unsupported the binding stays blocked instead of guessing, and inherited
 * identity can never override the live answer.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const callerPane = (() => {
  try {
    return require('../../scripts/agent-routing/caller-pane');
  } catch {
    return null;
  }
})();

const resolveCallerPane = callerPane ? callerPane.resolveCallerPane : () => {
  throw new Error('scripts/agent-routing/caller-pane is not implemented');
};

const PROJECT = '/tmp/config-consult-project';
const SESSION = 'ses_stage2_owner';

function agent(overrides = {}) {
  return {
    agent: 'opencode',
    pane_id: 'w1:pA',
    cwd: PROJECT,
    agent_status: 'idle',
    agent_session: { agent: 'opencode', kind: 'id', source: 'herdr:opencode', value: SESSION },
    ...overrides,
  };
}

function listRun(agents, { status = 0 } = {}) {
  const calls = [];
  const run = (binary, args) => {
    calls.push({ binary, args });
    return { status, stdout: status === 0 ? JSON.stringify({ id: 'cli:agent:list', result: { agents } }) : '', stderr: '' };
  };
  run.calls = calls;
  return run;
}

const unavailableRun = () => ({ status: 127, stdout: '', stderr: 'herdr: command not found' });

nodeTest('S2.1 an exact agent-session match binds the pane; the probe is a live agent list', () => {
  const run = listRun([agent(), agent({ pane_id: 'w1:pB', agent_session: { value: 'ses_someone_else' } })]);
  const bound = resolveCallerPane({ repositoryRoot: PROJECT, env: { OPENCODE_SESSION_ID: SESSION }, run });
  assert.equal(bound.paneId, 'w1:pA');
  assert.equal(bound.source, 'agent-session');
  assert.equal(bound.verified, true);
  assert.deepEqual(run.calls[0].args, ['agent', 'list']);
});

nodeTest('S2.2 no ownership proof is BLOCKED, never guessed from env or focus', () => {
  const cases = [
    { env: {}, agents: [agent()] },
    { env: { OPENCODE_SESSION_ID: 'ses_unknown' }, agents: [agent()] },
    { env: { OPENCODE_SESSION_ID: SESSION }, agents: [agent({ pane_id: 'w1:pB', agent_session: { value: SESSION } }), agent({ pane_id: 'w1:pC', agent_session: { value: SESSION } })] },
    // A complete injected identity is not proof either.
    { env: { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:pA' }, agents: [agent()] },
  ];
  for (const { env, agents } of cases) {
    assert.throws(
      () => resolveCallerPane({ repositoryRoot: PROJECT, env, run: listRun(agents) }),
      error => error.code === 'ROUTING_HERDR_OWNERSHIP_UNVERIFIED',
      JSON.stringify(env),
    );
  }
});

nodeTest('S2.3 same-repo panes are distinguished by session, and another project is refused', () => {
  const sameRepo = listRun([
    agent({ pane_id: 'w1:pA', agent_session: { value: 'ses_other_a' } }),
    agent({ pane_id: 'w1:pN', agent_session: { value: SESSION } }),
    agent({ pane_id: 'w3:p1', cwd: '/tmp/another-project', agent_session: { value: 'ses_other_b' } }),
  ]);
  assert.equal(
    resolveCallerPane({ repositoryRoot: PROJECT, env: { OPENCODE_SESSION_ID: SESSION }, run: sameRepo }).paneId,
    'w1:pN',
    'two panes in one repository never swap: the session identity selects exactly one',
  );

  const foreign = listRun([agent({ pane_id: 'w3:p1', cwd: '/tmp/another-project' })]);
  assert.throws(
    () => resolveCallerPane({ repositoryRoot: PROJECT, env: { OPENCODE_SESSION_ID: SESSION }, run: foreign }),
    error => error.code === 'ROUTING_HERDR_PANE_MISMATCH',
  );
});

nodeTest('S2.4 missing CLI is unavailable; malformed or stale answers are refused', () => {
  assert.throws(
    () => resolveCallerPane({ repositoryRoot: PROJECT, env: { OPENCODE_SESSION_ID: SESSION }, run: unavailableRun }),
    error => error.code === 'ROUTING_HERDR_BINDING_UNAVAILABLE',
  );
  for (const run of [
    () => ({ status: 0, stdout: 'not json', stderr: '' }),
    () => ({ status: 0, stdout: JSON.stringify({ result: { agents: 'nope' } }), stderr: '' }),
  ]) {
    assert.throws(
      () => resolveCallerPane({ repositoryRoot: PROJECT, env: { OPENCODE_SESSION_ID: SESSION }, run }),
      error => error.code === 'ROUTING_HERDR_PANE_STALE',
    );
  }
  // An inherited pane id that contradicts the proven pane is stale, not an override.
  assert.throws(
    () => resolveCallerPane({ repositoryRoot: PROJECT, env: { OPENCODE_SESSION_ID: SESSION, HERDR_PANE_ID: 'w1:pZ' }, run: listRun([agent()]) }),
    error => error.code === 'ROUTING_HERDR_PANE_STALE',
  );
});

nodeTest('S2.6 the probe child environment strips identity from the host too', () => {
  const { probeChildEnv } = callerPane;
  const child = probeChildEnv(
    { HERDR_SOCKET_PATH: '/tmp/herdr-test.sock', OPENCODE_SESSION_ID: SESSION },
    { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:inherited', PATH: '/bin' },
  );
  assert.equal(child.HERDR_PANE_ID, undefined);
  assert.equal(child.HERDR_ENV, undefined);
  assert.equal(child.HERDR_SOCKET_PATH, '/tmp/herdr-test.sock', 'the endpoint is kept');
  assert.equal(child.PATH, '/bin');
  assert.equal(child.OPENCODE_SESSION_ID, SESSION);
});

nodeTest('S2.5 an injected identity is stripped from the probe environment', () => {
  const hadPane = Object.hasOwn(process.env, 'HERDR_PANE_ID');
  const savedPane = process.env.HERDR_PANE_ID;
  const hadEnv = Object.hasOwn(process.env, 'HERDR_ENV');
  const savedEnv = process.env.HERDR_ENV;
  process.env.HERDR_PANE_ID = 'w1:inherited';
  process.env.HERDR_ENV = '1';
  try {
    let childEnv = null;
    const run = (binary, args, options = {}) => {
      childEnv = options.env || null;
      return { status: 0, stdout: JSON.stringify({ result: { agents: [agent()] } }), stderr: '' };
    };
    const bound = resolveCallerPane({
      repositoryRoot: PROJECT,
      env: { OPENCODE_SESSION_ID: SESSION, HERDR_SOCKET_PATH: '/tmp/herdr-test.sock' },
      run,
    });
    assert.equal(bound.paneId, 'w1:pA');
    assert.ok(childEnv, 'the run receives an environment');
    assert.equal(childEnv.HERDR_PANE_ID, undefined, 'an inherited pane identity never reaches the probe');
    assert.equal(childEnv.HERDR_ENV, undefined, 'not even from the parent process');
    assert.equal(childEnv.HERDR_SOCKET_PATH, '/tmp/herdr-test.sock', 'the probe uses the same endpoint');
    assert.equal(childEnv.OPENCODE_SESSION_ID, SESSION);
  } finally {
    if (hadPane) process.env.HERDR_PANE_ID = savedPane;
    else delete process.env.HERDR_PANE_ID;
    if (hadEnv) process.env.HERDR_ENV = savedEnv;
    else delete process.env.HERDR_ENV;
  }
});
