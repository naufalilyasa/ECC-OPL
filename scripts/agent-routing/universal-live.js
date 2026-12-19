#!/usr/bin/env node
'use strict';

/**
 * universal-live: one live panel for subagent dispatches from every runtime.
 *
 * Successor of agy-live for the multi-runtime ECC setup. It is a presentation
 * consumer only: it reads existing append-only state and never launches,
 * signals or resumes anything.
 *
 * Sources (existing state, no new database or ledger):
 * - ~/.config/ecc-opl/agy-main-dispatch.log  start/end records written by
 *   scripts/agent-routing/agy-main-dispatch.js for opencode, antigravity-cli,
 *   codebuddy-cli and freepi-cli dispatches (legacy end-only lines still parse).
 * - ~/.local/state/ecc-freepi-cli/sessions.ndjson  freepi session index, used
 *   for the exact resume command and session file.
 * - ~/.local/state/ecc-agent-routing/<repo>/admission/reservations/*.json
 *   the external admission store, shown as active reservations.
 *
 * A web page on 127.0.0.1 is the primary surface: it can stay open in any
 * browser while the owner works in any terminal, needs no key bindings, and
 * updates by polling (no restart). `--once` prints one terminal snapshot.
 *
 * Usage:
 *   node universal-live.js [--port <n>]   serve http://127.0.0.1:<port>
 *   node universal-live.js --once         print a snapshot and exit
 */

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const HOME = os.homedir();
const CONFIG_HOME = process.env.XDG_CONFIG_HOME && path.isAbsolute(process.env.XDG_CONFIG_HOME)
  ? process.env.XDG_CONFIG_HOME
  : path.join(HOME, '.config');
const STATE_HOME = process.env.XDG_STATE_HOME && path.isAbsolute(process.env.XDG_STATE_HOME)
  ? process.env.XDG_STATE_HOME
  : path.join(HOME, '.local', 'state');

const DISPATCH_LOG = path.join(CONFIG_HOME, 'ecc-opl', 'agy-main-dispatch.log');
const FREEPI_INDEX = path.join(STATE_HOME, 'ecc-freepi-cli', 'sessions.ndjson');
const ROUTING_STATE = path.join(STATE_HOME, 'ecc-agent-routing');

const MAX_ENTRIES = 200;

function parseFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) flags[key] = true;
    else {
      flags[key] = next;
      i += 1;
    }
  }
  return flags;
}

function readNdjson(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { events: [], corrupt: 0, missing: true };
  }
  const events = [];
  let corrupt = 0;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    try {
      events.push(JSON.parse(line));
    } catch {
      corrupt += 1;
    }
  }
  return { events, corrupt, missing: false };
}

function freepiSessions() {
  const { events } = readNdjson(FREEPI_INDEX);
  const map = new Map();
  for (const entry of events) {
    if (entry && typeof entry.sessionId === 'string') map.set(entry.sessionId, entry);
  }
  return map;
}

function resumeCommand(entry, freepi) {
  const id = entry.sessionId;
  if (!id) {
    return entry.runtime === 'antigravity-cli'
      ? 'continue the AGY conversation (native dispatch records no session id)'
      : null;
  }
  if (entry.runtime === 'opencode') return `opencode run --session ${id}`;
  if (entry.runtime === 'codebuddy-cli') return `codebuddy --resume ${id}`;
  const indexed = freepi.get(id);
  if (indexed) return `free-pi-cli --model ${indexed.model} --session ${id}`;
  return `free-pi-cli --session ${id}`;
}

function deriveEntries(events) {
  const map = new Map();
  for (const event of events) {
    if (!event || typeof event !== 'object' || !event.role) continue;
    const id = event.dispatchId || `legacy-${event.at || ''}-${event.role}-${event.sessionId || ''}`;
    let entry = map.get(id);
    if (!entry) {
      entry = {
        dispatchId: id,
        role: event.role,
        runtime: event.runtime || null,
        model: event.model || null,
        variant: event.variant || null,
        sessionRequested: event.sessionRequested || null,
        sessionId: null,
        status: 'running',
        code: null,
        startedAt: event.at || null,
        endedAt: null,
        durationMs: null,
        excerpt: null,
        message: null,
        transitions: [],
      };
      map.set(id, entry);
    }
    if (event.event === 'start') {
      entry.startedAt = event.at || entry.startedAt;
      entry.transitions.push('running');
    } else {
      // end record (or a legacy line that has no event field)
      entry.endedAt = event.at || entry.endedAt;
      entry.status = event.ok === true ? 'done' : 'error';
      entry.code = event.code || null;
      entry.sessionId = event.sessionId || entry.sessionId;
      entry.durationMs = Number.isFinite(event.durationMs) ? event.durationMs : null;
      entry.excerpt = event.excerpt || null;
      entry.message = event.message || null;
      entry.transitions.push(entry.status);
    }
  }
  return [...map.values()]
    .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))
    .slice(0, MAX_ENTRIES);
}

function admissionSnapshot() {
  let repositories = [];
  try {
    repositories = fs.readdirSync(ROUTING_STATE, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
  } catch {
    return { repositories: 0, active: 0, reservations: [] };
  }
  const reservations = [];
  for (const repository of repositories) {
    const dir = path.join(ROUTING_STATE, repository, 'admission', 'reservations');
    let files = [];
    try {
      files = fs.readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      try {
        const record = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
        if (record.released === true) continue;
        reservations.push({
          repository: repository.slice(0, 12),
          runId: record.runId || record.reservationId || file,
          transport: record.transport || null,
          ownerPid: record.ownerPid || null,
          createdAt: record.createdAt || null,
        });
      } catch {
        // A torn reservation file is not a live reservation.
      }
    }
  }
  return { repositories: repositories.length, active: reservations.length, reservations };
}

function aggregate() {
  const dispatch = readNdjson(DISPATCH_LOG);
  const freepi = freepiSessions();
  const entries = deriveEntries(dispatch.events).map(entry => ({
    ...entry,
    resume: resumeCommand(entry, freepi),
  }));
  return {
    generatedAt: new Date().toISOString(),
    sources: [
      `${DISPATCH_LOG}${dispatch.missing ? ' (missing)' : ''}`,
      `${FREEPI_INDEX}`,
      `${ROUTING_STATE}/*/admission`,
    ],
    corruptLines: dispatch.corrupt,
    admission: admissionSnapshot(),
    entries,
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function renderPage() {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>universal-live</title>
<style>
 body{font:14px/1.45 -apple-system,system-ui,sans-serif;margin:1.5rem;color:#1a1a1a}
 h1{font-size:1.2rem;margin:0 0 .3rem} h2{font-size:1rem;margin:1.4rem 0 .4rem}
 table{border-collapse:collapse;width:100%;font:12px/1.4 ui-monospace,SFMono-Regular,monospace}
 td,th{padding:4px 8px;border-bottom:1px solid #eee;text-align:left;vertical-align:top}
 th{background:#fafafa;position:sticky;top:0}
 .running{color:#8a5a00;font-weight:600}.done{color:#2e7d32;font-weight:600}.error{color:#c03434;font-weight:600}
 code{background:#f4f4f4;padding:1px 4px;border-radius:3px;font-size:11px}
 .muted{color:#777;font-size:12px} td .snip{max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
</style></head>
<body>
<h1>universal-live</h1>
<div id="meta" class="muted">loading…</div>
<table>
 <thead><tr><th>waktu</th><th>role</th><th>runtime</th><th>model</th><th>var</th><th>status</th><th>session</th><th>durasi</th><th>hasil terakhir</th><th>resume</th></tr></thead>
 <tbody id="rows"></tbody>
</table>
<h2>admission</h2>
<div id="admission" class="muted"></div>
<script>
function esc(value) {
  return String(value).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}
async function tick() {
  try {
    const response = await fetch('/events', { cache: 'no-store' });
    const data = await response.json();
    document.getElementById('meta').textContent =
      'sumber: ' + data.sources.join(' · ') + ' · update ' + data.generatedAt +
      ' · ' + data.entries.length + ' dispatch' + (data.corruptLines ? ' · ' + data.corruptLines + ' baris rusak' : '');
    document.getElementById('rows').innerHTML = data.entries.map(entry => '<tr>' +
      '<td>' + esc(entry.startedAt || '') + '</td>' +
      '<td>' + esc(entry.role || '') + '</td>' +
      '<td>' + esc(entry.runtime || '') + '</td>' +
      '<td>' + esc(entry.model || '') + '</td>' +
      '<td>' + esc(entry.variant || '') + '</td>' +
      '<td class="' + entry.status + '">' + entry.status + (entry.code ? ' (' + esc(entry.code) + ')' : '') + '</td>' +
      '<td>' + esc(entry.sessionId || entry.sessionRequested || '') + '</td>' +
      '<td>' + (entry.durationMs == null ? '' : entry.durationMs + ' ms') + '</td>' +
      '<td><div class="snip" title="' + esc(entry.excerpt || entry.message || '') + '">' + esc(entry.excerpt || entry.message || '') + '</div></td>' +
      '<td>' + (entry.resume ? '<code>' + esc(entry.resume) + '</code>' : '') + '</td></tr>').join('');
    document.getElementById('admission').textContent =
      'active ' + data.admission.active + ' / repos ' + data.admission.repositories +
      (data.admission.reservations.length
        ? ' · ' + data.admission.reservations.map(r => r.runId + ' (' + r.transport + ')').join(', ')
        : '');
  } catch (error) {
    document.getElementById('meta').textContent = 'panel unreachable: ' + error;
  }
}
tick();
setInterval(tick, 1000);
</script></body></html>`;
}

function renderOnce(data) {
  const lines = [`UNIVERSAL-LIVE ${data.generatedAt}`];
  lines.push(`admission: active ${data.admission.active} / repos ${data.admission.repositories}`);
  for (const entry of data.entries.slice(0, 25)) {
    const model = `${entry.model || '-'}${entry.variant ? `#${entry.variant}` : ''}`;
    const status = `${entry.status}${entry.code ? `(${entry.code})` : ''}`;
    const duration = entry.durationMs == null ? '-' : `${entry.durationMs}ms`;
    lines.push(`${entry.startedAt || '-'}  ${status.padEnd(14)} ${String(entry.role).padEnd(18)} ${String(entry.runtime).padEnd(16)} ${model}  session=${entry.sessionId || entry.sessionRequested || '-'}  ${duration}  ${(entry.excerpt || entry.message || '').slice(0, 80)}`);
    if (entry.resume) lines.push(`    resume: ${entry.resume}`);
  }
  return `${lines.join('\n')}\n`;
}

function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (flags.once) {
    process.stdout.write(renderOnce(aggregate()));
    return;
  }
  const server = http.createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (request.method === 'GET' && url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end(renderPage());
      return;
    }
    if (request.method === 'GET' && url.pathname === '/events') {
      response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      response.end(JSON.stringify(aggregate(), null, 2));
      return;
    }
    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: 'not found' }));
  });
  server.listen(Number(flags.port) || 0, '127.0.0.1', () => {
    const address = server.address();
    process.stdout.write(`UNIVERSAL-LIVE url=http://127.0.0.1:${address.port} (Ctrl+C to stop)\n`);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, () => server.close(() => process.exit(0)));
  }
}

main();
