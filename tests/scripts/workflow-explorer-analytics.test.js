'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { test } = require('node:test');
const { readAnalytics, ANALYTICS_LIMITATIONS } = require('../../scripts/lib/workflow-explorer');
const { startExplorer } = require('../../scripts/workflow-explorer');

const ID_A = 'WI-20261209-001-analytics-a';
const ID_B = 'WI-20261209-002-analytics-b';

test('AUD-06 coverage separates manifest-only, empty, missing, unreadable and substantive timeline', t => {
  const { root, put } = workspace(t);
  for (const [index, content] of [undefined, '', '{"artifact":"manifest"}', '{"artifact":"plan"}', '{broken'].entries()) {
    const id = `WI-20261211-90${index}-coverage`;
    put(`.ecc-opl/work-items/${id}/manifest.json`, { id, status: 'active' });
    if (content !== undefined) put(`.ecc-opl/work-items/${id}/timeline.jsonl`, content);
  }
  const data = readAnalytics(root);
  const states = data.items.filter(item => item.id.endsWith('-coverage')).map(item => item.evidenceCoverage).sort();
  assert.deepEqual(states, ['empty', 'manifest-only', 'missing', 'substantive', 'unreadable']);
  assert.equal(data.totals.manifestOnly, 2, 'includes existing manifest-only timeline event');
});

// A fixture whose timeline carries a KNOWN number of plan/review/approval/
// acceptance/evidence events. The assertions below recompute those counts from
// the fixture; the view must show exactly these, never more.
function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-analytics-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, data) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
    return file;
  };
  const prefixA = `.ecc-opl/work-items/${ID_A}`;
  const prefixB = `.ecc-opl/work-items/${ID_B}`;
  put(`${prefixA}/manifest.json`, { id: ID_A, title: 'Item A', status: 'closed', created: '2026-12-09T10:00:00.000Z' });
  put(`${prefixB}/manifest.json`, { id: ID_B, title: 'Item B', status: 'active', created: '2026-12-09T12:00:00.000Z' });
  put(`${prefixA}/timeline.jsonl`, [
    { ts: '2026-12-09T10:00:00.000Z', artifact: 'manifest' },
    { ts: '2026-12-09T10:05:00.000Z', artifact: 'plan' },
    { ts: '2026-12-09T10:10:00.000Z', artifact: 'review' },
    { ts: '2026-12-09T10:12:00.000Z', artifact: 'review' },
    { ts: '2026-12-09T10:15:00.000Z', artifact: 'approval' },
    { ts: '2026-12-09T10:20:00.000Z', artifact: 'acceptance' },
    { ts: '2026-12-09T10:30:00.000Z', artifact: 'evidence' },
  ].map(row => JSON.stringify(row)).join('\n'));
  // Item B records only its manifest event: counts must be zero, not fabricated.
  put(`${prefixB}/timeline.jsonl`, [
    { ts: '2026-12-09T12:00:00.000Z', artifact: 'manifest' },
  ].map(row => JSON.stringify(row)).join('\n'));
  return { root, put };
}

const FLEET = {
  source: 'fixture capability source',
  surfaces: [
    { surface: 'global (~/.config/opencode)', root: '/tmp/global', status: 'operationally_verified' },
    { surface: 'AGY cc-reminder (.agents)', root: '/tmp/cc-reminder/.agents', status: 'installed' },
    { surface: 'AGY rlogic-wms (.agents)', root: '/tmp/rlogic-wms/.agents', status: 'operationally_verified' },
  ],
};

async function getPage(server, requestPath) {
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: requestPath, headers: { host: `127.0.0.1:${port}` } }, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

test('computes per-item metrics from fixture events, never invents counts', t => {
  const { root } = workspace(t);
  const analytics = readAnalytics(root, { fleet: FLEET });
  assert.equal(analytics.totals.items, 2);

  const a = analytics.items.find(item => item.id === ID_A);
  assert.equal(a.status, 'closed');
  assert.deepEqual(a.counts, { plan: 1, review: 2, approval: 1, acceptance: 1, evidence: 1 });
  assert.equal(a.eventCount, 7);
  assert.equal(a.durationMs, 30 * 60 * 1000); // 10:00 -> 10:30
  assert.equal(a.sources.manifest, `.ecc-opl/work-items/${ID_A}/manifest.json`);
  assert.equal(a.sources.timeline, `.ecc-opl/work-items/${ID_A}/timeline.jsonl`);

  const b = analytics.items.find(item => item.id === ID_B);
  assert.deepEqual(b.counts, { plan: 0, review: 0, approval: 0, acceptance: 0, evidence: 0 });
  assert.equal(b.eventCount, 1);
  assert.equal(b.durationMs, 0);
});

test('aggregates totals as the exact sum of fixture events', t => {
  const { root } = workspace(t);
  const analytics = readAnalytics(root, { fleet: FLEET });
  assert.equal(analytics.totals.events, 8);
  assert.equal(analytics.totals.plan, 1);
  assert.equal(analytics.totals.review, 2);
  assert.equal(analytics.totals.approval, 1);
  assert.equal(analytics.totals.acceptance, 1);
  assert.equal(analytics.totals.evidence, 1);
});

test('separates explicitly marked fixture items from real items', async t => {
  const { root, put } = workspace(t);
  const ID_F = 'WI-20261209-009-fixture-marked';
  put(`.ecc-opl/work-items/${ID_F}/manifest.json`, {
    id: ID_F, title: 'Marked fixture', status: 'closed', created: '2026-12-09T09:00:00.000Z', fixture: true,
  });
  put(`.ecc-opl/work-items/${ID_F}/timeline.jsonl`, [
    { ts: '2026-12-09T09:00:00.000Z', artifact: 'plan' },
    { ts: '2026-12-09T09:05:00.000Z', artifact: 'acceptance' },
  ].map(row => JSON.stringify(row)).join('\n'));

  const analytics = readAnalytics(root, { fleet: null });
  assert.equal(analytics.totals.items, 3);
  assert.equal(analytics.totals.fixtureItems, 1);
  assert.equal(analytics.totals.realItems, 2);
  assert.equal(analytics.totals.plan, 1, 'aggregate counts cover real items only');
  assert.equal(analytics.totals.acceptance, 1);
  assert.equal(analytics.items.find(item => item.id === ID_F).fixture, true);
  assert.equal(analytics.items.find(item => item.id === ID_A).fixture, false);
  assert.ok(analytics.limitations.absent.some(line => /penanda fixture eksplisit/u.test(line)),
    'the limitation names the marker as the separation rule');
  assert.ok(!analytics.limitations.absent.some(line => /carry no fixture flag/u.test(line)),
    'the old "no fixture flag" limitation is gone');

  const server = startExplorer({ root, port: 0, fleetBuilder: () => FLEET });
  t.after(() => server.close());
  const { body } = await getPage(server, '/?view=analytics');
  assert.match(body, /Item simulasi: 1 · Item nyata: 2/u);
  assert.ok(body.includes(`Id item simulasi: ${ID_F}`), 'the panel names each fixture item id');
});

test('carries the data-limitation block regardless of data', t => {
  const { root } = workspace(t);
  const analytics = readAnalytics(root, { fleet: null });
  assert.equal(analytics.limitations, ANALYTICS_LIMITATIONS);
  assert.ok(analytics.limitations.absent.some(line => /Pengukuran operasional formal A-1/u.test(line)));
  assert.match(analytics.limitations.rule, /Jangan menyimpulkan tren/u);
});

test('renders the analytics view with correct fixture counts, fleet, and limitations', async t => {
  const { root } = workspace(t);
  const server = startExplorer({ root, port: 0, fleetBuilder: () => FLEET });
  t.after(() => server.close());
  const { status, body } = await getPage(server, '/?view=analytics');
  assert.equal(status, 200);
  // Correct computed numbers appear; a fabricated higher count would break this.
  assert.match(body, /2 work item dipindai · 8 kejadian linimasa tercatat/u);
  assert.match(body, /1 kejadian rencana \/ 2 kejadian tinjauan \/\s+1 kejadian persetujuan/u);
  // Labels name what is recorded, not an interpretation of it.
  assert.match(body, /Status siklus hidup saat ini/u);
  assert.match(body, /Rentang kejadian tercatat/u);
  assert.match(body, /Kejadian penerimaan \/ bukti tercatat/u);
  // The coverage indicator is present and fixture coverage is not rendered as zero.
  assert.match(body, /Cakupan data/u);
  // AUD-06: coverage states are reported separately. Item A is substantive,
  // item B records only its manifest event; neither is folded into "no events".
  assert.match(body, /1 dari 2 work item nyata memiliki linimasa substantif; 1 hanya manifest · 0 kosong · 0 hilang · 0 tidak terbaca/u);
  assert.match(body, /Item simulasi: 0 · Item nyata: 2/u);
  assert.match(body, /Id item simulasi: tidak ada/u);
  assert.match(body, /Agregat hanya mencakup item nyata/u);
  // Both fixture items and their source paths are shown.
  assert.ok(body.includes(ID_A));
  assert.ok(body.includes(ID_B));
  assert.ok(body.includes(`.ecc-opl/work-items/${ID_A}/timeline.jsonl`));
  // Fleet surfaces + statuses.
  assert.ok(body.includes('global (~/.config/opencode)'));
  assert.ok(body.includes('AGY cc-reminder (.agents)'));
  assert.ok(body.includes('AGY rlogic-wms (.agents)'));
  assert.ok(body.includes('Terverifikasi operasional'));
  // Limitations live in the view itself.
  assert.match(body, /Keterbatasan data \(baca sebelum menafsirkan angka\)/u);
  assert.match(body, /Jangan menyimpulkan tren, proyeksi, atau biaya/u);
});

test('counts manifest-only items instead of reporting a zero event span', t => {
  const { root, put } = workspace(t);
  const prefixC = '.ecc-opl/work-items/WI-20261209-003-manifest-only';
  put(`${prefixC}/manifest.json`, { id: 'WI-20261209-003-manifest-only', title: 'C', status: 'active', created: '2026-12-09T14:00:00.000Z' });
  const analytics = readAnalytics(root, { fleet: null });
  assert.equal(analytics.totals.items, 3);
  assert.equal(analytics.totals.manifestOnly, 1);
  const c = analytics.items.find(item => item.id === 'WI-20261209-003-manifest-only');
  assert.equal(c.eventCount, 0);
  assert.equal(c.durationMs, 0, 'a manifest-only item reports its own creation as the span, not an invented event');
});

test('building the live fleet capability report performs no install or mutation', t => {
  const { buildCapabilityReport } = require('../../scripts/lib/doctor-capability');
  const repoRoot = path.resolve(__dirname, '../..');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-analytics-home-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-analytics-project-'));
  t.after(() => { fs.rmSync(home, { recursive: true, force: true }); fs.rmSync(project, { recursive: true, force: true }); });
  const before = snapshotTree(home);
  const report = buildCapabilityReport({ repoRoot, homeDir: home, projectRoot: project, env: { ...process.env, HOME: home } });
  const after = snapshotTree(home);
  assert.equal(after, before, 'no file or directory is created in the home surface');
  assert.ok(Array.isArray(report.capabilities) && report.capabilities.length > 0);
  assert.deepEqual(fs.readdirSync(project), [], 'nothing is written into the target project');
});

test('does not write to .ecc-opl while building analytics', t => {
  const { root } = workspace(t);
  const before = snapshotTree(path.join(root, '.ecc-opl'));
  readAnalytics(root, { fleet: FLEET });
  const after = snapshotTree(path.join(root, '.ecc-opl'));
  assert.equal(after, before);
});

function snapshotTree(dir) {
  const crypto = require('node:crypto');
  const files = [];
  const walk = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(dir);
  files.sort();
  const hash = crypto.createHash('sha256');
  for (const file of files) {
    hash.update(path.relative(dir, file));
    hash.update(fs.readFileSync(file));
  }
  return hash.digest('hex');
}
