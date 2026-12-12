'use strict';

/**
 * ECC-ASTRA-FIX-001 / F1: the TDD transition package.
 *
 * - current_task binding: an armed TDD state must carry an explicit task id,
 *   otherwise no RED evidence can ever be recorded for it.
 * - RED evidence: recording RED_VALID forces the phase back to red.
 * - stale GREEN invalidation: a new RED run removes an older GREEN claim.
 * - closing payload: a GREEN older than the RED it claims to verify is stale.
 * - an old snapshot must not overwrite a newer state.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const preflight = require('../../scripts/preflight-plan');
const { createNativeSession, nativeSupported } = require('../fixtures/native-session');
const WORKFLOW_STATE = path.join(__dirname, '..', '..', 'scripts', 'lib', 'workflow-state.js');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;
const transitionTest = nativeSupported ? nodeTest : nodeTest.skip;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f1-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function statePath(root) {
  return path.join(root, '.opencode', 'workflows', 'active.json');
}

function writeStateFile(root, state) {
  fs.mkdirSync(path.dirname(statePath(root)), { recursive: true });
  fs.writeFileSync(statePath(root), JSON.stringify(state));
}

function readStateFile(root) {
  return JSON.parse(fs.readFileSync(statePath(root), 'utf8'));
}

function transitionFixture(t) {
  const root = makeRoot(t);
  const plan = 'plan.md';
  const text = '# Plan\nRevision: r1\nScope: demo\n';
  const sha = hash(text);
  const review = `APPROVE ${sha}\n`;
  const approval = `APPROVED ${sha}\n`;
  fs.writeFileSync(path.join(root, plan), text);
  fs.writeFileSync(path.join(root, 'review.md'), review);
  fs.writeFileSync(path.join(root, 'approval.md'), approval);
  const native = createNativeSession({ root, sessionId: 's1' });
  t.after(() => native.close());
  const message = native.addUser(`CONFIRM IMPLEMENTATION ${sha}`);
  const state = {
    workflow: 'plan',
    phase: 'approved',
    target: 'opencode',
    conversationId: 's1',
    timestamp: new Date().toISOString(),
    evidence_integrity: 'sha256-v1',
    plan: { path: plan, revision: 'r1', scope: 'demo', sha256: sha, readiness: 'READY_FOR_EXECUTION', upstream: null },
    review: { verdict: 'APPROVE', blockers_open: 0, reviewed_plan_sha256: sha, evidence_ref: 'review.md', evidence_sha256: hash(review) },
    approval: {
      status: 'APPROVED',
      record_type: 'IMPLEMENTATION_PLAN',
      approved_plan_sha256: sha,
      evidence_ref: 'approval.md',
      evidence_sha256: hash(approval),
      confirmation_source: 'opencode-session-user-message',
      confirmation_session_id: 's1',
      confirmation_message_id: message.id,
      confirmation_at: new Date(message.createdAt).toISOString(),
      approved_at: new Date(message.createdAt).toISOString(),
    },
  };
  writeStateFile(root, state);
  return { root, planPath: plan, state, native };
}

transitionTest('F1.1 the armed TDD state binds the explicit task id', t => {
  const fixture = transitionFixture(t);
  const result = preflight.transitionToTdd({ ...fixture, taskId: 'ASTRA-F1' });
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(result.state.current_task, 'ASTRA-F1');
  assert.equal(readStateFile(fixture.root).current_task, 'ASTRA-F1');
});

test('F1.2/F1.3 a RED run forces phase red and invalidates an older GREEN', async t => {
  const { WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  writeStateFile(root, {
    workflow: 'tdd',
    phase: 'green',
    current_task: 'T1',
    red_evidence: { task_id: 'T1', outcome: 'RED_VALID', test_ids: ['a'], at: '2026-12-12T00:00:00.000Z' },
    green_evidence: { task_id: 'T1', outcome: 'PASS', test_ids: ['a'], at: '2026-12-12T00:30:00.000Z' },
    updatedAt: new Date().toISOString(),
  });
  const hooks = await WorkflowGatePlugin({ worktree: root });
  await hooks['tool.execute.after'](
    { tool: 'bash', sessionID: '', args: { command: 'bun test tests/lib/x.test.js' } },
    { output: '✗ a\nAssertionError [ERR_ASSERTION]: expected 1 to equal 2\n1 failing', metadata: { exitCode: 1 } },
  );
  const state = readStateFile(root);
  assert.equal(state.phase, 'red', 'a new RED must not leave the workflow in GREEN');
  assert.equal(state.red_evidence.outcome, 'RED_VALID');
  assert.equal(state.green_evidence, undefined, 'an older GREEN claim must be invalidated');
});

test('F1.4 a GREEN older than its RED is not a closing payload', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const state = {
    workflow: 'tdd',
    phase: 'green',
    current_task: 'T1',
    red_evidence: { task_id: 'T1', outcome: 'RED_VALID', test_ids: ['x'], at: '2026-12-12T02:00:00.000Z' },
    green_evidence: { task_id: 'T1', outcome: 'PASS', test_ids: ['x'], at: '2026-12-12T01:00:00.000Z' },
    ac_status: { AC1: 'VERIFIED' },
    pending_tasks: [],
    coverage: { status: 'NOT_MEASURED' },
  };
  const denial = checkGuards(
    state,
    root,
    'write',
    { filePath: statePath(root), content: JSON.stringify({ ...state, phase: 'done' }) },
  );
  assert.ok(denial, 'a stale GREEN must not authorize closing');
  // The specific defect is named by the shared validator; the gate refuses every raw
  // completion and points at the managed writer (the only completion transition).
  const { completionProblems } = require(WORKFLOW_STATE);
  assert.match(completionProblems(state).join(' '), /GREEN.*older|older.*GREEN|stale/i);
  assert.match(denial.reason, /managed writer|workflow-state/i);
});

test('F1.4b closing merges into the opencode state and refuses an incomplete done payload', t => {
  const root = makeRoot(t);
  const full = {
    workflow: 'tdd',
    phase: 'green',
    current_task: 'T1',
    red_evidence: { task_id: 'T1', outcome: 'RED_VALID', test_ids: ['x'], at: '2026-12-12T02:00:00.000Z' },
    green_evidence: { task_id: 'T1', outcome: 'PASS', test_ids: ['x'], at: '2026-12-12T02:30:00.000Z' },
    ac_status: { AC1: 'VERIFIED' },
    pending_tasks: [],
    coverage: { status: 'NOT_MEASURED' },
    updatedAt: new Date().toISOString(),
  };
  writeStateFile(root, full);
  const close = spawnSync(process.execPath, [WORKFLOW_STATE, '--merge', '--target', 'opencode'], {
    cwd: root,
    input: '{"phase":"done"}',
    encoding: 'utf8',
  });
  assert.equal(close.status, 0, close.stderr);
  const closed = readStateFile(root);
  assert.equal(closed.phase, 'done');
  assert.equal(closed.green_evidence.outcome, 'PASS', 'the closing payload must preserve evidence');

  const root2 = makeRoot(t);
  writeStateFile(root2, { ...full, coverage: undefined, updatedAt: new Date().toISOString() });
  const refused = spawnSync(process.execPath, [WORKFLOW_STATE, '--merge', '--target', 'opencode'], {
    cwd: root2,
    input: '{"phase":"done"}',
    encoding: 'utf8',
  });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /Completion refused/);
  assert.equal(readStateFile(root2).phase, 'green', 'an incomplete close must not be written');
});

test('F1.5 an old snapshot never overwrites a newer state', async t => {
  const { writeState } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const base = {
    workflow: 'tdd',
    phase: 'red',
    conversationId: 'a',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
  writeStateFile(root, base);
  writeState(root, { ...base, phase: 'green' });
  assert.equal(readStateFile(root).phase, 'green');

  assert.throws(
    () => writeState(root, { ...base, phase: 'refactor', note: 'stale snapshot' }),
    /Concurrent workflow state changed/i,
  );
  assert.equal(readStateFile(root).phase, 'green', 'the stale snapshot must not be written');

  // A snapshot read after the change is accepted.
  writeState(root, { ...readStateFile(root), phase: 'refactor' });
  assert.equal(readStateFile(root).phase, 'refactor');
});
