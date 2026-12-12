'use strict';

/**
 * ECC-ASTRA-FIX-FINAL / FINAL-01.
 *
 * Acceptance is the verdict's counterexamples, exactly: RED evidence from a
 * session other than the workflow's recorded owning conversation must not
 * complete, and a current task outside the applicable plan tasks must be
 * reconciled. Plan-linked preflight consumes the authorized plan's task
 * inventory; standalone TDD stays work-item free.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const workflow = require('../../scripts/lib/workflow-state');
const preflight = require('../../scripts/preflight-plan');
const { createNativeSession, nativeSupported } = require('../fixtures/native-session');

const HOST_ROOT = path.join(os.tmpdir(), 'astra-final01-host');
const RED = {
  task_id: 'T1', outcome: 'RED_VALID', test_ids: ['x'], at: '2026-12-12T01:00:00.000Z',
  session_id: 'ses_host', cwd: 'tests',
};
const GREEN = {
  task_id: 'T1', outcome: 'PASS', test_ids: ['x'], at: '2026-12-12T02:00:00.000Z',
  session_id: 'ses_host', cwd: 'tests',
};

function complete(overrides = {}) {
  return {
    workflow: 'tdd',
    phase: 'done',
    current_task: 'T1',
    red_evidence: RED,
    green_evidence: GREEN,
    ac_status: { AC1: 'VERIFIED' },
    pending_tasks: [],
    coverage: { status: 'NOT_MEASURED' },
    ...overrides,
  };
}

const problems = (state, context = { host: { root: HOST_ROOT } }) => (
  workflow.completionProblems(state, context).join(' ')
);

nodeTest('FINAL-01.1 evidence must agree with the recorded owning conversation', () => {
  const owned = complete({ conversationId: 'ses_owner' });
  // The host reports only its root: the recorded owner still governs RED and GREEN.
  assert.match(problems({ ...owned, red_evidence: { ...RED, session_id: 'ses_foreign' } }),
    /red_evidence.*(conversation|owner)/i);
  assert.match(problems({ ...owned, green_evidence: { ...GREEN, session_id: 'ses_foreign' } }),
    /green_evidence.*(conversation|owner)/i);
  // Evidence that agrees with the recorded owner passes without a caller identity.
  assert.deepEqual(workflow.completionProblems(
    complete({ conversationId: 'ses_host' }), { host: { root: HOST_ROOT } }), []);
  // An unrecorded owner keeps the explicit host limitation: no session claim is invented.
  assert.deepEqual(workflow.completionProblems(
    complete({ red_evidence: { ...RED, session_id: undefined } }), { host: { root: HOST_ROOT } }), []);
});

nodeTest('FINAL-01.2 the selected task is one of the applicable plan tasks', () => {
  const divergent = complete({
    steps: ['T1'],
    completed_tasks: ['T1'],
    current_task: 'T9',
    red_evidence: { ...RED, task_id: 'T9' },
    green_evidence: { ...GREEN, task_id: 'T9' },
  });
  assert.match(problems(divergent), /current task|selected task/i);
  assert.deepEqual(workflow.completionProblems(complete({
    steps: ['T1'], completed_tasks: ['T1'], current_task: 'T1',
  }), { host: { root: HOST_ROOT } }), []);
});

const transitionTest = nativeSupported ? nodeTest : nodeTest.skip;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

function transitionFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-final01-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plan = 'plan.md';
  const text = [
    '# Plan', 'Revision: r1', 'Scope: demo', '',
    '### Task 1: add the completion predicate', '- **Acceptance**: it refuses', '',
    '### Task 2: validate the selected task', '- **Acceptance**: it reconciles', '',
  ].join('\n');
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
  fs.mkdirSync(path.join(root, '.opencode', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(root, '.opencode', 'workflows', 'active.json'), JSON.stringify(state));
  return { root, planPath: plan, state, native };
}

transitionTest('FINAL-01.3 plan-linked preflight consumes the authorized plan task inventory', t => {
  const fixture = transitionFixture(t);
  const foreign = preflight.transitionToTdd({ ...fixture, taskId: 'T9' });
  assert.equal(foreign.success, false, 'a slug outside the authorized plan is refused');
  assert.match(foreign.errors.join(' '), /applicable plan task/i);

  const selected = preflight.transitionToTdd({ ...fixture, taskId: 'T1' });
  assert.equal(selected.success, true, JSON.stringify(selected.errors));
  assert.equal(selected.state.current_task, 'T1');
  assert.deepEqual(selected.state.steps, ['T1']);
});

transitionTest('FINAL-01.4 standalone TDD stays work-item free', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-final01-standalone-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const result = preflight.transitionToStandaloneTdd({ root, taskId: 'T-standalone' });
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(result.state.plan_ref, null);
  assert.equal(fs.existsSync(path.join(root, '.ecc-opl')), false, 'standalone must not create a work item');
});
