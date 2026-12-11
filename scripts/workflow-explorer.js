#!/usr/bin/env node
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { isAllowedHostHeader } = require('./lib/loopback-guard');
const { readItems, readItem, readEventChain, readOwnerDecisions, readTraceabilityMatrix, readAnalytics } = require('./lib/workflow-explorer');
const { buildResumeBrief } = require('./lib/resume-brief');
const { buildCapabilityReport } = require('./lib/doctor-capability');

const HOST = '127.0.0.1';
const HOSTNAMES = new Set([HOST]);
const CSS = fs.readFileSync(path.join(__dirname, 'workflow-explorer.css'), 'utf8');
const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value ?? '').replace(/[&<>"']/gu, c => ENTITIES[c]);
const code = value => `<code>${escape(value)}</code>`;
const COLUMNS = { kind: 'Rekaman', revision: 'Revisi', status: 'Status tercatat', at: 'Waktu', source: 'Sumber' };
const STAGES = ['PRD', 'Plan', 'Amendment', 'TDD / test', 'Review', 'Approval', 'Acceptance / verify',
  'Delivery receipt', 'Evidence', 'Supporting evidence', 'Fixture evidence', 'Item manifest', 'Recorded progress', 'Other history'];

function itemLink(item, params = {}) {
  return escape(`/?${new URLSearchParams({ item, ...params })}`);
}

function page(body) {
  return `<!doctype html><html lang="id"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>ECC Workflow Explorer</title><link rel="stylesheet" href="/explorer.css"></head><body>
    <header><a href="/" aria-label="Beranda ECC Workflow Explorer"><span class="mark">ECC</span> Workflow Explorer</a>
    <span class="read-only">Hanya-baca · lokal</span></header><main>${body}</main></body></html>`;
}

function warnings(issues) {
  return issues.length ? `<details class="notice"><summary>Data sebagian · ${issues.length} masalah baca atau tautan tercatat</summary>
    <ul>${issues.map(issue => `<li>${code(issue)}</li>`).join('')}</ul></details>` : '';
}

function acceptance(item) {
  return `${labelTag(ACCEPTANCE_LABELS, item.acceptance)}
    ${labelTag(VERIFICATION_LABELS, item.verificationStatus, 'Belum tercatat')}
    ${sourceBlock(item.acceptanceSource)}`;
}

function receiptText(item) {
  return escape({
    recorded: 'Catatan penyerahan tersedia',
    absent: 'Belum ada catatan penyerahan',
    unavailable: 'Data penyerahan tidak tersedia',
  }[item.delivery] || 'Belum tercatat');
}

// ---- Human-readable presentation layer (UX2/UX3) -----------------------------
// One label map used by every view. Only the Indonesian human label is shown on the
// surface; the recorded code stays reachable inside the "Data mentah" disclosure.
const LIFECYCLE_LABELS = { active: 'Aktif', closed: 'Ditutup', abandoned: 'Dibatalkan' };
const VERIFICATION_LABELS = {
  PASS_VERIFIED: 'Lulus dan terverifikasi',
  PASS_REPORTED: 'Lulus (dilaporkan)',
  PASS: 'Lulus',
  EXECUTION_ONLY: 'Hanya eksekusi (belum diverifikasi)',
  FAIL: 'Gagal',
  BLOCKED: 'Terblokir',
  PARTIAL: 'Sebagian',
  INCOMPLETE: 'Belum lengkap',
  SKIPPED: 'Dilewati',
  NOT_RUN: 'Belum dijalankan',
  PENDING_APPROVAL: 'Menunggu persetujuan',
};
const ACCEPTANCE_LABELS = {
  PASS: 'Lulus', FAIL: 'Gagal', PARTIAL: 'Sebagian', BLOCKED: 'Terblokir', INCOMPLETE: 'Belum lengkap',
};
const OUTCOME_LABELS = {
  pass: 'Lulus', fail: 'Gagal', blocked: 'Terblokir', pending_approval: 'Menunggu persetujuan',
  incomplete: 'Belum lengkap', partial: 'Sebagian', skipped: 'Dilewati',
};
const DISPOSITION_LABELS = {
  committed: 'Diserahkan', delivered: 'Diserahkan', closed: 'Ditutup', abandoned: 'Dibatalkan', blocked: 'Terblokir',
};
const RESULT_LABELS = { ...OUTCOME_LABELS, ...DISPOSITION_LABELS };
const VERDICT_LABELS = {
  DELIVERY_VERIFIED: 'Penyerahan terverifikasi',
  DELIVERY_UNVERIFIABLE: 'Penyerahan belum dapat diverifikasi',
  DELIVERY_MISMATCH: 'Penyerahan tidak cocok',
};
const FLEET_STATUS_LABELS = {
  installed: 'Terpasang', compatible: 'Kompatibel', available: 'Tersedia',
  operationally_verified: 'Terverifikasi operasional', absent: 'Tidak terpasang',
};
const STAGE_LABELS = {
  Plan: 'Rencana', Amendment: 'Amandemen rencana', PRD: 'Dokumen kebutuhan', 'TDD / test': 'Uji TDD',
  Review: 'Tinjauan', Approval: 'Persetujuan', 'Acceptance / verify': 'Penerimaan/verifikasi',
  Evidence: 'Bukti', 'Supporting evidence': 'Bukti pendukung', 'Fixture evidence': 'Bukti simulasi',
  'Item manifest': 'Manifest pekerjaan', 'Recorded progress': 'Ringkasan progres',
  'Delivery receipt': 'Penyerahan', 'Other history': 'Riwayat lain',
};
const ARTIFACT_ACTIONS = {
  manifest: 'Manifest pekerjaan dicatat', plan: 'Rencana dicatat', review: 'Hasil tinjauan dicatat',
  report: 'Laporan dicatat', green: 'Uji lulus (GREEN)', red: 'Uji gagal (RED)',
  refactor: 'Refactor dicatat', test: 'Uji dicatat', tests: 'Uji dicatat', e2e: 'Uji end-to-end dicatat',
  lifecycle: 'Perubahan status pekerjaan', implementation: 'Implementasi dicatat',
  approval: 'Persetujuan dicatat', audit: 'Audit dicatat', acceptance: 'Penerimaan dicatat',
  evidence: 'Bukti dilampirkan', summary: 'Ringkasan progres dicatat', prd: 'Dokumen kebutuhan dicatat',
  docs: 'Dokumentasi dicatat', documentation: 'Dokumentasi dicatat', config: 'Konfigurasi dicatat',
  authorization: 'Otorisasi dicatat', 'final-owner-report': 'Laporan akhir ke owner',
  'plan-canvas-edit': 'Rencana diperbarui (canvas)', 'token-scope': 'Cakupan token dicatat',
  'review-fixes': 'Perbaikan hasil tinjauan',
};
const WORKFLOW_ACTIONS = {
  'work-item': 'Siklus pekerjaan diperbarui', plan: 'Kegiatan rencana', 'p6-plan': 'Kegiatan rencana rilis',
  tdd: 'Kegiatan TDD', review: 'Tinjauan', 'code-review': 'Tinjauan kode',
  'code-review-quick': 'Tinjauan kode cepat', implement: 'Implementasi', implementation: 'Implementasi',
  verify: 'Verifikasi', 'update-docs': 'Pembaruan dokumentasi', 'design-build': 'Desain dan implementasi',
  'plan-prd': 'Rencana PRD', 'deep-research': 'Riset mendalam', e2e: 'Uji end-to-end', deploy: 'Deployment',
  fix: 'Perbaikan', pilot: 'Uji pilot', 'performance-audit': 'Audit performa', p4b: 'Reviu eksternal',
  F3: 'Kegiatan fase F3', F4: 'Kegiatan fase F4',
  p5: 'Kegiatan P5', p5r3: 'Kegiatan P5R3', 'p6-candidate': 'Kandidat rilis P6', 'p6-release': 'Rilis P6',
  'p6-final-acceptance': 'Penerimaan akhir P6',
  'p6-closure-uww-hygiene-discovery': 'Penutupan dan kebersihan UWW',
};

const translate = (map, value) => (typeof value === 'string' && value
  ? { text: Object.hasOwn(map, value) ? map[value] : value, known: Object.hasOwn(map, value) }
  : null);

// Only a recognised label reaches the surface. An unrecognised value stays a labelled
// gap; its raw code is shown inside "Data mentah" only.
function labelTag(map, value, gap = 'Belum tercatat') {
  const found = translate(map, value);
  if (!found) return `<span class="tag gap">${escape(gap)}</span>`;
  if (!found.known) return '<span class="tag gap">Belum diterjemahkan</span>';
  return `<span class="tag">${escape(found.text)}</span>`;
}

const textLabel = (map, value) => {
  const found = translate(map, value);
  return found && found.known ? found.text : null;
};

function sourceBlock(...values) {
  const list = values.filter(value => typeof value === 'string' && value);
  if (!list.length) return '';
  return `<details class="source"><summary>Sumber</summary>${list.map(value => `<p>${code(value)}</p>`).join('')}</details>`;
}

function attentionLine(item) {
  if (item.fixture) return 'Data simulasi — bukan pekerjaan nyata.';
  if (TERMINAL_STATUS.has(String(item.status || '').toLowerCase())) return 'Tidak — siklus hidup sudah ditutup.';
  const label = textLabel(LIFECYCLE_LABELS, item.status) || 'belum tercatat';
  return `Ya — siklus hidup masih ${label} dan belum ditutup.`;
}

function rawBlock(title, content) {
  return `<details class="raw"><summary>Data mentah · ${escape(title)}</summary><pre>${escape(content)}</pre></details>`;
}

function eventAction(row) {
  const artifact = String(row.data?.artifact || '');
  const workflow = String(row.data?.workflow || '');
  const prefix = artifact.split('/')[0];
  const action = ARTIFACT_ACTIONS[artifact] || ARTIFACT_ACTIONS[prefix] || WORKFLOW_ACTIONS[workflow] || null;
  return { action, known: Boolean(action), artifact, workflow };
}

// Deterministic event sentence: recorded event type + recorded outcome, never the
// agent's free-text note and never an invented cause.
function eventSentence(row) {
  const { action } = eventAction(row);
  const base = action || 'Aktivitas tercatat';
  const outcome = textLabel(RESULT_LABELS, row.status || row.data?.outcome);
  if (!outcome || base.toLowerCase().includes(outcome.toLowerCase())) return base;
  return `${base} — ${outcome.toLowerCase()}`;
}

// All timestamps are rendered in WIB (Asia/Jakarta). The absolute date/time is always
// present so the value is deterministic from the recorded timestamp.
const WIB_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
});

function timestamp(value) {
  if (!value) return 'Waktu tidak tercatat';
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return String(value);
  const parts = Object.fromEntries(WIB_FORMAT.formatToParts(new Date(at)).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} WIB`;
}

function narrativeEntry(row) {
  const { known } = eventAction(row);
  const outcome = row.status || row.data?.outcome || null;
  const sentence = eventSentence(row);
  const outcomeText = textLabel(RESULT_LABELS, outcome);
  const showOutcome = outcomeText && !sentence.toLowerCase().includes(outcomeText.toLowerCase());
  const verification = row.data?.verificationStatus
    ?? (row.data?.acceptance && typeof row.data.acceptance === 'object' ? row.data.acceptance.verificationStatus : null);
  const verificationText = textLabel(VERIFICATION_LABELS, verification);
  const source = row.source || row.data?.path || '';
  const note = typeof row.data?.note === 'string' ? row.data.note : null;
  const recordedPath = row.recordedPath || (typeof row.data?.path === 'string' ? row.data.path : null);
  return `<li data-source="${escape(source)}"><time>${escape(timestamp(row.at || row.data?.ts))}</time>
    <strong>${escape(sentence)}</strong>
    ${known ? '' : '<span class="tag gap">Belum diterjemahkan</span>'}
    ${showOutcome ? `<span class="tag">${escape(outcomeText)}</span>` : ''}
    ${verificationText ? `<span class="tag">Verifikasi: ${escape(verificationText)}</span>` : ''}
    ${note ? `<small class="note">${escape(note)}</small>` : ''}
    ${sourceBlock(source, recordedPath)}</li>`;
}

function formatDuration(ms) {
  if (ms === null || ms === undefined) return 'Tidak tercatat';
  if (ms < 0) return 'Tidak tercatat';
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} mnt`;
  const hours = ms / 3600000;
  if (hours < 48) return `${hours.toFixed(1)} j`;
  return `${(hours / 24).toFixed(1)} hr`;
}

function itemTitle(item) {
  const primary = item.title || item.id;
  return primary === item.id
    ? `<strong>${escape(primary)}</strong>`
    : `<strong>${escape(primary)}</strong> <small>${code(item.id)}</small>`;
}

function analyticsPage(analytics) {
  const { items, totals, fleet, limitations, issue } = analytics;
  const statusCounts = {};
  for (const item of items) {
    const key = item.status || 'Belum tercatat';
    statusCounts[key] = (statusCounts[key] || 0) + 1;
  }
  const statusSummary = Object.entries(statusCounts)
    .sort((left, right) => right[1] - left[1])
    .map(([key, count]) => `<span class="tag">${escape(textLabel(LIFECYCLE_LABELS, key) || 'Belum tercatat')} · ${count}</span>`).join(' ');

  const rows = items.map(item => `<tr>
    <th scope="row"><a href="${itemLink(item.id)}">${escape(item.title || item.id)}</a><small>${code(item.id)}</small></th>
    <td>${escape(textLabel(LIFECYCLE_LABELS, item.status) || 'Belum tercatat')}</td>
    <td>${escape(formatDuration(item.durationMs))}<small>${escape(timestamp(item.created))} → ${escape(timestamp(item.lastEvent))}</small></td>
    <td>${item.counts.plan} / ${item.counts.review} / ${item.counts.approval}</td>
    <td>${item.counts.acceptance} / ${item.counts.evidence}</td>
    <td>${item.eventCount}${sourceBlock(item.sources.timeline)}</td>
  </tr>`).join('');

  const fleetRows = fleet && Array.isArray(fleet.surfaces) && fleet.surfaces.length
    ? fleet.surfaces.map(surface => `<tr>
        <th scope="row">${escape(surface.surface)}<small>${escape(surface.root || '')}</small></th>
        <td>${escape(textLabel(FLEET_STATUS_LABELS, surface.status) || 'Belum diterjemahkan')}</td></tr>`).join('')
    : `<tr><td colspan="2">Data armada tidak tersedia di tampilan ini${fleet && fleet.error ? ` · ${escape(fleet.error)}` : ''}.</td></tr>`;

  const limitationList = entries => `<ul>${entries.map(entry => `<li>${escape(entry)}</li>`).join('')}</ul>`;

  const fixtureIds = items.filter(item => item.fixture).map(item => item.id);
  const fixtureLabel = fixtureIds.length ? fixtureIds.join(', ') : 'tidak ada';
  // Every coverage state is stated separately: a missing, empty, or unreadable
  // timeline is never folded into "no events" as if it were measured zero activity.
  const coverage = `${totals.substantiveTimeline} dari ${totals.realItems} work item nyata memiliki linimasa substantif; `
    + `${totals.manifestOnly} hanya manifest · ${totals.emptyTimeline} kosong · `
    + `${totals.missingTimeline} hilang · ${totals.unreadableTimeline} tidak terbaca. `
    + `Item simulasi: ${totals.fixtureItems} · Item nyata: ${totals.realItems}. `
    + `Id item simulasi: ${fixtureLabel}. `
    + 'Status hilang/kosong/tidak terbaca adalah fakta rekaman, bukan bukti nol aktivitas. '
    + `Agregat hanya mencakup item nyata; ${totals.fixtureEvents} kejadian simulasi dikecualikan dari semua agregat di atas.`;

  return `<section class="heading"><p class="kicker">RUANG KERJA LOKAL / .ecc-opl · ANALITIK</p>
    <h1>Intelijen operasional</h1>
    <p>${totals.items} work item dipindai · ${totals.events} kejadian linimasa tercatat ·
    ${totals.plan} kejadian rencana / ${totals.review} kejadian tinjauan /
    ${totals.approval} kejadian persetujuan · ${totals.acceptance} kejadian penerimaan ·
    ${totals.evidence} kejadian bukti. Dihitung hanya dari sumber yang dikutip di bawah.</p></section>
    ${warnings(issue ? [issue] : [])}
    <section class="notice" role="note" aria-label="Cakupan data">
      <h2>Cakupan data</h2><p>${escape(coverage)}</p>
    </section>
    <section class="notice" role="note">
      <h2>Keterbatasan data (baca sebelum menafsirkan angka)</h2>
      <p><strong>Data yang ada:</strong></p>${limitationList(limitations.present)}
      <p><strong>Data yang tidak ada:</strong></p>${limitationList(limitations.absent)}
      <p><strong>Aturan:</strong> ${escape(limitations.rule)}</p>
    </section>
    <section>
      <h2>Work item (status siklus hidup saat ini · rentang kejadian tercatat · rencana/tinjauan/persetujuan tercatat · penerimaan/bukti tercatat · kejadian tercatat)</h2>
      <p>${statusSummary}</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Tabel analitik work item">
      <table><thead><tr><th scope="col">Work item</th><th scope="col">Status siklus hidup saat ini</th>
      <th scope="col">Rentang kejadian tercatat</th><th scope="col">Kejadian rencana / tinjauan / persetujuan tercatat</th>
      <th scope="col">Kejadian penerimaan / bukti tercatat</th><th scope="col">Kejadian tercatat</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">Tidak ada work item di bawah <code>.ecc-opl/work-items/</code>.</td></tr>'}</tbody></table></div>
    </section>
    <section>
      <h2>Kapabilitas armada per permukaan</h2>
      <p>Sumber: ${code((fleet && fleet.source) || 'scripts/lib/doctor-capability.js buildCapabilityReport')} · status adalah tingkat tertinggi yang terbukti.</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Tabel kapabilitas armada">
      <table><thead><tr><th scope="col">Permukaan</th><th scope="col">Status kapabilitas</th></tr></thead>
      <tbody>${fleetRows}</tbody></table></div>
    </section>`;
}

// `closed` is the only recorded terminal lifecycle status in this workspace; every open,
// running or blocked status therefore needs attention. Fixture items are reported separately
// (matching the analytics view) and never counted as real work.
const TERMINAL_STATUS = new Set(['closed']);

function needsAttention(item) {
  return !TERMINAL_STATUS.has(String(item.status || '').toLowerCase());
}

// Each reason is computed from data this view actually reads. An item may match more than
// one reason; the headline total counts unique items, not the sum of reasons.
const ATTENTION_REASONS = [
  { key: 'lifecycle', label: 'Siklus hidup belum ditutup',
    hint: 'Item masih berstatus aktif atau status lain yang belum ditutup.',
    test: item => needsAttention(item) },
  { key: 'acceptance', label: 'Penerimaan belum tercatat',
    hint: 'Tidak ada hasil penerimaan yang terekam di manifest, progres, atau linimasa.',
    test: item => !item.acceptance },
  { key: 'verification', label: 'Verifikasi belum tercatat',
    hint: 'Tidak ada status verifikasi yang terekam untuk item ini.',
    test: item => !item.verificationStatus },
  { key: 'delivery', label: 'Penyerahan belum tercatat',
    hint: 'Belum ada catatan penyerahan untuk item ini.',
    test: item => item.delivery !== 'recorded' },
  { key: 'evidence', label: 'Bukti bermasalah',
    hint: 'Ada berkas rujukan yang tidak terbaca atau tautan yang tidak dapat dipastikan.',
    test: item => Array.isArray(item.issues) && item.issues.length > 0 },
];

function summaryBlock(items) {
  const real = items.filter(item => !item.fixture);
  const fixtures = items.filter(item => item.fixture);
  const attention = real.filter(needsAttention);
  const statusCounts = new Map();
  for (const item of real) {
    const key = item.status || 'Belum tercatat';
    statusCounts.set(key, (statusCounts.get(key) || 0) + 1);
  }
  const statusTags = [...statusCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([key, count]) => `<span class="tag">${escape(textLabel(LIFECYCLE_LABELS, key) || 'Belum tercatat')} · ${count}</span>`).join(' ')
    || '<span class="tag gap">Belum tercatat</span>';
  const reasons = ATTENTION_REASONS.map(reason => ({ ...reason, count: attention.filter(reason.test).length }));
  return `<dl class="facts summary" aria-label="Ringkasan work item">
    <div><dt>Total item</dt><dd data-summary="total">${items.length}</dd></div>
    <div><dt>Item nyata</dt><dd data-summary="real">${real.length}</dd></div>
    <div><dt>Item simulasi</dt><dd data-summary="fixture">${fixtures.length}</dd></div>
    <div><dt>Perlu perhatian</dt><dd data-summary="attention">${attention.length}</dd></div>
    <div><dt>Menurut status siklus hidup (item nyata)</dt><dd data-summary="statuses">${statusTags}</dd></div></dl>
    <section class="notice" role="note" aria-labelledby="attention-reasons">
      <h2 id="attention-reasons">Perlu perhatian · ${attention.length} item</h2>
      <p class="hint">Rincian per alasan. Satu item dapat muncul di lebih dari satu alasan; angka total menghitung item unik.</p>
      <ul>${reasons.map(reason => `<li><strong>${escape(reason.label)}</strong> <span class="tag">${reason.count}</span><br><small>${escape(reason.hint)}</small></li>`).join('')}</ul>
    </section>`;
}

function eventChain(root, item) {
  const chain = readEventChain(root, item.id) || [];
  if (!chain.length) return '<p class="hint">Belum ada aktivitas yang tercatat.</p>';
  return `<ol class="chain">${chain.map(event => `<li><strong>${escape(textLabel(STAGE_LABELS, event.kind) || 'Riwayat')}</strong>${event.revision ? ` · ${escape(event.revision)}` : ''}
    ${event.status ? labelTag(RESULT_LABELS, event.status) : ''}${event.at ? ` <small>${escape(timestamp(event.at))}</small>` : ''}
    ${event.note ? `<br><small class="note">${escape(event.note)}</small>` : ''}${sourceBlock(event.source)}</li>`).join('')}</ol>`;
}

function itemNode(root, item, expandAll) {
  return `<li data-item="${escape(item.id)}"><details class="item"${expandAll ? ' open' : ''}>
    <summary>${itemTitle(item)}
    ${labelTag(LIFECYCLE_LABELS, item.status)}${item.disposition ? ` ${labelTag(DISPOSITION_LABELS, item.disposition)}` : ''}
    ${item.verificationStatus ? labelTag(VERIFICATION_LABELS, item.verificationStatus) : ''}
    ${item.fixture ? '<span class="tag">Data simulasi</span>' : ''}</summary>
    <dl class="facts"><div><dt>Penerimaan / verifikasi</dt><dd>${acceptance(item)}</dd></div>
    <div><dt>Penyerahan</dt><dd>${receiptText(item)}</dd></div></dl>
    <p class="hint">Riwayat aktivitas · <a href="${itemLink(item.id)}">Halaman lengkap item →</a></p>
    ${eventChain(root, item)}</details></li>`;
}

function indexPage({ items, issue, root, expandAll = false }) {
  return `<section class="heading"><p class="kicker">RUANG KERJA LOKAL / .ecc-opl</p><h1>Work item</h1>
    <p>${items.length} item · Pilih item untuk melihat riwayatnya.
    <a href="/?view=analytics">Intelijen operasional →</a> <a href="/?view=traceability">Matriks ketertelusuran →</a> <a href="/?view=decisions">Keputusan owner →</a></p></section>
    ${warnings(issue ? [issue] : [])}${summaryBlock(items)}
    ${items.length ? `<div class="toolbar"><h2>Pohon work item</h2>
    <nav aria-label="Kontrol pohon"><a href="/?expand=all">Buka semua</a> <a href="/">Tutup semua</a></nav></div>
    <ul class="tree root item-tree">${items.map(item => itemNode(root, item, expandAll)).join('')}</ul>`
    : '<p>Tidak ada work item di bawah <code>.ecc-opl/work-items/</code>.</p>'}`;
}

function labels(row) {
  const acceptanceRecord = ['Item manifest', 'Recorded progress'].includes(row.kind) || row.data?.artifact === 'acceptance';
  const verification = acceptanceRecord && row.data.syntheticEvidence !== true
    && row.data.acceptance?.syntheticEvidence !== true
    && (row.data.acceptance?.verificationStatus ?? row.data.verificationStatus);
  const verdict = row.kind === 'Delivery receipt' && row.data.verdict;
  return [
    textLabel(RESULT_LABELS, row.status),
    textLabel(VERIFICATION_LABELS, verification),
    textLabel(VERDICT_LABELS, verdict),
    row.supersededBy && 'Digantikan',
    row.approvedBy && 'Disetujui',
  ].filter(value => typeof value === 'string' && value);
}

function recordDetails(row) {
  return `${row.kind === 'Fixture evidence' ? '<p>Hasil simulasi yang tercatat; bukan penerimaan atau status penyerahan item ini.</p>' : ''}
    ${row.recordedPath ? `<p>Dokumen tercatat: ${code(row.recordedPath)}</p>` : ''}
    ${row.parent ? `<p>Ditautkan ke: ${code(row.parent)}</p>` : ''}
    ${row.supersededBy ? `<p>Digantikan oleh: ${code(row.supersededBy)}</p>` : ''}
    ${row.approvedBy ? `<p>Bukti persetujuan: ${code(row.approvedBy)}</p>` : ''}
    ${row.linkIssue ? `<p class="notice">${escape(row.linkIssue)}</p>` : ''}
    ${row.data ? rawBlock('muatan rekaman', JSON.stringify(row.data, null, 2)) : ''}
    ${row.file ? rawBlock(`isi berkas · ${row.file.source}`, row.file.text)
    : row.recordedPath ? '<p>Tidak ada pratinjau inline. Path tercatat tetap ditampilkan di atas.</p>' : ''}`;
}

function tree(rows) {
  const byParent = new Map();
  for (const row of rows) {
    if (!byParent.has(row.parent)) byParent.set(row.parent, []);
    byParent.get(row.parent).push(row);
  }
  const ordered = group => [...group].sort((a, b) => STAGES.indexOf(a.kind) - STAGES.indexOf(b.kind));
  function branch(row) {
    const children = byParent.get(row.key);
    return `<li id="${escape(row.key)}"><details><summary><strong>${escape(textLabel(STAGE_LABELS, row.kind) || 'Rekaman')}</strong>
      ${row.revision ? ` · ${escape(row.revision)}` : ''} ${labels(row).map(label => `<span class="tag">${escape(label)}</span>`).join(' ')}
      <small>${code(row.source)}${row.entry ? ` · entri ${row.entry}` : ''}</small></summary>
      ${recordDetails(row)}${children ? `<ul class="tree">${ordered(children).map(branch).join('')}</ul>` : ''}</details></li>`;
  }
  return `<ul class="tree root">${ordered(byParent.get(null) || []).map(branch).join('')}</ul>`;
}

function flatTable(item, sort, dir) {
  const value = (row, field) => field === 'status' ? labels(row).join(' · ') : (row[field] ?? '');
  const rows = sort ? [...item.rows].sort((a, b) => (dir === 'desc' ? -1 : 1)
    * value(a, sort).localeCompare(value(b, sort), undefined, { numeric: true })) : item.rows;
  return `<div class="table-wrap" role="region" aria-label="Tabel silsilah" tabindex="0"><table>
    <thead><tr>${Object.entries(COLUMNS).map(([field, title]) => {
    const current = sort === field;
    const next = current && dir === 'asc' ? 'desc' : 'asc';
    return `<th scope="col"${current ? ` aria-sort="${dir === 'asc' ? 'ascending' : 'descending'}"` : ''}>
      <a href="${itemLink(item.id, { view: 'table', sort: field, dir: next })}">${title}${current ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}</a></th>`;
  }).join('')}</tr></thead><tbody>${rows.map(row => `<tr>
    <th scope="row"><details><summary>${escape(textLabel(STAGE_LABELS, row.kind) || row.kind || 'Rekaman')}</summary>${recordDetails(row)}</details></th>
    ${Object.keys(COLUMNS).slice(1).map(field => `<td>${field === 'source' ? code(value(row, field)) : escape(value(row, field) || '—')}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`;
}

function requirementsSection(item) {
  const entries = item.requirements?.entries || [];
  if (!entries.length) {
    return `<p class="hint">Belum tercatat — tidak ada berkas persyaratan pekerjaan yang terekam.
      ${item.requirements?.source ? code(item.requirements.source) : ''}</p>`;
  }
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Persyaratan pekerjaan">
    <table><thead><tr><th scope="col">Persyaratan</th><th scope="col">Teks</th><th scope="col">Sumber</th></tr></thead>
    <tbody>${entries.map(entry => `<tr><th scope="row">${escape(entry.id)}
      ${entry.contentSha256 ? `<small>${code(entry.contentSha256.slice(0, 12) + '…')}</small>` : ''}</th>
      <td>${escape(entry.content)}</td><td>${code(entry.source || item.requirements.source)}</td></tr>`).join('')}</tbody></table></div>`;
}

function deliveriesSection(item) {
  const receipts = item.rows.filter(row => row.kind === 'Delivery receipt');
  if (!receipts.length) {
    return `<p class="hint">Belum ada catatan penyerahan.${item.delivery === 'unavailable' ? ' Data penyerahan tidak tersedia.' : ''}</p>`;
  }
  return `<div class="table-wrap" tabindex="0" role="region" aria-label="Hasil pekerjaan yang diserahkan">
    <table><thead><tr><th scope="col">Disposisi</th><th scope="col">Putusan penyerahan</th><th scope="col">Sumber</th></tr></thead>
    <tbody>${receipts.map(row => `<tr>
      <td>${labelTag(DISPOSITION_LABELS, row.data.disposition)}</td>
      <td>${row.data.verdict ? labelTag(VERDICT_LABELS, row.data.verdict) : '<span class="tag gap">Belum tercatat</span>'}</td>
      <td>${sourceBlock(row.source)}</td></tr>`).join('')}</tbody></table></div>`;
}

function artifactsSection(item) {
  const artifacts = item.rows.filter(row => row.recordedPath && row.kind !== 'Delivery receipt');
  if (!artifacts.length) return '<p class="hint">Belum ada dokumen pendukung yang tercatat.</p>';
  return `<ul class="artifact-list">${artifacts.map(row => {
    const { action } = eventAction(row);
    return `<li><strong>${escape(action || textLabel(STAGE_LABELS, row.kind) || 'Dokumen')}</strong>
      ${code(row.recordedPath)}
      ${row.file ? rawBlock(`isi berkas · ${row.file.source}`, row.file.text)
    : '<span class="tag gap">Pratinjau tidak tersedia</span>'}</li>`;
  }).join('')}</ul>`;
}

function itemPage(item, query) {
  const isTable = query.get('view') === 'table';
  const sort = Object.hasOwn(COLUMNS, query.get('sort')) ? query.get('sort') : null;
  const dir = query.get('dir') === 'desc' ? 'desc' : 'asc';
  const events = item.rows.filter(row => /^event-\d+$/u.test(row.key));
  return `<section class="heading"><p class="kicker"><a href="/">Work item</a> / ${code(item.id)}</p>
    <h1>${escape(item.title || item.id)}</h1>${sourceBlock(item.manifestSource)}</section>
    ${item.fixture ? `<section class="notice" role="note"><p><strong>Data simulasi/pengujian.</strong>
      Item ini ditandai sebagai fixture; hasilnya bukan hasil pekerjaan nyata dan tidak dihitung sebagai pekerjaan nyata.</p></section>` : ''}
    ${warnings(item.issues)}
    <section aria-labelledby="summary"><h2 id="summary">Ringkasan pekerjaan</h2>
      <dl class="facts">
        <div><dt>Tujuan pekerjaan</dt><dd>${escape(item.title || item.id)}<small>${code(item.id)}</small></dd></div>
        <div data-dimension="lifecycle" data-recorded="${escape(item.status || '')}"><dt>Status siklus hidup</dt>
          <dd>${labelTag(LIFECYCLE_LABELS, item.status)}${item.disposition ? ` ${labelTag(DISPOSITION_LABELS, item.disposition)}` : ''}
          ${sourceBlock(item.manifestSource)}</dd></div>
        <div data-dimension="verification" data-recorded="${escape(item.verificationStatus || '')}"><dt>Verifikasi</dt>
          <dd>${labelTag(VERIFICATION_LABELS, item.verificationStatus)}
          ${sourceBlock(item.acceptanceSource)}</dd></div>
        <div data-dimension="acceptance" data-recorded="${escape(item.acceptance || '')}"><dt>Penerimaan</dt>
          <dd>${labelTag(ACCEPTANCE_LABELS, item.acceptance)}</dd></div>
        <div data-dimension="delivery" data-recorded="${escape(item.delivery || '')}"><dt>Penyerahan</dt>
          <dd>${receiptText(item)}${sourceBlock(item.receiptSource)}</dd></div>
        <div data-dimension="attention"><dt>Perlu perhatian</dt><dd>${escape(attentionLine(item))}</dd></div>
      </dl>
      <p class="hint">Status siklus hidup, verifikasi, dan penerimaan adalah tiga dimensi terpisah yang dibaca apa adanya dari rekaman.</p>
    </section>
    <section aria-labelledby="requirements"><h2 id="requirements">Persyaratan pekerjaan</h2>
      ${requirementsSection(item)}</section>
    <section aria-labelledby="deliveries"><h2 id="deliveries">Hasil pekerjaan yang diserahkan</h2>
      ${deliveriesSection(item)}</section>
    <section aria-labelledby="history"><h2 id="history">Riwayat aktivitas</h2>
      ${events.length ? `<ol class="narrative">${events.map(narrativeEntry).join('')}</ol>`
    : '<p class="hint">Belum ada aktivitas yang tercatat.</p>'}</section>
    <section aria-labelledby="artifacts"><h2 id="artifacts">Dokumen dan bukti pendukung</h2>
      ${artifactsSection(item)}</section>
    <section aria-labelledby="records"><div class="toolbar"><h2 id="records">Rekaman terperinci</h2>
    <nav aria-label="Tampilan rekaman"><a href="${itemLink(item.id)}"${isTable ? '' : ' aria-current="page"'}>Pohon</a>
    <a href="${itemLink(item.id, { view: 'table' })}"${isTable ? ' aria-current="page"' : ''}>Tabel</a></nav></div>
    <p class="hint">Tautan hanya memakai relasi yang tercatat. Pratinjau berkas menampilkan isi saat ini, bukan revisi historis.
    Isi JSON dan berkas tersembunyi di balik "Data mentah".</p>
    ${item.rows.length ? (isTable ? flatTable(item, sort, dir) : tree(item.rows)) : '<p class="hint">Belum ada rekaman.</p>'}</section>`;
}

const DECISION_HINTS = {
  gate: 'Kejadian rencana/PRD tercatat dengan hasil "menunggu persetujuan" dan tidak ada kejadian persetujuan sesudahnya.',
  partial: 'Hasil kejadian yang tercatat, atau laporan akhir ke owner, menyatakan status sebagian / terblokir / belum lengkap.',
  residual: 'Laporan akhir ke owner mencatat sisa pekerjaan atau butir keputusan owner yang menunggu keputusan owner.',
};
const DECISION_CATEGORY_LABELS = {
  gate: 'Gerbang menunggu persetujuan',
  partial: 'Status sebagian atau terblokir',
  residual: 'Sisa pekerjaan menunggu keputusan owner',
};

function decisionsPage(decisions) {
  const categoryBlock = category => `<section aria-labelledby="cat-${category.key}"><h2 id="cat-${category.key}">${escape(DECISION_CATEGORY_LABELS[category.key] || 'Kategori keputusan')}
    <span class="tag">${category.entries.length} entri</span></h2>
    <p class="hint">${escape(DECISION_HINTS[category.key])}</p>
    ${category.entries.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="${escape(DECISION_CATEGORY_LABELS[category.key] || '')}">
    <table><thead><tr><th scope="col">Work item</th><th scope="col">Siklus hidup</th><th scope="col">Bukti tercatat</th>
    <th scope="col">Berkas sumber</th></tr></thead><tbody>${category.entries.map(entry => `<tr>
    <th scope="row"><a href="${itemLink(entry.id)}">${escape(entry.title)}</a><small>${code(entry.id)}</small></th>
    <td>${escape(textLabel(LIFECYCLE_LABELS, entry.status) || 'Belum tercatat')}</td>
    <td><details class="source"><summary>Bukti</summary><p>${code(entry.evidence ? entry.evidence.text : '')}</p></details>
      <small>${escape(DECISION_HINTS[category.key])}</small></td>
    <td>${sourceBlock(entry.source)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p>Tidak ada work item yang tercatat di kategori ini. Kosong dilaporkan apa adanya — tidak ada yang disimpulkan.</p>'}</section>`;
  return `<section class="heading"><p class="kicker"><a href="/">Work item</a> / Keputusan owner</p>
    <h1>Keputusan owner</h1><p>${decisions.items.scanned} work item dipindai di bawah <code>.ecc-opl/work-items/</code> ·
    hanya-baca; setiap entri tertaut ke berkas sumbernya. Item yang manifest-nya menandai <code>closed</code> diperlakukan sudah diputuskan dan dikecualikan.</p></section>
    ${warnings(decisions.issue ? [decisions.issue] : [])}
    ${decisions.categories.map(categoryBlock).join('')}`;
}

const cell = (recorded, gapLabel, render) => recorded
  ? render(recorded)
  : `<span class="tag gap">${escape(gapLabel)}</span>`;

// AR1-03: the identity state must be READABLE in the Matrix, not only present in
// the data model. An unknown current identity means a historical verification is
// not the current status, however strong it once was.
function identityNote(row) {
  if (row.identityState === 'UNKNOWN') {
    return ' <span class="tag gap" data-identity="UNKNOWN">identitas kini tak diketahui — status historis bukan status kini</span>';
  }
  if (row.identityState === 'HISTORICAL') {
    return ' <span class="tag gap" data-identity="HISTORICAL">digest kini berbeda — bukti lama tidak berlaku</span>';
  }
  if (row.identityState === 'LEGACY') {
    // R1-F05: a row with no digest identity is labelled as the latest recorded
    // relation, never presented as a digest-verified current relation.
    return ' <span class="tag" data-identity="LEGACY">baris lama — relasi terekam terakhir (tanpa identitas digest)</span>';
  }
  if (row.identityChanged) {
    return ' <span class="tag" data-identity="CHANGED">identitas persyaratan berubah</span>';
  }
  return '';
}

function traceabilityPage(matrix) {
  const itemBlock = item => {
    const rows = item.rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Matriks ketertelusuran untuk ${escape(item.id)}">
      <table><thead><tr><th scope="col">Persyaratan</th><th scope="col">Uji (identitas tercatat)</th>
      <th scope="col">Bukti (path tercatat)</th><th scope="col">Status verifikasi</th><th scope="col">Sumber</th></tr></thead>
      <tbody>${item.rows.map(row => `<tr>
        <th scope="row">${escape(row.requirementId || 'tak teridentifikasi')}<small>${row.requirementSha256 ? code(row.requirementSha256.slice(0, 12) + '…') : ''}</small></th>
        <td>${cell(row.test, 'Belum tercatat', test => code(test.sha256.slice(0, 16) + '…'))}</td>
        <td>${cell(row.evidence, 'Belum tercatat', evidence => code(evidence.path))}</td>
        <td>${cell(row.verificationStatus, 'Belum tercatat', status => labelTag(VERIFICATION_LABELS, status))}${identityNote(row)}</td>
        <td>${code(row.source)}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="notice">Belum ada identitas persyaratan yang terekam di berkas item ini (tidak ada kejadian penerimaan dengan id persyaratan, tidak ada berkas rencana/PRD di disk untuk diurai).</p>`;
    const fixture = item.fixture ? `<details class="fixture"><summary><strong>Fixture sintetis</strong>
      (terpisah dari status item) · ${item.fixture.rows.length} baris fixture</summary>
      <p>${escape(item.fixture.label)}</p>
      ${item.fixture.recordedStatuses.length ? `<p>Nilai status verifikasi yang tercatat pada fixture: ${item.fixture.recordedStatuses.map(entry => `${labelTag(VERIFICATION_LABELS, entry.value)} ${sourceBlock(entry.path)}`).join(' ')}</p>` : ''}
      ${item.fixture.rows.map(row => `<p>persyaratan fixture ${code(row.requirementId || 'tak teridentifikasi')} · uji ${row.test ? code(row.test.sha256.slice(0, 16) + '…') : '<span class="tag gap">Belum tercatat</span>'} · bukti ${row.evidence ? code(row.evidence.path) : '<span class="tag gap">tidak ada</span>'} · hasil ${escape(textLabel(RESULT_LABELS, row.outcome) || 'Belum tercatat')}</p>`).join('')}
      </details>` : '';
    return `<section class="tm-item" aria-labelledby="tm-${escape(item.id)}"><h3 id="tm-${escape(item.id)}">
      <a href="${itemLink(item.id)}">${escape(item.title || item.id)}</a> <small>${code(item.id)}</small></h3>
      <p class="hint">${item.summary.requirements} persyaratan · ${item.summary.linkedTestOrStatus} tertaut ke uji/status tercatat ·
      ${item.summary.gaps} celah${item.verificationStatus ? ` · status verifikasi item ${labelTag(VERIFICATION_LABELS, item.verificationStatus)}` : ' · status verifikasi item <span class="tag gap">Belum tercatat</span>'}</p>
      ${rows}${fixture}</section>`;
  };
  return `<section class="heading"><p class="kicker"><a href="/">Work item</a> / Matriks ketertelusuran</p>
    <h1>Matriks ketertelusuran persyaratan</h1>
    <p>Disusun hanya dari data yang tercatat di berkas <code>.ecc-opl</code> tiap item. Sel yang tidak tercatat ditampilkan sebagai celah berlabel —
    tanpa menebak kemiripan nama, tanpa tautan yang dikarang. Item yang bukti penerimaan terintegrasinya adalah fixture sintetis yang ditandai eksplisit
    ditampilkan di blok fixture terpisah, tidak pernah dilebur ke status item itu sendiri.</p></section>
    ${warnings(matrix.issue ? [matrix.issue] : [])}
    ${matrix.items.map(itemBlock).join('')}`;
}

function replayPage(item) {
  const events = item.rows.filter(row => row.key.startsWith('event-')).map((row, index) => ({
    step: index + 1,
    kind: row.kind,
    revision: row.revision || null,
    status: row.status || null,
    at: row.at || null,
    source: row.source,
    recordedPath: row.recordedPath || null,
    data: row.data,
  }));
  const payload = JSON.stringify(events).replace(/</g, '\\u003c');
  return `<section class="heading"><p class="kicker"><a href="${itemLink(item.id)}">${escape(item.title || item.id)}</a> / Replay</p>
    <h1>Replay linimasa</h1><p>${events.length} kejadian tercatat, diputar dalam urutan rekaman. Isi kejadian ditampilkan apa adanya dari
    <code>timeline.jsonl</code>. Hanya-baca — memutar ulang tidak mengubah apa pun.</p></section>
    ${warnings(item.issues)}<section aria-labelledby="replay">
    <div class="toolbar"><h2 id="replay">Replay</h2>
    <nav aria-label="Kontrol replay"><button type="button" id="prev" disabled>← Mundur</button>
    <span id="counter" class="tag">0 / ${events.length}</span>
    <button type="button" id="next"${events.length ? '' : ' disabled'}>Maju →</button>
    <button type="button" id="restart"${events.length ? '' : ' disabled'}>↺ Ulang</button></nav></div>
    <ol id="reel" class="reel" aria-live="polite">${events.map(event => `<li data-step="${event.step}">
      <details><summary><strong>${escape(textLabel(STAGE_LABELS, event.kind) || 'Rekaman')}</strong>${event.revision ? ` · ${escape(event.revision)}` : ''}
      ${event.status ? labelTag(RESULT_LABELS, event.status) : ''}
      ${event.at ? `<small>${escape(timestamp(event.at))}</small>` : ''}</summary>
      ${sourceBlock(event.source, event.recordedPath)}
      <pre>${escape(JSON.stringify(event.data, null, 2))}</pre></details></li>`).join('')}</ol>
    ${events.length ? '' : '<p>Tidak ada kejadian untuk direplay.</p>'}</section>
    <script>window.__REPLAY__=${payload};</script>
    <script>
    (() => {
      const reel = document.getElementById('reel');
      const counter = document.getElementById('counter');
      const prev = document.getElementById('prev');
      const next = document.getElementById('next');
      const restart = document.getElementById('restart');
      const steps = [...reel.children];
      let cursor = 0;
      const render = () => {
        steps.forEach((li, index) => { li.classList.toggle('played', index < cursor); li.classList.toggle('current', index === cursor - 1); });
        counter.textContent = cursor + ' / ' + steps.length;
        prev.disabled = cursor === 0;
        next.disabled = cursor >= steps.length;
      };
      const go = delta => { cursor = Math.max(0, Math.min(steps.length, cursor + delta)); render(); };
      prev.addEventListener('click', () => go(-1));
      next.addEventListener('click', () => go(1));
      restart.addEventListener('click', () => { cursor = 0; render(); });
      render();
    })();
    </script>`;
}

/**
 * Build the fleet component for the analytics view from the live capability
 * report. Lands only the three work-item-helper surfaces and their proven
 * status, with the source module named. Degrades to an error marker (never a
 * fabricated status) if the report cannot be built.
 */
function buildFleet(root) {
  try {
    const report = buildCapabilityReport({ repoRoot: root, projectRoot: root });
    const capability = (report.capabilities || []).find(entry => entry.id === 'work-item-delivery');
    return {
      source: 'scripts/lib/doctor-capability.js · buildCapabilityReport (work-item-delivery)',
      surfaces: ((capability && capability.surfaces) || []).map(surface => ({
        surface: surface.surface,
        root: surface.root,
        status: surface.status,
      })),
    };
  } catch (error) {
    return { error: error.message };
  }
}

function startExplorer({ root = process.cwd(), port = 3468, fleetBuilder = buildFleet } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid local port');
  root = fs.realpathSync(root);
  const server = http.createServer((req, res) => {
    function send(status, body, mediaType = 'text/html', contentDisposition = null) {
      res.writeHead(status, {
        'Content-Type': `${mediaType}; charset=utf-8`, 'Cache-Control': 'no-store',
        ...(contentDisposition ? { 'Content-Disposition': contentDisposition } : {}),
        'Content-Security-Policy': "default-src 'none'; style-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    }
    const error = (status, message) => send(status, page(`<h1>${escape(message)}</h1><p><a href="/">Kembali ke daftar work item</a></p>`));
    if (!isAllowedHostHeader(req.headers.host, HOSTNAMES)) return error(421, 'Permintaan salah arah');
    if ((req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)
        || req.headers['sec-fetch-site'] === 'cross-site') return error(403, 'Origin tidak diizinkan');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return error(405, 'Server hanya-baca');
    }
    let url;
    try { url = new URL(req.url, `http://${HOST}`); } catch { return error(400, 'Permintaan tidak valid'); }
    if (url.pathname === '/explorer.css') return send(200, CSS, 'text/css');
    if (url.pathname !== '/') return error(404, 'Halaman tidak ditemukan');
    try {
      if (url.searchParams.get('view') === 'traceability') {
        return send(200, page(traceabilityPage(readTraceabilityMatrix(root))));
      }
      if (url.searchParams.get('view') === 'decisions') {
        return send(200, page(decisionsPage(readOwnerDecisions(root))));
      }
      if (url.searchParams.get('view') === 'analytics') {
        return send(200, page(analyticsPage(readAnalytics(root, { fleet: fleetBuilder(root) }))));
      }
      if (!url.searchParams.has('item')) {
        return send(200, page(indexPage({
          ...readItems(root),
          root,
          expandAll: url.searchParams.get('expand') === 'all',
        })));
      }
      const item = readItem(root, url.searchParams.get('item'));
      if (!item) return error(404, 'Work item tidak ditemukan');
      const view = url.searchParams.get('view');
      if (view === 'replay') return send(200, page(replayPage(item)));
      if (view === 'continue') {
        const brief = buildResumeBrief(root, item.id);
        if (!brief) return error(404, 'Work item tidak ditemukan');
        // The brief is an OUTPUT (a download), never a write to the target item.
        return send(200, brief.brief, 'text/plain', `attachment; filename="${item.id}.resume-brief.txt"`);
      }
      return send(200, page(itemPage(item, url.searchParams)));
    } catch (err) {
      console.error('[workflow-explorer] Cannot read workspace:', err.message);
      return error(500, 'Ruang kerja tidak tersedia');
    }
  });
  return server.listen(port, HOST);
}

if (require.main === module) {
  try {
    const arg = process.argv[2] ?? '3468';
    if (!/^\d+$/u.test(arg) || process.argv.length > 3) throw new Error('Usage: node scripts/workflow-explorer.js [port]');
    const server = startExplorer({ port: Number(arg) });
    server.once('listening', () => console.log(`Workflow Explorer (read-only): http://${HOST}:${server.address().port}`));
    server.once('error', err => {
      console.error(`[workflow-explorer] ${err.message}`);
      process.exitCode = 1;
    });
  } catch (err) {
    console.error(`[workflow-explorer] ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { startExplorer };
