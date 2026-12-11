'use strict';

/**
 * HT-03: dynamic lifecycle reminder (class A, advisory only).
 *
 * The injected workflow context must describe what the current lifecycle phase
 * expects, change with the phase, invent nothing for an unknown phase, and
 * never alter a guard decision.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;
const NOW = new Date().toISOString();

test('each TDD phase carries its own lifecycle reminder', async () => {
  const { renderState } = await import('../../.opencode/plugins/workflow-gate.ts');
  assert.match(renderState({ workflow: 'tdd', phase: 'red' }), /Lifecycle: RED/);
  assert.match(renderState({ workflow: 'tdd', phase: 'green' }), /Lifecycle: GREEN/);
  assert.match(renderState({ workflow: 'tdd', phase: 'refactor' }), /Lifecycle: REFACTOR/);
});

test('an unknown phase gets no invented reminder', async () => {
  const { renderState } = await import('../../.opencode/plugins/workflow-gate.ts');
  assert.doesNotMatch(renderState({ workflow: 'tdd', phase: 'mystery-phase' }), /Lifecycle:/);
});

test('a non-TDD workflow carries no TDD lifecycle reminder', async () => {
  const { renderState } = await import('../../.opencode/plugins/workflow-gate.ts');
  assert.doesNotMatch(renderState({ workflow: 'plan', phase: 'red' }), /Lifecycle: RED/);
});

test('the reminder is injected with the state context', async t => {
  const { stateForInjection } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-reminder-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.opencode', 'workflows');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'active.json'),
    JSON.stringify({ workflow: 'tdd', phase: 'green', updatedAt: NOW }),
  );

  const { text } = stateForInjection(root);
  assert.match(text ?? '', /<workflow-state>/);
  assert.match(text ?? '', /Lifecycle: GREEN/);
});

test('a session without a state gets the lifecycle advisory', async t => {
  const { stateForInjection } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-reminder-empty-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const { text } = stateForInjection(root);
  assert.match(text ?? '', /Lifecycle: no active workflow/);
});

test('the reminder never changes a guard decision', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-reminder-guard-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const state = { workflow: 'tdd', phase: 'red', current_task: 'T-reminder' };
  const denial = checkGuards(state, root, 'write', { filePath: path.join(root, 'src', 'a.js') });
  assert.ok(denial, 'the RED gate still denies production code');
  assert.doesNotMatch(denial.reason, /Lifecycle:/, 'the reminder must not become a denial reason');

  // Read-only tools are outside the write guard entirely.
  assert.equal(checkGuards(state, root, 'read', { filePath: path.join(root, 'src', 'a.js') }), null);
});
