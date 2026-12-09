'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { validateAcceptance } = require('../../scripts/lib/work-item/acceptance');
const helper = path.resolve(__dirname, '../../scripts/lib/work-item/work-item.js');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

test('legacy PASS remains readable but is only reported without candidate evidence', () => {
  const event = { workflow: 'tdd', artifact: 'green', outcome: 'pass' };
  const before = JSON.stringify(event);
  const result = validateAcceptance({ event });
  assert.equal(result.execution, 'pass');
  assert.equal(result.acceptance, 'PASS'); // backward-compatible legacy projection
  assert.equal(result.verificationStatus, 'PASS_REPORTED');
  assert.equal(JSON.stringify(event), before);
  assert.equal(validateAcceptance({ event: Object.freeze({ ...event, outcome: 'partial' }) }).verificationStatus, 'NOT_APPLICABLE');
});

test('matching all event source identities verifies the exact implementation bytes, not a report alone', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-identities-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sources = {};
  const event = { outcome: 'pass' };
  for (const kind of ['requirement', 'test', 'implementation']) {
    sources[kind] = path.join(root, `${kind}.txt`);
    fs.writeFileSync(sources[kind], kind);
    event[`${kind}_sha256`] = sha(kind);
  }
  assert.equal(validateAcceptance({ event, sources, root }).verificationStatus, 'PASS_VERIFIED');
  const partialEvent = { outcome: 'pass', test_sha256: event.test_sha256 };
  assert.equal(validateAcceptance({ event: partialEvent, sources: { test: sources.test }, root }).verificationStatus, 'EXECUTION_ONLY');
  fs.writeFileSync(sources.implementation, 'different candidate');
  assert.notEqual(validateAcceptance({ event, sources, root }).verificationStatus, 'PASS_VERIFIED');
  assert.notEqual(validateAcceptance({ event: { outcome: 'fail' }, sources, root }).verificationStatus, 'PASS_VERIFIED');
});

test('closed item validation reads the old event without mutating any item bytes', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'p2-closed-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [helper, ...args], { cwd: root, encoding: 'utf8' });
  const bound = run('bind', '--slug', 'closed-proof');
  assert.equal(bound.status, 0, bound.stderr);
  const id = bound.stdout.trim();
  const dir = path.join(root, '.ecc-opl/work-items', id);
  const timeline = path.join(dir, 'timeline.jsonl');
  fs.appendFileSync(timeline, `${JSON.stringify({ event_id: 'old-pass', workflow: 'tdd', artifact: 'green', outcome: 'pass' })}\n`);
  assert.equal(run('progress', '--id', id).status, 0);
  assert.equal(run('close', '--id', id).status, 0);
  const snapshot = () => Object.fromEntries(fs.readdirSync(dir).filter(name => fs.statSync(path.join(dir, name)).isFile())
    .map(name => [name, sha(fs.readFileSync(path.join(dir, name)))]));
  const before = snapshot();
  const validated = run('validate', '--id', id, '--event-id', 'old-pass');
  assert.equal(validated.status, 0, validated.stderr);
  assert.equal(JSON.parse(validated.stdout).verificationStatus, 'PASS_REPORTED');
  assert.deepEqual(snapshot(), before);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'))).status, 'closed');
  const summary = JSON.parse(run('summary', '--id', id).stdout);
  assert.equal(summary.acceptance.find(row => row.eventId === 'old-pass').verificationStatus, 'PASS_REPORTED');
  assert.deepEqual(snapshot(), before);
});
