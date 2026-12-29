'use strict';
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const workflow = require('../../scripts/lib/workflow-state');

// Node 18/20 cannot load .ts without a loader; skip there instead of failing.
const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

test('AUD-03 characterization preserves nonempty task-bound baseline targets for GREEN and done', async t => {
  const { WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-characterization-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, '.opencode/workflows/active.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const plugin = await WorkflowGatePlugin({ worktree: root });
  const state = { workflow: 'tdd', phase: 'refactor', current_task: 'T1',
    mode: 'CHARACTERIZATION_REFACTOR', mode_authorization: { mode: 'CHARACTERIZATION_REFACTOR', confirmed_by: 'fixture owner' },
    updatedAt: new Date().toISOString(), pending_tasks: [], coverage: { status: 'NOT_MEASURED' }, ac_status: { AC1: 'VERIFIED' } };
  const evidence = (ids, task = 'T1') => ({ task_id: task, outcome: 'PASS', test_ids: ids, counts: { passed: 1 }, at: new Date().toISOString() });
  for (const [label, baseline, ids] of [
    ['different target without skips', evidence(['alpha']), ['beta']],
    ['empty baseline identity', evidence([]), ['alpha']],
    ['foreign baseline', evidence(['alpha'], 'other'), ['alpha']],
    ['extra target', evidence(['alpha']), ['alpha', 'beta']],
  ]) {
    fs.writeFileSync(file, JSON.stringify({ ...state, baseline_evidence: baseline, green_evidence: evidence(['alpha']) }));
    await plugin['tool.execute.after']({ tool: 'shell', args: { command: 'bun test sample.test.js' } },
      { output: ids.map(id => `(pass) ${id}`).join('\n') + `\n${ids.length} pass\n0 fail\n${ids.length} tests`, metadata: { exitCode: 0 } });
    const result = JSON.parse(fs.readFileSync(file));
    assert.notEqual(result.green_evidence?.outcome, 'PASS', label);
    const done = workflow.completionProblems({ ...state, baseline_evidence: baseline, green_evidence: evidence(ids) });
    assert.ok(done.length > 0, `${label}: completion refused`);
  }
  const valid = { ...state, baseline_evidence: evidence(['alpha']), green_evidence: evidence(['alpha']) };
  assert.deepEqual(workflow.completionProblems(valid), []);
});

test('GREEN with an unexecuted RED target is UNVERIFIED; the exact target set stays GREEN', async t => {
  const { WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');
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
  const redValid = ids => ({ task_id: 'T1', outcome: 'RED_VALID', test_ids: ids, counts: { failed: 1 }, at: new Date().toISOString() });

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

  // The gate is no longer a completion transition; the shared validator is the contract.
  const done = state => workflow.completionProblems({
    ...state, pending_tasks: [], coverage: { status: 'MEASURED' }, ac_status: { AC1: 'VERIFIED' },
  }).join(' ');
  assert.equal(done(green), '');
  for (const [label, state] of [
    ['identityless PASS', { ...green, red_evidence: undefined }],
    ['empty RED identity', { ...green, red_evidence: redValid([]) }],
    ['GREEN target not in RED', { ...green, red_evidence: redValid(['beta']) }],
  ]) {
    assert.match(done(state), /verifiable RED target identity/, label);
  }
});

test('PHPUnit runner detection skips cd prefix and parses summary + failure/testdox IDs', async () => {
  const { detectRunnerName, classifyTestOutcome } = await import('../../.opencode/plugins/workflow-gate.ts');
  assert.equal(
    detectRunnerName('cd /Users/dev/app && php -d memory_limit=512M vendor/bin/phpunit --filter test_foo 2>&1 | tail -20'),
    'phpunit',
  );
  assert.equal(detectRunnerName('APP_ENV=testing ./vendor/bin/pest tests/Feature/AuthTest.php'), 'pest');
  assert.equal(detectRunnerName('cd /tmp && php artisan test --filter=Login'), 'artisan');
  assert.equal(detectRunnerName('cd /tmp && bun test sample.test.js'), 'bun');

  const okDot = classifyTestOutcome({
    command: 'cd /app && php -d memory_limit=512M vendor/bin/phpunit',
    exitCode: 0,
    output: 'Time: 00:30.693, Memory: 161.00 MB\n\nOK (2088 tests, 15900 assertions)\n',
  });
  assert.equal(okDot.outcome, 'PASS');
  assert.deepEqual(okDot.counts, { passed: 2088, failed: 0, skipped: 0, total: 2088 });
  assert.deepEqual(okDot.testIds, []);

  const redPhpUnit = classifyTestOutcome({
    command: 'cd /app && php -d memory_limit=512M vendor/bin/phpunit --filter test_invoice_scope',
    exitCode: 1,
    output: [
      'PHPUnit 11.5.0',
      'F',
      '1) Tests\\Feature\\BranchManagerTest::test_invoice_scope',
      'Failed asserting that 200 matches expected 404.',
      '',
      'FAILURES!',
      'Tests: 1, Assertions: 1, Failures: 1.',
    ].join('\n'),
  });
  assert.equal(redPhpUnit.outcome, 'RED_VALID');
  assert.deepEqual(redPhpUnit.counts, { passed: 0, failed: 1, skipped: 0, total: 1 });
  assert.ok(redPhpUnit.testIds.includes('Tests\\Feature\\BranchManagerTest::test_invoice_scope'));

  const okTestdox = classifyTestOutcome({
    command: 'cd /app && php -d memory_limit=512M vendor/bin/phpunit --testdox --filter test_invoice_scope',
    exitCode: 0,
    output: [
      'Branch Manager (Tests\\Feature\\BranchManager)',
      ' ✔ Invoice scope',
      '',
      'OK (1 test, 2 assertions)',
    ].join('\n'),
  });
  assert.equal(okTestdox.outcome, 'PASS');
  assert.deepEqual(okTestdox.counts, { passed: 1, failed: 0, skipped: 0, total: 1 });
  assert.ok(okTestdox.testIds.includes('Invoice scope'));
});

test('PHPUnit dot-output UNVERIFIED note instructs --testdox without weakening SP-02', async t => {
  const { WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phpunit-unverified-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.opencode/workflows');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'active.json');
  const plugin = await WorkflowGatePlugin({ worktree: root });
  fs.writeFileSync(file, JSON.stringify({
    workflow: 'tdd',
    phase: 'red',
    current_task: 'T-php',
    updatedAt: new Date().toISOString(),
    red_evidence: {
      task_id: 'T-php',
      outcome: 'RED_VALID',
      test_ids: ['Tests\\Feature\\FooTest::test_bar'],
      counts: { failed: 1, total: 1 },
      at: new Date().toISOString(),
    },
  }));
  await plugin['tool.execute.after'](
    { tool: 'shell', args: { command: 'cd /app && php -d memory_limit=512M vendor/bin/phpunit --filter test_bar 2>&1 | tail -20' } },
    { output: 'OK (1 test, 3 assertions)\n', metadata: { exitCode: 0 } },
  );
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(result.green_evidence.runner, 'phpunit');
  assert.equal(result.green_evidence.outcome, 'UNVERIFIED');
  assert.deepEqual(result.green_evidence.counts, { passed: 1, failed: 0, skipped: 0, total: 1 });
  assert.match(result.note, /--testdox/i);
});

test('node --test spec and TAP outputs drive full RED_VALID -> GREEN transition without matching non-test node commands', async t => {
  const { isTestCommand, detectRunnerName, classifyTestOutcome, WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');

  assert.equal(isTestCommand('node --test tests/Frontend/skeleton.test.mjs'), true);
  assert.equal(isTestCommand('cd /app && node --experimental-strip-types --test tests/a.test.ts'), true);
  assert.equal(isTestCommand('node --test-name-pattern=foo --test tests/a.test.js'), true);
  assert.equal(isTestCommand('node -e "console.log(1)"'), false);
  assert.equal(isTestCommand('node scripts/server.js'), false);
  assert.equal(detectRunnerName('cd /app && node --experimental-strip-types --test tests/a.test.ts'), 'node');

  const tapRed = classifyTestOutcome({
    command: 'node --test --test-reporter=tap tests/skeleton.test.mjs',
    exitCode: 1,
    output: [
      'TAP version 13',
      'not ok 1 - unsubscribes router.on listeners on unmount',
      '# tests 1',
      '# pass 0',
      '# fail 1',
      '# skipped 0',
    ].join('\n'),
  });
  assert.equal(tapRed.outcome, 'RED_VALID');
  assert.deepEqual(tapRed.counts, { passed: 0, failed: 1, skipped: 0, total: 1 });
  assert.deepEqual(tapRed.testIds, ['unsubscribes router.on listeners on unmount']);

  const tapGreen = classifyTestOutcome({
    command: 'node --test --test-reporter=tap tests/skeleton.test.mjs',
    exitCode: 0,
    output: [
      'TAP version 13',
      'ok 1 - unsubscribes router.on listeners on unmount',
      '# tests 1',
      '# pass 1',
      '# fail 0',
      '# skipped 0',
    ].join('\n'),
  });
  assert.equal(tapGreen.outcome, 'PASS');
  assert.deepEqual(tapGreen.counts, { passed: 1, failed: 0, skipped: 0, total: 1 });
  assert.deepEqual(tapGreen.testIds, ['unsubscribes router.on listeners on unmount']);

  // End-to-end plugin hook: node --test spec reporter RED -> GREEN
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'node-test-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.opencode/workflows');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'active.json');
  fs.writeFileSync(file, JSON.stringify({
    workflow: 'tdd',
    phase: 'red',
    current_task: 'task15-skeleton',
    updatedAt: new Date().toISOString(),
  }));

  const plugin = await WorkflowGatePlugin({ worktree: root });
  await plugin['tool.execute.after'](
    { tool: 'shell', args: { command: 'cd /app && node --test tests/Frontend/skeleton.test.mjs' } },
    {
      output: [
        '✖ unsubscribes router.on on unmount (1.42ms)',
        'ℹ tests 1',
        'ℹ suites 0',
        'ℹ pass 0',
        'ℹ fail 1',
        'ℹ cancelled 0',
        'ℹ skipped 0',
        'ℹ todo 0',
        '✖ failing tests:',
        '  AssertionError [ERR_ASSERTION]: expected cleanup call',
      ].join('\n'),
      metadata: { exitCode: 1 },
    },
  );
  const afterRed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(afterRed.red_evidence.runner, 'node');
  assert.equal(afterRed.red_evidence.outcome, 'RED_VALID');
  assert.deepEqual(afterRed.red_evidence.counts, { passed: 0, failed: 1, skipped: 0, total: 1 });
  assert.deepEqual(afterRed.red_evidence.test_ids, ['unsubscribes router.on on unmount']);

  await plugin['tool.execute.after'](
    { tool: 'shell', args: { command: 'cd /app && node --test tests/Frontend/skeleton.test.mjs' } },
    {
      output: [
        '✔ unsubscribes router.on on unmount (0.85ms)',
        'ℹ tests 1',
        'ℹ suites 0',
        'ℹ pass 1',
        'ℹ fail 0',
        'ℹ cancelled 0',
        'ℹ skipped 0',
        'ℹ todo 0',
      ].join('\n'),
      metadata: { exitCode: 0 },
    },
  );
  const afterGreen = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(afterGreen.phase, 'green');
  assert.equal(afterGreen.green_evidence.runner, 'node');
  assert.equal(afterGreen.green_evidence.outcome, 'PASS');
  assert.deepEqual(afterGreen.green_evidence.counts, { passed: 1, failed: 0, skipped: 0, total: 1 });
  assert.deepEqual(afterGreen.green_evidence.test_ids, ['unsubscribes router.on on unmount']);
});
