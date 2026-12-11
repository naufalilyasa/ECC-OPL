'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { readTraceabilityMatrix } = require('../../scripts/lib/workflow-explorer');
const { startExplorer } = require('../../scripts/workflow-explorer');

// Synthetic workspaces that lock the traceability linking rules. Real-data dogfood
// numbers are reported separately from the recorded WI-20261209-004 fixture.

function put(root, relative, data) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return file;
}

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-trace-'));
}

function manifest(root, id, extra = {}) {
  put(root, `.ecc-opl/work-items/${id}/manifest.json`, { id, title: id, status: 'active', ...extra });
}

function timeline(root, id, events) {
  put(root, `.ecc-opl/work-items/${id}/timeline.jsonl`, events.map(event => JSON.stringify(event)).join('\n'));
}

const P2 = 'WI-20261210-201-p2-item';
const PLAN = 'WI-20261210-202-plan-item';
const LEGACY = 'WI-20261210-203-legacy-item';
const FIXTURE = 'WI-20261210-204-fixture-item';

function find(matrix, id) {
  return matrix.items.find(item => item.id === id);
}

test('AUD-04 changed current digest never inherits historical PASS_VERIFIED', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, P2);
  const current = 'd'.repeat(64);
  put(root, `.ecc-opl/work-items/${P2}/plan/requirements.json`, {
    requirements: [{ id: 'REQ-1', contentSha256: current, content: 'amended requirement' }],
  });
  timeline(root, P2, [
    { artifact: 'green', requirement_id: 'REQ-1', requirement_sha256: 'a'.repeat(64),
      test_sha256: 'b'.repeat(64), implementation_sha256: 'c'.repeat(64), verificationStatus: 'PASS_VERIFIED' },
    { artifact: 'evidence', requirement_id: 'REQ-1' },
  ]);
  const row = find(readTraceabilityMatrix(root), P2).rows[0];
  assert.equal(row.requirementSha256, current);
  assert.equal(row.verificationStatus, null);
  assert.ok(row.history.some(event => event.verificationStatus === 'PASS_VERIFIED'));
});

test('requirement recorded with test + verificationStatus links without invention', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, P2);
  timeline(root, P2, [
    {
      artifact: 'acceptance', workflow: 'verify', event_id: 'verify-1', outcome: 'pass',
      requirement_id: 'REQ-1', requirement_sha256: 'a'.repeat(64), test_sha256: 'b'.repeat(64),
      implementation_sha256: 'c'.repeat(64), path: `${P2}/evidence/verification.json`,
      verificationStatus: 'PASS_VERIFIED',
    },
  ]);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, P2);
  assert.equal(item.rows.length, 1);
  const row = item.rows[0];
  assert.equal(row.requirementId, 'REQ-1');
  assert.equal(row.test.sha256, 'b'.repeat(64));
  assert.equal(row.evidence.path, `${P2}/evidence/verification.json`);
  assert.equal(row.verificationStatus, 'PASS_VERIFIED');
  assert.equal(item.summary.requirements, 1);
  assert.equal(item.summary.linkedTestOrStatus, 1);
  assert.equal(item.summary.gaps, 0);
});

test('a requirement with no recorded test/status shows labelled gaps, never a guessed link', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, P2);
  timeline(root, P2, [
    { artifact: 'acceptance', workflow: 'verify', event_id: 'verify-1', outcome: 'pass', requirement_id: 'REQ-2' },
  ]);

  const matrix = readTraceabilityMatrix(root);
  const row = find(matrix, P2).rows[0];
  assert.equal(row.requirementId, 'REQ-2');
  assert.equal(row.test, null, 'no test identity recorded -> gap');
  assert.equal(row.verificationStatus, null, 'no status recorded -> gap');
  assert.equal(find(matrix, P2).summary.gaps, 1);
});

test('a requirement parsed from an on-disk plan/PRD file is a requirement row with honest test/status gaps', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, PLAN);
  put(root, `.ecc-opl/work-items/${PLAN}/plan/spec.md`, '| IS-1 | The system SHALL do the thing. [REQ:REQ-9] |\n');
  timeline(root, PLAN, [
    { artifact: 'plan', event_id: 'plan-1', outcome: 'pass', path: `.ecc-opl/work-items/${PLAN}/plan/spec.md` },
  ]);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, PLAN);
  assert.equal(item.rows.length, 1);
  const row = item.rows[0];
  assert.equal(row.requirementId, 'REQ-9');
  assert.equal(row.recordedIn, 'plan/PRD file (parsed requirements)');
  assert.equal(row.test, null);
  assert.equal(row.verificationStatus, null);
  assert.equal(item.summary.requirements, 1);
  assert.equal(item.summary.gaps, 1);
});

test('requirement identity recorded on a non-acceptance event is not discarded by its label', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, P2);
  timeline(root, P2, [
    {
      artifact: 'report', workflow: 'review', event_id: 'review-1', outcome: 'pass',
      requirement_id: 'REQ-R1', requirement_sha256: 'a'.repeat(64),
      test_sha256: 'b'.repeat(64), implementation_sha256: 'c'.repeat(64),
      path: `${P2}/review/report.md`,
    },
  ]);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, P2);
  assert.equal(item.rows.length, 1);
  assert.equal(item.rows[0].requirementId, 'REQ-R1');
  assert.equal(item.rows[0].recordedIn, 'timeline.jsonl (report event)');
  assert.equal(item.rows[0].test.sha256, 'b'.repeat(64));
  assert.equal(item.summary.linkedTestOrStatus, 1);
});

test('a generated plan/requirements.json is a first-class identity source and never doubles an event row', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, PLAN);
  put(root, `.ecc-opl/work-items/${PLAN}/plan/requirements.json`, {
    version: 1,
    planSha256: 'd'.repeat(64),
    requirements: [
      { id: 'REQ-A', kind: 'acceptance', content: 'A holds.', contentSha256: 'e'.repeat(64) },
      { id: 'REQ-B', kind: 'acceptance', content: 'B holds.', contentSha256: 'f'.repeat(64) },
    ],
  });
  timeline(root, PLAN, [
    { artifact: 'tdd', workflow: 'tdd', event_id: 'green-1', outcome: 'pass', requirement_id: 'REQ-A', test_sha256: 'b'.repeat(64) },
  ]);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, PLAN);
  assert.equal(item.summary.requirements, 2, 'identity file adds only the unrecorded requirement');
  const byId = Object.fromEntries(item.rows.map(row => [row.requirementId, row]));
  assert.equal(byId['REQ-A'].recordedIn, 'timeline.jsonl (tdd event)');
  assert.equal(byId['REQ-B'].recordedIn, 'plan/requirements.json');
  assert.equal(byId['REQ-B'].test, null);
});

test('a later bookkeeping event for the same requirement never erases a verified relation', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, P2);
  timeline(root, P2, [
    {
      artifact: 'green', event_id: 'green-1', outcome: 'pass', requirement_id: 'REQ-R1',
      test_sha256: 'b'.repeat(64), implementation_sha256: 'c'.repeat(64),
    },
    { artifact: 'green', event_id: 'bookkeeping', outcome: 'pass', requirement_id: 'REQ-R1' },
  ]);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, P2);
  assert.equal(item.rows.length, 1, 'one relation per requirement id');
  assert.equal(item.rows[0].test.sha256, 'b'.repeat(64));
  assert.equal(item.rows[0].implementation.sha256, 'c'.repeat(64));
  assert.equal(item.summary.linkedTestOrStatus, 1);
});

test('legacy item with no recorded requirement identity shows an honest summary note and no fabricated rows', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, LEGACY);
  timeline(root, LEGACY, [{ artifact: 'prd', event_id: 'prd-1', outcome: 'pass', path: '.ecc-opl/work-items/' + LEGACY + '/prd.md' }]);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, LEGACY);
  assert.equal(item.rows.length, 0, 'no requirement identity -> no fabricated rows');
  assert.match(item.summary.note, /No requirement identity recorded/);
  assert.equal(item.summary.requirements, 0);
});

test('an item whose plan is referenced but absent from disk is an honest gap, not a guess', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, PLAN);
  timeline(root, PLAN, [
    { artifact: 'plan', event_id: 'plan-1', outcome: 'pass', path: `.ecc-opl/work-items/${PLAN}/plan/gone.md` },
  ]);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, PLAN);
  assert.equal(item.rows.length, 0, 'a gone plan file is never parsed from a guess');
  assert.match(item.summary.note, /No requirement identity recorded/);
});

test('a synthetic integrated-acceptance fixture is reported separately and never merged into item status', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, FIXTURE);
  timeline(root, FIXTURE, []);
  put(root, `.ecc-opl/work-items/${FIXTURE}/evidence/integrated-acceptance/result.json`, {
    syntheticEvidence: true,
    checks: { acceptance: { matching: 'PASS_VERIFIED', noIdentities: 'PASS_REPORTED' } },
    status: 'PASS',
  });
  put(root, `.ecc-opl/work-items/${FIXTURE}/evidence/integrated-acceptance/fixture-item/timeline.jsonl`, `${JSON.stringify({
    artifact: 'acceptance', workflow: 'verify', event_id: 'integrated-pass', outcome: 'pass',
    requirement_id: 'INTEGRATED-1', requirement_sha256: 'a'.repeat(64), test_sha256: 'b'.repeat(64),
    implementation_sha256: 'c'.repeat(64), path: 'verification.json',
  })}\n`);

  const matrix = readTraceabilityMatrix(root);
  const item = find(matrix, FIXTURE);
  assert.equal(item.rows.length, 0, 'fixture rows are not merged into the item\'s own rows');
  assert.equal(item.summary.requirements, 0);
  assert.ok(item.fixture, 'fixture is reported as a separate block');
  assert.equal(item.fixture.syntheticEvidence, true);
  assert.equal(item.fixture.rows.length, 1);
  assert.equal(item.fixture.rows[0].requirementId, 'INTEGRATED-1');
  assert.equal(item.fixture.rows[0].test.sha256, 'b'.repeat(64));
  assert.deepEqual(
    item.fixture.recordedStatuses.map(entry => entry.value).sort(),
    ['PASS_REPORTED', 'PASS_VERIFIED'],
  );
  assert.equal(item.verificationStatus, null, 'fixture status never becomes the item status');
});

test('traceability matrix renders over HTTP 200 on loopback with gaps and fixture labelled', async t => {
  const root = makeRoot();
  t.after(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  manifest(root, P2);
  timeline(root, P2, [
    {
      artifact: 'acceptance', workflow: 'verify', event_id: 'verify-1', outcome: 'pass',
      requirement_id: 'REQ-1', test_sha256: 'b'.repeat(64), path: 'evidence/verification.json',
      verificationStatus: 'PASS_VERIFIED',
    },
  ]);
  manifest(root, LEGACY);
  timeline(root, LEGACY, []);

  const server = startExplorer({ root, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/?view=traceability`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Matriks ketertelusuran persyaratan/);
  assert.match(html, new RegExp(P2));
  assert.match(html, /Lulus dan terverifikasi/);
  assert.match(html, new RegExp(LEGACY));
  assert.match(html, /Belum ada identitas persyaratan yang terekam/);
  assert.match(html, /no recorded test|no recorded status|Belum tercatat/);
  assert.match(html, /Hanya-baca · lokal/);
});

// AR1-03: digestless bookkeeping must not erase a KNOWN identity and resurrect an
// earlier PASS as current. With no plan/requirements.json the current identity is
// unknowable, so nothing is current — and that must be visible to the owner.
test('AR1-03 digestless bookkeeping leaves identity UNKNOWN rather than showing historical PASS as current', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'WI-20261211-905-digestless-bookkeeping';
  manifest(root, id);
  timeline(root, id, [
    { artifact: 'green', requirement_id: 'REQ-1', requirement_sha256: 'a'.repeat(64),
      test_sha256: 'c'.repeat(64), implementation_sha256: 'd'.repeat(64), verificationStatus: 'PASS_VERIFIED' },
    { artifact: 'plan', amends: true, requirement_id: 'REQ-1', requirement_sha256: 'b'.repeat(64) },
    { artifact: 'evidence', requirement_id: 'REQ-1' },
  ]);
  const row = find(readTraceabilityMatrix(root), id).rows.find(entry => entry.requirementId === 'REQ-1');
  assert.ok(row, 'the requirement row is present');
  assert.equal(row.requirementSha256, null, 'the current identity is unknown');
  assert.equal(row.verificationStatus, null, 'historical PASS must not read as the current status');
  assert.equal(row.identityState, 'UNKNOWN');
  assert.ok(row.history.length >= 3, 'the full history is retained');
  assert.ok(row.history.some(entry => entry.verificationStatus === 'PASS_VERIFIED'), 'history keeps the historical PASS');
});

test('AR1-03 the unknown identity is rendered in the Matrix, not only in the data model', async t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'WI-20261211-906-digestless-render';
  manifest(root, id);
  timeline(root, id, [
    { artifact: 'green', requirement_id: 'REQ-1', requirement_sha256: 'a'.repeat(64),
      test_sha256: 'c'.repeat(64), implementation_sha256: 'd'.repeat(64), verificationStatus: 'PASS_VERIFIED' },
    { artifact: 'plan', amends: true, requirement_id: 'REQ-1', requirement_sha256: 'b'.repeat(64) },
    { artifact: 'evidence', requirement_id: 'REQ-1' },
  ]);
  const server = startExplorer({ root, port: 0 });
  t.after(() => server.close());
  await once(server, 'listening');
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/?view=traceability`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, new RegExp(id));
  assert.match(html, /data-identity="UNKNOWN"/);
});

// R1-F05: a relation is attributed to the event that recorded it. A later
// bookkeeping event for the same requirement must not lend its path or source to a
// relation it did not record.
test('R1-F05 a relation cites the event that recorded it, not later bookkeeping', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  manifest(root, P2);
  const d = 'a'.repeat(64);
  timeline(root, P2, [
    {
      artifact: 'acceptance', workflow: 'verify', event_id: 'verify-1', outcome: 'pass',
      requirement_id: 'REQ-1', requirement_sha256: d, test_sha256: 'b'.repeat(64),
      implementation_sha256: 'c'.repeat(64), path: `${P2}/evidence/verification.json`,
      verificationStatus: 'PASS_VERIFIED',
    },
    {
      artifact: 'evidence', event_id: 'bookkeeping', requirement_id: 'REQ-1',
      requirement_sha256: d, path: `${P2}/evidence/later-note.json`,
    },
  ]);
  const row = find(readTraceabilityMatrix(root), P2).rows[0];
  assert.equal(row.test.sha256, 'b'.repeat(64));
  assert.equal(
    row.evidence.path,
    `${P2}/evidence/verification.json`,
    'evidence must come from the verifying event, not the later note',
  );
  assert.equal(row.recordedIn, 'timeline.jsonl (acceptance event)');
  assert.equal(row.relationBasis, 'digest-matched');
});

// R1-F05: a row with no digest identity is labelled as the latest recorded
// relation in the Matrix, never presented as a digest-verified current relation.
test('R1-F05 a legacy row is labelled the latest recorded relation in the Matrix', async t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'WI-20261211-908-legacy-relation';
  manifest(root, id);
  timeline(root, id, [
    { artifact: 'green', requirement_id: 'REQ-1', test_sha256: 'b'.repeat(64), implementation_sha256: 'c'.repeat(64) },
  ]);
  const row = find(readTraceabilityMatrix(root), id).rows[0];
  assert.equal(row.identityState, 'LEGACY');
  assert.equal(row.relationBasis, 'latest recorded relation');

  const server = startExplorer({ root, port: 0 });
  t.after(() => server.close());
  await once(server, 'listening');
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/?view=traceability`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /data-identity="LEGACY"/);
});
