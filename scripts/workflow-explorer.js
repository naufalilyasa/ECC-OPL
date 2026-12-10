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
const COLUMNS = { kind: 'Record', revision: 'Revision', status: 'Recorded status', at: 'Timestamp', source: 'Source' };
const STAGES = ['PRD', 'Plan', 'Amendment', 'TDD / test', 'Review', 'Approval', 'Acceptance / verify',
  'Delivery receipt', 'Evidence', 'Supporting evidence', 'Fixture evidence', 'Item manifest', 'Recorded progress', 'Other history'];

function itemLink(item, params = {}) {
  return escape(`/?${new URLSearchParams({ item, ...params })}`);
}

function page(body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>ECC Workflow Explorer</title><link rel="stylesheet" href="/explorer.css"></head><body>
    <header><a href="/" aria-label="ECC Workflow Explorer home"><span class="mark">ECC</span> Workflow Explorer</a>
    <span class="read-only">Read-only · loopback</span></header><main>${body}</main></body></html>`;
}

function warnings(issues) {
  return issues.length ? `<details class="notice"><summary>Partial data · ${issues.length} recorded read or link issues</summary>
    <ul>${issues.map(issue => `<li>${code(issue)}</li>`).join('')}</ul></details>` : '';
}

function acceptance(item) {
  return `${escape(item.acceptance || 'Not recorded')} <span class="tag">${escape(item.verificationStatus || 'Legacy · no verificationStatus')}</span>
    ${item.acceptanceSource ? `<small>${code(item.acceptanceSource)}</small>` : ''}`;
}

function receiptText(item) {
  return escape({ recorded: 'Receipt recorded', absent: 'No receipt recorded', unavailable: 'Receipt data unavailable' }[item.delivery]);
}

function formatDuration(ms) {
  if (ms === null || ms === undefined) return 'Not recorded';
  if (ms < 0) return 'Not recorded';
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `${minutes} min`;
  const hours = ms / 3600000;
  if (hours < 48) return `${hours.toFixed(1)} h`;
  return `${(hours / 24).toFixed(1)} d`;
}

function analyticsPage(analytics) {
  const { items, totals, fleet, limitations, issue } = analytics;
  const statusCounts = {};
  for (const item of items) {
    const key = item.status || 'Not recorded';
    statusCounts[key] = (statusCounts[key] || 0) + 1;
  }
  const statusSummary = Object.entries(statusCounts)
    .sort((left, right) => right[1] - left[1])
    .map(([key, count]) => `<span class="tag">${escape(key)} · ${count}</span>`).join(' ');

  const rows = items.map(item => `<tr>
    <th scope="row"><a href="${itemLink(item.id)}">${escape(item.title || item.id)}</a><small>${code(item.id)}</small></th>
    <td>${escape(item.status || 'Not recorded')}</td>
    <td>${escape(formatDuration(item.durationMs))}<small>${item.created ? `${code(item.sources.manifest)} · ${escape(item.created)} → ${escape(item.lastEvent || 'n/a')}` : ''}</small></td>
    <td>${item.counts.plan} / ${item.counts.review} / ${item.counts.approval}</td>
    <td>${item.counts.acceptance} / ${item.counts.evidence}</td>
    <td>${item.eventCount}<small>${code(item.sources.timeline)}</small></td>
  </tr>`).join('');

  const fleetRows = fleet && Array.isArray(fleet.surfaces) && fleet.surfaces.length
    ? fleet.surfaces.map(surface => `<tr>
        <th scope="row">${escape(surface.surface)}<small>${escape(surface.root || '')}</small></th>
        <td>${escape(surface.status)}</td></tr>`).join('')
    : `<tr><td colspan="2">Fleet capability unavailable in this view${fleet && fleet.error ? ` · ${escape(fleet.error)}` : ''}.</td></tr>`;

  const limitationList = list => `<ul>${list.map(entry => `<li>${escape(entry)}</li>`).join('')}</ul>`;

  const eventBearing = totals.realItems - totals.manifestOnly;
  const fixtureIds = items.filter(item => item.fixture).map(item => item.id);
  const fixtureLabel = fixtureIds.length ? fixtureIds.join(', ') : 'none';
  const coverage = `${eventBearing} of ${totals.realItems} real work items have at least one recorded timeline event; `
    + `${totals.manifestOnly} are manifest-only. Fixture items: ${totals.fixtureItems} · Real items: ${totals.realItems}. `
    + `Fixture item ids: ${fixtureLabel}. `
    + 'Aggregates cover real items only; '
    + `${totals.fixtureEvents} fixture events are excluded from every aggregate above.`;

  return `<section class="heading"><p class="kicker">LOCAL WORKSPACE / .ecc-opl · ANALYTICS</p>
    <h1>Operational intelligence</h1>
    <p>${totals.items} work items scanned · ${totals.events} recorded timeline events ·
    ${totals.plan} recorded plan events / ${totals.review} recorded review events /
    ${totals.approval} recorded approval events · ${totals.acceptance} recorded acceptance events ·
    ${totals.evidence} recorded evidence events. Computed only from the sources cited below.</p></section>
    ${warnings(issue ? [issue] : [])}
    <section class="notice" role="note" aria-label="Data coverage">
      <h2>Data coverage</h2><p>${escape(coverage)}</p>
    </section>
    <section class="notice" role="note">
      <h2>Data limitations (read this before interpreting any number)</h2>
      <p><strong>Data present:</strong></p>${limitationList(limitations.present)}
      <p><strong>Data absent:</strong></p>${limitationList(limitations.absent)}
      <p><strong>Rule:</strong> ${escape(limitations.rule)}</p>
    </section>
    <section>
      <h2>Work items (current lifecycle status · recorded event span · recorded plan/review/approval · recorded acceptance/evidence · recorded events)</h2>
      <p>${statusSummary}</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Work-item analytics table">
      <table><thead><tr><th scope="col">Work item</th><th scope="col">Current lifecycle status</th>
      <th scope="col">Recorded event span</th><th scope="col">Recorded plan / review / approval events</th>
      <th scope="col">Recorded acceptance / evidence events</th><th scope="col">Recorded events</th></tr></thead>
      <tbody>${rows || '<tr><td colspan="6">No work items available under <code>.ecc-opl/work-items/</code>.</td></tr>'}</tbody></table></div>
    </section>
    <section>
      <h2>Fleet capability per surface</h2>
      <p>Source: ${code((fleet && fleet.source) || 'scripts/lib/doctor-capability.js buildCapabilityReport')} · status is the highest proven tier.</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Fleet capability table">
      <table><thead><tr><th scope="col">Surface</th><th scope="col">Capability status</th></tr></thead>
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

function summaryBlock(items) {
  const real = items.filter(item => !item.fixture);
  const fixtures = items.filter(item => item.fixture);
  const attention = real.filter(needsAttention);
  const statusCounts = new Map();
  for (const item of real) {
    const key = item.status || 'Not recorded';
    statusCounts.set(key, (statusCounts.get(key) || 0) + 1);
  }
  const statusTags = [...statusCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .map(([key, count]) => `<span class="tag">${escape(key)} · ${count}</span>`).join(' ')
    || '<span class="tag gap">none recorded</span>';
  return `<dl class="facts summary" aria-label="Work item summary">
    <div><dt>Total items</dt><dd data-summary="total">${items.length}</dd></div>
    <div><dt>Real items</dt><dd data-summary="real">${real.length}</dd></div>
    <div><dt>Fixture items</dt><dd data-summary="fixture">${fixtures.length}</dd></div>
    <div><dt>Needs attention</dt><dd data-summary="attention">${attention.length}</dd></div>
    <div><dt>By lifecycle status (real items)</dt><dd data-summary="statuses">${statusTags}</dd></div></dl>`;
}

function eventChain(root, item) {
  const chain = readEventChain(root, item.id) || [];
  if (!chain.length) return '<p class="hint">No timeline events recorded.</p>';
  return `<ol class="chain">${chain.map(event => `<li><strong>${escape(event.kind)}</strong>${event.revision ? ` · ${escape(event.revision)}` : ''}
    ${event.status ? `<span class="tag">${escape(event.status)}</span>` : ''}${event.at ? ` <small>${escape(event.at)}</small>` : ''}
    <small>${code(event.source)}</small>${event.note ? `<p>${escape(event.note)}</p>` : ''}</li>`).join('')}</ol>`;
}

function itemNode(root, item, expandAll) {
  return `<li data-item="${escape(item.id)}"><details class="item"${expandAll ? ' open' : ''}>
    <summary><strong>${escape(item.title || item.id)}</strong> <small>${code(item.id)}</small>
    <span class="tag">${escape(item.status || 'Not recorded')}${item.disposition ? ` · ${escape(item.disposition)}` : ''}</span>
    ${item.verificationStatus ? `<span class="tag">${escape(item.verificationStatus)}</span>` : ''}
    ${item.fixture ? '<span class="tag">Synthetic fixture</span>' : ''}</summary>
    <dl class="facts"><div><dt>Acceptance / verification</dt><dd>${acceptance(item)}</dd></div>
    <div><dt>Delivery</dt><dd>${receiptText(item)}</dd></div></dl>
    <p class="hint">Recorded event chain · <a href="${itemLink(item.id)}">Full item page →</a></p>
    ${eventChain(root, item)}</details></li>`;
}

function indexPage({ items, issue, root, expandAll = false }) {
  return `<section class="heading"><p class="kicker">LOCAL WORKSPACE / .ecc-opl</p><h1>Work items</h1>
    <p>${items.length} items · Select an item to inspect its recorded history.
    <a href="/?view=analytics">Operational intelligence →</a> <a href="/?view=traceability">Traceability matrix →</a> <a href="/?view=decisions">Owner decisions →</a></p></section>
    ${warnings(issue ? [issue] : [])}${summaryBlock(items)}
    ${items.length ? `<div class="toolbar"><h2>Work item tree</h2>
    <nav aria-label="Tree controls"><a href="/?expand=all">Expand all</a> <a href="/">Collapse all</a></nav></div>
    <ul class="tree root item-tree">${items.map(item => itemNode(root, item, expandAll)).join('')}</ul>`
    : '<p>No work items available under <code>.ecc-opl/work-items/</code>.</p>'}`;
}

function labels(row) {
  const acceptanceRecord = ['Item manifest', 'Recorded progress'].includes(row.kind) || row.data?.artifact === 'acceptance';
  const verification = acceptanceRecord && row.data.syntheticEvidence !== true
    && row.data.acceptance?.syntheticEvidence !== true
    && (row.data.acceptance?.verificationStatus ?? row.data.verificationStatus);
  const verdict = row.kind === 'Delivery receipt' && row.data.verdict;
  return [row.status, verification, verdict, row.supersededBy && 'Superseded', row.approvedBy && 'Approved']
    .filter(value => typeof value === 'string' && value);
}

function recordDetails(row) {
  return `${row.kind === 'Fixture evidence' ? '<p>Recorded fixture result; not acceptance or delivery status of this work item.</p>' : ''}
    ${row.recordedPath ? `<p>Recorded artifact: ${code(row.recordedPath)}</p>` : ''}
    ${row.parent ? `<p>Linked to: ${code(row.parent)}</p>` : ''}
    ${row.supersededBy ? `<p>Superseded by: ${code(row.supersededBy)}</p>` : ''}
    ${row.approvedBy ? `<p>Approval evidence: ${code(row.approvedBy)}</p>` : ''}
    ${row.linkIssue ? `<p class="notice">${escape(row.linkIssue)}</p>` : ''}
    ${row.data ? `<pre>${escape(JSON.stringify(row.data, null, 2))}</pre>` : ''}
    ${row.file ? `<details><summary>Current file contents · ${code(row.file.source)}</summary><pre>${escape(row.file.text)}</pre></details>`
    : row.recordedPath ? '<p>No inline preview available. The recorded path is retained above.</p>' : ''}`;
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
    return `<li id="${escape(row.key)}"><details><summary><strong>${escape(row.kind)}</strong>
      ${row.revision ? ` · ${escape(row.revision)}` : ''} ${labels(row).map(label => `<span class="tag">${escape(label)}</span>`).join(' ')}
      <small>${code(row.source)}${row.entry ? ` · entry ${row.entry}` : ''}</small></summary>
      ${recordDetails(row)}${children ? `<ul class="tree">${ordered(children).map(branch).join('')}</ul>` : ''}</details></li>`;
  }
  return `<ul class="tree root">${ordered(byParent.get(null) || []).map(branch).join('')}</ul>`;
}

function flatTable(item, sort, dir) {
  const value = (row, field) => field === 'status' ? labels(row).join(' · ') : (row[field] ?? '');
  const rows = sort ? [...item.rows].sort((a, b) => (dir === 'desc' ? -1 : 1)
    * value(a, sort).localeCompare(value(b, sort), undefined, { numeric: true })) : item.rows;
  return `<div class="table-wrap" role="region" aria-label="Lineage table" tabindex="0"><table>
    <thead><tr>${Object.entries(COLUMNS).map(([field, title]) => {
    const current = sort === field;
    const next = current && dir === 'asc' ? 'desc' : 'asc';
    return `<th scope="col"${current ? ` aria-sort="${dir === 'asc' ? 'ascending' : 'descending'}"` : ''}>
      <a href="${itemLink(item.id, { view: 'table', sort: field, dir: next })}">${title}${current ? (dir === 'asc' ? ' ↑' : ' ↓') : ''}</a></th>`;
  }).join('')}</tr></thead><tbody>${rows.map(row => `<tr>
    <th scope="row"><details><summary>${escape(row.kind)}</summary>${recordDetails(row)}</details></th>
    ${Object.keys(COLUMNS).slice(1).map(field => `<td>${field === 'source' ? code(value(row, field)) : escape(value(row, field) || '—')}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>`;
}

function itemPage(item, query) {
  const isTable = query.get('view') === 'table';
  const sort = Object.hasOwn(COLUMNS, query.get('sort')) ? query.get('sort') : null;
  const dir = query.get('dir') === 'desc' ? 'desc' : 'asc';
  return `<section class="heading"><p class="kicker"><a href="/">Work items</a> / ${code(item.id)}</p>
    <h1>${escape(item.title || item.id)}</h1><p>Manifest: ${code(item.manifestSource)}</p></section>
    <dl class="facts"><div><dt>Lifecycle</dt><dd>${escape(item.status || 'Not recorded')}${item.disposition ? ` · ${escape(item.disposition)}` : ''}</dd></div>
    <div><dt>Acceptance / verification</dt><dd>${acceptance(item)}</dd></div><div><dt>Delivery</dt><dd>${receiptText(item)}<small>${code(item.receiptSource)}</small></dd></div></dl>
    ${warnings(item.issues)}<section aria-labelledby="history"><div class="toolbar"><h2 id="history">Recorded history</h2>
    <nav aria-label="History view"><a href="${itemLink(item.id)}"${isTable ? '' : ' aria-current="page"'}>Tree</a>
    <a href="${itemLink(item.id, { view: 'table' })}"${isTable ? ' aria-current="page"' : ''}>Table</a></nav></div>
    <p class="hint">Branches use recorded links only. File previews show current contents, not historic revisions.</p>
    ${item.rows.length ? (isTable ? flatTable(item, sort, dir) : tree(item.rows)) : '<p>No history recorded.</p>'}</section>`;
}

const DECISION_HINTS = {
  gate: 'A recorded plan/prd event has outcome "pending_approval" and no approval event follows it.',
  partial: 'A recorded event outcome, or the item\'s final-owner-report, states a PARTIAL / BLOCKED / INCOMPLETE status.',
  residual: 'The item\'s final-owner-report records a named residual or owner-decision item awaiting an owner call.',
};

function decisionsPage(decisions) {
  const categoryBlock = category => `<section aria-labelledby="cat-${category.key}"><h2 id="cat-${category.key}">${escape(category.label)}
    <span class="tag">${category.entries.length} ${category.entries.length === 1 ? 'entry' : 'entries'}</span></h2>
    <p class="hint">${escape(DECISION_HINTS[category.key])}</p>
    ${category.entries.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="${escape(category.label)}">
    <table><thead><tr><th scope="col">Work item</th><th scope="col">Lifecycle</th><th scope="col">Recorded evidence</th>
    <th scope="col">Source file</th></tr></thead><tbody>${category.entries.map(entry => `<tr>
    <th scope="row"><a href="${itemLink(entry.id)}">${escape(entry.title)}</a><small>${code(entry.id)}</small></th>
    <td>${escape(entry.status || 'Not recorded')}</td>
    <td><span class="tag">${escape(entry.evidence ? entry.evidence.text : '')}</span>
      <small>${escape(entry.reason)}</small></td>
    <td>${code(entry.source)}</td></tr>`).join('')}</tbody></table></div>`
      : '<p>No work item currently records this category. Empty is reported honestly — nothing is inferred.</p>'}</section>`;
  return `<section class="heading"><p class="kicker"><a href="/">Work items</a> / Owner decisions</p>
    <h1>Owner decisions</h1><p>${decisions.items.scanned} work items scanned under <code>.ecc-opl/work-items/</code> ·
    read-only; every entry traces to its source file. Items the manifest marks <code>closed</code> are treated as decided and excluded.</p></section>
    ${warnings(decisions.issue ? [decisions.issue] : [])}
    ${decisions.categories.map(categoryBlock).join('')}`;
}

const cell = (recorded, gapLabel, render) => recorded
  ? render(recorded)
  : `<span class="tag gap">${escape(gapLabel)}</span>`;

function traceabilityPage(matrix) {
  const itemBlock = item => {
    const rows = item.rows.length ? `<div class="table-wrap" tabindex="0" role="region" aria-label="Traceability matrix for ${escape(item.id)}">
      <table><thead><tr><th scope="col">Requirement</th><th scope="col">Test (recorded identity)</th>
      <th scope="col">Evidence (recorded path)</th><th scope="col">verificationStatus</th><th scope="col">Source</th></tr></thead>
      <tbody>${item.rows.map(row => `<tr>
        <th scope="row">${escape(row.requirementId || 'unidentified')}<small>${row.requirementSha256 ? code(row.requirementSha256.slice(0, 12) + '…') : ''}</small></th>
        <td>${cell(row.test, 'no recorded test', test => code(test.sha256.slice(0, 16) + '…'))}</td>
        <td>${cell(row.evidence, 'no recorded evidence', evidence => code(evidence.path))}</td>
        <td>${cell(row.verificationStatus, 'no recorded status', status => `<span class="tag">${escape(status)}</span>`)}</td>
        <td>${code(row.source)}</td></tr>`).join('')}</tbody></table></div>`
      : `<p class="notice">${escape(item.summary.note || 'No requirements recorded.')}</p>`;
    const fixture = item.fixture ? `<details class="fixture"><summary><strong>Synthetic fixture</strong>
      (separate from item status) · ${item.fixture.rows.length} fixture row(s)</summary>
      <p>${escape(item.fixture.label)}</p>
      ${item.fixture.recordedStatuses.length ? `<p>Fixture-recorded verificationStatus values: ${item.fixture.recordedStatuses.map(entry => `<span class="tag">${escape(entry.value)}</span> <small>${code(entry.path)}</small>`).join(' ')}</p>` : ''}
      ${item.fixture.rows.map(row => `<p>fixture requirement ${code(row.requirementId || 'unidentified')} · test ${row.test ? code(row.test.sha256.slice(0, 16) + '…') : '<span class="tag gap">no recorded test</span>'} · evidence ${row.evidence ? code(row.evidence.path) : '<span class="tag gap">none</span>'} · outcome ${escape(row.outcome || '—')}</p>`).join('')}
      </details>` : '';
    return `<section class="tm-item" aria-labelledby="tm-${escape(item.id)}"><h3 id="tm-${escape(item.id)}">
      <a href="${itemLink(item.id)}">${escape(item.title || item.id)}</a> <small>${code(item.id)}</small></h3>
      <p class="hint">${item.summary.requirements} requirement(s) · ${item.summary.linkedTestOrStatus} linked to a recorded test/status ·
      ${item.summary.gaps} gap(s)${item.verificationStatus ? ` · item verificationStatus <span class="tag">${escape(item.verificationStatus)}</span>` : ' · item verificationStatus <span class="tag gap">no recorded status</span>'}</p>
      ${rows}${fixture}</section>`;
  };
  return `<section class="heading"><p class="kicker"><a href="/">Work items</a> / Traceability matrix</p>
    <h1>Requirement traceability matrix</h1>
    <p>Built only from data recorded in each item's own <code>.ecc-opl</code> files. Unrecorded cells are shown as labelled gaps —
    no name-similarity guessing, no invented links. Items whose integrated-acceptance evidence is an explicitly-marked synthetic
    fixture are shown in a separate fixture block, never merged into the item's own status.</p></section>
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
    <h1>Timeline replay</h1><p>${events.length} recorded event(s), played in recorded order. Event content is shown verbatim from
    <code>timeline.jsonl</code>. Read-only — stepping through the replay changes nothing.</p></section>
    ${warnings(item.issues)}<section aria-labelledby="replay">
    <div class="toolbar"><h2 id="replay">Replay</h2>
    <nav aria-label="Replay controls"><button type="button" id="prev" disabled>← Back</button>
    <span id="counter" class="tag">0 / ${events.length}</span>
    <button type="button" id="next"${events.length ? '' : ' disabled'}>Forward →</button>
    <button type="button" id="restart"${events.length ? '' : ' disabled'}>↺ Restart</button></nav></div>
    <ol id="reel" class="reel" aria-live="polite">${events.map(event => `<li data-step="${event.step}">
      <details><summary><strong>${escape(event.kind)}</strong>${event.revision ? ` · ${escape(event.revision)}` : ''}
      ${event.status ? `<span class="tag">${escape(event.status)}</span>` : ''} <small>${code(event.source)}</small></summary>
      <pre>${escape(JSON.stringify(event.data, null, 2))}</pre></details></li>`).join('')}</ol>
    ${events.length ? '' : '<p>No events recorded to replay.</p>'}</section>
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
    const error = (status, message) => send(status, page(`<h1>${escape(message)}</h1><p><a href="/">Return to work items</a></p>`));
    if (!isAllowedHostHeader(req.headers.host, HOSTNAMES)) return error(421, 'Misdirected request');
    if ((req.headers.origin && req.headers.origin !== `http://${req.headers.host}`)
        || req.headers['sec-fetch-site'] === 'cross-site') return error(403, 'Forbidden origin');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return error(405, 'Read-only server');
    }
    let url;
    try { url = new URL(req.url, `http://${HOST}`); } catch { return error(400, 'Invalid request'); }
    if (url.pathname === '/explorer.css') return send(200, CSS, 'text/css');
    if (url.pathname !== '/') return error(404, 'Page not found');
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
      if (!item) return error(404, 'Work item not found');
      const view = url.searchParams.get('view');
      if (view === 'replay') return send(200, page(replayPage(item)));
      if (view === 'continue') {
        const brief = buildResumeBrief(root, item.id);
        if (!brief) return error(404, 'Work item not found');
        // The brief is an OUTPUT (a download), never a write to the target item.
        return send(200, brief.brief, 'text/plain', `attachment; filename="${item.id}.resume-brief.txt"`);
      }
      return send(200, page(itemPage(item, url.searchParams)));
    } catch (err) {
      console.error('[workflow-explorer] Cannot read workspace:', err.message);
      return error(500, 'Workspace unavailable');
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
