'use strict';

/**
 * ECC-ASTRA-FIX-FINAL / FINAL-02.
 *
 * One fixture, three readers. A valid approval is APPROVED/0/1 (summary plan
 * state / Explorer pending gates / resume valid approvals). An approval that
 * does not govern - directly expired, directly revoked, missing the applicable
 * scope, or recorded against another plan revision - must be PENDING_APPROVAL/1/0.
 * A runtime-recorded approval with no timeline decision is reported as HISTORY
 * MISSING: native authorization is not established and nothing is inherited.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { readOwnerDecisions } = require('../../scripts/lib/workflow-explorer');
const { readResume } = require('../../scripts/workflow-resume');

const repoRoot = path.join(__dirname, '..', '..');
const helper = path.join(repoRoot, 'scripts', 'lib', 'work-item', 'work-item.js');
const ID = 'WI-20261212-905-final02';
const ITEM = `.ecc-opl/work-items/${ID}`;
const sha = value => createHash('sha256').update(value).digest('hex');

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-final02-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, contents) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
    return file;
  };
  put(`${ITEM}/manifest.json`, { id: ID, title: ID, status: 'active' });
  put('.ecc-opl/active', `${ID}\n`);
  return {
    root,
    put,
    timeline: (...rows) => put(`${ITEM}/timeline.jsonl`, rows.map(row => (typeof row === 'string' ? row : JSON.stringify(row))).join('\n')),
  };
}

const PLAN_SHA = sha('plan bytes');
const plan = {
  ts: '2026-12-12T01:00:00.000Z', workflow: 'plan', artifact: 'plan', path: 'plan/r1.md',
  plan_sha256: PLAN_SHA, scope: 'A', event_id: 'p1', outcome: 'pending_approval', revision: 'r1',
};
const approval = {
  ts: '2026-12-12T02:00:00.000Z', workflow: 'plan', artifact: 'approval', outcome: 'pass',
  plan_sha256: PLAN_SHA, scope: 'A', event_id: 'a1', revision: 'r1',
};

function readAll(ws) {
  const summary = JSON.parse(execFileSync(
    process.execPath,
    [helper, 'summary', '--id', ID],
    { cwd: ws.root, encoding: 'utf8' },
  ));
  const decisions = readOwnerDecisions(ws.root);
  const resume = readResume(ws.root, ID);
  return {
    planState: summary.lifecycle.plan.state,
    gate: decisions.categories.find(category => category.key === 'gate').entries.length,
    valid: resume.approvals.valid.length,
    resume,
  };
}

nodeTest('FINAL-02.1 one fixture: an approval out of force or of another identity never governs', t => {
  const cases = [
    ['valid', [plan, approval], { planState: 'APPROVED', gate: 0, valid: 1 }],
    ['directly expired', [plan, { ...approval, status: 'expired' }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
    ['expired by timestamp', [plan, { ...approval, expires_at: '2000-01-01T00:00:00.000Z' }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
    ['directly revoked', [plan, { ...approval, status: 'revoked' }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
    ['missing applicable scope', [plan, { ...approval, scope: undefined }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
    ['recorded revision different', [plan, { ...approval, revision: 'r2' }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
  ];
  for (const [label, rows, expected] of cases) {
    const ws = workspace(t);
    ws.put(`${ITEM}/plan/r1.md`, 'plan bytes');
    ws.timeline(...rows);
    const actual = readAll(ws);
    assert.deepEqual(
      { planState: actual.planState, gate: actual.gate, valid: actual.valid },
      expected,
      label,
    );
    assert.deepEqual(actual.resume.authorization, { native: false, inherited: false },
      `${label}: native authorization stays separate`);
  }
});

const RUNTIME = '.opencode/workflows/active.json';
const runtimeState = {
  workflow: 'plan',
  phase: 'approved',
  workItem: ID,
  conversationId: 'ses-runtime',
  plan: { path: 'plan/r1.md', revision: 'r1', scope: 'A', sha256: PLAN_SHA },
  approval: {
    status: 'APPROVED', record_type: 'IMPLEMENTATION_PLAN', approved_plan_sha256: PLAN_SHA,
    scope: 'A', revision: 'r1',
  },
  gates: { planApproved: true },
};

nodeTest('FINAL-02.2 a runtime approval without a timeline decision is HISTORY MISSING', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'plan bytes');
  ws.timeline(plan);
  ws.put(RUNTIME, runtimeState);
  const timelinePath = path.join(ws.root, ITEM, 'timeline.jsonl');
  const before = fs.readFileSync(timelinePath, 'utf8');

  const resume = readResume(ws.root, ID);
  assert.deepEqual(resume.approvals.valid, []);
  const runtime = resume.approvals.other.find(row => row.source === `${RUNTIME}#approval`);
  assert.ok(runtime, JSON.stringify(resume.approvals));
  assert.equal(runtime.state, 'history-missing');
  assert.match(runtime.reason, /HISTORY MISSING/);
  assert.deepEqual(resume.authorization, { native: false, inherited: false },
    'native authorization is NOT ESTABLISHED and nothing is inherited');
  assert.equal(fs.readFileSync(timelinePath, 'utf8'), before,
    'the reader must not fabricate a timeline decision');
});

nodeTest('FINAL-02.3 a runtime approval backed by a timeline decision is not HISTORY MISSING', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'plan bytes');
  ws.timeline(plan, approval);
  ws.put(RUNTIME, runtimeState);
  const resume = readResume(ws.root, ID);
  assert.equal(resume.approvals.valid.length, 1);
  assert.ok(!resume.approvals.other.some(row => row.source === `${RUNTIME}#approval`),
    JSON.stringify(resume.approvals.other));
});
