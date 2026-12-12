'use strict';

/**
 * ECC-CONFIG-CONSULT-001 stage 2: the Herdr caller identity is bound from the
 * live socket (`herdr pane current --current`) when no injected environment is
 * present. Missing or stale identity is still refused, and a pane that belongs
 * to another project is never mistaken for this one.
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

function pane(overrides = {}) {
  return {
    pane_id: 'w1:pA',
    tab_id: 'w1:t6',
    workspace_id: 'w1',
    agent: 'opencode',
    agent_status: 'blocked',
    cwd: PROJECT,
    foreground_cwd: PROJECT,
    revision: 14,
    ...overrides,
  };
}

function envelope(value) {
  return { id: 'cli:pane:current', result: { pane: value } };
}

function socketRun(value, { status = 0 } = {}) {
  const calls = [];
  const run = (binary, args) => {
    calls.push({ binary, args });
    return { status, stdout: typeof value === 'string' ? value : JSON.stringify(envelope(value)), stderr: '' };
  };
  run.calls = calls;
  return run;
}

const unavailableRun = () => ({ status: 127, stdout: '', stderr: 'herdr: command not found' });

nodeTest('S2.1 without an injected environment the live socket binds the exact project pane', () => {
  const run = socketRun(pane());
  const bound = resolveCallerPane({ repositoryRoot: PROJECT, env: {}, run });
  assert.equal(bound.paneId, 'w1:pA');
  assert.equal(bound.source, 'socket');
  assert.equal(bound.verified, true);
  assert.equal(bound.cwd, path.resolve(PROJECT));
  assert.deepEqual(run.calls[0].args, ['pane', 'current', '--current'], 'the calling pane, not the focused one');
});

nodeTest('S2.2 a missing socket or CLI is refused, not guessed', () => {
  for (const run of [unavailableRun, () => { throw new Error('spawn herdr ENOENT'); }]) {
    assert.throws(
      () => resolveCallerPane({ repositoryRoot: PROJECT, env: {}, run }),
      error => error.code === 'ROUTING_HERDR_BINDING_UNAVAILABLE',
    );
  }
});

nodeTest('S2.3 two panes in different projects are never swapped', () => {
  const otherProject = socketRun(pane({ pane_id: 'w1:pB', cwd: '/tmp/another-project', foreground_cwd: '/tmp/another-project' }));
  assert.throws(
    () => resolveCallerPane({ repositoryRoot: PROJECT, env: {}, run: otherProject }),
    error => error.code === 'ROUTING_HERDR_PANE_MISMATCH' && /another-project/.test(error.message),
  );
});

nodeTest('S2.4 stale or unverifiable pane identity is refused', () => {
  for (const stale of [
    pane({ pane_id: '' }),
    pane({ cwd: '', foreground_cwd: '' }),
    '{"id":"cli:pane:current","result":{"pane":{"pane_id":"w1:pA"}}}',
    'not json',
  ]) {
    assert.throws(
      () => resolveCallerPane({ repositoryRoot: PROJECT, env: {}, run: socketRun(stale) }),
      error => error.code === 'ROUTING_HERDR_PANE_STALE',
      String(stale),
    );
  }
});

nodeTest('S2.5 an injected environment identity stays the fast path with no socket call', () => {
  let called = false;
  const run = () => { called = true; return { status: 1, stdout: '', stderr: '' }; };
  const bound = resolveCallerPane({
    repositoryRoot: PROJECT,
    env: { HERDR_ENV: '1', HERDR_PANE_ID: 'w1:pA' },
    run,
  });
  assert.equal(bound.paneId, 'w1:pA');
  assert.equal(bound.source, 'env');
  assert.equal(called, false);
});

nodeTest('S2.6 a half-set or disagreeing environment never overrides the live pane', () => {
  const live = socketRun(pane());
  assert.throws(
    () => resolveCallerPane({ repositoryRoot: PROJECT, env: { HERDR_PANE_ID: 'w1:pZ' }, run: live }),
    error => error.code === 'ROUTING_HERDR_PANE_STALE',
    'a stale exported pane id that disagrees with the socket is refused',
  );
  const agreed = resolveCallerPane({ repositoryRoot: PROJECT, env: { HERDR_PANE_ID: 'w1:pA' }, run: socketRun(pane()) });
  assert.equal(agreed.source, 'socket');
  assert.equal(agreed.paneId, 'w1:pA');
});
