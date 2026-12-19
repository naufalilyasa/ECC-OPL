#!/usr/bin/env node
'use strict';
/**
 * Localhost-only approval canvas for AGY.
 *
 * AGY writes a plan/design artifact, the owner reviews it section by section in
 * a browser page served on 127.0.0.1, and the helper reads the decisions back
 * from .agy/canvas/<slug>.json as the gate. The server binds loopback only and
 * is started/stopped by agy-port-helper.js (canvas-open / canvas-stop).
 *
 * State file shape:
 *   { artifact, sha256, slug, port, pid, createdAt,
 *     sections: [{ index, title, bytes, status: pending|approved|rejected,
 *                  comment, decidedAt,
 *                  annotations: [{ id, quote, start, end, comment,
 *                                  status: open|resolved, createdAt, resolvedAt }] }] }
 *
 * Annotations anchor a quote of the rendered section body at exact character
 * offsets (start/end). The server refuses an annotation whose quote does not
 * match body.slice(start, end), so the anchor is always verifiable.
 */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

function parse(argv) {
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

const flags = parse(process.argv.slice(2));
const project = fs.realpathSync(path.resolve(flags.project));
const slug = flags.slug;
if (!slug) {
  process.stderr.write('--slug is required\n');
  process.exit(64);
}
const stateFile = path.join(project, '.agy', 'canvas', `${slug}.json`);

function readState() {
  return JSON.parse(fs.readFileSync(stateFile, 'utf8'));
}

function writeState(state) {
  const tmp = `${stateFile}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n');
  fs.renameSync(tmp, stateFile);
}

function splitArtifact(text) {
  const sections = [];
  let current = null;
  for (const line of text.split('\n')) {
    if (/^##\s+/.test(line)) {
      if (current) sections.push(current);
      current = { title: line.replace(/^##\s+/, '').trim(), lines: [line] };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) sections.push(current);
  return sections.map(section => ({ title: section.title, body: section.lines.join('\n') }));
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function renderAnnotations(section) {
  const annotations = section.annotations || [];
  if (!annotations.length) return '';
  return `<ul class="annotations">${annotations.map(annotation => `
      <li class="${annotation.status}">
        <blockquote>${escapeHtml(annotation.quote)}</blockquote>
        <p>${escapeHtml(annotation.comment)}</p>
        <p class="meta">${escapeHtml(annotation.id)} · offsets ${annotation.start}-${annotation.end} · ${annotation.status}${annotation.resolvedAt ? ` · resolved ${escapeHtml(annotation.resolvedAt)}` : ''}</p>
        ${annotation.status === 'open' ? `<button onclick="resolve(${section.index},'${escapeHtml(annotation.id)}')">Resolve</button>` : ''}
      </li>`).join('')}</ul>`;
}

function renderPage(state, project) {
  const artifact = path.join(project, state.artifact);
  const bodies = splitArtifact(fs.readFileSync(artifact, 'utf8'));
  const cards = state.sections.map(section => `
    <section class="${section.status}">
      <div><strong>${section.index}. ${escapeHtml(section.title)}</strong>
        <span class="status">${section.status}</span></div>
      <pre data-index="${section.index}">${escapeHtml((bodies[section.index - 1] || {}).body || '')}</pre>
      ${renderAnnotations(section)}
      ${section.comment ? `<p class="meta">comment: ${escapeHtml(section.comment)}</p>` : ''}
      <textarea id="c${section.index}" placeholder="comment (optional)"></textarea><br>
      <button class="approve" onclick="decide(${section.index},'approve')">Approve</button>
      <button class="reject" onclick="decide(${section.index},'reject')">Reject</button>
    </section>`).join('');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>ECC canvas approval</title>
<style>
 body{font:15px/1.5 -apple-system,system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1a1a1a}
 h1{font-size:1.3rem} section{border:1px solid #ddd;border-radius:8px;padding:1rem;margin:1rem 0}
 .pending{border-color:#e0b000}.approved{border-color:#2e9e44}.rejected{border-color:#c03434}
 .status{font-weight:600;text-transform:uppercase;font-size:.75rem;letter-spacing:.04em}
 pre{background:#f7f7f7;padding:.6rem;border-radius:6px;overflow:auto;white-space:pre-wrap}
 button{padding:.4rem .9rem;margin:.2rem .3rem .2rem 0;border-radius:6px;border:1px solid #bbb;background:#f6f6f6;cursor:pointer}
 button.approve{background:#e8f6ea;border-color:#2e9e44} button.reject{background:#fbeaea;border-color:#c03434}
 textarea{width:100%;min-height:2.5rem;margin-top:.5rem} .meta{color:#666;font-size:.8rem}
 .annotations{margin:.6rem 0 0;padding-left:1.1rem} .annotations li{margin:.4rem 0}
 .annotations li.open{color:#8a5a00} .annotations li.resolved{color:#2e7d32;opacity:.75}
 .annotations blockquote{margin:0;padding:.2rem .6rem;border-left:3px solid #e0b000;background:#fff8e1;font-family:ui-monospace,monospace;font-size:.85rem}
 .annotations li.resolved blockquote{border-left-color:#2e9e44;background:#eef7ef}
</style></head><body>
<h1>ECC canvas approval</h1>
<p class="meta">${escapeHtml(state.artifact)} · sha256 ${state.sha256.slice(0, 16)}… · ${escapeHtml(state.url || '')} · select text inside a section to annotate</p>
${cards}
<script>
async function post(path, payload) {
  const response = await fetch(path, { method: 'POST', headers: {'content-type':'application/json'},
    body: JSON.stringify(payload) });
  if (!response.ok) alert(path + ': ' + await response.text());
  location.reload();
}
function decide(index, decision) {
  const comment = document.getElementById('c' + index).value;
  return post('/decision', { index, decision, comment });
}
function resolve(index, id) {
  return post('/resolve', { index, id });
}
function offsetIn(pre, node, offset) {
  const range = document.createRange();
  range.selectNodeContents(pre);
  range.setEnd(node, offset);
  return range.toString().length;
}
document.querySelectorAll('pre').forEach(pre => {
  pre.addEventListener('mouseup', () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) return;
    if (!pre.contains(selection.anchorNode) || !pre.contains(selection.focusNode)) return;
    const a = offsetIn(pre, selection.anchorNode, selection.anchorOffset);
    const b = offsetIn(pre, selection.focusNode, selection.focusOffset);
    const quote = selection.toString();
    if (!quote.trim() || a === b) return;
    const comment = prompt('Annotation for "' + quote.slice(0, 60) + '":', '');
    if (!comment || !comment.trim()) return;
    post('/annotate', { index: Number(pre.dataset.index), start: Math.min(a, b), end: Math.max(a, b), quote, comment });
    selection.removeAllRanges();
  });
});
</script></body></html>`;
}

function send(response, status, type, body) {
  response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  response.end(body);
}

function readBody(request, callback) {
  let body = '';
  request.on('data', chunk => {
    body += chunk;
    if (body.length > 65536) request.destroy();
  });
  request.on('end', () => {
    try {
      callback(JSON.parse(body));
    } catch {
      callback(undefined);
    }
  });
}

function sectionBody(state, project, index) {
  const artifact = path.join(project, state.artifact);
  const bodies = splitArtifact(fs.readFileSync(artifact, 'utf8'));
  return (bodies[index - 1] || {}).body || '';
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url, 'http://127.0.0.1');
  if (request.method === 'GET' && url.pathname === '/') {
    return send(response, 200, 'text/html; charset=utf-8', renderPage(readState(), project));
  }
  if (request.method === 'GET' && url.pathname === '/state') {
    return send(response, 200, 'application/json', JSON.stringify(readState(), null, 2));
  }
  if (request.method === 'POST' && url.pathname === '/decision') {
    return readBody(request, payload => {
      if (!payload) return send(response, 400, 'application/json', JSON.stringify({ error: 'invalid JSON' }));
      const state = readState();
      const section = state.sections.find(entry => entry.index === Number(payload.index));
      if (!section) return send(response, 404, 'application/json', JSON.stringify({ error: 'unknown section' }));
      if (payload.decision !== 'approve' && payload.decision !== 'reject') {
        return send(response, 400, 'application/json', JSON.stringify({ error: 'decision must be approve or reject' }));
      }
      section.status = payload.decision === 'approve' ? 'approved' : 'rejected';
      section.comment = typeof payload.comment === 'string' && payload.comment.trim() ? payload.comment.trim() : null;
      section.decidedAt = new Date().toISOString();
      writeState(state);
      return send(response, 200, 'application/json', JSON.stringify({ ok: true, section }));
    });
  }
  if (request.method === 'POST' && url.pathname === '/annotate') {
    return readBody(request, payload => {
      if (!payload) return send(response, 400, 'application/json', JSON.stringify({ error: 'invalid JSON' }));
      const state = readState();
      const section = state.sections.find(entry => entry.index === Number(payload.index));
      if (!section) return send(response, 404, 'application/json', JSON.stringify({ error: 'unknown section' }));
      const start = Number(payload.start);
      const end = Number(payload.end);
      const body = sectionBody(state, project, section.index);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > body.length) {
        return send(response, 400, 'application/json', JSON.stringify({ error: 'start/end out of range', length: body.length }));
      }
      if (typeof payload.quote !== 'string' || payload.quote !== body.slice(start, end)) {
        return send(response, 409, 'application/json', JSON.stringify({ error: 'anchor mismatch: quote is not body.slice(start, end)', expected: body.slice(start, end) }));
      }
      if (typeof payload.comment !== 'string' || !payload.comment.trim()) {
        return send(response, 400, 'application/json', JSON.stringify({ error: 'comment is required' }));
      }
      section.annotations = section.annotations || [];
      const annotation = {
        id: `a-${section.index}-${section.annotations.length + 1}`,
        quote: payload.quote,
        start,
        end,
        comment: payload.comment.trim(),
        status: 'open',
        createdAt: new Date().toISOString(),
        resolvedAt: null,
      };
      section.annotations.push(annotation);
      writeState(state);
      return send(response, 200, 'application/json', JSON.stringify({ ok: true, annotation }));
    });
  }
  if (request.method === 'POST' && url.pathname === '/resolve') {
    return readBody(request, payload => {
      if (!payload) return send(response, 400, 'application/json', JSON.stringify({ error: 'invalid JSON' }));
      const state = readState();
      const section = state.sections.find(entry => entry.index === Number(payload.index));
      if (!section) return send(response, 404, 'application/json', JSON.stringify({ error: 'unknown section' }));
      const annotation = (section.annotations || []).find(entry => entry.id === payload.id);
      if (!annotation) return send(response, 404, 'application/json', JSON.stringify({ error: 'unknown annotation' }));
      if (annotation.status === 'resolved') {
        return send(response, 409, 'application/json', JSON.stringify({ error: 'annotation already resolved' }));
      }
      annotation.status = 'resolved';
      annotation.resolvedAt = new Date().toISOString();
      writeState(state);
      return send(response, 200, 'application/json', JSON.stringify({ ok: true, annotation }));
    });
  }
  return send(response, 404, 'application/json', JSON.stringify({ error: 'not found' }));
});

const state = readState();
server.listen(Number(flags.port) || 0, '127.0.0.1', () => {
  const address = server.address();
  const current = readState();
  current.port = address.port;
  current.pid = process.pid;
  current.url = `http://127.0.0.1:${address.port}`;
  writeState(current);
  process.stdout.write(`canvas listening on ${current.url}\n`);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
