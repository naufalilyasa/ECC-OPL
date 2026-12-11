'use strict';

/**
 * HT-11/12: per-session identity.
 *
 * A workflow state that names its owning runtime session (`conversationId`) may
 * only be used as prompt context or evidence authority by that exact session.
 * A foreign session must not receive the owner's reminder and must never write
 * evidence into the owner's state. Unbound legacy states keep the existing
 * ambiguity rule. Staleness keeps its own policy: stale context is suppressed.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;
const NOW = new Date().toISOString();

function makeRoot(t, state) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-session-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.opencode', 'workflows');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'active.json'), JSON.stringify(state));
  return root;
}

function readState(root) {
  return JSON.parse(fs.readFileSync(path.join(root, '.opencode', 'workflows', 'active.json'), 'utf8'));
}

test('injection reaches the owning session only', async t => {
  const { stateForInjection } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t, { workflow: 'tdd', phase: 'red', conversationId: 'ses_owner_a', updatedAt: NOW });

  assert.match(stateForInjection(root, { sessionId: 'ses_owner_a' }).text ?? '', /<workflow-state>/);

  const foreign = stateForInjection(root, { sessionId: 'ses_other_a' });
  assert.equal(foreign.text, null);
  assert.match(foreign.diagnostic ?? '', /foreign-session/);

  // A harness that supplies no runtime id keeps the existing ambiguity rule.
  assert.match(stateForInjection(root).text ?? '', /<workflow-state>/);
});

test('a foreign session has no evidence authority', async t => {
  const { evidenceState } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t, {
    workflow: 'tdd',
    phase: 'red',
    conversationId: 'ses_owner_b',
    current_task: 'T-b',
    updatedAt: NOW,
  });

  const foreign = evidenceState(root, { sessionId: 'ses_other_b' });
  assert.equal(foreign.state, null);
  assert.equal(foreign.reason, 'foreign-session');
  assert.ok(evidenceState(root, { sessionId: 'ses_owner_b' }).state);

  // A bound state cannot prove ownership without a live identity.
  assert.equal(evidenceState(root).state, null);
});

test('the after hook never records a foreign session run', async t => {
  const { WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t, {
    workflow: 'tdd',
    phase: 'red',
    conversationId: 'ses_owner_c',
    current_task: 'T-c',
    updatedAt: NOW,
  });
  const hooks = await WorkflowGatePlugin({ worktree: root });
  const output = {
    output: '✗ add\nAssertionError [ERR_ASSERTION]: expected 1 to equal 2\n1 failing',
    metadata: { exitCode: 1 },
  };
  const event = sessionID => ({
    tool: 'bash',
    sessionID,
    args: { command: 'bun test tests/lib/x.test.js' },
  });

  await hooks['tool.execute.after'](event('ses_other_c'), output);
  assert.equal(readState(root).red_evidence, undefined, 'a foreign run must not become RED evidence');
  assert.equal(readState(root).last_test_run, undefined, 'a foreign run must not even be logged into the state');

  await hooks['tool.execute.after'](event('ses_owner_c'), output);
  assert.equal(readState(root).red_evidence.outcome, 'RED_VALID');
  assert.equal(readState(root).red_evidence.task_id, 'T-c');
});

test('a stale state is rejected for injection', async t => {
  const { stateForInjection } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t, {
    workflow: 'tdd',
    phase: 'red',
    conversationId: 'ses_owner_d',
    updatedAt: '2020-01-01T00:00:00.000Z',
  });

  const stale = stateForInjection(root, { sessionId: 'ses_owner_d' });
  assert.equal(stale.text, null);
  assert.match(stale.diagnostic ?? '', /stale/);
});

test('an unbound legacy state is not claimed by a session', async t => {
  const { stateForInjection, evidenceState } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t, { workflow: 'tdd', phase: 'red', updatedAt: NOW });

  assert.match(stateForInjection(root, { sessionId: 'ses_any_e' }).text ?? '', /<workflow-state>/);
  assert.ok(evidenceState(root, { sessionId: 'ses_any_e' }).state);
});
