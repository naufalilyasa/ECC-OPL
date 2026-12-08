'use strict';

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { recordApproval } = require('../../scripts/lib/approval-handoff');
const { createNativeSession, nativeSupported } = require('../fixtures/native-session');

// The recorder is native-first on every platform; without node:sqlite (Node <
// 22.5) there is no store to exercise, so skip rather than fail the lane.
const test = nativeSupported ? nodeTest : nodeTest.skip;
const { afterEach } = nodeTest;

const openStores = [];
afterEach(() => {
  while (openStores.length) openStores.pop().close();
});

function digest(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

// The fixture is a successful preflight: a fresh owned state, a plan that lives
// in the item's own (real, non-symlinked) plan directory, and two distinct
// structured evidence files bound to the exact plan digest with matching claim
// hashes.
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-approval-'));
  const item = 'WI-20260101-001-example';
  const dir = path.join(root, '.ecc-opl/work-items', item);
  fs.mkdirSync(path.join(dir, 'plan'), { recursive: true });
  fs.mkdirSync(path.join(root, '.opencode/workflows'), { recursive: true });
  const plan = `.ecc-opl/work-items/${item}/plan/test.plan.md`;
  const planText = '# Example\nRevision: r1\nScope: example\nReadiness: READY_FOR_EXECUTION\n';
  fs.writeFileSync(path.join(root, plan), planText);
  const sha = digest(planText);
  // Evidence is strict structured `key: value` assertions, not free prose.
  const reviewText = `verdict: APPROVE\nreviewed_plan_sha256: ${sha}\n`;
  const confirmationText = `record_type: IMPLEMENTATION_PLAN\nstatus: APPROVED\napproved_plan_sha256: ${sha}\n`;
  fs.writeFileSync(path.join(root, 'review.md'), reviewText);
  fs.writeFileSync(path.join(root, 'confirmation.md'), confirmationText);
  fs.writeFileSync(path.join(dir, 'review.md'), reviewText);
  fs.writeFileSync(path.join(dir, 'confirmation.md'), confirmationText);
  const reviewSha = digest(reviewText);
  const confirmationSha = digest(confirmationText);
  fs.writeFileSync(path.join(root, '.opencode/workflows/active.json'), JSON.stringify({ workflow: 'plan', phase: 'review', workItemId: item, target: 'opencode', conversationId: 's1', updatedAt: new Date().toISOString(), prerequisites: [], plan: { path: plan, revision: 'r1', scope: 'example', sha256: sha, readiness: 'READY_FOR_EXECUTION', upstream: null } }));
  const native = createNativeSession({ root, sessionId: 's1' });
  openStores.push(native);
  const nativeMessage = native.addUser(`CONFIRM IMPLEMENTATION ${sha} FOR ${item}`);
  return { root, item, plan, sha, revision: 'r1', scope: 'example', review: { verdict: 'APPROVE', reviewed_plan_sha256: sha, blockers_open: 0, evidence_ref: `.ecc-opl/work-items/${item}/review.md`, evidence_sha256: reviewSha }, confirmation: { kind: 'IMPLEMENTATION_PLAN', approved_plan_sha256: sha, evidence_ref: `.ecc-opl/work-items/${item}/confirmation.md`, evidence_sha256: confirmationSha }, conversationId: 's1', native, nativeMessage };
}

test('rejects incomplete plan metadata rather than inventing readiness', () => {
  const f = fixture();
  const p = path.join(f.root, '.opencode/workflows/active.json');
  const state = JSON.parse(fs.readFileSync(p)); delete state.plan;
  fs.writeFileSync(p, JSON.stringify(state));
  const before = fs.readFileSync(p, 'utf8');
  assert.throws(() => recordApproval(f), /plan metadata/i);
  assert.equal(fs.readFileSync(p, 'utf8'), before);
});

test('accepts a bound state that carries any declared ownership key form', () => {
  const f = fixture();
  updateState(f, s => { delete s.workItemId; s.workItem = f.item; });
  const result = recordApproval(f);
  assert.ok(result.approval);
  const state = JSON.parse(fs.readFileSync(path.join(f.root, '.opencode/workflows/active.json'), 'utf8'));
  assert.equal(state.workItem, f.item);
});

test('rejects a bound state whose ownership keys disagree', () => {
  const f = fixture();
  updateState(f, s => { s.workItem = 'WI-20260101-999-other'; });
  assert.throws(() => recordApproval(f), /State ownership mismatch/);
});

test('rejects unbound review evidence for a bound work item', () => {
  const f = fixture();
  f.review.evidence_ref = 'review.md';
  assert.throws(() => recordApproval(f), /evidence outside work item/i);
});

for (const [label, mutate, reason] of [
  ['invalid upstream shape', f => updateState(f, s => { s.plan.upstream = 'approved'; }), /upstream must be an object/i],
  ['missing prerequisites', f => updateState(f, s => { delete s.prerequisites; }), /prerequisites must be explicitly/i],
  ['missing plan header', f => { fs.writeFileSync(path.join(f.root, f.plan), '# Example\n'); rebind(f, '# Example\n'); }, /header requires/i],
  ['blocked plan header', f => { const p = path.join(f.root, f.plan); const text = '# Example\nStatus: BLOCKED\nRevision: r1\nScope: example\nReadiness: READY_FOR_EXECUTION\n'; fs.writeFileSync(p, text); rebind(f, text); }, /header status/i],
  ['open prerequisite', f => updateState(f, s => { s.prerequisites = [{ id: 'p1', status: 'OPEN', stage_blocked: 'execution' }]; }), /open execution prerequisite/i],
  ['missing upstream', f => updateState(f, s => { s.plan.upstream = { prd: 'missing.md' }; }), /upstream PRD does not exist/i],
]) {
  test(`rejects ${label} before recording`, () => {
    const f = fixture(); mutate(f);
    const p = path.join(f.root, '.opencode/workflows/active.json');
    const before = fs.readFileSync(p, 'utf8');
    assert.throws(() => recordApproval(f), reason);
    assert.equal(fs.readFileSync(p, 'utf8'), before);
  });
}

function updateState(f, mutate) {
  const p = path.join(f.root, '.opencode/workflows/active.json');
  const state = JSON.parse(fs.readFileSync(p)); mutate(state);
  fs.writeFileSync(p, JSON.stringify(state));
}
function rebind(f, text) {
  f.sha = digest(text);
  updateState(f, s => { s.plan.sha256 = f.sha; });
  const review = `verdict: APPROVE\nreviewed_plan_sha256: ${f.sha}\n`;
  const confirmation = `record_type: IMPLEMENTATION_PLAN\nstatus: APPROVED\napproved_plan_sha256: ${f.sha}\n`;
  fs.writeFileSync(path.join(f.root, f.review.evidence_ref), review);
  fs.writeFileSync(path.join(f.root, f.confirmation.evidence_ref), confirmation);
  f.review.reviewed_plan_sha256 = f.sha; f.review.evidence_sha256 = digest(review);
  f.confirmation.approved_plan_sha256 = f.sha; f.confirmation.evidence_sha256 = digest(confirmation);
  if (f.native) f.native.addUser(`CONFIRM IMPLEMENTATION ${f.sha} FOR ${f.item}`);
}

test('records a digest-bound handoff under the existing workflow lock', () => {
  const f = fixture();
  const state = recordApproval(f);
  assert.equal(state.review.reviewed_plan_sha256, f.sha);
  assert.equal(state.approval.approved_plan_sha256, f.sha);
  assert.equal(state.approval.record_type, 'IMPLEMENTATION_PLAN');
  assert.equal(state.phase, 'approved');
  assert.equal(state.plan.path, f.plan);
  assert.equal(state.plan.revision, f.revision);
  assert.equal(state.plan.scope, f.scope);
  assert.equal(state.plan.sha256, f.sha);
  assert.equal(state.plan_ref.path, f.plan);
  // Cooperative claim hashes are checked when recorded.
  assert.equal(state.approval.review_evidence_sha256, f.review.evidence_sha256);
  assert.equal(state.approval.evidence_sha256, f.confirmation.evidence_sha256);
  // Both timestamps are refreshed to a finite, fresh value.
  assert.equal(state.updatedAt, state.timestamp);
  assert.ok(Number.isFinite(new Date(state.updatedAt).getTime()));
});

test('recorded handoff transitions through canonical preflight', t => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  recordApproval(f);
  const result = require('../../scripts/preflight-plan').transitionToTdd({ root: f.root, planPath: f.plan });
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(result.state.plan_ref.path, f.plan);
  assert.equal(result.state.plan_ref.review.evidence_sha256, f.review.evidence_sha256);
  assert.equal(result.state.plan_ref.approval.evidence_sha256, f.confirmation.evidence_sha256);
});

test('unbound executable plan requires review and confirmation without UWW writes', t => {
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const oldPlan = f.plan;
  f.plan = 'docs/plans/unbound.plan.md';
  fs.mkdirSync(path.dirname(path.join(f.root, f.plan)), { recursive: true });
  fs.renameSync(path.join(f.root, oldPlan), path.join(f.root, f.plan));
  fs.copyFileSync(path.join(f.root, f.review.evidence_ref), path.join(f.root, 'review.md'));
  fs.copyFileSync(path.join(f.root, f.confirmation.evidence_ref), path.join(f.root, 'confirmation.md'));
  f.review.evidence_ref = 'review.md'; f.confirmation.evidence_ref = 'confirmation.md';
  delete f.item;
  updateState(f, s => { delete s.workItemId; s.plan.path = f.plan; });
  fs.rmSync(path.join(f.root, '.ecc-opl'), { recursive: true, force: true });
  f.native.addUser(`CONFIRM IMPLEMENTATION ${f.sha}`);
  recordApproval(f);
  const result = require('../../scripts/preflight-plan').transitionToTdd({ root: f.root, planPath: f.plan });
  assert.equal(result.success, true, JSON.stringify(result.errors));
  assert.equal(result.state.evidence_integrity, 'sha256-v1');
  assert.equal(fs.existsSync(path.join(f.root, '.ecc-opl')), false);
});

test('recorder and transition processes serialize the approval handoff', t => {
  const { spawnSync } = require('node:child_process');
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const lock = require('../../scripts/lib/workflow-state').resolveWorkflowLockPath(path.join(f.root, '.opencode/workflows/active.json'));
  require('../../scripts/lib/workflow-state').acquireWorkflowLock(lock);
  const before = fs.readFileSync(path.join(f.root, '.opencode/workflows/active.json'), 'utf8');
  try {
    const child = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/lib/approval-handoff.js')], { input: JSON.stringify(f), encoding: 'utf8', timeout: 10000 });
    assert.notEqual(child.status, 0); assert.match(child.stderr, /lock/i);
    assert.equal(fs.readFileSync(path.join(f.root, '.opencode/workflows/active.json'), 'utf8'), before);
  } finally { require('../../scripts/lib/workflow-state').releaseWorkflowLock(lock); }
  const child = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/lib/approval-handoff.js')], { input: JSON.stringify(f), encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  const transition = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/preflight-plan.js'), '--root', f.root, '--plan', f.plan, '--transition'], { encoding: 'utf8' });
  assert.equal(transition.status, 0, transition.stderr);
  const repeat = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/lib/approval-handoff.js')], { input: JSON.stringify(f), encoding: 'utf8' });
  assert.notEqual(repeat.status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.root, '.opencode/workflows/active.json'))).workflow, 'tdd');
});

test('coordinator CLI initializes owned state, records JSON stdin and transitions', t => {
  const { spawnSync } = require('node:child_process');
  const f = fixture();
  t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const statePath = path.join(f.root, '.opencode/workflows/active.json');
  const state = JSON.parse(fs.readFileSync(statePath)); fs.unlinkSync(statePath);
  const initialized = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/lib/workflow-state.js')], { input: JSON.stringify({ projectRoot: f.root, target: 'opencode', state }), encoding: 'utf8' });
  assert.equal(initialized.status, 0, initialized.stderr);
  const recorded = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/lib/approval-handoff.js')], { input: JSON.stringify(f), encoding: 'utf8' });
  assert.equal(recorded.status, 0, recorded.stderr);
  const linked = spawnSync(process.execPath, [path.resolve(__dirname, '../../scripts/preflight-plan.js'), '--root', f.root, '--plan', f.plan, '--transition'], { encoding: 'utf8' });
  assert.equal(linked.status, 0, linked.stderr);
  const result = JSON.parse(fs.readFileSync(statePath));
  assert.equal(result.workItemId, f.item); assert.equal(result.conversationId, f.conversationId);
  assert.equal(result.workflow, 'tdd');
});
test('confirmation timestamp comes from the native message', t => {
  const f = fixture(); t.after(() => fs.rmSync(f.root, { recursive: true, force: true }));
  const expected = new Date(f.nativeMessage.createdAt).toISOString();
  assert.equal(recordApproval(f).approval.approved_at, expected);
});

for (const [label, mutate] of [
  ['symlinked workflow state', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); fs.renameSync(p, `${p}.real`); fs.symlinkSync('active.json.real', p); }],
  ['symlinked confirmation evidence', f => { const p = path.join(f.root, f.confirmation.evidence_ref); fs.renameSync(p, `${p}.real`); fs.symlinkSync('confirmation.md.real', p); }],
  ['foreign confirmation evidence', f => { f.confirmation.evidence_ref = 'confirmation.md'; }],
  ['foreign work-item review evidence', f => { const p = `.ecc-opl/work-items/WI-20260101-002-foreign/review.md`; fs.mkdirSync(path.dirname(path.join(f.root, p)), { recursive: true }); fs.copyFileSync(path.join(f.root, f.review.evidence_ref), path.join(f.root, p)); f.review.evidence_ref = p; }],
  ['duplicate review verdict', f => { const t = fs.readFileSync(path.join(f.root, f.review.evidence_ref), 'utf8') + 'verdict: REQUEST_CHANGES\n'; fs.writeFileSync(path.join(f.root, f.review.evidence_ref), t); f.review.evidence_sha256 = digest(t); }],
  ['contradictory confirmation status', f => { f.confirmation.status = 'REJECTED'; }],
  ['future state', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); const s = JSON.parse(fs.readFileSync(p)); s.updatedAt = '2099-01-01T00:00:00Z'; fs.writeFileSync(p, JSON.stringify(s)); }],
  ['invalid ttl', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); const s = JSON.parse(fs.readFileSync(p)); s.ttl = 1e12; fs.writeFileSync(p, JSON.stringify(s)); }],
  ['symlinked evidence', f => { fs.renameSync(path.join(f.root, f.review.evidence_ref), path.join(f.root, 'actual.md')); fs.symlinkSync('actual.md', path.join(f.root, f.review.evidence_ref)); }],
  ['rejected review', f => { f.review.verdict = 'REQUEST_CHANGES'; }],
  ['missing review evidence', f => { f.review.evidence_ref = ''; }],
  ['missing confirmation', f => { delete f.confirmation; }],
  ['recovery is not approval', f => { f.confirmation.kind = 'RECOVERY'; }],
  ['mismatched review', f => { f.review.reviewed_plan_sha256 = 'a'.repeat(64); }],
  ['mismatched approval', f => { f.confirmation.approved_plan_sha256 = 'b'.repeat(64); }],
  ['changed plan', f => { fs.appendFileSync(path.join(f.root, f.plan), 'changed'); }],
  ['foreign item', f => { f.item = 'WI-20260101-002-foreign'; }],
  ['foreign conversation', f => { f.conversationId = 's2'; }],
  ['plan escapes item plan directory', f => { f.plan = `.ecc-opl/work-items/${f.item}/other/plan.md`; fs.mkdirSync(path.join(f.root, `.ecc-opl/work-items/${f.item}/other`), { recursive: true }); fs.writeFileSync(path.join(f.root, f.plan), '# Example\n'); }],
  // Canonical item symlink escape: the item's plan directory is a symlink to
  // another location, so the plan that carries this item's prefix actually
  // lives elsewhere.
  ['symlinked item plan directory', f => {
    const realDir = path.join(f.root, '.ecc-opl/work-items', 'WI-20260101-009-real', 'plan');
    fs.mkdirSync(realDir, { recursive: true });
    const itemPlanDir = path.join(f.root, '.ecc-opl/work-items', f.item, 'plan');
    fs.rmSync(itemPlanDir, { recursive: true, force: true });
    fs.symlinkSync(realDir, itemPlanDir, 'dir');
    fs.writeFileSync(path.join(realDir, 'test.plan.md'), '# Example\n');
  }],
  ['shared evidence file', f => { f.confirmation.evidence_ref = 'review.md'; f.confirmation.evidence_sha256 = f.review.evidence_sha256; }],
  // Strict structured evidence: ambiguous prose without an exact affirmative
  // `key: value` line is not an assertion.
  ['prose review evidence', f => { const t = `The reviewer did APPROVE plan ${f.sha}\n`; fs.writeFileSync(path.join(f.root, f.review.evidence_ref), t); f.review.evidence_sha256 = digest(t); }],
  ['negated review evidence', f => { const t = `REQUEST_CHANGES: do not APPROVE ${f.sha}\n`; fs.writeFileSync(path.join(f.root, f.review.evidence_ref), t); f.review.evidence_sha256 = digest(t); }],
  ['negated confirmation evidence', f => { const t = `IMPLEMENTATION_PLAN not APPROVED ${f.sha}\n`; fs.writeFileSync(path.join(f.root, f.confirmation.evidence_ref), t); f.confirmation.evidence_sha256 = digest(t); }],
  // A changed evidence value is a changed claim.
  ['changed review verdict value', f => { const t = `verdict: APPROVE (tentative)\nreviewed_plan_sha256: ${f.sha}\n`; fs.writeFileSync(path.join(f.root, f.review.evidence_ref), t); f.review.evidence_sha256 = digest(t); }],
  ['changed confirmation status value', f => { const t = `record_type: IMPLEMENTATION_PLAN\nstatus: APPROVED-pending\napproved_plan_sha256: ${f.sha}\n`; fs.writeFileSync(path.join(f.root, f.confirmation.evidence_ref), t); f.confirmation.evidence_sha256 = digest(t); }],
  ['tampered review evidence', f => { const t = `verdict: APPROVE\nreviewed_plan_sha256: ${f.sha}\nadded line\n`; fs.writeFileSync(path.join(f.root, f.review.evidence_ref), t); }],
  ['tampered confirmation evidence', f => { const t = `record_type: IMPLEMENTATION_PLAN\nstatus: APPROVED\napproved_plan_sha256: ${f.sha}\nadded line\n`; fs.writeFileSync(path.join(f.root, f.confirmation.evidence_ref), t); }],
  // Claim hashes are required downstream; an absent hash is unsupported.
  ['missing review evidence digest', f => { delete f.review.evidence_sha256; }],
  ['missing confirmation evidence digest', f => { delete f.confirmation.evidence_sha256; }],
  ['stale state', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); const s = JSON.parse(fs.readFileSync(p, 'utf8')); s.updatedAt = new Date(Date.now() - 13 * 3600 * 1000).toISOString(); fs.writeFileSync(p, JSON.stringify(s)); }],
  // A non-finite timestamp must not silently pass the TTL comparison.
  ['non-finite timestamp', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); const s = JSON.parse(fs.readFileSync(p, 'utf8')); s.updatedAt = 'not-a-date'; fs.writeFileSync(p, JSON.stringify(s)); }],
  ['approval from done phase', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); const s = JSON.parse(fs.readFileSync(p, 'utf8')); s.phase = 'done'; fs.writeFileSync(p, JSON.stringify(s)); }],
  ['approval from draft phase', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); const s = JSON.parse(fs.readFileSync(p, 'utf8')); s.phase = 'draft'; fs.writeFileSync(p, JSON.stringify(s)); }],
  ['already approved', f => { const p = path.join(f.root, '.opencode/workflows/active.json'); const s = JSON.parse(fs.readFileSync(p, 'utf8')); s.phase = 'approved'; fs.writeFileSync(p, JSON.stringify(s)); }],
  // revision/scope are bound strings, not arbitrary values.
  ['non-string revision', f => { f.revision = 123; }],
  ['blank revision', f => { f.revision = '   '; }],
  ['blank scope', f => { f.scope = '   '; }],
  ['non-string scope', f => { f.scope = { deep: 'value' }; }],
]) {
  test(`rejects ${label} without changing state`, () => {
    const f = fixture(); mutate(f);
    const statePath = path.join(f.root, '.opencode/workflows/active.json');
    const before = fs.readFileSync(statePath, 'utf8');
    assert.throws(() => recordApproval(f));
    assert.equal(fs.readFileSync(statePath, 'utf8'), before);
  });
}

test('rejects mandatory review evidence that adds an authority line', () => {
  const f = fixture();
  const text = `verdict: APPROVE\nreviewed_plan_sha256: ${f.sha}\nauthority: mandatory-specialist-review\n`;
  fs.writeFileSync(path.join(f.root, f.review.evidence_ref), text);
  f.review.evidence_sha256 = digest(text);
  assert.throws(() => recordApproval(f), /unexpected fields/i);
});

// AC-06 / F-12 — wrapped-digest reconciliation. A claim digest reconciles only
// against the exact sha256 of the referenced evidence bytes. A digest taken over
// a *wrapped* representation of that evidence (fenced, prefixed, or re-serialized)
// is a wrong digest: it must stay rejected, never be unwrapped into acceptance.
test('rejects a wrapped-digest claim over fenced review evidence', () => {
  const f = fixture();
  const canonical = fs.readFileSync(path.join(f.root, f.review.evidence_ref), 'utf8');
  // Evidence file stays canonical; the claim digest is taken over a wrapped form.
  const wrapped = `---\n${canonical}---\n`;
  f.review.evidence_sha256 = digest(wrapped);
  assert.throws(() => recordApproval(f), /Review evidence digest mismatch/);
});

test('rejects a wrapped-digest claim when the evidence file itself is fenced', () => {
  const f = fixture();
  const canonical = fs.readFileSync(path.join(f.root, f.review.evidence_ref), 'utf8');
  // File is wrapped on disk: the fenced bytes are malformed structured evidence,
  // so the claim is refused at the parse gate (before any digest reconciliation).
  // Either way the wrapped form is never accepted as the reviewed evidence.
  fs.writeFileSync(path.join(f.root, f.review.evidence_ref), `---\n${canonical}---\n`);
  f.review.evidence_sha256 = digest(canonical);
  assert.throws(() => recordApproval(f), /Review evidence (malformed|digest mismatch)/);
});

test('accepts only the exact byte digest of the referenced evidence', () => {
  const f = fixture();
  // Sanity anchor for the two rejections above: the unwrapped, exact byte digest
  // of the on-disk evidence is the only value that reconciles.
  const canonical = fs.readFileSync(path.join(f.root, f.review.evidence_ref), 'utf8');
  f.review.evidence_sha256 = digest(canonical);
  assert.doesNotThrow(() => recordApproval(f));
});
