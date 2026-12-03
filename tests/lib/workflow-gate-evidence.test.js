'use strict';
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const { createNativeSession, nativeSupported } = require('../fixtures/native-session');
// Every case imports the TypeScript gate. Node 18/20 cannot load .ts without a
// loader, so skip the file there instead of failing the supported lane. Node
// 22.6++ exposes process.features.typescript ("strip").
const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;
const nativeTest = nativeSupported && typescriptSupported ? nodeTest : nodeTest.skip;
test('actual checkGuards rejects changed resumed review and confirmation', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'plan.md'), 'plan');
  for (const file of ['review.md', 'approval.md']) fs.writeFileSync(path.join(root, file), 'evidence');
  const sha = hash('plan');
  const state = { workflow: 'tdd', phase: 'green', gates: { redVerified: true }, plan_ref: { path: 'plan.md', sha256: sha, review: { verdict: 'APPROVE', blockers_open: 0, reviewed_plan_sha256: sha, evidence_ref: 'review.md', evidence_sha256: hash('evidence') }, approval: { status: 'APPROVED', record_type: 'IMPLEMENTATION_PLAN', approved_plan_sha256: sha, evidence_ref: 'approval.md', evidence_sha256: hash('evidence') } } };
  // The existing RED evidence gate remains active; this fixture supplies no RED run.
  assert.match(checkGuards(state, root, 'write', { filePath: path.join(root, 'src/index.js') }).reason, /RED gate/i);
  for (const file of ['review.md', 'approval.md']) {
    fs.writeFileSync(path.join(root, file), 'changed');
    assert.match(checkGuards(state, root, 'write', { filePath: path.join(root, 'src/index.js') }).reason, /evidence failed integrity/i);
    fs.writeFileSync(path.join(root, file), 'evidence');
  }
  state.evidence_integrity = 'sha256-v1';
  delete state.plan_ref.review.evidence_sha256;
  delete state.plan_ref.approval.evidence_sha256;
  assert.match(checkGuards(state, root, 'write', { filePath: path.join(root, 'src/index.js') }).reason, /evidence failed integrity/i);
});
test('gate writer rejects stale authorization and preserves shared lock cleanup', async t => {
  const { writeState } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-write-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.opencode/workflows'); fs.mkdirSync(dir, { recursive: true });
  const state = { workflow: 'tdd', phase: 'red', conversationId: 'a' };
  fs.writeFileSync(path.join(dir, 'active.json'), JSON.stringify(state));
  writeState(root, { ...state, phase: 'green' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'active.json'))).phase, 'green');
  assert.throws(() => writeState(root, { ...state, conversationId: 'b' }), /Concurrent workflow authorization/);
  assert.equal(fs.existsSync(path.join(dir, 'active.json.lock')), false);
});

test('coordinator helper invocations are permitted while direct state shell mutation is refused', async () => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const state = { workflow: 'plan', phase: 'awaiting-approval' };
  for (const command of ['node scripts/lib/workflow-state.js < coordinator.json', 'node scripts/lib/approval-handoff.js < confirmation-input.json', 'node scripts/preflight-plan.js --transition --plan docs/plans/example.plan.md']) {
    assert.equal(checkGuards(state, process.cwd(), 'shell', { command }), null);
  }
  assert.match(checkGuards(state, process.cwd(), 'shell', { command: 'echo payload > .opencode/workflows/active.json' }).reason, /mutate.*workflow state/i);
});

nativeTest('approved plan requires verified native owner confirmation before non-markdown writes', async t => {
  const { checkGuards } = await import('../../.opencode/plugins/workflow-gate.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-native-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const planText = '# Plan\nRevision: r1\nScope: demo\nReadiness: READY_FOR_EXECUTION\n';
  fs.writeFileSync(path.join(root, 'plan.md'), planText);
  const sha = hash(planText);
  const base = {
    workflow: 'plan', phase: 'approved', target: 'opencode', conversationId: 's1',
    plan: { path: 'plan.md', sha256: sha },
    approval: { status: 'APPROVED', record_type: 'IMPLEMENTATION_PLAN', approved_plan_sha256: sha },
  };
  assert.match(
    checkGuards(base, root, 'write', { filePath: path.join(root, 'src/index.js') }).reason,
    /Owner confirmation is not a verified native user message/i,
  );
  assert.match(
    checkGuards({ ...base, target: undefined }, root, 'write', { filePath: path.join(root, 'src/index.js') }).reason,
    /runtime target/i,
  );

  const native = createNativeSession({ root, sessionId: 's1' });
  t.after(() => native.close());
  const message = native.addUser(`CONFIRM IMPLEMENTATION ${sha}`);
  const approved = {
    ...base,
    approval: {
      ...base.approval,
      confirmation_source: 'opencode-session-user-message',
      confirmation_session_id: 's1',
      confirmation_message_id: message.id,
      confirmation_at: new Date(message.createdAt).toISOString(),
      approved_at: new Date(message.createdAt).toISOString(),
    },
  };
  assert.match(
    checkGuards(approved, root, 'write', { filePath: path.join(root, 'src/index.js') }, 'other-session').reason,
    /belongs to session/i,
  );
  assert.match(
    checkGuards(approved, root, 'write', { filePath: path.join(root, 'src/index.js') }).reason,
    /authorizes starting \/tdd/i,
  );
});
