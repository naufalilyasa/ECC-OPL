'use strict';

// UX3 presentation contract (ECC-EXPLORER-UX3). Every assertion here maps to a
// requirement in the UX3 plan: one language, one label per status, no inline
// evidence path, WIB timestamps, deterministic timeline sentences, an attention
// breakdown per reason, and a human title with the id as secondary text.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startExplorer } = require('../../scripts/workflow-explorer');

const MAIN = 'WI-20261209-301-ux3-main';
const OPEN = 'WI-20261209-302-ux3-open';
const DIGEST = 'a'.repeat(64);

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-ux3-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, data) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
    return file;
  };
  const prefix = id => `.ecc-opl/work-items/${id}`;

  // A titled item with recorded acceptance + verification.
  put(`${prefix(MAIN)}/manifest.json`, { id: MAIN, title: 'Perbaikan dashboard penyerahan', status: 'active' });
  put(`${prefix(MAIN)}/progress.json`, {
    workItem: MAIN, acceptance: { acceptance: 'PASS', verificationStatus: 'PASS_VERIFIED' },
  });
  put(`${prefix(MAIN)}/deliveries.json`, {
    version: 1, receipts: [{ work_item: MAIN, disposition: 'committed', verdict: 'DELIVERY_VERIFIED' }],
  });
  put(`${prefix(MAIN)}/reports/green.md`, '# Bukti uji');
  put(`${prefix(MAIN)}/timeline.jsonl`, [
    { ts: '2026-12-09T02:05:00.000Z', workflow: 'plan', artifact: 'plan', outcome: 'pending_approval' },
    { ts: '2026-12-09T09:05:00.000Z', workflow: 'tdd', artifact: 'green', outcome: 'pass',
      plan_sha256: DIGEST, note: 'Catatan agen: semua beres.', path: `${prefix(MAIN)}/reports/green.md` },
  ].map(event => JSON.stringify(event)).join('\n'));

  // An untitled item: the slug/id is shown as-is, never a fabricated title.
  put(`${prefix(OPEN)}/manifest.json`, { id: OPEN, status: 'active' });
  put(`${prefix(OPEN)}/timeline.jsonl`, [
    { ts: '2026-12-09T03:00:00.000Z', workflow: 'plan', artifact: 'plan', outcome: 'pass' },
  ].map(event => JSON.stringify(event)).join('\n'));
  return { root };
}

async function serve(t, root) {
  const server = startExplorer({ root, port: 0 });
  t.after(() => server.close());
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

// Strip the places where a raw recorded code is allowed to live: the "Data mentah"
// disclosure and the test-facing data-recorded/data-dimension attributes. What is
// left is the human-visible surface that must never show a raw code.
const stripRaw = html => html
  .replace(/<details class="raw">[\s\S]*?<\/details>/gu, '')
  .replace(/\sdata-recorded="[^"]*"/gu, '')
  .replace(/\sdata-dimension="[^"]*"/gu, '');

const historySection = html => (html.match(/<section aria-labelledby="history">([\s\S]*?)<\/section>/u) || [])[1] || '';

const rawJsonIsDisclosed = html =>
  (html.match(/<pre/gu) || []).length === (html.match(/<details class="raw"/gu) || []).length;

test('REQ-UX3-1: every view is written in Bahasa Indonesia', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const views = {
    dashboard: await (await fetch(base)).text(),
    detail: await (await fetch(`${base}/?item=${MAIN}`)).text(),
    decisions: await (await fetch(`${base}/?view=decisions`)).text(),
    traceability: await (await fetch(`${base}/?view=traceability`)).text(),
    analytics: await (await fetch(`${base}/?view=analytics`)).text(),
    replay: await (await fetch(`${base}/?item=${MAIN}&view=replay`)).text(),
  };
  const english = [
    /Owner decisions/u, /Expand all/u, /Collapse all/u, /Read-only · loopback/u,
    /Requirement traceability matrix/u, /Timeline replay/u, /Needs attention/u,
    /Data coverage/u, /Data limitations/u, /No work items available/u,
    /Current lifecycle status/u, /Recorded event span/u,
  ];
  for (const [name, html] of Object.entries(views)) {
    assert.match(html, /<html lang="id">/u, `${name}: declares the page language`);
    for (const pattern of english) assert.doesNotMatch(html, pattern, `${name}: no English UI copy (${pattern})`);
  }
  assert.match(views.dashboard, /Perlu perhatian/u);
  assert.match(views.dashboard, /Buka semua/u);
  assert.match(views.detail, /Halaman lengkap item|Riwayat aktivitas/u);
  assert.match(views.decisions, /Keputusan owner/u);
  assert.match(views.traceability, /Matriks ketertelusuran persyaratan/u);
  assert.match(views.analytics, /Cakupan data/u);
  assert.match(views.replay, /Replay linimasa/u);
});

test('REQ-UX3-2: one label per status; raw codes only inside Data mentah', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${MAIN}`)).text();
  const surface = stripRaw(html);

  for (const raw of ['PASS_VERIFIED', 'pending_approval', 'committed', 'DELIVERY_VERIFIED']) {
    assert.doesNotMatch(surface, new RegExp(raw), `${raw} must not leak outside Data mentah`);
    assert.match(html, new RegExp(raw), `${raw} stays reachable inside Data mentah`);
  }
  assert.match(html, /Aktif/u);
  assert.match(html, /Lulus dan terverifikasi/u);
  assert.match(html, /Diserahkan/u);
  assert.match(html, /Penyerahan terverifikasi/u);
});

test('REQ-UX3-3: the evidence path is not inline in the timeline', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${MAIN}`)).text();
  const history = historySection(html);

  assert.match(history, /Sumber/u, 'each event exposes a "Sumber" disclosure');
  const withoutSources = history.replace(/<details class="source">[\s\S]*?<\/details>/gu, '');
  assert.doesNotMatch(withoutSources, /reports\/green\.md/u,
    'the recorded path is not inline once the Sumber disclosure is collapsed');
  assert.match(history, /reports\/green\.md/u, 'the path is still one click away in Sumber');
});

test('REQ-UX3-4: timestamps render in WIB with an absolute format', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${MAIN}`)).text();

  // 2026-12-09T09:05:00.000Z is 16:05 in Asia/Jakarta.
  assert.match(html, /2026-12-09 16:05 WIB/u);
  assert.match(html, /2026-12-09 09:05 WIB/u, 'the 02:05Z event lands at 09:05 WIB');
  assert.doesNotMatch(stripRaw(html), /2026-12-09T09:05:00\.000Z/u,
    'the raw ISO timestamp does not leak outside Data mentah');
});

test('REQ-UX3-5: the primary timeline line is deterministic; the agent note is secondary', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(`${base}/?item=${MAIN}`)).text();

  assert.match(html, /<strong>Uji lulus \(GREEN\)<\/strong>/u);
  assert.match(html, /Rencana dicatat — menunggu persetujuan/u);
  assert.match(html, /<small class="note">Catatan agen: semua beres\.<\/small>/u);
  assert.doesNotMatch(html, /<strong>[^<]*Catatan agen/u, 'the agent note is never the primary line');
});

test('REQ-UX3-6: "Perlu perhatian" is broken down per computed reason', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(base)).text();

  assert.match(html, /Perlu perhatian · 2 item/u, 'the headline total is present');
  for (const reason of ['Siklus hidup belum ditutup', 'Penerimaan belum tercatat',
    'Verifikasi belum tercatat', 'Penyerahan belum tercatat', 'Bukti bermasalah']) {
    assert.match(html, new RegExp(`<strong>${reason}</strong>`, 'u'), `reason "${reason}" is listed`);
  }
  // Each reason carries an explanation sentence, not just a number.
  assert.match(html, /Item masih berstatus aktif atau status lain yang belum ditutup\./u);
  assert.match(html, /Tidak ada status verifikasi yang terekam untuk item ini\./u);
});

test('REQ-UX3-7: human title first, id secondary, honest slug fallback', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(base)).text();

  assert.match(html, /<strong>Perbaikan dashboard penyerahan<\/strong>\s*<small><code>WI-20261209-301-ux3-main<\/code><\/small>/u,
    'a titled item leads with its human title and shows the id as secondary text');
  assert.match(html, new RegExp(`<strong>${OPEN}</strong>`),
    'an untitled item shows its id as-is, never a fabricated title');
});

test('REQ-UX3-8: read-only, <pre> disclosed, three dimensions separate', async t => {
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
  for (const target of ['/', '/?expand=all', `/?item=${MAIN}`, `/?item=${MAIN}&view=table`,
    '/?view=decisions', '/?view=traceability', '/?view=analytics', `/?item=${MAIN}&view=replay`]) {
    assert.equal((await fetch(base + target)).status, 200);
  }
  assert.equal(hash(), before, 'serving every view writes nothing under .ecc-opl');

  const detail = await (await fetch(`${base}/?item=${MAIN}`)).text();
  assert.ok(rawJsonIsDisclosed(detail), 'every <pre> stays behind a Data mentah disclosure');
  assert.match(detail, /data-dimension="lifecycle"/u);
  assert.match(detail, /data-dimension="verification"/u);
  assert.match(detail, /data-dimension="acceptance"/u);
  assert.match(detail, /tiga dimensi terpisah/u);
});
