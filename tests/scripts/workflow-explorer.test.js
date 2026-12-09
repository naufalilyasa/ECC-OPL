'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { readItems, readItem } = require('../../scripts/lib/workflow-explorer');
const { startExplorer } = require('../../scripts/workflow-explorer');

const ID = 'WI-20261209-001-explorer-test';
const LEGACY = 'WI-20261128-001-legacy-test';
const PREFIX = `.ecc-opl/work-items/${ID}`;
const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, data) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
    return file;
  };
  put(`${PREFIX}/manifest.json`, { id: ID, title: '<local evidence>', status: 'active' });
  put(`.ecc-opl/work-items/${LEGACY}/manifest.json`, { id: LEGACY, slug: 'legacy-test', status: 'closed' });
  put(`${PREFIX}/deliveries.json`, { version: 1, receipts: [{ work_item: ID, disposition: 'committed' }] });
  put(`${PREFIX}/progress.json`, { acceptance: { acceptance: 'PASS', verificationStatus: 'EXECUTION_ONLY' } });
  put(`${PREFIX}/plan/spec.md`, '# Current contents');
  put(`${PREFIX}/timeline.jsonl`, [
    { artifact: 'prd', event_id: 'prd' },
    { artifact: 'plan', path: `${PREFIX}/plan/spec.md`, revision: 'r1', event_id: 'r1', plan_sha256: DIGEST_A },
    { artifact: 'plan', revision: 'r2', supersedes: 'r1', amends: DIGEST_A, plan_sha256: DIGEST_B },
    { artifact: 'red', workflow: 'tdd', plan_sha256: DIGEST_B, outcome: 'fail' },
    { artifact: 'review', plan_sha256: DIGEST_B, outcome: 'pass' },
    { artifact: 'approval', plan_sha256: DIGEST_B, outcome: 'pass' },
    { artifact: 'evidence', path: `${PREFIX}/evidence/fixture.json` },
  ].map(event => JSON.stringify(event)).join('\n'));
  put(`${PREFIX}/evidence/fixture.json`, { syntheticEvidence: true, verificationStatus: 'PASS_VERIFIED', verdict: 'DELIVERY_VERIFIED' });
  return { root, put };
}

test('reads literal status and receipt presence without promoting fixture results', t => {
  const { root } = workspace(t);
  const { items } = readItems(root);
  assert.equal(items.length, 2);
  const item = items.find(item => item.id === ID);
  assert.equal(item.status, 'active');
  assert.equal(item.verificationStatus, 'EXECUTION_ONLY');
  assert.equal(item.acceptance, 'PASS');
  assert.equal(item.delivery, 'recorded');
  assert.equal(items.find(row => row.id === LEGACY).verificationStatus, null);
  const detail = readItem(root, ID);
  assert.equal(detail.rows.find(row => row.source.endsWith('/fixture.json')).kind, 'Supporting evidence');
  assert.equal(detail.rows.find(row => row.kind === 'Delivery receipt').status, 'committed');
});

test('separates a stored synthetic run from the real item receipt and status', t => {
  const { root, put } = workspace(t);
  const evidence = `${PREFIX}/evidence/integrated-acceptance`;
  put(`${PREFIX}/progress.json`, { workItem: ID, derivedFrom: 'timeline.jsonl' });
  put(`${PREFIX}/timeline.jsonl`, [
    { artifact: 'report', workflow: 'verify', outcome: 'pass', note: 'Fixture: PASS_VERIFIED',
      path: `${PREFIX}/integrated-acceptance.md` },
    { artifact: 'evidence', path: `${evidence}/acceptance-verified.json`, verificationStatus: 'PASS_VERIFIED' },
  ].map(event => JSON.stringify(event)).join('\n'));
  put(`${evidence}/acceptance-verified.json`, { acceptance: 'PASS', verificationStatus: 'PASS_VERIFIED' });
  put(`${evidence}/result.json`, { syntheticEvidence: true, workItem: LEGACY,
    checks: { acceptance: { matching: 'PASS_VERIFIED', noIdentities: 'PASS_REPORTED' }, delivery: 'DELIVERY_VERIFIED' } });
  const item = readItem(root, ID);
  assert.equal(item.verificationStatus, null);
  assert.equal(item.acceptance, null);
  assert.equal(item.delivery, 'recorded');
  assert.equal(item.rows.find(row => row.kind === 'Delivery receipt').data.verdict, undefined);
  const supporting = item.rows.find(row => row.source === `${evidence}/result.json`);
  assert.equal(supporting.kind, 'Fixture evidence');
  assert.equal(supporting.data.checks.acceptance.matching, 'PASS_VERIFIED');
  assert.equal(supporting.data.checks.delivery, 'DELIVERY_VERIFIED');
});

test('reports literal values from typed acceptance events and delivery records', t => {
  const { root, put } = workspace(t);
  put(`${PREFIX}/timeline.jsonl`, [
    { artifact: 'acceptance', acceptance: 'PASS', verificationStatus: 'PASS_REPORTED' },
    { artifact: 'acceptance', acceptance: 'PASS', verificationStatus: 'PASS_VERIFIED' },
    { artifact: 'acceptance', acceptance: 'PASS', verificationStatus: 'EXECUTION_ONLY', syntheticEvidence: true },
  ].map(event => JSON.stringify(event)).join('\n'));
  const receipts = ['DELIVERY_VERIFIED', 'DELIVERY_UNVERIFIABLE', 'DELIVERY_MISMATCH'];
  put(`${PREFIX}/deliveries.json`, { version: 1, receipts: receipts.map(verdict => ({ work_item: ID, disposition: 'committed', verdict })) });
  const item = readItem(root, ID);
  assert.equal(item.verificationStatus, 'PASS_VERIFIED');
  assert.equal(item.acceptanceSource, `${PREFIX}/timeline.jsonl:2`);
  assert.deepEqual(item.rows.filter(row => row.kind === 'Delivery receipt').map(row => row.data.verdict), receipts);
});

test('links only recorded lineage, keeps physical line numbers and exposes source content', t => {
  const { root } = workspace(t);
  const { rows } = readItem(root, ID);
  const r1 = rows.find(row => row.revision === 'r1');
  const r2 = rows.find(row => row.revision === 'r2');
  assert.equal(r2.parent, r1.key);
  assert.equal(r2.source, `${PREFIX}/timeline.jsonl:3`);
  assert.equal(r1.supersededBy, r2.key);
  assert.equal(r2.approvedBy, rows.find(row => row.kind === 'Approval').key);
  assert.equal(rows.find(row => row.kind === 'TDD / test').parent, r2.key);
  assert.equal(r1.file.text, '# Current contents');
  assert.equal(rows.find(row => row.kind === 'PRD').parent, null);
});

test('partial reads keep valid records and do not turn unreadable receipts into absent receipts', t => {
  const { root, put } = workspace(t);
  put(`${PREFIX}/timeline.jsonl`, '\ninvalid\n{"artifact":"review"}\n');
  put(`${PREFIX}/deliveries.json`, '{broken');
  const detail = readItem(root, ID);
  assert.equal(detail.delivery, 'unavailable');
  assert(detail.issues.some(issue => issue.includes('timeline.jsonl:2')));
  assert(detail.rows.some(row => row.source.endsWith('timeline.jsonl:3')));
  assert.equal(readItem(root, 'not-an-item'), null);
});

test('only previews regular text inside the selected item', t => {
  const { root, put } = workspace(t);
  const outside = put('outside.md', 'outside content');
  const folder = path.join(root, PREFIX, 'evidence');
  fs.symlinkSync(outside, path.join(folder, 'outside.md'));
  fs.symlinkSync(root, path.join(folder, 'linked'));
  put(`${PREFIX}/timeline.jsonl`, [
    '../outside.md', `${PREFIX}/evidence/outside.md`, `${PREFIX}/evidence/linked/outside.md`,
  ].map(path => JSON.stringify({ artifact: 'evidence', path })).join('\n'));
  const detail = readItem(root, ID);
  assert.equal(detail.rows.filter(row => row.kind === 'Evidence').length, 3);
  assert(!detail.rows.some(row => row.file?.text));
  assert(!JSON.stringify(detail).includes('outside content'));
});

test('serves escaped interactive tree and sortable table via read-only loopback', async t => {
  const { root } = workspace(t);
  const server = startExplorer({ root, port: 0 });
  t.after(() => server.close());
  await once(server, 'listening');
  assert.equal(server.address().address, '127.0.0.1');
  const base = `http://127.0.0.1:${server.address().port}`;
  const index = await fetch(base);
  assert.equal(index.status, 200);
  assert.match(await index.text(), /legacy-test/);
  const head = await fetch(base, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const stylesheet = await fetch(`${base}/explorer.css`);
  assert.match(stylesheet.headers.get('content-type'), /^text\/css/);
  const tree = await fetch(`${base}/?item=${ID}`);
  assert.match(tree.headers.get('content-security-policy'), /default-src 'none'/);
  const html = await tree.text();
  assert.match(html, /EXECUTION_ONLY/);
  assert.match(html, /&lt;local evidence&gt;/);
  assert.match(html, /<details/);
  assert.match(html, /Superseded/);
  assert.match(html, /Approved/);
  const table = await fetch(`${base}/?item=${ID}&view=table&sort=source&dir=desc`);
  const flat = await table.text();
  assert.match(flat, /aria-sort="descending"/);
  assert.match(flat, /plan\/spec.md/);
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  assert.equal((await fetch(base, { headers: { Origin: 'https://example.test' } })).status, 403);
  assert.equal((await fetch(`${base}/?item=unknown`)).status, 404);
  assert.equal((await fetch(`${base}/other`)).status, 404);
});

test('distinguishes an empty workspace from receipt and status records', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-empty-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const server = startExplorer({ root, port: 0 });
  t.after(() => server.close());
  await once(server, 'listening');
  const index = await fetch(`http://127.0.0.1:${server.address().port}`);
  assert.match(await index.text(), /No work items available/);
});
