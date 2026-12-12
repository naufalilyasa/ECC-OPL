'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AF-04.
 *
 * Acceptance is the verdict's wording: summary, Explorer and resume expose the
 * same decision facts (kind/scope/revision/digest/applicability/supersession),
 * native authorization is never inherited, and missing history is displayed
 * exactly as missing.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { decisionFacts, factsLine, authorizationFacts, MISSING } = require('../../scripts/lib/decision-facts');
const { readOwnerDecisions } = require('../../scripts/lib/workflow-explorer');
const { readResume } = require('../../scripts/workflow-resume');
const { buildResumeBrief } = require('../../scripts/lib/resume-brief');

const repoRoot = path.join(__dirname, '..', '..');
const ID = 'WI-20261212-900-af04-facts';
const ITEM = `.ecc-opl/work-items/${ID}`;
const sha = value => createHash('sha256').update(value).digest('hex');
const FACT_KEYS = ['kind', 'scope', 'revision', 'digest', 'applicability', 'supersession', 'source'];

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-af04-'));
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

const planSha = sha('plan bytes');
const plan = { ts: '2026-12-12T01:00:00.000Z', workflow: 'plan', artifact: 'plan', path: 'plan/r1.md',
  plan_sha256: planSha, scope: 'A', event_id: 'p1', outcome: 'pending_approval', revision: 'r1' };
const approval = { ts: '2026-12-12T02:00:00.000Z', workflow: 'plan', artifact: 'approval', outcome: 'pass',
  plan_sha256: planSha, scope: 'A', event_id: 'a1' };

nodeTest('AF-04.1 the common facts are read as recorded and missing values stay missing', () => {
  const facts = decisionFacts({ artifact: 'plan', scope: 'A', revision: 'r2', plan_sha256: planSha });
  assert.deepEqual(Object.keys(facts), FACT_KEYS);
  assert.equal(facts.kind, 'plan');
  assert.equal(facts.scope, 'A');
  assert.equal(facts.revision, 'r2');
  assert.equal(facts.digest, planSha);
  assert.equal(facts.applicability, null, 'applicability is never assumed');
  assert.deepEqual(facts.supersession, { supersedes: null, supersededBy: null, at: null });
  assert.equal(facts.source, null);

  const line = factsLine(facts);
  assert.match(line, /applicability=not-recorded/);
  assert.match(line, /superseded-by=not-recorded/);
  assert.match(line, /source=not-recorded/);

  const superseded = decisionFacts({ kind: 'approval', supersededBy: 'timeline.jsonl:9', digest: 'not-a-digest' });
  assert.equal(superseded.applicability, 'superseded');
  assert.equal(superseded.digest, null, 'a non-digest is not a pinned identity');
});

nodeTest('AF-04.2 native authorization is never inherited', () => {
  // A predecessor's authorization-looking fields do not travel into this record.
  const inheritedLooking = authorizationFacts({ authorization: { native: true, authorized: true }, authorized: true });
  assert.equal(inheritedLooking.native, false);
  assert.equal(inheritedLooking.inherited, false);
  assert.equal(inheritedLooking.ownerConfirmedHere, false);

  const confirmed = authorizationFacts({ confirmation_source: 'native-chat', authorization: { native: true } });
  assert.equal(confirmed.ownerConfirmedHere, true, 'an explicit confirmation on this record is visible');
  assert.equal(confirmed.native, false, 'even an owner confirmation is not native identity');
  assert.equal(confirmed.inherited, false);
});

nodeTest('AF-04.3 the work-item summary carries the facts on every decision', t => {
  const ws = workspace(t);
  ws.timeline(plan, { workflow: 'implementation', artifact: 'report', outcome: 'partial', note: 'still open' });
  const raw = execFileSync(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'lib', 'work-item', 'work-item.js'), 'summary', '--id', ID],
    { cwd: ws.root, encoding: 'utf8' },
  );
  const summary = JSON.parse(raw);
  assert.ok(summary.decisions.length > 0);
  for (const decision of summary.decisions) {
    assert.deepEqual(Object.keys(decision.facts), FACT_KEYS);
    assert.equal(decision.facts.source, null, 'no source is invented when the decision records none');
  }
  assert.ok(summary.decisions.some(decision => decision.facts.kind === 'pending_approval'));
});

nodeTest('AF-04.4 resume exposes the same facts and refuses to inherit authorization', t => {
  const ws = workspace(t);
  ws.put(`${ITEM}/plan/r1.md`, 'plan bytes');
  ws.timeline(plan, approval);
  const resume = readResume(ws.root, ID);
  assert.deepEqual(resume.authorization, { native: false, inherited: false });
  assert.equal(resume.approvals.valid.length, 1);
  const facts = resume.approvals.valid[0].facts;
  assert.deepEqual(Object.keys(facts), FACT_KEYS);
  assert.equal(facts.kind, 'approval');
  assert.equal(facts.scope, 'A');
  assert.equal(facts.digest, planSha);
  assert.equal(facts.applicability, 'applicable');
  assert.equal(facts.supersession.supersededBy, null);

  const { brief } = buildResumeBrief(ws.root, ID);
  assert.match(brief, /native authorization: not inherited/);
  assert.match(brief, /facts: kind=approval/);
  assert.match(brief, /revision=not-recorded/);
});

nodeTest('AF-04.5 the Explorer decisions carry the facts instead of re-deriving them', t => {
  const ws = workspace(t);
  ws.timeline(plan);
  ws.put(`${ITEM}/final-owner-report.md`, 'residual recorded here');
  const decisions = readOwnerDecisions(ws.root);
  const gate = decisions.categories.find(category => category.key === 'gate').entries[0];
  assert.equal(gate.facts.kind, 'gate-awaiting-approval');
  assert.equal(gate.facts.digest, planSha);
  assert.equal(gate.facts.applicability, 'pending');
  assert.equal(gate.facts.scope, 'A');
  const residual = decisions.categories.find(category => category.key === 'residual').entries[0];
  assert.equal(residual.facts.kind, 'residual-owner-decision');
  assert.equal(residual.facts.scope, null, 'the report carries no scope, so none is displayed');
  assert.match(factsLine(residual.facts), new RegExp(`scope=${MISSING}`));
});
