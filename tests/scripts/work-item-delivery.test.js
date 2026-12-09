'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const helper = path.resolve(__dirname, '../../scripts/lib/work-item/work-item.js');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-delivery-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [helper, ...args], { cwd: root, encoding: 'utf8' });
  const bound = run('bind', '--slug', 'delivery-fixture');
  assert.equal(bound.status, 0, bound.stderr);
  const id = bound.stdout.trim();
  const receipt = {
    work_item: id, brief_sha256: 'a'.repeat(64), baseline_commit: 'b'.repeat(40),
    candidate_tree: 'c'.repeat(40), review_evidence_sha256: 'd'.repeat(64),
    verification_evidence_sha256: 'e'.repeat(64), owner_authorization_ref: 'evidence/owner-message.txt',
    result_commit: 'f'.repeat(40), result_tree: 'c'.repeat(40), disposition: 'completed',
  };
  const input = path.join(root, 'receipt.json');
  fs.writeFileSync(input, JSON.stringify(receipt));
  return { root, run, id, receipt, input };
}

test('delivery receipt round-trip finds chain by result commit without changing acceptance or lifecycle', t => {
  const f = fixture(t);
  const dir = path.join(f.root, '.ecc-opl/work-items', f.id);
  const before = fs.readFileSync(path.join(dir, 'manifest.json'));
  const progressBefore = f.run('progress', '--id', f.id);
  assert.equal(progressBefore.status, 0);
  const progressBytes = fs.readFileSync(path.join(dir, 'progress.json'));
  const recorded = f.run('delivery', '--id', f.id, '--file', f.input);
  assert.equal(recorded.status, 0, recorded.stderr);
  const found = f.run('delivery', '--result-commit', f.receipt.result_commit);
  assert.equal(found.status, 0, found.stderr);
  const rows = JSON.parse(found.stdout);
  assert.equal(rows.length, 1);
  for (const [key, value] of Object.entries(f.receipt)) assert.equal(rows[0].receipt[key], value);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'manifest.json')), before);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'progress.json')), progressBytes);
  assert.equal(f.run('summary', '--id', f.id).status, 0);
});

test('legacy item stays readable and unknown commit lookup is empty', t => {
  const f = fixture(t);
  assert.equal(f.run('summary', '--id', f.id).status, 0);
  assert.deepEqual(JSON.parse(f.run('delivery', '--result-commit', '1'.repeat(40)).stdout), []);
});

test('delivery rejects missing identity fields and mismatched work item without writing', t => {
  const f = fixture(t);
  for (const invalid of [{ work_item: f.id }, { ...f.receipt, work_item: 'WI-20261209-999-other' }]) {
    fs.writeFileSync(f.input, JSON.stringify(invalid));
    const result = f.run('delivery', '--id', f.id, '--file', f.input);
    assert.notEqual(result.status, 0);
  }
  assert.equal(fs.existsSync(path.join(f.root, '.ecc-opl/work-items', f.id, 'deliveries.json')), false);
});

test('backfill permits explicit null unknowns on a closed item without reopening', t => {
  const f = fixture(t);
  assert.equal(f.run('close', '--id', f.id).status, 0);
  const receipt = Object.fromEntries(Object.keys(f.receipt).map(key => [key, null]));
  Object.assign(receipt, { work_item: f.id, disposition: 'completed_without_commit', backfilled: true,
    sources: ['final-owner-report.md'] });
  fs.writeFileSync(f.input, JSON.stringify(receipt));
  const result = f.run('delivery', '--id', f.id, '--file', f.input);
  assert.equal(result.status, 0, result.stderr);
  const manifest = JSON.parse(fs.readFileSync(path.join(f.root, '.ecc-opl/work-items', f.id, 'manifest.json')));
  assert.equal(manifest.status, 'closed');
});

test('archived delivery lookup and recording preserve pointer, progress and timeline', t => {
  const f = fixture(t);
  const workspace = path.join(f.root, '.ecc-opl');
  const original = path.join(workspace, 'work-items', f.id);
  const archived = path.join(workspace, 'archive', f.id);
  fs.mkdirSync(path.dirname(archived), { recursive: true });
  const timeline = fs.readFileSync(path.join(original, 'timeline.jsonl'));
  const pointer = fs.readFileSync(path.join(workspace, 'active'));
  fs.renameSync(original, archived);
  const result = f.run('delivery', '--id', f.id, '--file', f.input);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(path.join(archived, 'timeline.jsonl')), timeline);
  assert.deepEqual(fs.readFileSync(path.join(workspace, 'active')), pointer);
  assert.equal(JSON.parse(f.run('delivery', '--result-commit', f.receipt.result_commit).stdout).length, 1);
});

test('receipt write rejects symlinked storage and never follows it', t => {
  const f = fixture(t);
  const target = path.join(f.root, 'outside.json');
  fs.writeFileSync(target, '{}');
  fs.symlinkSync(target, path.join(f.root, '.ecc-opl/work-items', f.id, 'deliveries.json'));
  assert.notEqual(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  assert.equal(fs.readFileSync(target, 'utf8'), '{}');
});

test('duplicate receipt is idempotent and conflicting same-commit record rejected', t => {
  const f = fixture(t);
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  fs.writeFileSync(f.input, JSON.stringify({ ...f.receipt, brief_sha256: '0'.repeat(64) }));
  assert.notEqual(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  assert.equal(JSON.parse(f.run('delivery', '--result-commit', f.receipt.result_commit).stdout).length, 1);
});

test('discovery reads duplicate ids by area while recording rejects ambiguity', t => {
  const f = fixture(t);
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  const original = path.join(f.root, '.ecc-opl/work-items', f.id);
  const archived = path.join(f.root, '.ecc-opl/archive', f.id);
  fs.mkdirSync(path.dirname(archived), { recursive: true });
  fs.cpSync(original, archived, { recursive: true });
  const rows = JSON.parse(f.run('delivery', '--result-commit', f.receipt.result_commit).stdout);
  assert.deepEqual(rows.map(row => row.location).sort(), ['archive', 'work-items']);
  assert.notEqual(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
});

test('malformed or symlinked siblings do not hide valid discovery matches', t => {
  const f = fixture(t);
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  const bad = path.join(f.root, '.ecc-opl/work-items/WI-20261209-998-bad');
  fs.mkdirSync(bad);
  fs.writeFileSync(path.join(bad, 'deliveries.json'), '{');
  fs.symlinkSync(bad, path.join(f.root, '.ecc-opl/work-items/WI-20261209-999-link'));
  const result = f.run('delivery', '--result-commit', f.receipt.result_commit);
  assert.equal(result.status, 0);
  const rows = JSON.parse(result.stdout);
  assert.equal(rows.filter(row => row.receipt).length, 1);
  assert.equal(rows.filter(row => row.unknown).length, 2);
});

test('no-commit receipt is idempotent and IO errors retain filesystem exit code', t => {
  const f = fixture(t);
  const receipt = { ...f.receipt, disposition: 'completed_without_commit', result_commit: null, result_tree: null };
  fs.writeFileSync(f.input, JSON.stringify(receipt));
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  const data = JSON.parse(fs.readFileSync(path.join(f.root, '.ecc-opl/work-items', f.id, 'deliveries.json')));
  assert.equal(data.receipts.length, 1);
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.root).status, 2);
});

test('committed delivery records commit/tree and rejects missing result objects', t => {
  const f = fixture(t);
  fs.writeFileSync(f.input, JSON.stringify({ ...f.receipt, disposition: 'committed' }));
  assert.equal(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  for (const field of ['result_commit', 'result_tree']) {
    fs.writeFileSync(f.input, JSON.stringify({ ...f.receipt, disposition: 'committed', [field]: null }));
    assert.notEqual(f.run('delivery', '--id', f.id, '--file', f.input).status, 0);
  }
});
