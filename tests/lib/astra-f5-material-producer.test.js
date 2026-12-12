'use strict';

/**
 * ECC-ASTRA-FIX-001 / F5: the Material declaration needs a producer and the
 * shadow log must carry labeled negatives, not only would-deny candidates.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const preflight = require('../../scripts/preflight-plan');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f5-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function statePath(root) {
  return path.join(root, '.opencode', 'workflows', 'active.json');
}

test('F5.1 the standalone transition can declare the task Material', t => {
  const root = makeRoot(t);
  const result = preflight.transitionToStandaloneTdd({ root, materialDeclared: true });
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(result.state.material_declared, true);
  const written = JSON.parse(fs.readFileSync(statePath(root), 'utf8'));
  assert.equal(written.material_declared, true);
});

test('F5.2 the shadow log labels negatives, not only would-deny candidates', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const declared = { workflow: 'implementation', phase: 'p', material_declared: true };

  checkGuards(declared, root, 'write', { filePath: path.join(root, 'src', 'a.js') }, 'ses_f5');
  checkGuards({ ...declared, workItemId: 'WI-1' }, root, 'write', { filePath: path.join(root, 'src', 'b.js') }, 'ses_f5');

  const file = path.join(root, '.opencode', 'workflows', 'material-shadow.jsonl');
  const records = fs.readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(records[0].would_deny, true);
  assert.equal(records[0].label, 'would-deny-candidate');
  assert.equal(records[1].would_deny, false);
  assert.equal(records[1].label, 'negative');
});
