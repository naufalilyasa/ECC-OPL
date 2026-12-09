'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ID = 'WI-20261209-007-resume-test';
const ITEM = `.ecc-opl/work-items/${ID}`;
const CLI = path.resolve(__dirname, '../../scripts/workflow-resume.js');
const sha = value => createHash('sha256').update(value).digest('hex');

function workspace(t, status = 'active') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-resume-'));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const put = (relative, contents) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
    return file;
  };
  put(`${ITEM}/manifest.json`, { id: ID, status });
  put('.ecc-opl/active', `${ID}\n`);
  return { put, root, run: (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: root, encoding: 'utf8' }),
    timeline: (...rows) => put(`${ITEM}/timeline.jsonl`, rows.map(row => typeof row === 'string' ? row : JSON.stringify(row)).join('\n')) };
}

function resume(ws) {
  const result = ws.run(ID);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

const plan = { workflow: 'plan', artifact: 'plan', path: 'plan/r1.md', plan_sha256: sha('r1'),
  scope: 'A', event_id: 'p1', outcome: 'pending_approval' };
const approval = { workflow: 'plan', artifact: 'approval', outcome: 'pass', plan_sha256: plan.plan_sha256, scope: 'A' };

test('read-only command identifies selection independently from active pointer and stops on closed history', t => {
  const ws = workspace(t, 'closed');
  ws.timeline({ workflow: 'implementation', artifact: 'report', outcome: 'partial' });
  ws.put('.ecc-opl/active', 'WI-20261209-008-other\n');
  ws.put('.ecc-opl/work-items/WI-20261209-008-other/manifest.json', { id: 'WI-20261209-008-other', status: 'active' });
  const before = fs.readFileSync(path.join(ws.root, `${ITEM}/timeline.jsonl`));
  const result = resume(ws);
  assert.equal(result.readOnly, true);
  assert.equal(result.activeItem.id, 'WI-20261209-008-other');
  assert.equal(result.item.status, 'closed');
  assert.equal(result.phase.name, 'closed');
  assert.equal(result.nextAction.kind, 'none');
  assert.equal(result.delivery.presence, 'absent');
  assert.deepEqual(fs.readFileSync(path.join(ws.root, `${ITEM}/timeline.jsonl`)), before);
});

test('shows execution partial and exposes residual note as recorded, without converting an older blocked report into the action', t => {
  const ws = workspace(t);
  const report = ws.put(`${ITEM}/final-owner-report.md`, 'AGY remains open in the report');
  ws.timeline({ workflow: 'implementation', artifact: 'report', outcome: 'blocked', path: report }, '',
    { workflow: 'implementation', artifact: 'report', outcome: 'partial', path: report, note: 'AGY delivery open; global smoke PASS' });
  const result = resume(ws);
  assert.equal(result.phase.outcome, 'partial');
  assert.equal(result.phase.source, `${ITEM}/timeline.jsonl:3`);
  assert.equal(result.phase.note, 'AGY delivery open; global smoke PASS');
  assert.equal(result.nextAction.kind, 'review_residual');
  assert.equal(result.nextAction.source, result.phase.source);
  assert.equal(result.evidence.at(-1).integrity, 'not_recorded');
  assert.deepEqual(result.doNotRepeat, []);
});

test('reports matching, changed, absent and unhashed evidence; only current matching passes can be reused', t => {
  const ws = workspace(t);
  for (const [name, contents] of [['consistent', 'right'], ['changed', 'wrong'], ['legacy', 'right'], ['retired', 'right']]) {
    ws.put(`${ITEM}/evidence/${name}.txt`, contents);
  }
  const event = (name, fields = {}) => ({ workflow: 'tdd', artifact: 'evidence', path: `evidence/${name}.txt`,
    outcome: 'pass', artifact_sha256: sha('right'), ...fields });
  ws.timeline(event('consistent'), event('changed'), event('missing'), event('legacy', { artifact_sha256: undefined }),
    event('retired'), event('retired', { outcome: 'fail' }));
  const result = resume(ws);
  assert.deepEqual(result.evidence.map(row => [row.exists, row.integrity, row.valid]), [
    [true, 'match', true], [true, 'mismatch', false], [false, 'missing', false],
    [true, 'not_recorded', null], [true, 'match', true], [true, 'match', true],
  ]);
  assert.deepEqual(result.doNotRepeat.map(row => row.source), [`${ITEM}/timeline.jsonl:1`]);
});

test('only connects an explicit digest-matched approval to current plan bytes', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.timeline(plan, { ...plan, artifact: 'review', outcome: 'pass' });
  const waiting = resume(ws);
  assert.equal(waiting.nextAction.kind, 'review_plan_gate');
  assert.deepEqual(waiting.approvals.valid, []);
  ws.timeline(plan, approval);
  const approved = resume(ws);
  assert.equal(approved.approvals.valid[0].planSource, `${ITEM}/timeline.jsonl:1`);
  assert.equal(approved.approvals.valid[0].digest, plan.plan_sha256);
  assert.equal(approved.nextAction.kind, 'none');
  ws.put(`${ITEM}/plan/r1.md`, 'changed');
  assert.equal(resume(ws).approvals.other[0].state, 'unlinked');
});

test('a later revocation prevents an approval or automatic re-request', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.timeline(plan, approval, { ...approval, status: 'revoked' });
  const result = resume(ws);
  assert.deepEqual(result.approvals.valid, []);
  assert.deepEqual(result.approvals.other.map(row => row.state), ['superseded', 'revoked']);
  assert.equal(result.nextAction.kind, 'none');
});

test('a withdrawal that does not repeat the plan digest still retires an earlier approval', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.timeline(plan, approval, { workflow: 'plan', artifact: 'approval', status: 'revoked', scope: 'A' });
  const result = resume(ws);
  assert.deepEqual(result.approvals.valid, []);
  assert.equal(result.approvals.other[0].state, 'superseded');
  assert.equal(result.approvals.other[1].state, 'revoked');
  assert.equal(result.nextAction.kind, 'none');
});

test('a later passing phase does not close an earlier unresolved residual', t => {
  const ws = workspace(t);
  const report = ws.put(`${ITEM}/final-owner-report.md`, 'residual recorded here');
  ws.timeline({ workflow: 'implementation', artifact: 'report', outcome: 'partial', path: report, note: 'open residual' },
    { workflow: 'verify', artifact: 'report', path: report, outcome: 'pass', artifact_sha256: sha('residual recorded here') });
  const result = resume(ws);
  assert.equal(result.phase.name, 'verify');
  assert.equal(result.phase.outcome, 'pass');
  assert.equal(result.nextAction.kind, 'review_residual');
  assert.equal(result.nextAction.residual.outcome, 'partial');
  assert.equal(result.nextAction.residual.source, `${ITEM}/timeline.jsonl:1`);
  assert.equal(result.residual.outcome, 'partial');
});

test('does not carry approval through expiry, a successor, mismatched scope or conflicting digests', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.put(`${ITEM}/plan/r2.md`, 'r2');
  const successor = { ...plan, path: 'plan/r2.md', plan_sha256: sha('r2'), event_id: 'p2', supersedes: 'p1' };
  ws.timeline(plan, { ...approval, amends: sha('other') }, { ...approval, scope: 'B' },
    { ...approval, status: 'expired' }, approval, successor, { ...approval, plan_sha256: sha('r2') });
  const result = resume(ws);
  assert.deepEqual(result.approvals.other.map(row => row.state), ['unlinked', 'unlinked', 'expired', 'superseded']);
  assert.deepEqual(result.approvals.valid.map(row => row.digest), [sha('r2')]);
});

test('fixture evidence does not advance phase, grant approval, set acceptance or make a receipt verified', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.put(`${ITEM}/evidence/integrated-acceptance/result.json`, { syntheticEvidence: true,
    checks: { delivery: 'DELIVERY_VERIFIED', acceptance: { matching: 'PASS_VERIFIED' } } });
  ws.put(`${ITEM}/evidence/generated.json`, { syntheticEvidence: true });
  ws.put(`${ITEM}/deliveries.json`, { version: 1, receipts: [{ work_item: ID, disposition: 'committed' }] });
  ws.timeline(plan, { ...approval, path: 'evidence/generated.json' },
    { artifact: 'acceptance', workflow: 'verify', path: 'evidence/generated.json', outcome: 'pass',
      verificationStatus: 'PASS_VERIFIED' });
  const result = resume(ws);
  assert.equal(result.phase.name, 'plan');
  assert.deepEqual(result.approvals.valid, []);
  assert.equal(result.acceptance.verificationStatus, null);
  assert.equal(result.acceptance.state, 'legacy');
  assert.equal(result.delivery.presence, 'recorded');
  assert.equal(result.delivery.receipts[0].verdict, null);
  assert.equal(result.fixtureEvidence.find(row => row.verificationStatus === 'PASS_VERIFIED').verificationStatus, 'PASS_VERIFIED');
});

test('reads typed manifest approval and progress acceptance without treating their generic fields as a phase', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.put(`${ITEM}/manifest.json`, { id: ID, status: 'active', plan,
    approval: { status: 'APPROVED', approved_plan_sha256: plan.plan_sha256, scope: 'A' } });
  ws.put(`${ITEM}/progress.json`, { workItem: ID, acceptance: 'PASS', verificationStatus: 'PASS_REPORTED' });
  const result = resume(ws);
  assert.equal(result.phase.name, null);
  assert.equal(result.approvals.valid[0].source, `${ITEM}/manifest.json#approval`);
  assert.equal(result.acceptance.verificationStatus, 'PASS_REPORTED');
  assert.equal(result.acceptance.source, `${ITEM}/progress.json`);
});

test('a same-scope withdrawal without a digest still retires a would-be-valid approval', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.timeline(plan, approval,
    { workflow: 'plan', artifact: 'approval', status: 'revoked', scope: 'A' },
    { workflow: 'plan', artifact: 'approval', status: 'expired', scope: 'A' });
  const result = resume(ws);
  assert.deepEqual(result.approvals.valid, []);
  assert.deepEqual(result.approvals.other.map(row => row.state), ['superseded', 'revoked', 'expired']);
  assert.equal(result.nextAction.kind, 'none');
});

test('reports deleted evidence as invalid, never as reusable, and leaves the whole .ecc-opl tree byte-identical', t => {
  const ws = workspace(t);
  const snapshot = () => {
    const hash = createHash('sha256');
    for (const file of fs.readdirSync(path.join(ws.root, '.ecc-opl'), { recursive: true, withFileTypes: true })
      .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath ?? entry.path, entry.name)).sort()) {
      hash.update(path.relative(ws.root, file)); hash.update(fs.readFileSync(file));
    }
    return hash.digest('hex');
  };
  const evidence = ws.put(`${ITEM}/evidence/gone.txt`, 'gone');
  ws.timeline({ workflow: 'tdd', artifact: 'evidence', path: `evidence/gone.txt`, outcome: 'pass',
    artifact_sha256: sha('gone') });
  fs.rmSync(evidence);
  const before = snapshot();
  const result = resume(ws);
  const after = snapshot();
  assert.equal(before, after);
  assert.equal(result.evidence[0].exists, false);
  assert.equal(result.evidence[0].integrity, 'missing');
  assert.equal(result.evidence[0].valid, false);
  assert.deepEqual(result.doNotRepeat, []);
  assert.equal(result.nextAction.kind, 'none');
});

test('malformed history cannot authorize anything and rejected paths never count as evidence', t => {
  const ws = workspace(t);
  const outside = ws.put('outside.json', { verificationStatus: 'PASS_VERIFIED' });
  fs.mkdirSync(path.join(ws.root, ITEM, 'evidence'));
  fs.symlinkSync(outside, path.join(ws.root, ITEM, 'evidence/link.json'));
  ws.put(`${ITEM}/plan/r1.md`, 'r1');
  ws.timeline(plan, approval, 'not json',
    { workflow: 'verify', artifact: 'report', path: outside, evidence: 'evidence/link.json', outcome: 'pass' });
  const result = resume(ws);
  assert.equal(result.nextAction.kind, 'none');
  assert.deepEqual(result.approvals.valid, []);
  assert.deepEqual(result.evidence.slice(-2).map(row => row.integrity), ['outside_workspace', 'unavailable']);
  assert.match(result.issues.join('\n'), /timeline\.jsonl:3/);
  for (const args of [[], ['../outside.json'], ['WI-20261209-002-missing'], [ID, 'extra']]) {
    assert.notEqual(ws.run(...args).status, 0);
  }
});
