'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AF-05.
 *
 * The Material producer must be used by the normal workflow, with attached and
 * unattached controls, or the observer must be explicitly parked. Deny stays on
 * HOLD: the observer records, it never denies.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const preflight = require('../../scripts/preflight-plan');

const typescriptSupported = Boolean(process.features?.typescript);
const tsTest = typescriptSupported ? nodeTest : nodeTest.skip;

nodeTest('AF-05.1 the normal /tdd workflow uses the Material producer', () => {
  const text = fs.readFileSync(path.join(__dirname, '..', '..', '.opencode', 'commands', 'tdd.md'), 'utf8');
  assert.match(text, /--material/);
  assert.match(text, /Material/);
});

tsTest('AF-05.2 attached and unattached controls through the real state', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-af05-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const armed = preflight.transitionToStandaloneTdd({ root, taskId: 'T-af05', materialDeclared: true });
  assert.equal(armed.success, true, JSON.stringify(armed.errors));
  assert.equal(armed.state.material_declared, true);
  assert.equal(armed.state.current_task, 'T-af05');

  const target = path.join(root, 'src', 'pay.js');
  // The observer is probed outside the RED-gated phases; the producer itself
  // was proven above on the real armed state.
  const probe = { ...armed.state, phase: 'implementation' };
  // Unattached control: declared Material with no lifecycle.
  assert.equal(checkGuards(probe, root, 'write', { filePath: target }, 'ses_af05'), null);
  // Attached control: the same declaration with a work item.
  assert.equal(checkGuards({ ...probe, workItemId: 'WI-1' }, root, 'write', { filePath: target }, 'ses_af05'), null);

  const log = fs
    .readFileSync(path.join(root, '.opencode', 'workflows', 'material-shadow.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map(JSON.parse);
  assert.deepEqual(log.map(record => record.would_deny), [true, false]);
  assert.deepEqual(log.map(record => record.label), ['would-deny-candidate', 'negative']);
  assert.ok(log.every(record => record.enforced === false && record.decision === 'allow'), 'Deny HOLD');
});
