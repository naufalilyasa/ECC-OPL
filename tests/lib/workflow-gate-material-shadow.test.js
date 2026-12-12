'use strict';

/**
 * HT-08 (class C, shadow only): a declared-Material task without any lifecycle
 * attachment is recorded as a would-deny, but execution is unchanged. The
 * declaration is explicit state, never inferred. Promotion to a real deny is a
 * separate owner decision backed by the catalog's control evidence.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-shadow-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function logPath(root) {
  return path.join(root, '.opencode', 'workflows', 'material-shadow.jsonl');
}

function records(root) {
  const file = logPath(root);
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
}

test('a declared-Material write without lifecycle is recorded, never denied', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const state = { workflow: 'implementation', phase: 'phase-1', material_declared: true };

  const denial = checkGuards(state, root, 'write', { filePath: path.join(root, 'src', 'pay.js') }, 'ses_shadow_a');
  assert.equal(denial, null, 'shadow mode must not deny');

  const log = records(root);
  assert.equal(log.length, 1);
  assert.equal(log[0].would_deny, true);
  assert.match(log[0].reason, /Material without lifecycle/);
  assert.equal(log[0].session_id, 'ses_shadow_a');
  assert.match(log[0].target, /src\/pay\.js/);
});

test('an attached lifecycle produces no would-deny', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  for (const state of [
    { workflow: 'implementation', phase: 'p', material_declared: true, workItemId: 'WI-1' },
    { workflow: 'implementation', phase: 'p', material_declared: true, plan_ref: { path: 'p.md', sha256: 'x' } },
  ]) {
    checkGuards(state, root, 'write', { filePath: path.join(root, 'src', 'a.js') }, 'ses_shadow_b');
  }
  // HP-03: attached writes stay in the log as observations, never as would-denies.
  assert.deepEqual(records(root).map(r => r.would_deny), [false, false]);
});

test('undeclared, read-only and lifecycle-admin paths produce no record', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);

  checkGuards({ workflow: 'implementation', phase: 'p' }, root, 'write', { filePath: path.join(root, 'src', 'a.js') }, 'ses_shadow_c');
  checkGuards({ workflow: 'implementation', phase: 'p', material_declared: true }, root, 'read', { filePath: path.join(root, 'src', 'a.js') }, 'ses_shadow_c');
  checkGuards(
    { workflow: 'implementation', phase: 'p', material_declared: true },
    root,
    'write',
    { filePath: path.join(root, '.opencode', 'workflows', 'active.json'), content: '{}' },
    'ses_shadow_c',
  );

  assert.deepEqual(records(root), []);
});

test('the shadow is independent of other denials', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const state = { workflow: 'tdd', phase: 'red', current_task: 'T-shadow', material_declared: true };

  const denial = checkGuards(state, root, 'write', { filePath: path.join(root, 'src', 'a.js') }, 'ses_shadow_d');
  assert.match(denial.reason, /RED gate/);
  assert.equal(records(root).length, 1, 'the would-deny is recorded even when another gate denies');
});

test('a shadow log failure never changes execution', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  fs.mkdirSync(logPath(root), { recursive: true });

  const denial = checkGuards(
    { workflow: 'implementation', phase: 'p', material_declared: true },
    root,
    'write',
    { filePath: path.join(root, 'src', 'a.js') },
    'ses_shadow_e',
  );
  assert.equal(denial, null);
});
