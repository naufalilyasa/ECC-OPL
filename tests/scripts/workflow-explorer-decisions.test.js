'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { readOwnerDecisions } = require('../../scripts/lib/workflow-explorer');
const { startExplorer } = require('../../scripts/workflow-explorer');

// Synthetic workspaces that lock the documented detection heuristics for each
// category. Nothing here touches the real .ecc-opl.

function put(root, relative, data) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return file;
}

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-decision-'));
}

test('AUD-05 unsuccessful or unbound approvals never hide a pending gate', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'WI-20261211-901-approval-control';
  item(root, id);
  for (const approval of [
    { outcome: 'fail', plan_sha256: 'a'.repeat(64) },
    { outcome: 'pass', plan_sha256: 'b'.repeat(64) },
    { outcome: 'pass', approval_kind: 'PRD', plan_sha256: 'a'.repeat(64) },
    { outcome: 'pass', workflow: 'tdd', plan_sha256: 'a'.repeat(64) },
  ]) {
    timeline(root, id, [
      { artifact: 'plan', workflow: 'plan', event_id: 'pending', outcome: 'pending_approval', plan_sha256: 'a'.repeat(64) },
      { artifact: 'approval', workflow: 'plan', event_id: 'approval', ...approval },
    ]);
    const gates = entries(readOwnerDecisions(root), 'gate');
    assert.ok(gates.some(entry => entry.id === id), JSON.stringify(approval));
  }
});

// AR1-04 (AUD-05): two absent digests are not an identity match. A legacy
// digestless gate must stay visible, never be silently resolved.
test('AR1-04 a digestless approval does not resolve a digestless gate', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'WI-20261211-902-legacy-gate';
  item(root, id);
  timeline(root, id, [
    { artifact: 'plan', workflow: 'plan', event_id: 'pending', outcome: 'pending_approval' },
    { artifact: 'approval', workflow: 'plan', event_id: 'approval', outcome: 'pass' },
  ]);
  const gates = entries(readOwnerDecisions(root), 'gate');
  assert.ok(gates.some(entry => entry.id === id), 'null === null must not resolve the gate');
});

// AR1-04: `supersedes` ON an approval means it replaces an earlier event; it does
// not mean the approval is itself superseded. Direction must not be inverted.
test('AR1-04 supersedes on an approval does not invert the relation', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sha = 'a'.repeat(64);

  const opened = 'WI-20261211-903-supersedes-carrier';
  item(root, opened);
  timeline(root, opened, [
    { artifact: 'plan', workflow: 'plan', event_id: 'pending', outcome: 'pending_approval', plan_sha256: sha },
    { artifact: 'approval', workflow: 'plan', event_id: 'approval', outcome: 'pass', plan_sha256: sha, supersedes: 'earlier' },
  ]);
  assert.ok(!entries(readOwnerDecisions(root), 'gate').some(entry => entry.id === opened),
    'an approval that supersedes an earlier event still opens the gate');

  const superseded = 'WI-20261211-904-superseded-approval';
  item(root, superseded);
  timeline(root, superseded, [
    { artifact: 'plan', workflow: 'plan', event_id: 'pending', outcome: 'pending_approval', plan_sha256: sha },
    { artifact: 'approval', workflow: 'plan', event_id: 'approval', outcome: 'pass', plan_sha256: sha },
    { artifact: 'evidence', workflow: 'plan', event_id: 'late', supersedes: 'approval' },
  ]);
  assert.ok(entries(readOwnerDecisions(root), 'gate').some(entry => entry.id === superseded),
    'a later event that supersedes the approval closes the gate again');
});

function item(root, id, { status = 'active', title = id } = {}) {
  put(root, `.ecc-opl/work-items/${id}/manifest.json`, { id, title, status });
}

function timeline(root, id, events) {
  put(root, `.ecc-opl/work-items/${id}/timeline.jsonl`, events.map(event => JSON.stringify(event)).join('\n'));
}

const GATE = 'WI-20261210-101-gate-item';
const GATE_OPEN = 'WI-20261210-102-gate-opened';
const PARTIAL = 'WI-20261210-103-partial-item';
const REPORT_PARTIAL = 'WI-20261210-104-report-partial';
const RESIDUAL = 'WI-20261210-105-residual-item';
const CLOSED = 'WI-20261210-106-closed-item';
const CLEAN = 'WI-20261210-107-clean-item';

function entries(decisions, key) {
  return decisions.categories.find(category => category.key === key).entries;
}

test('gate-awaiting-approval: pending_approval with no later approval is surfaced; an approval opens the gate', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  item(root, GATE);
  timeline(root, GATE, [
    { artifact: 'plan', event_id: 'plan-1', outcome: 'pending_approval' },
  ]);
  item(root, GATE_OPEN);
  timeline(root, GATE_OPEN, [
    { artifact: 'plan', workflow: 'plan', event_id: 'plan-1', outcome: 'pending_approval', plan_sha256: 'a'.repeat(64) },
    { artifact: 'approval', workflow: 'plan', event_id: 'appr-1', outcome: 'pass', plan_sha256: 'a'.repeat(64) },
  ]);

  const decisions = readOwnerDecisions(root);
  const gate = entries(decisions, 'gate');
  const ids = gate.map(entry => entry.id);
  assert.ok(ids.includes(GATE), 'pending gate with no approval is surfaced');
  assert.ok(!ids.includes(GATE_OPEN), 'a recorded approval bound to the same governing workflow and plan identity opens the gate');
  const entry = gate.find(candidate => candidate.id === GATE);
  assert.equal(entry.category, 'gate-awaiting-approval');
  assert.match(entry.reason, /pending_approval/);
  assert.equal(entry.evidence.text, 'outcome: pending_approval');
  assert.match(entry.source, /timeline\.jsonl:1$/, 'entry cites the source file and line');
});

// R1-F05 (AUD-05): a missing governing workflow is not a match. An approval that
// names no governing workflow must not silently resolve a gate that names none
// either — the relation is unknown, so the gate stays fail-visible.
test('R1-F05 an approval with no governing workflow does not open a gate with none', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'WI-20261211-907-workflowless-gate';
  item(root, id);
  timeline(root, id, [
    { artifact: 'plan', event_id: 'pending', outcome: 'pending_approval', plan_sha256: 'a'.repeat(64) },
    { artifact: 'approval', event_id: 'approval', outcome: 'pass', plan_sha256: 'a'.repeat(64) },
  ]);
  const gates = entries(readOwnerDecisions(root), 'gate');
  assert.ok(
    gates.some(entry => entry.id === id),
    'a workflowless approval must not resolve a workflowless gate',
  );
});

test('partial-blocked-status: a recorded partial/blocked outcome and a report PARTIAL declaration both surface', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  item(root, PARTIAL);
  timeline(root, PARTIAL, [
    { artifact: 'report', event_id: 'rep-1', outcome: 'partial' },
  ]);
  item(root, REPORT_PARTIAL);
  timeline(root, REPORT_PARTIAL, [{ artifact: 'plan', event_id: 'plan-1', outcome: 'pass' }]);
  put(root, `.ecc-opl/work-items/${REPORT_PARTIAL}/final-owner-report.md`, '# Report\n\n**Status: PARTIAL — some parity not reached.**\n');

  const decisions = readOwnerDecisions(root);
  const partial = entries(decisions, 'partial');
  const ids = partial.map(entry => entry.id);
  assert.ok(ids.includes(PARTIAL), 'recorded partial outcome surfaces');
  assert.ok(ids.includes(REPORT_PARTIAL), 'report Status: PARTIAL declaration surfaces');
  const fromTimeline = partial.find(entry => entry.id === PARTIAL);
  assert.equal(fromTimeline.evidence.text, 'outcome: partial');
  assert.match(fromTimeline.source, /timeline\.jsonl/);
  const fromReport = partial.find(entry => entry.id === REPORT_PARTIAL);
  assert.equal(fromReport.evidence.text, 'Status: PARTIAL');
  assert.match(fromReport.source, /final-owner-report\.md$/);
});

test('residual-owner-decision: an owner-decision marker in the report surfaces', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  item(root, RESIDUAL);
  timeline(root, RESIDUAL, [{ artifact: 'plan', event_id: 'plan-1', outcome: 'pass' }]);
  put(root, `.ecc-opl/work-items/${RESIDUAL}/final-owner-report.md`, '## Limitations\n- NEEDS-OWNER-DECISION: whether to automate this.\n');

  const decisions = readOwnerDecisions(root);
  const residual = entries(decisions, 'residual');
  const entry = residual.find(candidate => candidate.id === RESIDUAL);
  assert.ok(entry, 'owner-decision marker surfaces');
  assert.equal(entry.category, 'residual-owner-decision');
  assert.equal(entry.evidence.text, 'NEEDS-OWNER-DECISION');
  assert.match(entry.source, /final-owner-report\.md$/);
});

test('no fabricated entries: an item with no decision data appears in no category', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  item(root, CLEAN);
  timeline(root, CLEAN, [
    { artifact: 'plan', event_id: 'plan-1', outcome: 'pass' },
    { artifact: 'approval', event_id: 'appr-1', outcome: 'pass' },
  ]);

  const decisions = readOwnerDecisions(root);
  for (const category of decisions.categories) {
    assert.ok(!category.entries.some(entry => entry.id === CLEAN), `${category.key} has no fabricated entry for a clean item`);
  }
  assert.equal(decisions.items.scanned, 1);
});

test('empty categories are reported honestly, not fabricated', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  item(root, CLEAN);
  timeline(root, CLEAN, [{ artifact: 'plan', event_id: 'plan-1', outcome: 'pass' }]);

  const decisions = readOwnerDecisions(root);
  for (const category of decisions.categories) {
    assert.deepEqual(category.entries, [], `${category.key} is empty with no data`);
  }
});

test('closed items are excluded from the owner-decision categories', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  item(root, CLOSED, { status: 'closed' });
  timeline(root, CLOSED, [
    { artifact: 'plan', event_id: 'plan-1', outcome: 'pending_approval' },
    { artifact: 'report', event_id: 'rep-1', outcome: 'blocked' },
  ]);
  put(root, `.ecc-opl/work-items/${CLOSED}/final-owner-report.md`, '**Status: BLOCKED** but the item is closed.\n');

  const decisions = readOwnerDecisions(root);
  for (const category of decisions.categories) {
    assert.ok(!category.entries.some(entry => entry.id === CLOSED), `${category.key} excludes a closed item`);
  }
});

test('status is shown verbatim from the file, not paraphrased or scored', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  item(root, REPORT_PARTIAL);
  timeline(root, REPORT_PARTIAL, [{ artifact: 'plan', event_id: 'plan-1', outcome: 'pass' }]);
  const marker = 'Status: PARTIAL — rlogic fixed; cc-reminder inert until owner decides';
  put(root, `.ecc-opl/work-items/${REPORT_PARTIAL}/final-owner-report.md`, `# R\n\n**${marker}**\n`);

  const decisions = readOwnerDecisions(root);
  const entry = entries(decisions, 'partial').find(candidate => candidate.id === REPORT_PARTIAL);
  assert.equal(entry.evidence.text, 'Status: PARTIAL');
});

test('decision view renders over HTTP 200 on loopback and links each entry to its source', async t => {
  const root = makeRoot();
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  item(root, GATE);
  timeline(root, GATE, [{ artifact: 'plan', event_id: 'plan-1', outcome: 'pending_approval' }]);
  item(root, RESIDUAL);
  timeline(root, RESIDUAL, [{ artifact: 'plan', event_id: 'plan-1', outcome: 'pass' }]);
  put(root, `.ecc-opl/work-items/${RESIDUAL}/final-owner-report.md`, 'residual: awaiting owner decision.\n');

  const server = startExplorer({ root, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/?view=decisions`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Keputusan owner/);
  assert.match(html, /Gerbang menunggu persetujuan/);
  assert.match(html, /pending_approval/);
  assert.match(html, /timeline\.jsonl:1/);
  assert.match(html, new RegExp(GATE));
  assert.match(html, /Sisa pekerjaan menunggu keputusan owner/);
  assert.match(html, new RegExp(RESIDUAL));
  // Every entry carries its source file path.
  assert.match(html, /final-owner-report\.md/);
  // Read-only marker stays present.
  assert.match(html, /Hanya-baca · lokal/);
});
