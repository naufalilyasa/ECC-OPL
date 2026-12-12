'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AR2-01.
 *
 * Acceptance is the verdict's wording: completion integrity rejects a missing
 * task, a missing timestamp and an unknown disposition; it validates the
 * PROPOSED state (what will be written), not the state already on disk; and it
 * checks the host identity.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const workflow = require('../../scripts/lib/workflow-state');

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

const problems = (state, context) => workflow.completionProblems(state, context).join(' ');

nodeTest('AR2-01.1 a missing task identity is refused', () => {
  assert.match(problems(complete({ current_task: undefined })), /task identity/i);
  assert.match(problems(complete({ green_evidence: { ...GREEN, task_id: undefined } })), /task identity/i);
  assert.match(problems(complete({ red_evidence: { ...RED, task_id: undefined } })), /task identity/i);
});

nodeTest('AR2-01.2 a missing or invalid timestamp is refused', () => {
  assert.match(problems(complete({ green_evidence: { ...GREEN, at: undefined } })), /timestamp/i);
  assert.match(problems(complete({ green_evidence: { ...GREEN, at: 'not-a-date' } })), /timestamp/i);
  assert.match(problems(complete({ red_evidence: { ...RED, at: undefined } })), /timestamp/i);
  assert.match(problems(complete({ red_evidence: { ...RED, at: '2026-13-40' } })), /timestamp/i);
});

nodeTest('AR2-01.3 an unknown disposition is refused, not read as a pass', () => {
  assert.match(problems(complete({ green_evidence: { ...GREEN, outcome: undefined } })), /disposition/i);
  assert.match(problems(complete({ green_evidence: { ...GREEN, outcome: 'MAYBE' } })), /disposition/i);
  assert.match(problems(complete({ red_evidence: { ...RED, outcome: 'FAIL_SOFT' } })), /disposition/i);
  assert.match(problems(complete({ red_evidence: undefined })), /disposition/i);
});

nodeTest('AR2-01.4 host identity: a foreign session or cwd cannot complete', () => {
  const host = { sessionId: 'ses_1', root: '/repo' };
  assert.deepEqual(workflow.completionProblems(complete({ conversationId: 'ses_1',
    green_evidence: { ...GREEN, cwd: '/repo' } }), { host }), []);
  assert.match(problems(complete({ conversationId: 'ses_2' }), { host }), /host session/i);
  assert.match(problems(complete({ green_evidence: { ...GREEN, session_id: 'ses_2' } }), { host }), /host session/i);
  assert.match(problems(complete({ green_evidence: { ...GREEN, cwd: '/elsewhere' } }), { host }), /host repository|cwd/i);
});

tsTest('AR2-01.5 the gate validates the proposed state, not the stale on-disk one', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-ar201-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const statePath = path.join(root, '.opencode', 'workflows', 'active.json');
  fs.mkdirSync(path.dirname(statePath), { recursive: true });

  // On disk: incomplete (no GREEN timestamp). Proposed: complete. The write must pass.
  const stale = complete({ phase: 'green', green_evidence: { ...GREEN, at: undefined } });
  fs.writeFileSync(statePath, JSON.stringify(stale));
  const proposedComplete = JSON.stringify({ phase: 'done', green_evidence: GREEN });
  assert.equal(
    checkGuards(stale, root, 'write', { filePath: statePath, content: proposedComplete }, 'ses_1'),
    null,
    'the proposed complete state is what must be validated',
  );

  // On disk: complete. Proposed: removes the GREEN timestamp. The write must be denied.
  const current = complete();
  fs.writeFileSync(statePath, JSON.stringify(current));
  const proposedIncomplete = JSON.stringify({ phase: 'done', green_evidence: { ...GREEN, at: undefined } });
  const denial = checkGuards(current, root, 'write', { filePath: statePath, content: proposedIncomplete }, 'ses_1');
  assert.ok(denial && /done|completion/i.test(denial.reason), JSON.stringify(denial));
});

nodeTest('AR2-01.6 the locked writer validates the merged state before writing', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-ar201-writer-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '.opencode', 'workflows', 'active.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ...complete(), phase: 'green', updatedAt: new Date().toISOString() }));

  assert.throws(
    () => workflow.updateWorkflowState({
      projectRoot: root,
      target: 'opencode',
      updates: { phase: 'done', green_evidence: { ...GREEN, at: undefined } },
    }),
    /Completion refused/i,
  );
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).phase, 'green', 'a refusal must not write');
});
