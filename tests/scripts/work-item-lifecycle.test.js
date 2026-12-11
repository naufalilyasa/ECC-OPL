'use strict';

// AR1-02 — a pinned writer keeps BOTH invariants: an explicit identity AND the
// lifecycle guard. Naming a closed or deferred item explicitly must not be a way
// around the lifecycle; only an explicit `reopen` restores the write contract.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HELPER = path.join(__dirname, '..', '..', 'scripts', 'lib', 'work-item', 'work-item.js');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function run(cwd, args) {
  const result = spawnSync(process.execPath, [HELPER, ...args], { cwd, encoding: 'utf8' });
  return { code: result.status, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() };
}

function timeline(dir, id) {
  const p = path.join(dir, '.ecc-opl', 'work-items', id, 'timeline.jsonl');
  return fs.existsSync(p) ? fs.readFileSync(p) : Buffer.from('');
}

const PLAN = `# Plan: lifecycle probe

## Requirements

### Must have
- The bound writer honours the item lifecycle.

### Task 1: A thing
- **Action**: do the thing.
- **Acceptance**: the thing holds.
`;

test('AR1-02 a closed item rejects append --id until an explicit reopen', (t) => {
  const dir = tempDir('ar1-02-closed-append-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = run(dir, ['bind', '--slug', 'ar1-02']).out;
  assert.equal(run(dir, ['close', '--id', id]).code, 0, 'close must succeed on an active item');

  const refused = run(dir, ['append', '--id', id, '--workflow', 'tdd', '--artifact', 'red', '--path', 'x.md']);
  assert.notEqual(refused.code, 0, 'a closed item must reject a pinned append');
  assert.match(refused.err, /reopen --id/, 'the refusal must name the reopen escape hatch');

  assert.equal(run(dir, ['reopen', '--id', id]).code, 0, 'reopen must work on a closed item');
  assert.equal(
    run(dir, ['append', '--id', id, '--workflow', 'tdd', '--artifact', 'red', '--path', 'x.md']).code,
    0,
    'append must work again after reopen',
  );
});

test('AR1-02 a closed item rejects requirements --id --write', (t) => {
  const dir = tempDir('ar1-02-closed-req-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = run(dir, ['bind', '--slug', 'ar1-02-req']).out;
  const plan = path.join(dir, 'p.plan.md');
  fs.writeFileSync(plan, PLAN);
  assert.equal(run(dir, ['close', '--id', id]).code, 0);

  const refused = run(dir, ['requirements', '--id', id, '--plan', plan, '--write']);
  assert.notEqual(refused.code, 0, 'a closed item must reject requirements --write');
  assert.equal(
    fs.existsSync(path.join(dir, '.ecc-opl', 'work-items', id, 'plan', 'requirements.json')),
    false,
    'no requirement identity may be written for a closed item',
  );
});

test('AR1-02 a deferred item rejects append --id but reopens cleanly', (t) => {
  const dir = tempDir('ar1-02-deferred-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = run(dir, ['bind', '--slug', 'ar1-02-defer']).out;
  assert.equal(run(dir, ['defer', '--id', id, '--reason', 'later']).code, 0);

  const refused = run(dir, ['append', '--id', id, '--workflow', 'tdd', '--artifact', 'red', '--path', 'x.md']);
  assert.notEqual(refused.code, 0, 'a deferred item must reject a pinned append');

  assert.equal(run(dir, ['reopen', '--id', id]).code, 0, 'reopen must work on a deferred item');
});

test('AR1-02 a writer without --id fails without mutating anything', (t) => {
  const dir = tempDir('ar1-02-no-id-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = run(dir, ['bind', '--slug', 'ar1-02-noid']).out;
  const before = timeline(dir, id);

  const refused = run(dir, ['append', '--workflow', 'tdd', '--artifact', 'red', '--path', 'x.md']);
  assert.notEqual(refused.code, 0, 'a writer must refuse to resolve identity from the pointer');
  assert.deepEqual(timeline(dir, id), before, 'a refused writer must not mutate the timeline');
});

test('AR1-02 pointer drift does not retarget a pinned writer', (t) => {
  const dir = tempDir('ar1-02-drift-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const a = run(dir, ['bind', '--slug', 'ar1-02-a']).out;
  const b = run(dir, ['bind', '--slug', 'ar1-02-b']).out;
  const bBefore = timeline(dir, b);

  assert.equal(run(dir, ['append', '--id', a, '--workflow', 'tdd', '--artifact', 'red', '--path', 'a.md']).code, 0);
  assert.deepEqual(timeline(dir, b), bBefore, 'binding B must not receive A\'s pinned write');
});

// R1-F04: closing is a lifecycle transition, not a substantive evidence write. A
// deferred item must be closable with `--id --abandon` without a forced reopen
// (the baseline behaviour); only the evidence writers (`append`,
// `requirements --write`) stay behind the active guard.
test('F04 a deferred item can be closed with --id --abandon without a forced reopen', (t) => {
  const dir = tempDir('f04-defer-abandon-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const id = run(dir, ['bind', '--slug', 'f04-defer-abandon']).out;
  assert.equal(run(dir, ['defer', '--id', id, '--reason', 'later']).code, 0, 'defer must succeed on an active item');

  const closed = run(dir, ['close', '--id', id, '--abandon']);
  assert.equal(closed.code, 0, 'a deferred item must be closable with --abandon without a forced reopen');

  const manifest = JSON.parse(
    fs.readFileSync(path.join(dir, '.ecc-opl', 'work-items', id, 'manifest.json'), 'utf8'),
  );
  assert.equal(manifest.status, 'closed');
  assert.equal(manifest.disposition, 'abandoned');
});
