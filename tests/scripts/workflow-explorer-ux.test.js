'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startExplorer } = require('../../scripts/workflow-explorer');

const ACTIVE = 'WI-20261209-101-ux-active';
const CLOSED = 'WI-20261209-102-ux-closed';
const FIXTURE = 'WI-20261209-103-ux-fixture';
const CHAIN_MARKER = 'chain-marker-alpha-event';

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-ux-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const put = (relative, data) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  };
  const putItem = (id, manifest, events, progress) => {
    const prefix = `.ecc-opl/work-items/${id}`;
    put(`${prefix}/manifest.json`, { id, ...manifest });
    put(`${prefix}/timeline.jsonl`, events.map(event => JSON.stringify(event)).join('\n'));
    if (progress) put(`${prefix}/progress.json`, { workItem: id, ...progress });
  };
  putItem(ACTIVE, { title: 'Alpha <active>', status: 'active' }, [
    { artifact: 'plan', revision: 'r1', outcome: 'pending_approval', note: CHAIN_MARKER },
    { artifact: 'review', outcome: 'pass' },
  ], { acceptance: { acceptance: 'PASS', verificationStatus: 'EXECUTION_ONLY' } });
  putItem(CLOSED, { title: 'Beta closed', status: 'closed' }, [
    { artifact: 'plan', outcome: 'pass' },
    { artifact: 'acceptance', outcome: 'pass', verificationStatus: 'PASS_VERIFIED' },
  ]);
  putItem(FIXTURE, { title: 'Gamma fixture', status: 'active', fixture: true }, [
    { artifact: 'red', outcome: 'fail' },
  ]);
  return { root, put };
}

async function serve(t, root) {
  const server = startExplorer({ root, port: 0 });
  t.after(() => server.close());
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('main view opens with a summary and a collapsed item tree', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  const html = await (await fetch(base)).text();

  assert.match(html, /data-summary="total">3</);
  assert.match(html, /data-summary="real">2</);
  assert.match(html, /data-summary="fixture">1</);
  assert.match(html, /data-summary="attention">1</);
  assert.match(html, /active · 1/);
  assert.match(html, /closed · 1/);
  assert.match(html, /Expand all/);
  assert.match(html, /Collapse all/);

  assert.equal((html.match(/<details class="item"/gu) || []).length, 3);
  assert.doesNotMatch(html, /<details class="item"[^>]*\bopen\b/u);
  assert.ok(html.includes(CHAIN_MARKER), 'event detail is rendered inside the closed disclosure');
  assert.match(html, /Alpha &lt;active&gt;/);
  assert.match(html, /Alpha <small>|<small><code>WI-20261209-101-ux-active<\/code>/);

  const expanded = await (await fetch(`${base}/?expand=all`)).text();
  assert.equal((expanded.match(/<details class="item" open/gu) || []).length, 3);
});

test('decisions, traceability, analytics and replay views are unchanged', async t => {
  const { root } = workspace(t);
  const base = await serve(t, root);
  for (const target of [`${base}/?view=decisions`, `${base}/?view=traceability`,
    `${base}/?view=analytics`, `${base}/?item=${ACTIVE}&view=replay`]) {
    const response = await fetch(target);
    assert.equal(response.status, 200);
    const body = await response.text();
    assert.ok(!body.includes('data-summary='), `${target} has no summary block`);
    assert.ok(!body.includes('data-item='), `${target} has no item tree`);
  }
});
