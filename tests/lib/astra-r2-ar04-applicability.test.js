'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AR2-04.
 *
 * Acceptance is the verdict's wording: decision applicability has one
 * semantics in the summary, the Explorer and resume, and contradictory
 * records resolve the same way everywhere.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { APPLICABILITY, applicabilityFacts, decisionFacts } = require('../../scripts/lib/decision-facts');
const { readOwnerDecisions } = require('../../scripts/lib/workflow-explorer');
const { readResume } = require('../../scripts/workflow-resume');

const repoRoot = path.join(__dirname, '..', '..');
const ID = 'WI-20261212-904-ar204';
const ITEM = `.ecc-opl/work-items/${ID}`;
const sha = value => createHash('sha256').update(value).digest('hex');

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-ar204-'));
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

nodeTest('AR2-04.1 contradictory facts resolve to the least applicable value', () => {
  const cases = [
    [{ declared: 'applicable', supersededBy: 'timeline.jsonl:9' }, APPLICABILITY.SUPERSEDED],
    [{ declared: 'pending', supersededBy: 'timeline.jsonl:9' }, APPLICABILITY.SUPERSEDED],
    [{ declared: 'applicable', state: 'revoked' }, APPLICABILITY.REVOKED],
    [{ declared: 'applicable', state: 'expired' }, APPLICABILITY.EXPIRED],
    [{ declared: 'superseded', state: 'valid' }, APPLICABILITY.SUPERSEDED],
    [{ declared: 'pending', state: 'valid' }, APPLICABILITY.PENDING],
    [{ state: 'valid' }, APPLICABILITY.APPLICABLE],
    [{ declared: 'applicable' }, APPLICABILITY.APPLICABLE],
    [{}, null],
  ];
  for (const [input, expected] of cases) {
    assert.equal(applicabilityFacts(input), expected, JSON.stringify(input));
  }
  // A declaration that contradicts a recorded successor is never the reported value.
  const facts = decisionFacts({ applicability: 'applicable', supersededBy: 'timeline.jsonl:9' });
  assert.equal(facts.applicability, APPLICABILITY.SUPERSEDED);
  assert.equal(facts.supersession.supersededBy, 'timeline.jsonl:9');
});

nodeTest('AR2-04.2 the summary never reports a live decision as applicable', t => {
  const ws = workspace(t);
  ws.timeline({ ts: '2026-12-12T01:00:00.000Z', workflow: 'plan', artifact: 'plan', path: 'plan/r1.md',
    plan_sha256: sha('plan bytes'), scope: 'A', event_id: 'p1', outcome: 'pending_approval', revision: 'r1' });
  const raw = execFileSync(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'lib', 'work-item', 'work-item.js'), 'summary', '--id', ID],
    { cwd: ws.root, encoding: 'utf8' },
  );
  const summary = JSON.parse(raw);
  assert.ok(summary.decisions.length > 0);
  for (const decision of summary.decisions) {
    assert.ok(['pending', 'reported'].includes(decision.facts.applicability),
      `${decision.kind}: ${decision.facts.applicability}`);
  }
  const gate = summary.decisions.find(decision => decision.facts.kind === 'pending_approval');
  assert.equal(gate.facts.applicability, APPLICABILITY.PENDING);
});

nodeTest('AR2-04.3 the Explorer resolves a gate from its facts, not a fixed label', t => {
  const ws = workspace(t);
  const event = extra => ({ ts: '2026-12-12T01:00:00.000Z', workflow: 'plan', artifact: 'plan',
    path: 'plan/r1.md', plan_sha256: sha('plan bytes'), scope: 'A', outcome: 'pending_approval', ...extra });
  ws.timeline(event({ event_id: 'p1', applicability: 'applicable' }), event({ event_id: 'p2', supersededBy: 'timeline.jsonl:9' }));
  const decisions = readOwnerDecisions(ws.root);
  const gates = decisions.categories.find(category => category.key === 'gate').entries;
  assert.equal(gates.length, 2);
  assert.equal(gates[0].facts.applicability, APPLICABILITY.PENDING,
    'a declared "applicable" does not open a pending gate');
  assert.equal(gates[1].facts.applicability, APPLICABILITY.SUPERSEDED,
    'a successor outranks the pending label');
});

nodeTest('AR2-04.4 resume does not count an approval that declares itself out of force', t => {
  const ws = workspace(t);
  const planSha = sha('plan bytes');
  ws.put(`${ITEM}/plan/r1.md`, 'plan bytes');
  const plan = { ts: '2026-12-12T01:00:00.000Z', workflow: 'plan', artifact: 'plan', path: 'plan/r1.md',
    plan_sha256: planSha, scope: 'A', event_id: 'p1', outcome: 'pending_approval', revision: 'r1' };
  const approval = { ts: '2026-12-12T02:00:00.000Z', workflow: 'plan', artifact: 'approval', outcome: 'pass',
    plan_sha256: planSha, scope: 'A', event_id: 'a1' };

  ws.timeline(plan, approval);
  const applicable = readResume(ws.root, ID);
  assert.equal(applicable.approvals.valid.length, 1);
  assert.equal(applicable.approvals.valid[0].facts.applicability, APPLICABILITY.APPLICABLE);

  ws.timeline(plan, { ...approval, applicability: 'superseded' });
  const contradicted = readResume(ws.root, ID);
  assert.equal(contradicted.approvals.valid.length, 0, 'a declared supersession is not a valid approval');
  const retired = contradicted.approvals.other.find(row => row.facts.kind === 'approval');
  assert.equal(retired.facts.applicability, APPLICABILITY.SUPERSEDED);
  assert.equal(retired.state, APPLICABILITY.SUPERSEDED);
});
