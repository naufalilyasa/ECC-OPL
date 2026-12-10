'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startExplorer } = require('../../scripts/workflow-explorer');

const ALPHA = 'WI-20261209-201-ux2-alpha';
const BETA = 'WI-20261209-202-ux2-beta';
const FIXTURE = 'WI-20261209-203-ux2-fixture';
const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const DIGEST_C = 'c'.repeat(64);

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-ux2-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, data) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
    return file;
  };
  const prefix = id => `.ecc-opl/work-items/${id}`;

  put(`${prefix(ALPHA)}/manifest.json`, { id: ALPHA, title: 'Alpha UX2', status: 'active', workflows: ['plan', 'tdd'] });
  put(`${prefix(ALPHA)}/progress.json`, {
    workItem: ALPHA, acceptance: { acceptance: 'PASS', verificationStatus: 'PASS_VERIFIED' },
  });
  put(`${prefix(ALPHA)}/plan/requirements.json`, {
    version: 1,
    planSha256: DIGEST_A,
    requirements: [
      { id: 'REQ-A1', kind: 'ideal-state', content: 'Alpha must render humanly.', contentSha256: 'd'.repeat(64) },
      { id: 'REQ-A2', kind: 'must', content: 'Alpha keeps its evidence reachable.', contentSha256: 'e'.repeat(64) },
    ],
  });
  put(`${prefix(ALPHA)}/plan/plan.md`, '# Alpha plan');
  put(`${prefix(ALPHA)}/deliveries.json`, {
    version: 1, receipts: [{ work_item: ALPHA, disposition: 'committed', verdict: 'DELIVERY_VERIFIED' }],
  });
  put(`${prefix(ALPHA)}/evidence/proof.json`, { note: 'bukti alpha' });
  put(`${prefix(ALPHA)}/timeline.jsonl`, [
    { ts: '2026-12-09T10:00:00.000Z', workflow: 'plan', artifact: 'plan', path: `${prefix(ALPHA)}/plan/plan.md`,
      revision: 'r1', event_id: 'p1', plan_sha256: DIGEST_A, note: 'Rencana awal disetujui.' },
    { ts: '2026-12-09T10:05:00.000Z', workflow: 'tdd', artifact: 'red', outcome: 'fail', plan_sha256: DIGEST_A },
    { ts: '2026-12-09T10:10:00.000Z', workflow: 'tdd', artifact: 'green', outcome: 'pass',
      requirement_id: 'REQ-A1', requirement_sha256: 'd'.repeat(64), test_sha256: DIGEST_B,
      implementation_sha256: DIGEST_C, verificationStatus: 'PASS_VERIFIED' },
    { ts: '2026-12-09T10:15:00.000Z', workflow: 'review', artifact: 'review', outcome: 'pass' },
    { ts: '2026-12-09T10:20:00.000Z', workflow: 'plan', artifact: 'approval', outcome: 'pass', plan_sha256: DIGEST_A },
    { ts: '2026-12-09T10:25:00.000Z', workflow: 'evidence', artifact: 'evidence', path: `${prefix(ALPHA)}/evidence/proof.json` },
    { ts: '2026-12-09T10:30:00.000Z', workflow: 'mystery', artifact: 'mystery-stage', outcome: 'contained', note: 'Kasus tak dikenal.' },
  ].map(event => JSON.stringify(event)).join('\n'));

  put(`${prefix(BETA)}/manifest.json`, { id: BETA, status: 'closed' });
  put(`${prefix(BETA)}/timeline.jsonl`, [
    { ts: '2026-12-09T11:00:00.000Z', workflow: 'plan', artifact: 'plan', outcome: 'pass' },
  ].map(event => JSON.stringify(event)).join('\n'));

  put(`${prefix(FIXTURE)}/manifest.json`, { id: FIXTURE, status: 'active', fixture: true });
  put(`${prefix(FIXTURE)}/progress.json`, {
    workItem: FIXTURE, acceptance: { acceptance: 'PASS', verificationStatus: 'PASS_VERIFIED' },
  });
  put(`${prefix(FIXTURE)}/timeline.jsonl`, [
    { ts: '2026-12-09T12:00:00.000Z', workflow: 'tdd', artifact: 'green', outcome: 'pass' },
  ].map(event => JSON.stringify(event)).join('\n'));
  return { root };
}

async function serve(t, root) {
  const server = startExplorer({ root, port: 0 });
  t.after(() => server.close());
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

const rawJsonIsDisclosed = html =>
  (html.match(/<pre/gu) || []).length === (html.match(/<details class="raw"/gu) || []).length;

test('detail opens with a human summary and three separate dimensions', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${ALPHA}`)).text();

  assert.match(html, /Ringkasan pekerjaan/);
  assert.match(html, /data-dimension="lifecycle" data-recorded="active"/);
  assert.match(html, /data-dimension="verification" data-recorded="PASS_VERIFIED"/);
  assert.match(html, /data-dimension="acceptance" data-recorded="PASS"/);
  assert.match(html, /Aktif/);
  assert.match(html, /Lulus dan terverifikasi/);
  assert.match(html, /Perlu perhatian/);
  assert.match(html, /Ya — siklus hidup masih Aktif/);
  assert.match(html, /Alpha UX2/);

  const beta = await (await fetch(`${base}/?item=${BETA}`)).text();
  assert.match(beta, /Tidak — siklus hidup sudah ditutup/);
  assert.match(beta, /Belum tercatat/);
  assert.doesNotMatch(beta, /Lulus dan terverifikasi/);
});

test('event history renders as narrative, every JSON payload sits behind Data mentah', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${ALPHA}`)).text();

  assert.match(html, /Riwayat aktivitas/);
  assert.equal((html.match(/<li data-source=/gu) || []).length, 7);
  assert.match(html, /Rencana dicatat/);
  assert.match(html, /Uji gagal \(RED\)/);
  assert.match(html, /Uji lulus \(GREEN\)/);
  assert.match(html, /Tinjauan/);
  assert.match(html, /Persetujuan/);
  assert.match(html, /mystery-stage/);
  assert.match(html, /Belum diterjemahkan/);
  assert.match(html, /Data mentah/);
  assert.ok(rawJsonIsDisclosed(html), 'no <pre> outside a Data mentah disclosure');
  assert.ok(!/data-dimension="combined"/u.test(html));
});

test('requirements, deliveries and artifacts are structured; absent data is honest', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${ALPHA}`)).text();

  assert.match(html, /Persyaratan pekerjaan/);
  assert.match(html, /REQ-A1/);
  assert.match(html, /Alpha must render humanly\./);
  assert.match(html, /Hasil pekerjaan yang diserahkan/);
  assert.match(html, /Penyerahan terverifikasi/);
  assert.match(html, /Dokumen dan bukti pendukung/);

  const beta = await (await fetch(`${base}/?item=${BETA}`)).text();
  assert.match(beta, /Belum ada catatan penyerahan/);
  assert.match(beta, /Belum tercatat/);
  assert.doesNotMatch(beta, /REQ-A1/);
});

test('fixture results stay labelled as simulation, never real work', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${FIXTURE}`)).text();
  assert.match(html, /Data simulasi\/pengujian/);
  assert.match(html, /bukan hasil pekerjaan nyata/);
});

test('one shared label map is used across views', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const analytics = await (await fetch(`${base}/?view=analytics`)).text();
  const traceability = await (await fetch(`${base}/?view=traceability`)).text();
  const decisions = await (await fetch(`${base}/?view=decisions`)).text();
  assert.match(analytics, /Aktif/);
  assert.match(traceability, /Lulus dan terverifikasi/);
  assert.equal((await fetch(`${base}/?view=decisions`)).status, 200);
  assert.doesNotMatch(decisions, /<pre>/);
});

test('dashboard keeps the WI-017 summary and collapsed tree', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(base)).text();
  assert.match(html, /data-summary="total">3</);
  assert.match(html, /data-summary="real">2</);
  assert.match(html, /data-summary="fixture">1</);
  assert.match(html, /data-summary="attention">1</);
  assert.match(html, /Aktif · 1/);
  assert.match(html, /Ditutup · 1/);
  assert.match(html, /Buka semua/);
  assert.equal((html.match(/<details class="item"/gu) || []).length, 3);
  assert.doesNotMatch(html, /<details class="item"[^>]*\bopen\b/u);
});

test('semantic parity scenarios stay literal: no invented acceptance, honest gaps', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-ux2-parity-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, data) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const DELTA = 'WI-20261209-211-ux2-delta';
  const EPSILON = 'WI-20261209-212-ux2-epsilon';
  put(`.ecc-opl/work-items/${DELTA}/manifest.json`, { id: DELTA, status: 'active' });
  put(`.ecc-opl/work-items/${DELTA}/progress.json`, {
    workItem: DELTA, acceptance: { verificationStatus: 'FAIL' },
  });
  put(`.ecc-opl/work-items/${DELTA}/evidence/pack.zip`, 'zip-bytes');
  put(`.ecc-opl/work-items/${DELTA}/timeline.jsonl`, JSON.stringify({
    workflow: 'evidence', artifact: 'evidence', path: `.ecc-opl/work-items/${DELTA}/evidence/pack.zip`,
  }));
  put(`.ecc-opl/work-items/${EPSILON}/manifest.json`, { id: EPSILON, status: 'active' });

  const base = await serve(t, root);
  const delta = await (await fetch(`${base}/?item=${DELTA}`)).text();
  assert.match(delta, /data-dimension="verification" data-recorded="FAIL"/);
  assert.match(delta, /data-dimension="acceptance" data-recorded=""/);
  assert.match(delta, /Gagal/);
  assert.match(delta, /Pratinjau tidak tersedia/);
  assert.match(delta, /Waktu tidak tercatat/);
  assert.doesNotMatch(delta, /data-dimension="acceptance"[^>]*>[\s\S]{0,200}Lulus/,
    'a verification FAIL never becomes an acceptance result');

  const epsilon = await (await fetch(`${base}/?item=${EPSILON}`)).text();
  assert.match(epsilon, /Belum ada aktivitas yang tercatat/);
  assert.match(epsilon, /Belum tercatat/);
});

test('serving every view writes nothing under .ecc-opl', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const hash = () => {
    const walk = (dir, acc) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(file, acc); else acc.push(file);
      }
      return acc;
    };
    const digest = crypto.createHash('sha256');
    for (const file of walk(path.join(root, '.ecc-opl'), []).sort()) {
      digest.update(file).update(fs.readFileSync(file));
    }
    return digest.digest('hex');
  };
  const before = hash();
  for (const target of ['/', '/?expand=all', `/?item=${ALPHA}`, `/?item=${ALPHA}&view=table`,
    '/?view=decisions', '/?view=traceability', '/?view=analytics', `/?item=${ALPHA}&view=replay`]) {
    assert.equal((await fetch(base + target)).status, 200);
  }
  assert.equal(hash(), before);
});

test('recorded view contracts are unchanged for table, replay and traceability', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const table = await (await fetch(`${base}/?item=${ALPHA}&view=table&sort=source&dir=desc`)).text();
  assert.match(table, /aria-sort="descending"/);
  assert.match(table, /plan\/plan\.md/);
  assert.ok(rawJsonIsDisclosed(table));
  const replay = await (await fetch(`${base}/?item=${ALPHA}&view=replay`)).text();
  assert.match(replay, /Replay linimasa/);
  assert.match(replay, /event_id/);
  assert.ok(!rawJsonIsDisclosed(replay), 'replay keeps its existing raw payload contract');
});
