'use strict';
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const preflight = require(process.env.PREFLIGHT_MODULE || '../../scripts/preflight-plan');
const workflow = require('../../scripts/lib/workflow-state');
const { createNativeSession, nativeSupported } = require('../fixtures/native-session');
const { spawnSync } = require('node:child_process');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');

// The approved fixture needs a native store; Node < 22.5 has no node:sqlite.
// One case also imports the TypeScript gate, so the file additionally needs
// type-stripping support.
const typescriptSupported = Boolean(process.features?.typescript);
const test = nativeSupported ? nodeTest : nodeTest.skip;
const tsTest = nativeSupported && typescriptSupported ? nodeTest : nodeTest.skip;

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plan = 'plan.md', text = '# Plan\nRevision: r1\nScope: demo\n';
  const sha = hash(text), review = `APPROVE ${sha}\n`, approval = `APPROVED ${sha}\n`;
  fs.writeFileSync(path.join(root, plan), text);
  fs.writeFileSync(path.join(root, 'review.md'), review);
  fs.writeFileSync(path.join(root, 'approval.md'), approval);
  fs.mkdirSync(path.join(root, '.opencode/workflows'), { recursive: true });
  // An approved OpenCode plan requires a verified native owner message. The
  // fixture records one so the success cases exercise the real path; the
  // rejection cases fail earlier (or on a deliberately tampered field and
  // still fail closed).
  const native = createNativeSession({ root, sessionId: 's1' });
  t.after(() => native.close());
  const message = native.addUser(`CONFIRM IMPLEMENTATION ${sha}`);
  const state = {
    workflow: 'plan',
    phase: 'approved',
    target: 'opencode',
    conversationId: 's1',
    timestamp: new Date().toISOString(),
    evidence_integrity: 'sha256-v1',
    plan: { path: plan, revision: 'r1', scope: 'demo', sha256: sha, readiness: 'READY_FOR_EXECUTION', upstream: null },
    review: { verdict: 'APPROVE', blockers_open: 0, reviewed_plan_sha256: sha, evidence_ref: 'review.md', evidence_sha256: hash(review) },
    approval: {
      status: 'APPROVED',
      record_type: 'IMPLEMENTATION_PLAN',
      approved_plan_sha256: sha,
      evidence_ref: 'approval.md',
      evidence_sha256: hash(approval),
      confirmation_source: 'opencode-session-user-message',
      confirmation_session_id: 's1',
      confirmation_message_id: message.id,
      confirmation_at: new Date(message.createdAt).toISOString(),
      approved_at: new Date(message.createdAt).toISOString(),
    },
  };
  fs.writeFileSync(path.join(root, '.opencode/workflows/active.json'), JSON.stringify(state));
  return { root, planPath: plan, state, native };
}

test('preserves bound evidence hashes in transition', t => {
  const f = fixture(t), result = preflight.transitionToTdd(f);
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(result.state.plan_ref.review.evidence_sha256, f.state.review.evidence_sha256);
  assert.equal(result.state.plan_ref.approval.evidence_sha256, f.state.approval.evidence_sha256);
});
for (const name of ['review.md', 'approval.md']) {
  test(`rejects modified ${name} retaining plan digest`, t => {
    const f = fixture(t); fs.appendFileSync(path.join(f.root, name), 'additional text\n');
    const result = preflight.transitionToTdd(f);
    assert.equal(result.success, false, 'modified evidence accepted');
    assert.match(result.errors.join('\n'), /evidence.*digest/i);
  });
  test(`rejects deleted ${name}`, t => {
    const f = fixture(t); fs.unlinkSync(path.join(f.root, name));
    const result = preflight.transitionToTdd(f);
    assert.equal(result.success, false);
    assert.match(result.errors.join('\n'), /does not exist/i);
  });
  test(`rejects replaced ${name} and leaves state unchanged`, t => {
    const f = fixture(t);
    const p = path.join(f.root, '.opencode/workflows/active.json');
    const before = fs.readFileSync(p, 'utf8');
    fs.unlinkSync(path.join(f.root, name));
    fs.writeFileSync(path.join(f.root, name), `APPROVE replacement ${f.state.plan.sha256}\n`);
    const result = preflight.transitionToTdd(f);
    assert.equal(result.success, false);
    assert.match(result.errors.join('\n'), /evidence.*digest/i);
    assert.equal(fs.readFileSync(p, 'utf8'), before);
  });
}
test('rejects missing hash on a hash-bound handoff', t => {
  const f = fixture(t); delete f.state.review.evidence_sha256;
  fs.writeFileSync(path.join(f.root, '.opencode/workflows/active.json'), JSON.stringify(f.state));
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /evidence.*digest/i);
});
test('rejects downgrade of a bound work item to hashless legacy', t => {
  const f = fixture(t);
  delete f.state.evidence_integrity;
  delete f.state.review.evidence_sha256;
  delete f.state.approval.evidence_sha256;
  f.state.workItem = 'WI-20260101-001-example';
  fs.writeFileSync(path.join(f.root, '.opencode/workflows/active.json'), JSON.stringify(f.state));
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /evidence.*digest/i);
});
test('bound plan path cannot be downgraded by deleting binding and hashes', t => {
  const f = fixture(t);
  const item = 'WI-20260101-001-example';
  const plan = `.ecc-opl/work-items/${item}/plan/test.md`;
  fs.mkdirSync(path.join(f.root, path.dirname(plan)), { recursive: true });
  fs.renameSync(path.join(f.root, f.planPath), path.join(f.root, plan));
  f.planPath = plan; f.state.plan.path = plan;
  delete f.state.evidence_integrity; delete f.state.review.evidence_sha256; delete f.state.approval.evidence_sha256;
  fs.appendFileSync(path.join(f.root, 'review.md'), 'modified\n');
  const p = path.join(f.root, '.opencode/workflows/active.json');
  fs.writeFileSync(p, JSON.stringify(f.state)); const before = fs.readFileSync(p, 'utf8');
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /binding|evidence.*digest/i);
  assert.equal(fs.readFileSync(p, 'utf8'), before);
});
test('transition preserves workflow ownership metadata', t => {
  const f = fixture(t);
  const item = 'WI-20260101-001-example';
  const message = f.native.addUser(`CONFIRM IMPLEMENTATION ${f.state.plan.sha256} FOR ${item}`);
  Object.assign(f.state.approval, {
    confirmation_source: 'opencode-session-user-message',
    confirmation_session_id: 's1',
    confirmation_message_id: message.id,
    confirmation_at: new Date(message.createdAt).toISOString(),
    approved_at: new Date(message.createdAt).toISOString(),
  });
  Object.assign(f.state, { workItemId: item, conversationId: 's1', target: 'opencode', worktreeId: 'test-tree' });
  fs.writeFileSync(path.join(f.root, '.opencode/workflows/active.json'), JSON.stringify(f.state));
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, true, JSON.stringify(result.errors));
  for (const key of ['workItemId', 'conversationId', 'target', 'worktreeId']) assert.equal(result.state[key], f.state[key]);
});
test('approved OpenCode state without a runtime target is rejected', t => {
  const f = fixture(t);
  delete f.state.target;
  fs.writeFileSync(path.join(f.root, '.opencode/workflows/active.json'), JSON.stringify(f.state));
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /must declare "target": "opencode"/i);
});
test('approved OpenCode state with a foreign target is rejected', t => {
  const f = fixture(t);
  f.state.target = 'claude';
  fs.writeFileSync(path.join(f.root, '.opencode/workflows/active.json'), JSON.stringify(f.state));
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /must declare "target": "opencode"/i);
});
test('case-variant OpenCode state path cannot skip the target rule', t => {
  const f = fixture(t);
  f.state.target = 'claude';
  const variant = path.join(f.root, '.opencode/workflows/ACTIVE.JSON');
  fs.renameSync(path.join(f.root, '.opencode/workflows/active.json'), variant);
  fs.writeFileSync(variant, JSON.stringify(f.state));
  const result = preflight.transitionToTdd({ root: f.root, planPath: f.planPath, statePath: variant });
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /must declare "target": "opencode"/i);
});
test('case-variant parent directory cannot skip the target rule', t => {
  const f = fixture(t);
  f.state.target = 'claude';
  const variant = path.join(f.root, '.OPENCODE/workflows/active.json');
  fs.mkdirSync(path.dirname(variant), { recursive: true });
  fs.writeFileSync(variant, JSON.stringify(f.state));
  const canonical = path.join(f.root, '.opencode/workflows/active.json');
  let sameFile = false;
  try { sameFile = fs.realpathSync.native(variant) === fs.realpathSync.native(canonical); } catch {}
  if (!sameFile) {
    t.skip('case-sensitive filesystem');
    return;
  }
  const result = preflight.transitionToTdd({ root: f.root, planPath: f.planPath, statePath: variant });
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /must declare "target": "opencode"/i);
});
test('approved OpenCode state fails closed when the native store is unavailable', t => {
  const f = fixture(t);
  const previous = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'preflight-no-native-'));
  try {
    process.env.HOME = empty;
    process.env.USERPROFILE = empty;
    const result = preflight.transitionToTdd(f);
    assert.equal(result.success, false);
    assert.match(result.errors.join('\n'), /source unavailable/i);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(empty, { recursive: true, force: true });
  }
});
test('preflight rejects a replayed confirmation older than the review', t => {
  const f = fixture(t);
  const old = f.native.addUser(`CONFIRM IMPLEMENTATION ${f.state.plan.sha256}`, { createdAt: Date.now() - 3600000 });
  Object.assign(f.state.approval, {
    confirmation_message_id: old.id,
    confirmation_at: new Date(old.createdAt).toISOString(),
    approved_at: new Date(old.createdAt).toISOString(),
  });
  fs.writeFileSync(path.join(f.root, '.opencode/workflows/active.json'), JSON.stringify(f.state));
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /predates the plan or review/i);
});
test('standalone starts fresh but cannot abandon active plan without confirmation', t => {
  const f = fixture(t);
  assert.equal(preflight.transitionToStandaloneTdd({ root: f.root }).success, false);
  fs.unlinkSync(path.join(f.root, '.opencode/workflows/active.json'));
  const result = preflight.transitionToStandaloneTdd({ root: f.root });
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(result.state.plan_ref, null);
});
test('transition obeys workflow lock and releases it after rejection', t => {
  const f = fixture(t);
  const statePath = path.join(f.root, '.opencode/workflows/active.json');
  const lock = workflow.resolveWorkflowLockPath(statePath);
  workflow.acquireWorkflowLock(lock);
  try {
    assert.throws(() => preflight.transitionToTdd(f), /lock/i);
  } finally { workflow.releaseWorkflowLock(lock); }
  fs.unlinkSync(path.join(f.root, 'review.md'));
  assert.equal(preflight.transitionToTdd(f).success, false);
  assert.equal(fs.existsSync(lock), false);
});

test('cross-process transition cannot overwrite locked state', t => {
  if (process.env.PREFLIGHT_MODULE) return;
  const f = fixture(t);
  const statePath = path.join(f.root, '.opencode/workflows/active.json');
  const before = fs.readFileSync(statePath, 'utf8');
  const lock = workflow.resolveWorkflowLockPath(statePath);
  workflow.acquireWorkflowLock(lock);
  try {
    const child = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/preflight-plan.js'), '--root', f.root, '--plan', f.planPath, '--transition'], { encoding: 'utf8', timeout: 10000 });
    assert.notEqual(child.status, 0);
    assert.match(child.stderr, /lock/i);
    assert.equal(fs.readFileSync(statePath, 'utf8'), before);
  } finally { workflow.releaseWorkflowLock(lock); }
  assert.equal(preflight.transitionToTdd(f).success, true);
});
test('old lock owned by live process is not stolen', t => {
  const f = fixture(t);
  const p = path.join(f.root, '.opencode/workflows/active.json.lock');
  fs.writeFileSync(p, JSON.stringify({ pid: process.pid, createdAt: Date.now() - 60000 }));
  assert.throws(() => workflow.acquireWorkflowLock(p, { lockTimeoutMs: 10 }), /contention/i);
  assert.equal(JSON.parse(fs.readFileSync(p)).pid, process.pid);
  fs.unlinkSync(p);
});
test('standalone refuses a symlinked state path without mutation', t => {
  const f = fixture(t);
  const p = path.join(f.root, '.opencode/workflows/active.json');
  fs.renameSync(p, `${p}.real`);
  fs.symlinkSync('active.json.real', p);
  const before = fs.readFileSync(p, 'utf8');
  const result = preflight.transitionToStandaloneTdd({ root: f.root, confirmCancelPlanSha256: 'CANCEL' });
  assert.equal(result.success, false);
  assert.match(result.errors.join('\n'), /symlink/i);
  assert.equal(fs.readFileSync(p, 'utf8'), before);
});
tsTest('transition writes an updatedAt the gate accepts as fresh', async t => {
  const f = fixture(t);
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(typeof result.state.updatedAt, 'string');
  const { inspectState } = await import('../../.opencode/plugins/workflow-gate.ts');
  const inspected = inspectState(f.root);
  assert.equal(inspected.fresh, true);
  assert.equal(inspected.state.workflow, 'tdd');
});
test('transition refuses symlinked state without mutation', t => {
  const f = fixture(t); const p = path.join(f.root, '.opencode/workflows/active.json');
  fs.renameSync(p, `${p}.real`); fs.symlinkSync('active.json.real', p);
  const before = fs.readFileSync(p, 'utf8');
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, false); assert.match(result.errors.join('\n'), /symlink/i);
  assert.equal(fs.readFileSync(p, 'utf8'), before);
});
test('unbound historical hashless records keep legacy preflight behavior', t => {
  const f = fixture(t);
  delete f.state.evidence_integrity;
  delete f.state.review.evidence_sha256; delete f.state.approval.evidence_sha256;
  fs.writeFileSync(path.join(f.root, '.opencode/workflows/active.json'), JSON.stringify(f.state));
  const result = preflight.transitionToTdd(f);
  assert.equal(result.success, true, JSON.stringify(result.errors));
});
