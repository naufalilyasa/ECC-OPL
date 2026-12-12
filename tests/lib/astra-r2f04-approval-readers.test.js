'use strict';

/**
 * ECC-ASTRA-FIX-R2-COR / AR2-F04.
 *
 * One fixture, three readers. A valid approval is APPROVED/0/1 (summary plan
 * state / Explorer pending gates / resume valid approvals). An approval that
 * does not govern - wrong governing workflow, superseded, withdrawn, or a
 * digest no plan records - must be PENDING_APPROVAL/1/0. Native authorization
 * stays separate and history never grants execution permission.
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
const ID = 'WI-20261212-904-ar2f04';
const ITEM = `.ecc-opl/work-items/${ID}`;
const sha = value => createHash('sha256').update(value).digest('hex');

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f04-'));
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
  plan_sha256: PLAN_SHA, scope: 'A', event_id: 'a1',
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

nodeTest('AR2-F04.1 one fixture: the three readers agree on what an approval governs', t => {
  const cases = [
    ['valid', [plan, approval], { planState: 'APPROVED', gate: 0, valid: 1 }],
    ['wrong governing workflow', [plan, { ...approval, workflow: 'implementation' }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
    ['superseded', [plan, approval, { workflow: 'plan', artifact: 'approval', outcome: 'pass', supersedes: 'a1', scope: 'A' }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
    ['withdrawn', [plan, approval, { workflow: 'plan', artifact: 'approval', status: 'revoked', scope: 'A' }],
      { planState: 'PENDING_APPROVAL', gate: 1, valid: 0 }],
    ['runtime-approved history missing', [plan, { ...approval, plan_sha256: sha('unrecorded plan') }],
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
