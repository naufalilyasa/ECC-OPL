'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AF-01.
 *
 * Acceptance is the verdict's wording: the actual /tdd binds a valid task
 * identity in both the plan and standalone forms; one shared completion
 * validator covers task/target/ordering/characterization/pending/acceptance/
 * coverage under the existing workflow lock; the parent/child runtime check is
 * disposable.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const workflow = require('../../scripts/lib/workflow-state');
const preflight = require('../../scripts/preflight-plan');

const typescriptSupported = Boolean(process.features?.typescript);
const tsTest = typescriptSupported ? nodeTest : nodeTest.skip;

const RED = { task_id: 'T1', outcome: 'RED_VALID', test_ids: ['x'], at: '2026-12-12T01:00:00.000Z' };
const GREEN = { task_id: 'T1', outcome: 'PASS', test_ids: ['x'], at: '2026-12-12T02:00:00.000Z' };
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

nodeTest('AF-01.1 the shared validator covers all seven completion facts', () => {
  assert.equal(typeof workflow.completionProblems, 'function');
  assert.deepEqual(workflow.completionProblems(complete()), []);

  const problems = state => workflow.completionProblems(state).join(' ');
  assert.match(problems(complete({ current_task: 'T2' })), /belongs to|task/i);
  assert.match(problems(complete({ green_evidence: { ...GREEN, test_ids: ['y'] } })), /target/i);
  assert.match(
    problems(complete({ green_evidence: { ...GREEN, at: '2026-12-12T00:30:00.000Z' } })),
    /older/i,
  );
  assert.match(problems(complete({ pending_tasks: ['T2'] })), /pending/i);
  assert.match(problems(complete({ ac_status: {} })), /acceptance criteria/i);
  assert.match(problems(complete({ ac_status: { AC1: 'NOT_VERIFIED' } })), /verification|verified/i);
  assert.match(problems(complete({ coverage: undefined })), /coverage/i);

  // Characterization: the verified baseline is the authority, and it is required.
  const char = {
    mode: 'CHARACTERIZATION_REFACTOR',
    mode_authorization: { mode: 'CHARACTERIZATION_REFACTOR', confirmed_by: 'owner', confirmed_at: new Date().toISOString() },
    baseline_evidence: { ...GREEN, outcome: 'PASS' },
    phase: 'refactor',
  };
  assert.deepEqual(workflow.completionProblems(complete({ ...char, red_evidence: undefined })), []);
  assert.match(
    workflow.completionProblems(complete({ ...char, baseline_evidence: undefined, red_evidence: undefined })).join(' '),
    /baseline|characterization/i,
  );
});

nodeTest('AF-01.2 the closing writer validates under its lock and never writes a refusal', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-af01-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '.opencode', 'workflows', 'active.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const open = { ...complete(), phase: 'green', coverage: undefined, updatedAt: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(open));

  assert.throws(
    () => workflow.updateWorkflowState({ projectRoot: root, target: 'opencode', updates: { phase: 'done' } }),
    /Completion refused/i,
  );
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).phase, 'green', 'a refusal must not write');

  workflow.updateWorkflowState({ projectRoot: root, target: 'opencode', updates: { phase: 'done', coverage: { status: 'NOT_MEASURED' } } });
  const closed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(closed.phase, 'done');
  assert.equal(closed.green_evidence.outcome, 'PASS', 'the closing merge preserves evidence');
});

nodeTest('AF-01.3 the actual /tdd binds identity in plan and standalone forms', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', '.opencode', 'commands', 'tdd.md'), 'utf8');
  assert.match(text, /--transition --task "\$TASK_SLUG"/);
  assert.match(text, /--standalone --task "\$TASK_SLUG"/);
});

nodeTest('AF-01.3b the standalone transition binds the local identity', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-af01-standalone-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const armed = preflight.transitionToStandaloneTdd({ root, taskId: 'T-standalone' });
  assert.equal(armed.success, true, JSON.stringify(armed.errors));
  assert.equal(armed.state.current_task, 'T-standalone');
});

tsTest('AF-01.4 a child session cannot inherit the parent run (disposable)', async t => {
  const { evidenceState } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-af01-child-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '.opencode', 'workflows', 'active.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(
    file,
    JSON.stringify({
      workflow: 'tdd',
      phase: 'red',
      current_task: 'T1',
      conversationId: 'ses_parent',
      red_evidence: { ...RED, task_id: 'T1' },
      updatedAt: new Date().toISOString(),
    }),
  );

  const child = evidenceState(root, { sessionId: 'ses_child' });
  assert.equal(child.state, null);
  assert.equal(child.reason, 'foreign-session');
  assert.ok(evidenceState(root, { sessionId: 'ses_parent' }).state);
});
