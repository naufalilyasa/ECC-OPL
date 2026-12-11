'use strict';

/**
 * Gate clarity: the plan-phase denial must name the current phase, the artifacts
 * it can see, and the exact next step, so an executor is not left guessing.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

test('plan denial names phase, visible artifacts, and the next step', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-clarity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const denial = checkGuards(
    { workflow: 'plan', phase: 'review' },
    root,
    'write',
    { filePath: path.join(root, 'src', 'a.js') },
  );
  assert.ok(denial, 'the plan gate must deny a production write');
  assert.match(denial.reason, /phase "review"/);
  assert.match(denial.reason, /no plan artifact recorded/);
  assert.match(denial.reason, /no review recorded/);
  assert.match(denial.reason, /no approval recorded/);
  assert.match(denial.reason, /Freeze an executable plan/);
});

test('plan denial reports recorded artifacts with their values', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-clarity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const denial = checkGuards(
    {
      workflow: 'plan',
      phase: 'awaiting-approval',
      plan: { path: 'docs/plans/a.plan.md' },
      review: { verdict: 'APPROVE' },
      approval: { status: 'PENDING' },
    },
    root,
    'write',
    { filePath: path.join(root, 'src', 'a.js') },
  );
  assert.ok(denial);
  assert.match(denial.reason, /plan "docs\/plans\/a.plan.md"/);
  assert.match(denial.reason, /review verdict "APPROVE"/);
  assert.match(denial.reason, /approval "PENDING"/);
});
