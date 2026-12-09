'use strict';
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Node 18/20 cannot load .ts without a loader; skip there instead of failing.
const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

test('GREEN with an unexecuted RED target is UNVERIFIED; the exact target set stays GREEN', async t => {
  const { WorkflowGatePlugin, checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-green-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.opencode/workflows');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'active.json');
  // V1 reads ctx.worktree; the runner must be a command the classifier recognises.
  const plugin = await WorkflowGatePlugin({ worktree: root });
  const base = { workflow: 'tdd', phase: 'red', current_task: 'T1', updatedAt: new Date().toISOString() };
  const run = async output => {
    await plugin['tool.execute.after'](
      { tool: 'shell', args: { command: 'bun test example.test.js' } },
      { output, metadata: { exitCode: 0 } },
    );
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  };
  const seed = red => fs.writeFileSync(file, JSON.stringify({
    ...base,
    red_evidence: red,
    green_evidence: { task_id: 'T1', outcome: 'PASS' },
  }));
  const redValid = ids => ({ task_id: 'T1', outcome: 'RED_VALID', test_ids: ids, counts: { failed: 1 } });

  for (const [label, red, greenOutput] of [
    ['no RED evidence', undefined, '(pass) alpha\n1 pass\n0 fail\n1 tests'],
    ['RED with no target identity', redValid([]), '(pass) alpha\n1 pass\n0 fail\n1 tests'],
    ['RED belonging to another task', { ...redValid(['beta']), task_id: 'other' }, '(pass) alpha\n1 pass\n0 fail\n1 tests'],
    ['target never executed in RED', redValid(['alpha']), '(pass) beta\n1 pass\n0 fail\n1 tests'],
    ['extra test not in RED', redValid(['alpha']), '(pass) alpha\n(pass) beta\n2 pass\n0 fail\n2 tests'],
  ]) {
    seed(red);
    const result = await run(greenOutput);
    assert.equal(result.green_evidence.outcome, 'UNVERIFIED', label);
    assert.equal(result.phase, 'red', label);
    assert.ok(result.last_test_run, `${label}: raw run retained`);
  }

  seed(redValid(['alpha']));
  const green = await run('(pass) alpha\n1 pass\n0 fail\n1 tests');
  assert.equal(green.green_evidence.outcome, 'PASS');
  assert.equal(green.phase, 'green');

  const done = state => checkGuards({
    ...state, pending_tasks: [], coverage: { status: 'MEASURED' }, ac_status: { AC1: 'VERIFIED' },
  }, root, 'write', { filePath: file, content: JSON.stringify({ workflow: 'tdd', phase: 'done' }) });
  assert.equal(done(green), null);
  for (const [label, state] of [
    ['identityless PASS', { ...green, red_evidence: undefined }],
    ['empty RED identity', { ...green, red_evidence: redValid([]) }],
    ['GREEN target not in RED', { ...green, red_evidence: redValid(['beta']) }],
  ]) {
    assert.match(done(state).reason, /verifiable RED target identity/, label);
  }
});
