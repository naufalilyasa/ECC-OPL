'use strict';

/**
 * ECC-ASTRA-FIX-001 / P6: an ignored workflow state must tell the agent how to
 * recover, not only that it was ignored. Advisory text only.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;
const NOW = new Date().toISOString();

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-p6-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeState(root, state) {
  const dir = path.join(root, '.opencode', 'workflows');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'active.json'), JSON.stringify(state));
}

test('P6.1 a stale state carries a recovery hint', async t => {
  const { stateForInjection } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  writeState(root, { workflow: 'tdd', phase: 'red', updatedAt: '2020-01-01T00:00:00.000Z' });

  const { text, diagnostic } = stateForInjection(root);
  assert.equal(text, null);
  assert.match(diagnostic, /stale/);
  assert.match(diagnostic, /re-record|resume|refresh/i);
});

test('P6.2 a foreign session carries an ownership hint', async t => {
  const { stateForInjection } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  writeState(root, { workflow: 'tdd', phase: 'red', conversationId: 'ses_owner_p6', updatedAt: NOW });

  const { text, diagnostic } = stateForInjection(root, { sessionId: 'ses_other_p6' });
  assert.equal(text, null);
  assert.match(diagnostic, /foreign-session/);
  assert.match(diagnostic, /session/i);
});

test('P6.3 a malformed state carries a repair hint', async t => {
  const { stateForInjection } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = makeRoot(t);
  const dir = path.join(root, '.opencode', 'workflows');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'active.json'), '{ not json');

  const { text, diagnostic } = stateForInjection(root);
  assert.equal(text, null);
  assert.match(diagnostic, /malformed/);
  assert.match(diagnostic, /repair|re-arm|re-record/i);
});
