'use strict';

/**
 * ECC-ASTRA-FIX-FINAL / FINAL-R01.
 *
 * The runtime approval reader in `scripts/workflow-resume.js`:
 * - a runtime record that names another work item is never attributed to this one;
 * - corroborating history needs the same governing workflow and revision, not only
 *   scope and digest - an ambiguous identity is not an exact attribution;
 * - a matching history keeps the runtime approval out of `history-missing`, and an
 *   absent one reports it;
 * - the read is read-only and the authorization is never inherited.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { readResume } = require('../../scripts/workflow-resume');

const ID = 'WI-20261212-906-finalr01';
const ITEM = `.ecc-opl/work-items/${ID}`;
const RUNTIME = '.opencode/workflows/active.json';
const sha = value => createHash('sha256').update(value).digest('hex');
const PLAN_SHA = sha('plan bytes');

const plan = {
  ts: '2026-12-12T01:00:00.000Z', workflow: 'plan', artifact: 'plan', path: 'plan/r1.md',
  plan_sha256: PLAN_SHA, scope: 'A', event_id: 'p1', outcome: 'pending_approval', revision: 'r1',
};
const approval = {
  ts: '2026-12-12T02:00:00.000Z', workflow: 'plan', artifact: 'approval', outcome: 'pass',
  plan_sha256: PLAN_SHA, scope: 'A', event_id: 'a1', revision: 'r1',
};

function runtimeState(overrides = {}) {
  return {
    workflow: 'plan',
    phase: 'approved',
    conversationId: 'ses-runtime',
    plan: { path: 'plan/r1.md', revision: 'r1', scope: 'A', sha256: PLAN_SHA },
    approval: {
      status: 'APPROVED', record_type: 'IMPLEMENTATION_PLAN', approved_plan_sha256: PLAN_SHA,
      scope: 'A', revision: 'r1',
    },
    gates: { planApproved: true },
    ...overrides,
  };
}

function workspace(t, rows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-finalr01-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, contents) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
  };
  put(`${ITEM}/manifest.json`, { id: ID, title: ID, status: 'active' });
  put('.ecc-opl/active', `${ID}\n`);
  put(`${ITEM}/plan/r1.md`, 'plan bytes');
  put(`${ITEM}/timeline.jsonl`, rows.map(row => JSON.stringify(row)).join('\n'));
  return { root, put, timelinePath: path.join(root, ITEM, 'timeline.jsonl') };
}

function runtimeRow(resume) {
  return resume.approvals.other.find(row => row.source === `${RUNTIME}#approval`);
}

nodeTest('FINAL-R01.1 a foreign work item runtime approval is not attributed to this item', t => {
  const ws = workspace(t, [plan]);
  ws.put(RUNTIME, runtimeState({ workItem: 'WI-20261212-999-other' }));
  const before = fs.readFileSync(ws.timelinePath, 'utf8');
  const resume = readResume(ws.root, ID);
  assert.equal(runtimeRow(resume), undefined, JSON.stringify(resume.approvals));
  assert.deepEqual(resume.authorization, { native: false, inherited: false });
  assert.equal(fs.readFileSync(ws.timelinePath, 'utf8'), before, 'the read is read-only');
});

nodeTest('FINAL-R01.2 corroborating history needs the same governing workflow, not scope+digest', t => {
  const ws = workspace(t, [plan, { ...approval, workflow: 'implementation' }]);
  ws.put(RUNTIME, runtimeState({ workItem: ID }));
  const resume = readResume(ws.root, ID);
  const row = runtimeRow(resume);
  assert.ok(row, 'a scope+digest match under another workflow is not exact attribution');
  assert.equal(row.state, 'history-missing');
  assert.deepEqual(resume.authorization, { native: false, inherited: false });
});

nodeTest('FINAL-R01.3 corroborating history needs the same revision; an ambiguous identity is not exact', t => {
  const different = workspace(t, [plan, { ...approval, revision: 'r2' }]);
  different.put(RUNTIME, runtimeState({ workItem: ID }));
  const differentResume = readResume(different.root, ID);
  assert.equal(runtimeRow(differentResume)?.state, 'history-missing', 'a different recorded revision is not attribution');

  const ambiguous = workspace(t, [plan, { ...approval, revision: undefined }]);
  ambiguous.put(RUNTIME, runtimeState({ workItem: ID }));
  const ambiguousResume = readResume(ambiguous.root, ID);
  assert.equal(runtimeRow(ambiguousResume)?.state, 'history-missing', 'a missing revision is ambiguous, not exact');
});

nodeTest('FINAL-R01.4 positive controls: matching history is corroborated, missing history is reported', t => {
  const matching = workspace(t, [plan, approval]);
  matching.put(RUNTIME, runtimeState({ workItem: ID }));
  const matchingResume = readResume(matching.root, ID);
  assert.equal(runtimeRow(matchingResume), undefined, JSON.stringify(matchingResume.approvals));
  assert.equal(matchingResume.approvals.valid.length, 1);

  const missing = workspace(t, [plan]);
  missing.put(RUNTIME, runtimeState({ workItem: ID }));
  const missingResume = readResume(missing.root, ID);
  assert.equal(runtimeRow(missingResume)?.state, 'history-missing');
  assert.match(runtimeRow(missingResume).reason, /HISTORY MISSING/);
  assert.deepEqual(missingResume.authorization, { native: false, inherited: false });

  const legacy = workspace(t, [plan]);
  legacy.put(RUNTIME, runtimeState({ workItem: undefined, work_item: ID }));
  assert.equal(runtimeRow(readResume(legacy.root, ID))?.state, 'history-missing',
    'an exact legacy alias is still an explicit identity');
});

nodeTest('FINAL-R01.5 a runtime record with no work item identity reconciles nothing', t => {
  const ws = workspace(t, [plan]);
  ws.put(RUNTIME, runtimeState({ workItem: undefined }));
  const resume = readResume(ws.root, ID);
  assert.equal(runtimeRow(resume), undefined, JSON.stringify(resume.approvals));
  assert.deepEqual(resume.authorization, { native: false, inherited: false });
});

nodeTest('FINAL-R01.6 conflicting work item aliases reconcile nothing', t => {
  const ws = workspace(t, [plan]);
  ws.put(RUNTIME, runtimeState({ workItem: ID, workItemId: 'WI-20261212-999-other' }));
  const resume = readResume(ws.root, ID);
  assert.equal(runtimeRow(resume), undefined, JSON.stringify(resume.approvals));
  assert.deepEqual(resume.authorization, { native: false, inherited: false });
});
