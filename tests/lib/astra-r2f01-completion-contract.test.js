'use strict';

/**
 * ECC-ASTRA-FIX-R2-COR / AR2-F01.
 *
 * Acceptance is the verdict's counterexamples, exactly: an unknown acceptance
 * criterion disposition, an unknown coverage disposition and RED evidence from
 * a foreign host must not produce empty problems. Completion is one managed
 * writer transition, and the applicable plan tasks reconcile.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const workflow = require('../../scripts/lib/workflow-state');

const typescriptSupported = Boolean(process.features?.typescript);
const tsTest = typescriptSupported ? nodeTest : nodeTest.skip;

const HOST = Object.freeze({ sessionId: 'ses_host', root: path.join(os.tmpdir(), 'astra-f01-host') });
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

const problems = (state, context = { host: HOST }) => workflow.completionProblems(state, context).join(' ');

nodeTest('AR2-F01.1 an unknown acceptance criterion disposition is refused', () => {
  assert.deepEqual(workflow.completionProblems(complete(), { host: HOST }), []);
  assert.match(problems(complete({ ac_status: { AC1: 'MAYBE' } })), /acceptance/i);
  assert.match(problems(complete({ ac_status: { AC1: 'NOT_VERIFIED' } })), /acceptance/i);
  assert.match(problems(complete({ ac_status: { AC1: undefined } })), /acceptance/i);
  assert.deepEqual(workflow.completionProblems(complete({ ac_status: { AC1: 'NOT_APPLICABLE' } }), { host: HOST }), []);
});

nodeTest('AR2-F01.2 an unknown coverage disposition is refused', () => {
  assert.match(problems(complete({ coverage: { status: 'BOGUS' } })), /coverage/i);
  assert.match(problems(complete({ coverage: { status: '' } })), /coverage/i);
  assert.deepEqual(workflow.completionProblems(complete({ coverage: { status: 'MEASURED' } }), { host: HOST }), []);
  assert.deepEqual(workflow.completionProblems(complete({ coverage: { status: 'NOT_MEASURED' } }), { host: HOST }), []);
});

nodeTest('AR2-F01.3 RED evidence ownership is checked like GREEN', () => {
  assert.match(problems(complete({ red_evidence: { ...RED, session_id: 'ses_other' } })), /red_evidence.*host session/i);
  assert.match(problems(complete({ red_evidence: { ...RED, cwd: '/elsewhere' } })), /red_evidence.*host repository/i);
  assert.match(problems(complete({ green_evidence: { ...GREEN, session_id: 'ses_other' } })), /green_evidence.*host session/i);
});

tsTest('AR2-F01.4 the managed writer is the only completion transition', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f01-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '.opencode', 'workflows', 'active.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const state = complete({ phase: 'green', updatedAt: new Date().toISOString() });
  fs.writeFileSync(file, JSON.stringify(state));

  const denial = checkGuards(state, root, 'write', { filePath: file, content: JSON.stringify({ phase: 'done' }) }, 'ses_host');
  assert.ok(denial, 'a raw completion write is not a transition');
  assert.match(denial.reason, /managed writer|workflow-state/i);
  assert.equal(
    checkGuards(state, root, 'write', { filePath: file, content: JSON.stringify({ phase: 'green' }) }, 'ses_host'),
    null,
    'a non-completion write stays allowed',
  );

  workflow.updateWorkflowState({ projectRoot: root, target: 'opencode', updates: { phase: 'done' } });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).phase, 'done');
});

nodeTest('AR2-F01.5 applicable plan tasks reconcile at completion', () => {
  assert.match(problems(complete({ steps: ['T1', 'T2'], completed_tasks: ['T1'] })), /reconcil|T2/);
  assert.match(problems(complete({ steps: ['T1'], completed_tasks: ['T1', 'T9'] })), /reconcil|T9/);
  assert.deepEqual(workflow.completionProblems(complete({ steps: ['T1'], completed_tasks: ['T1'] }), { host: HOST }), []);
  assert.deepEqual(workflow.completionProblems(complete(), { host: HOST }), [], 'a standalone run has no plan tasks');
});

nodeTest('AR2-F01.6 the writer enforces the host root it can see', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f01-writer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '.opencode', 'workflows', 'active.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({
    ...complete({ phase: 'green', updatedAt: new Date().toISOString() }),
    green_evidence: { ...GREEN, cwd: '/elsewhere' },
  }));
  assert.throws(
    () => workflow.updateWorkflowState({ projectRoot: root, target: 'opencode', updates: { phase: 'done' } }),
    /host repository|outside/i,
  );
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).phase, 'green', 'a refusal must not write');
});
