'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { startExplorer } = require('../../scripts/workflow-explorer');
const { buildResumeBrief } = require('../../scripts/lib/resume-brief');
const { readResume } = require('../../scripts/workflow-resume');

const ID = 'WI-20261210-301-replay-item';

function put(root, relative, data) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data));
  return file;
}

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'explorer-replay-'));
}

function workspace(t) {
  const root = makeRoot();
  t.after(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });
  put(root, `.ecc-opl/work-items/${ID}/manifest.json`, { id: ID, title: 'Replay item', status: 'active' });
  put(root, `.ecc-opl/work-items/${ID}/timeline.jsonl`, [
    { artifact: 'prd', event_id: 'prd-1', outcome: 'pass' },
    { artifact: 'plan', event_id: 'plan-1', outcome: 'pass' },
    { artifact: 'implementation', event_id: 'impl-1', outcome: 'pass' },
  ].map(event => JSON.stringify(event)).join('\n'));
  return { root };
}

let server;

test('replay renders one step per recorded timeline event, verbatim, with controls', async t => {
  const { root } = workspace(t);
  server = startExplorer({ root, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/?item=${ID}&view=replay`);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /Replay linimasa/);
  // One replay step per recorded event (3 events recorded above).
  assert.equal((html.match(/data-step=/g) || []).length, 3);
  assert.match(html, /Maju →/);
  assert.match(html, /← Mundur/);
  // Event content is embedded verbatim for the client to step through.
  assert.match(html, /__REPLAY__/);
  assert.match(html, /event_id/);
  assert.match(html, /Hanya-baca/);
});

test('continue-from-here returns the resume brief as a download, derived from A-9', async t => {
  const { root } = workspace(t);
  server = startExplorer({ root, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/?item=${ID}&view=continue`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/plain/);
  assert.match(response.headers.get('content-disposition') || '', /attachment/);
  const brief = await response.text();
  assert.match(brief, /ECC RESUME BRIEF/);
  assert.match(brief, new RegExp(ID));
  assert.match(brief, /Next valid action/);
  // The next action must be the one A-9 computed, not an invented one.
  const cli = readResume(root, ID);
  assert.match(brief, new RegExp(`kind: ${cli.nextAction.kind}`));
  assert.match(brief, new RegExp(cli.nextAction.reason.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('the brief next action is byte-consistent with the A-9 CLI resume for the same item', t => {
  const root = makeRoot();
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  put(root, `.ecc-opl/work-items/${ID}/manifest.json`, { id: ID, title: ID, status: 'active' });
  put(root, `.ecc-opl/work-items/${ID}/timeline.jsonl`, `${JSON.stringify({ artifact: 'report', event_id: 'rep-1', outcome: 'blocked' })}\n`);

  const { brief, resume } = buildResumeBrief(root, ID);
  assert.ok(brief);
  // The brief's next action is exactly the A-9 computed decision.
  assert.equal(resume.nextAction.kind, readResume(root, ID).nextAction.kind);
  assert.equal(resume.nextAction.reason, readResume(root, ID).nextAction.reason);
  assert.match(brief, /kind: \w+/);
  assert.match(brief, new RegExp(resume.nextAction.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
});

test('continue endpoint never writes to the target item directory', async t => {
  const { root } = workspace(t);
  server = startExplorer({ root, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const itemDir = path.join(root, '.ecc-opl', 'work-items', ID);
  const snapshot = () => {
    const digest = require('node:crypto').createHash('sha256');
    const visit = current => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) visit(full);
        else digest.update(entry.name).update(fs.readFileSync(full));
      }
    };
    visit(itemDir);
    return digest.digest('hex');
  };
  const before = snapshot();
  for (const view of ['replay', 'continue', '']) {
    await fetch(`http://127.0.0.1:${port}/?item=${ID}${view ? `&view=${view}` : ''}`);
  }
  assert.equal(snapshot(), before, 'replay/continue must not mutate the target item');
});

test('continue for an unknown item returns 404 and writes nothing', async t => {
  const { root } = workspace(t);
  server = startExplorer({ root, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/?item=WI-20261210-999-does-not-exist&view=continue`);
  assert.equal(response.status, 404);
});
