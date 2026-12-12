/**
 * Tests for scripts/lib/work-item/work-item.js — the .ecc-opl/ routing helper.
 * Everything runs from a temp project dir to prove cwd-based resolution.
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HELPER = path.join(__dirname, '..', '..', 'scripts', 'lib', 'work-item', 'work-item.js');

function hashTree(dir) {
  const out = [];
  const walk = (current) => {
    for (const name of fs.readdirSync(current).sort()) {
      const full = path.join(current, name);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) walk(full);
      else out.push(`${path.relative(dir, full)}:${crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')}`);
    }
  };
  walk(dir);
  return out;
}

// The CLI pins identity: once an item is bound, a writer takes an explicit --id and
// never re-resolves the discovery pointer. A test that has bound an item means that
// item, so the harness passes it explicitly. The CLI still receives — and enforces —
// the explicit-id contract; no assertion is relaxed.
const PINNED_COMMANDS = new Set(['append', 'close', 'defer', 'reopen', 'requirements', 'progress']);

function boundId(cwd) {
  const pointer = path.join(cwd, '.ecc-opl', 'active');
  if (!fs.existsSync(pointer)) return null;
  const first = fs.readFileSync(pointer, 'utf8')
    .replace(/^\uFEFF/, '').replace(/[\u200B-\u200D]/g, '').trim().split(/\r?\n/)[0];
  return first ? first.trim() : null;
}

function run(cwd, args) {
  let argv = args;
  if (PINNED_COMMANDS.has(args[0]) && !args.includes('--id')) {
    const id = boundId(cwd);
    if (id) argv = [args[0], '--id', id, ...args.slice(1)];
  }
  const result = spawnSync(process.execPath, [HELPER, ...argv], { cwd, encoding: 'utf8' });
  return { code: result.status, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() };
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function withProject(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-work-item-'));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function hashFile(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * Build a disposable installed ECC root plus a consumer project, so the
 * compatibility view can be exercised against a real receipt instead of the
 * source checkout (which deliberately has no install state).
 */
function withInstalledRoot(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-compat-'));
  const eccRoot = path.join(dir, 'ecc-root');
  const consumer = path.join(dir, 'consumer');
  fs.mkdirSync(path.join(eccRoot, 'scripts', 'lib', 'work-item'), { recursive: true });
  fs.mkdirSync(path.join(eccRoot, 'scripts', 'lib', 'state-store'), { recursive: true });
  fs.mkdirSync(path.join(consumer, '.ecc-opl'), { recursive: true });
  fs.copyFileSync(HELPER, path.join(eccRoot, 'scripts', 'lib', 'work-item', 'work-item.js'));
  fs.copyFileSync(
    path.join(__dirname, '..', '..', 'scripts', 'lib', 'decision-facts.js'),
    path.join(eccRoot, 'scripts', 'lib', 'decision-facts.js'),
  );
  fs.copyFileSync(
    path.join(__dirname, '..', '..', 'scripts', 'lib', 'state-store', 'file-lock.js'),
    path.join(eccRoot, 'scripts', 'lib', 'state-store', 'file-lock.js'),
  );
  fs.writeFileSync(path.join(eccRoot, 'package.json'),
    `${JSON.stringify({ name: 'ecc-test', version: '2.2.3', engines: { node: '>=18' } }, null, 2)}\n`);
  fs.writeFileSync(path.join(eccRoot, 'scripts', 'package.json'), '{"type":"commonjs"}\n');
  const runInstalled = (args, cwd = consumer) => {
    let argv = args;
    if (PINNED_COMMANDS.has(args[0]) && !args.includes('--id')) {
      const id = boundId(cwd);
      if (id) argv = [args[0], '--id', id, ...args.slice(1)];
    }
    const result = spawnSync(
      process.execPath,
      [path.join(eccRoot, 'scripts', 'lib', 'work-item', 'work-item.js'), ...argv],
      { cwd, encoding: 'utf8' },
    );
    return { code: result.status, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() };
  };
  try { return fn({ dir, eccRoot, consumer, runInstalled }); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function writeInstallState(eccRoot) {
  const roles = [
    'scripts/lib/work-item/work-item.js',
    'scripts/lib/state-store/file-lock.js',
    'instructions/ECC-COMMON.md',
    'scripts/package.json',
  ];
  const operations = roles.map((relative) => {
    const destination = path.join(eccRoot, relative);
    if (!fs.existsSync(destination)) {
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, `fixture ${relative}\n`);
    }
    return { kind: 'copy-file', destinationPath: destination, contentSha256: hashFile(destination) };
  });
  fs.writeFileSync(path.join(eccRoot, 'ecc-install-state.json'), `${JSON.stringify({
    schemaVersion: 'ecc.install.v1',
    installedAt: '2026-12-04T00:00:00.000Z',
    target: { id: 'opencode-home', target: 'opencode', kind: 'home', root: eccRoot },
    source: { repoVersion: '2.2.3', repoCommit: null, manifestVersion: 1 },
    operations,
  }, null, 2)}\n`);
}

function progress(dir, id) {
  return JSON.parse(fs.readFileSync(path.join(dir, '.ecc-opl', 'work-items', id, 'progress.json'), 'utf8'));
}

function manifest(dir, id) {
  return JSON.parse(fs.readFileSync(path.join(dir, '.ecc-opl', 'work-items', id, 'manifest.json'), 'utf8'));
}

test('resolve returns none with no pointer', () => withProject((dir) => {
  assert.strictEqual(run(dir, ['resolve']).out, 'none');
}));

test('bind creates the layout, binds the pointer, and is idempotent', () => withProject((dir) => {
  const first = run(dir, ['bind', '--slug', 'Demo Feature']);
  assert.strictEqual(first.code, 0, first.err);
  assert.match(first.out, /^WI-\d{8}-001-demo-feature$/);
  for (const sub of ['research', 'prd', 'plan', 'implementation', 'review', 'design', 'e2e', 'audit', 'documentation', 'evidence', 'canvas']) {
    assert.ok(fs.existsSync(path.join(dir, '.ecc-opl', 'work-items', first.out, sub)), `missing ${sub}/`);
  }
  const second = run(dir, ['bind', '--slug', 'Demo Feature']);
  assert.strictEqual(second.out, first.out);
  assert.strictEqual(fs.readdirSync(path.join(dir, '.ecc-opl', 'work-items')).length, 1);
}));

// Review probe: `ensure --slug unrelated-feature-b` used to return feature-a.
test('a different objective creates a new item instead of attaching to the active one', () => withProject((dir) => {
  const a = run(dir, ['bind', '--slug', 'feature-a']).out;
  const b = run(dir, ['bind', '--slug', 'unrelated-feature-b']).out;
  assert.notStrictEqual(a, b);
  assert.match(b, /-002-unrelated-feature-b$/);
  assert.strictEqual(run(dir, ['resolve']).out, b);
  // And going back to the first objective resumes it rather than creating a third.
  assert.strictEqual(run(dir, ['bind', '--slug', 'feature-a']).out, a);
  assert.strictEqual(fs.readdirSync(path.join(dir, '.ecc-opl', 'work-items')).length, 2);
}));

// Review probe: an unknown explicit id used to print "none" with exit 0.
test('an unknown explicit id is an error in resolve and bind', () => withProject((dir) => {
  const resolved = run(dir, ['resolve', '--id', 'WI-19700101-001-nope']);
  assert.strictEqual(resolved.code, 1);
  assert.strictEqual(resolved.out, '');
  assert.match(resolved.err, /unknown work item/);
  const bound = run(dir, ['bind', '--id', 'WI-19700101-001-nope']);
  assert.strictEqual(bound.code, 1);
  assert.match(bound.err, /unknown work item/);
}));

test('append then progress is a pure rebuild', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  assert.strictEqual(run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', `plan/${id}.md`]).code, 0);
  assert.strictEqual(run(dir, ['append', '--workflow', 'tdd', '--artifact', 'red', '--path', 'implementation/a.tdd.md', '--note', 'red']).code, 0);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const file = path.join(dir, '.ecc-opl', 'work-items', id, 'progress.json');
  const before = fs.readFileSync(file, 'utf8');
  fs.rmSync(file);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  const p = JSON.parse(before);
  assert.strictEqual(p.eventCount, 3);
  assert.deepStrictEqual(Object.keys(p.workflows).sort(), ['plan', 'tdd', 'work-item']);
  // Artifact presence is not completion: no event claimed an outcome.
  assert.deepStrictEqual(p.outcomes, {});
}));

test('progress carries run, revision, outcome and evidence; blockers and approvals stay visible', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'e2e', '--artifact', 'evidence', '--path', 'e2e/run.md',
    '--run', 'run-1', '--revision', 'abc1234', '--outcome', 'pass', '--evidence', 'e2e/shot.png']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--run', 'run-1', '--outcome', 'pending_approval']);
  run(dir, ['append', '--workflow', 'audit', '--artifact', 'report', '--path', 'audit/r.md',
    '--run', 'run-2', '--outcome', 'blocked', '--note', 'no sandbox']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  assert.deepStrictEqual(p.outcomes, { pass: 1, pending_approval: 1, blocked: 1 });
  assert.strictEqual(p.runs.length, 3);
  assert.strictEqual(p.runs[0].revision, 'abc1234');
  assert.strictEqual(p.runs[0].evidence, 'e2e/shot.png');
  assert.strictEqual(p.blockers[0].workflow, 'audit');
  assert.strictEqual(p.pendingApprovals[0].workflow, 'plan');
  assert.ok(p.nextActions.length >= 1);
  assert.ok(p.nextActions.some((action) => /owner approval required for plan/.test(action)));
  assert.ok(p.nextActions.some((action) => /resolve blocker: audit/.test(action)));
}));

test('append rejects an unknown outcome', () => withProject((dir) => {
  run(dir, ['bind', '--slug', 'x']);
  const bad = run(dir, ['append', '--workflow', 'x', '--artifact', 'y', '--path', 'z', '--outcome', 'done']);
  assert.strictEqual(bad.code, 1);
  assert.match(bad.err, /unknown --outcome/);
}));

test('close clears the pointer but keeps the directory', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  assert.strictEqual(run(dir, ['close']).code, 0);
  assert.strictEqual(run(dir, ['resolve']).out, 'none');
  assert.ok(fs.existsSync(path.join(dir, '.ecc-opl', 'work-items', id)));
  assert.strictEqual(manifest(dir, id).status, 'closed');
  assert.strictEqual(run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'p']).code, 1);
}));

// Review probe: rebinding a closed item used to reopen it silently.
test('binding a closed item is refused until an explicit reopen', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['close']);
  const byId = run(dir, ['bind', '--id', id]);
  assert.strictEqual(byId.code, 1);
  assert.match(byId.err, /is closed/);
  assert.match(byId.err, /reopen --id/);
  assert.strictEqual(manifest(dir, id).status, 'closed');
  assert.strictEqual(run(dir, ['resolve']).out, 'none');

  const bySlug = run(dir, ['bind', '--slug', 'x']);
  assert.strictEqual(bySlug.code, 1);
  assert.strictEqual(manifest(dir, id).status, 'closed');

  // Ordinary unrelated work is not blocked by the closed item.
  const other = run(dir, ['bind', '--slug', 'unrelated']);
  assert.strictEqual(other.code, 0, other.err);
  assert.notStrictEqual(other.out, id);

  assert.strictEqual(run(dir, ['reopen', '--id', id]).out, id);
  assert.strictEqual(manifest(dir, id).status, 'active');
  assert.strictEqual(run(dir, ['resolve']).out, id);
}));

// P3 negative case 5: a pointer move must never retarget evidence that is already
// bound to an item.
test('a pointer move does not retarget evidence to the newly bound item', () => withProject((dir) => {
  const a = run(dir, ['bind', '--slug', 'item-a']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/a.md',
    '--requirement-id', 'REQ-A-1', '--requirement-sha256', 'a'.repeat(64)]);
  const b = run(dir, ['bind', '--slug', 'item-b']).out;
  assert.notStrictEqual(b, a);
  // An explicit id keeps writing to its own item while the pointer names another.
  run(dir, ['append', '--workflow', 'review', '--artifact', 'review', '--path', 'review/a.md', '--id', a]);
  const read = (id) => fs.readFileSync(path.join(dir, '.ecc-opl', 'work-items', id, 'timeline.jsonl'), 'utf8');
  assert.match(read(a), /plan\/a\.md/);
  assert.match(read(a), /review\/a\.md/);
  const bTimeline = path.join(dir, '.ecc-opl', 'work-items', b, 'timeline.jsonl');
  assert.ok(!fs.existsSync(bTimeline) || !/plan\/a\.md|review\/a\.md/.test(read(b)),
    'the newly bound item received none of the earlier evidence');
  assert.strictEqual(run(dir, ['progress', '--id', a]).code, 0);
}));

// Review probe: archiving an active item was accepted.
test('archive refuses an active item and moves a closed one', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const early = run(dir, ['archive', id]);
  assert.strictEqual(early.code, 1);
  assert.match(early.err, /not closed/);
  assert.ok(fs.existsSync(path.join(dir, '.ecc-opl', 'work-items', id)));

  run(dir, ['close']);
  assert.strictEqual(run(dir, ['archive', id]).code, 0);
  assert.ok(fs.existsSync(path.join(dir, '.ecc-opl', 'archive', id)));
  assert.ok(!fs.existsSync(path.join(dir, '.ecc-opl', 'work-items', id)));
  assert.strictEqual(run(dir, ['resolve']).out, 'none');
  const index = JSON.parse(fs.readFileSync(path.join(dir, '.ecc-opl', 'archive', 'index.json'), 'utf8'));
  assert.strictEqual(index[0].id, id);
  assert.strictEqual(index[0].report, `.ecc-opl/reports/${id}.md`);
  const again = run(dir, ['archive', id]);
  assert.strictEqual(again.code, 1);
  assert.match(again.err, /already archived/);
}));

test('archive keeps external references in the index', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'security-audit', '--artifact', 'report', '--path', '/srv/audits/run-1/REPORT.md']);
  run(dir, ['close']);
  run(dir, ['archive', id]);
  const index = JSON.parse(fs.readFileSync(path.join(dir, '.ecc-opl', 'archive', 'index.json'), 'utf8'));
  assert.deepStrictEqual(index[0].externalReferences, [
    { workflow: 'security-audit', artifact: 'report', path: '/srv/audits/run-1/REPORT.md' },
  ]);
}));

// Review probe: a newly created item could reuse an archived id.
test('an archived identity is not reused', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'feature-a']).out;
  run(dir, ['close']);
  run(dir, ['archive', id]);
  const refused = run(dir, ['bind', '--slug', 'feature-a']);
  assert.strictEqual(refused.code, 1);
  assert.match(refused.err, /archived item/);
  const other = run(dir, ['bind', '--slug', 'feature-b']).out;
  assert.notStrictEqual(other, id);
}));

test('ignore rules are written only inside a git project', () => withProject((dir) => {
  run(dir, ['bind', '--slug', 'no-git']);
  assert.ok(!fs.existsSync(path.join(dir, '.ecc-opl', '.gitignore')));

  fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true });
  const id = run(dir, ['bind', '--slug', 'with-git']).out;
  assert.ok(id);
  const rules = fs.readFileSync(path.join(dir, '.ecc-opl', '.gitignore'), 'utf8');
  assert.match(rules, /^\*$/m, 'ignore-everything rule present');
  assert.doesNotMatch(rules, /!reports/, 'reports must not be re-exposed to Git');
}));

test('local ignore mode writes prefixed rules to .git/info/exclude only', () => withProject((dir) => {
  fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app.txt'), 'x');
  assert.strictEqual(run(dir, ['bind', '--slug', 'x', '--ignore-mode', 'local']).code, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.ecc-opl', '.gitignore')));
  const exclude = fs.readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8');
  assert.match(exclude, /^\.ecc-opl\/\*$/m, 'exclude rules must be project-scoped');
  assert.doesNotMatch(exclude, /!\.ecc-opl\/reports/, 'reports must not be re-exposed to Git');
  // A bare `*` would ignore the whole repository.
  assert.doesNotMatch(exclude, /^\*$/m);
}));

test('bind creates reports/ and runtime/', () => withProject((dir) => {
  run(dir, ['bind', '--slug', 'x']);
  for (const sub of ['reports', 'runtime']) {
    assert.ok(fs.existsSync(path.join(dir, '.ecc-opl', sub)), `missing ${sub}/`);
  }
}));

test('unknown subcommand exits 1', () => withProject((dir) => {
  assert.strictEqual(run(dir, ['bogus']).code, 1);
}));

// Regression: a project with "type": "module" once made the CommonJS helper
// unloadable ("require is not defined"). The per-directory format markers fix it.
test('runs inside a project whose package.json declares "type": "module"', () => withProject((dir) => {
  fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  const result = run(dir, ['ensure', '--slug', 'esm host']);
  assert.strictEqual(result.code, 0, result.err);
  assert.match(result.out, /^WI-\d{8}-001-esm-host$/);
}));

// ---- W1/W2/W3/W4 awareness tests ----

function timeline(dir, id) {
  return fs.readFileSync(path.join(dir, '.ecc-opl', 'work-items', id, 'timeline.jsonl'), 'utf8')
    .trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

test('progress separates current from resolved history and keeps historical counts', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p1.md',
    '--run', 'r1', '--outcome', 'fail']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p1.md',
    '--run', 'r1', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/t1.md',
    '--outcome', 'blocked']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  assert.deepStrictEqual(p.outcomes, { fail: 1, pass: 1, blocked: 1 });
  assert.deepStrictEqual(p.currentOutcomes, { pass: 1, blocked: 1 });
  assert.strictEqual(p.blockers.length, 1);
  assert.strictEqual(p.pendingApprovals.length, 0);
  const state = p.workflows.plan.states.find((s) => s.path === 'plan/p1.md');
  assert.strictEqual(state.current.outcome, 'pass');
  assert.ok(state.resolvedAt, 'a same-key pass resolves the failure');
  assert.match(state.resolvedBy, /^event:\d+$/);
  assert.strictEqual(state.history.length, 2);
}));

test('a pass on a different path or run does not resolve a failure', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p1.md',
    '--run', 'r1', '--outcome', 'fail']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p2.md',
    '--run', 'r2', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p1.md',
    '--run', 'r2', '--outcome', 'pass']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const intermediate = progress(dir, id);
  const midP1r1 = intermediate.workflows.plan.states.find((s) => s.path === 'plan/p1.md' && s.run === 'r1');
  const midP1r2 = intermediate.workflows.plan.states.find((s) => s.path === 'plan/p1.md' && s.run === 'r2');
  assert.strictEqual(midP1r1.current.outcome, 'fail', 'a different-run pass must not resolve r1');
  assert.strictEqual(midP1r2.current.outcome, 'pass');
  assert.strictEqual(midP1r2.resolvedAt, null);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p1.md',
    '--run', 'r1', '--outcome', 'pass']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  const p1r1 = p.workflows.plan.states.find((s) => s.path === 'plan/p1.md' && s.run === 'r1');
  const p1r2 = p.workflows.plan.states.find((s) => s.path === 'plan/p1.md' && s.run === 'r2');
  const p2r2 = p.workflows.plan.states.find((s) => s.path === 'plan/p2.md' && s.run === 'r2');
  assert.strictEqual(p1r1.current.outcome, 'pass');
  assert.ok(p1r1.resolvedAt);
  assert.strictEqual(p1r2.current.outcome, 'pass');
  assert.strictEqual(p1r2.resolvedAt, null);
  assert.strictEqual(p2r2.current.outcome, 'pass');
  assert.strictEqual(p2r2.resolvedAt, null);
}));

test('a later pending approval clears an earlier resolution marker', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  for (const outcome of ['pending_approval', 'pass', 'pending_approval']) {
    run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
      '--outcome', outcome]);
  }
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  const state = p.workflows.plan.states[0];
  assert.strictEqual(state.current.outcome, 'pending_approval');
  assert.strictEqual(state.resolvedAt, null);
  assert.strictEqual(state.resolvedBy, null);
  assert.strictEqual(p.pendingApprovals.length, 1);
}));

test('append records additive identity fields and validates them', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const sha = 'a'.repeat(64);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/old.md',
    '--event-id', 'evt-0', '--plan-sha256', sha, '--outcome', 'pending_approval']);
  const appended = run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'plan/p.md', '--revision', 'r2', '--scope', 'milestone-1',
    '--event-id', 'evt-1', '--plan-sha256', sha, '--supersedes', 'evt-0', '--amends', sha,
    '--outcome', 'pass']);
  assert.strictEqual(appended.code, 0, appended.err);
  const event = timeline(dir, id).pop();
  assert.strictEqual(event.event_id, 'evt-1');
  assert.strictEqual(event.plan_sha256, sha);
  assert.strictEqual(event.scope, 'milestone-1');
  assert.strictEqual(event.supersedes, 'evt-0');
  assert.strictEqual(event.amends, sha);
  const unknown = run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'p', '--supersedes', 'missing-event']);
  assert.strictEqual(unknown.code, 1);
  assert.match(unknown.err, /unknown event id/);
  const unknownDigest = run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'p', '--amends', 'b'.repeat(64)]);
  assert.strictEqual(unknownDigest.code, 1);
  assert.match(unknownDigest.err, /does not match a recorded plan digest/);
  const duplicate = run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'p', '--event-id', 'evt-1']);
  assert.strictEqual(duplicate.code, 1);
  assert.match(duplicate.err, /already exists/);
  assert.strictEqual(run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'p', '--plan-sha256', 'not-a-digest']).code, 1);
  assert.strictEqual(run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'p', '--event-id', '']).code, 1);
}));

test('unknown workflow and artifact values are accepted with warnings; aliases project canonically', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const unknown = run(dir, ['append', '--workflow', 'legacy-phase', '--artifact', 'path/like',
    '--path', 'x', '--outcome', 'pass']);
  assert.strictEqual(unknown.code, 0, unknown.err);
  assert.match(unknown.err, /unknown workflow/);
  const implement = run(dir, ['append', '--workflow', 'implement', '--artifact', 'implementation',
    '--path', 'impl/a', '--outcome', 'pass']);
  assert.strictEqual(implement.code, 0, implement.err);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  assert.strictEqual(p.canonicalWorkflowCounts.implementation, 1);
  assert.strictEqual(p.canonicalWorkflowCounts['legacy-phase'], 1);
  assert.strictEqual(p.canonicalWorkflowCounts['code-review-quick'] || 0, 0);
  assert.strictEqual(p.canonicalWorkflows.implement, 'implementation');
}));

test('progress and append maintain manifest.workflows as a sorted unique index', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'a', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'b', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'review', '--path', 'c', '--outcome', 'pass']);
  assert.deepStrictEqual(manifest(dir, id).workflows, ['plan', 'tdd', 'work-item']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  assert.deepStrictEqual(manifest(dir, id).workflows, ['plan', 'tdd', 'work-item']);
}));

test('concurrent binds allocate unique ids and concurrent appends keep valid lines', () => withProject((dir) => {
  if (process.platform === 'win32') return; // bash-based stress probe
  const helper = JSON.stringify(HELPER);
  const bindScript = Array.from({ length: 8 }, (_, i) =>
    `${JSON.stringify(process.execPath)} ${helper} bind --slug concurrent-${i} >/dev/null`).join(' & ') + ' & wait';
  const bound = spawnSync('bash', ['-c', bindScript], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(bound.status, 0, bound.stderr);
  const items = fs.readdirSync(path.join(dir, '.ecc-opl', 'work-items')).filter((n) => n.startsWith('WI-'));
  assert.strictEqual(items.length, 8);
  assert.strictEqual(new Set(items).size, 8);
  const pointer = fs.readFileSync(path.join(dir, '.ecc-opl', 'active'), 'utf8').trim();
  assert.ok(items.includes(pointer), 'pointer must name a created item');
  for (const item of items) {
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, '.ecc-opl', 'work-items', item, 'manifest.json'), 'utf8')).id, item);
  }
  const id = items.sort()[0];
  const appendScript = Array.from({ length: 8 }, (_, i) =>
    `${JSON.stringify(process.execPath)} ${helper} append --id ${id} --workflow tdd --artifact test --path p${i} --outcome pass >/dev/null`).join(' & ') + ' & wait';
  const appended = spawnSync('bash', ['-c', appendScript], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(appended.status, 0, appended.stderr);
  assert.strictEqual(timeline(dir, id).length, 9); // one manifest creation event + eight appends
}));

test('summary is read-only, bounded, and consistent with progress', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'summary-case']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md', '--outcome', 'pending_approval']);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/t.md', '--outcome', 'blocked']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const progressFile = path.join(dir, '.ecc-opl', 'work-items', id, 'progress.json');
  const before = fs.readFileSync(progressFile, 'utf8');
  const summary = run(dir, ['summary', '--id', id]);
  assert.strictEqual(summary.code, 0, summary.err);
  const parsed = JSON.parse(summary.out);
  assert.strictEqual(parsed.workItem, id);
  assert.strictEqual(parsed.current.pendingApprovals.length, 1);
  assert.strictEqual(parsed.current.blockers.length, 1);
  assert.deepStrictEqual(parsed.workflows, ['plan', 'tdd', 'work-item']);
  assert.strictEqual(parsed.counts.events, 3);
  assert.strictEqual(fs.readFileSync(progressFile, 'utf8'), before);
}));


test('a pass on another key is needsReconciliation, not a resolution', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'review', '--path', 'review/p1.md',
    '--run', 'r1', '--outcome', 'fail']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'review', '--path', 'review/p2.md',
    '--run', 'r2', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'approval', '--path', 'approval/a1.md',
    '--outcome', 'pending_approval']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'approval', '--path', 'approval/a2.md',
    '--outcome', 'pass']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  const failed = p.workflows.plan.states.find((s) => s.path === 'review/p1.md');
  const pending = p.workflows.plan.states.find((s) => s.path === 'approval/a1.md');
  assert.strictEqual(failed.current.outcome, 'fail');
  assert.strictEqual(failed.resolvedAt, null);
  assert.strictEqual(failed.needsReconciliation, true);
  assert.strictEqual(pending.current.outcome, 'pending_approval');
  assert.strictEqual(pending.resolvedAt, null);
  assert.strictEqual(pending.needsReconciliation, true);
  assert.strictEqual(p.needsReconciliation.length, 2);
  assert.strictEqual(p.failures[0].needsReconciliation, true);
  assert.strictEqual(p.pendingApprovals[0].needsReconciliation, true);
}));


test('a repeated pass preserves the resolving event marker', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md', '--outcome', 'fail']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md', '--outcome', 'pass', '--event-id', 'evt-pass']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md', '--outcome', 'pass']);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const state = progress(dir, id).workflows.plan.states[0];
  assert.strictEqual(state.current.outcome, 'pass');
  assert.ok(state.resolvedAt);
  assert.strictEqual(state.resolvedBy, 'evt-pass');
}));

test('summary derives without progress.json and writes nothing', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md', '--outcome', 'pass']);
  const progressFile = path.join(dir, '.ecc-opl', 'work-items', id, 'progress.json');
  assert.strictEqual(fs.existsSync(progressFile), false);
  const summary = run(dir, ['summary', '--id', id]);
  assert.strictEqual(summary.code, 0, summary.err);
  assert.strictEqual(JSON.parse(summary.out).counts.events, 2);
  assert.strictEqual(fs.existsSync(progressFile), false);
}));

test('reserved workflow and artifact names cannot crash the projection', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  assert.strictEqual(run(dir, ['append', '--workflow', 'constructor', '--artifact', '__proto__',
    '--path', 'x', '--outcome', 'pass']).code, 0);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  assert.ok(Object.prototype.hasOwnProperty.call(p.workflows, 'constructor'));
}));


test('explicit ids are validated before any path resolution', () => withProject((dir) => {
  for (const args of [
    ['bind', '--id', '../../outside'],
    ['resolve', '--id', '../../outside'],
    ['summary', '--id', '../../outside'],
    ['archive', '../../outside'],
  ]) {
    const result = run(dir, args);
    assert.strictEqual(result.code, 1, args.join(' '));
    assert.match(result.err, /invalid work item id/);
  }
  assert.strictEqual(run(dir, ['summary', '--id']).code, 1);
  fs.mkdirSync(path.join(dir, '.ecc-opl'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ecc-opl', 'active'), '../../outside\n');
  assert.strictEqual(run(dir, ['resolve']).out, 'none');
}));

test('append backfills a legacy empty manifest.workflows index', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md', '--outcome', 'pass']);
  const file = path.join(dir, '.ecc-opl', 'work-items', id, 'manifest.json');
  const legacy = JSON.parse(fs.readFileSync(file, 'utf8'));
  legacy.workflows = [];
  fs.writeFileSync(file, JSON.stringify(legacy, null, 2) + '\n');
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/t.md', '--outcome', 'pass']);
  assert.deepStrictEqual(manifest(dir, id).workflows, ['plan', 'tdd', 'work-item']);
}));

test('summary carries the plan digest on a current pending approval', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const sha = 'b'.repeat(64);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--plan-sha256', sha, '--outcome', 'pending_approval']);
  const summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.current.pendingApprovals[0].planSha256, sha);
}));

test('default summary is workspace-wide even when a pointer exists', () => withProject((dir) => {
  const a = run(dir, ['bind', '--slug', 'alpha']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/a.md',
    '--outcome', 'pending_approval']);
  const b = run(dir, ['bind', '--slug', 'beta']).out;
  const summary = run(dir, ['summary']);
  assert.strictEqual(summary.code, 0, summary.err);
  const parsed = JSON.parse(summary.out);
  assert.strictEqual(parsed.pointer.boundItem, b);
  assert.ok(parsed.decisions.some((d) => d.workItem === a && d.kind === 'pending_approval'),
    'an unbound item pending approval must not be hidden');
  assert.ok(parsed.items.some((item) => item.id === b && item.bound));
}));

test('workspace summary survives no pointer and reports malformed evidence', () => withProject((dir) => {
  const ids = [];
  for (let i = 0; i < 12; i += 1) ids.push(run(dir, ['bind', '--slug', `item-${i}`]).out);
  fs.writeFileSync(
    path.join(dir, '.ecc-opl', 'work-items', ids[0], 'manifest.json'),
    '{not json',
  );
  fs.rmSync(path.join(dir, '.ecc-opl', 'active'), { force: true });
  const bounded = JSON.parse(run(dir, ['summary', '--limit', '3']).out);
  assert.strictEqual(bounded.scope, 'workspace');
  assert.strictEqual(bounded.pointer.valid, false);
  assert.strictEqual(bounded.items.length, 3);
  assert.strictEqual(bounded.truncated.items, true);
  assert.ok(bounded.truncated.omittedItems >= 1);
  assert.strictEqual(bounded.counts.malformed, 1);
  assert.strictEqual(bounded.unknown[0].id, ids[0]);
  const all = JSON.parse(run(dir, ['summary', '--limit', '50']).out);
  assert.strictEqual(all.items.length, 11);
}));

test('workspace summary writes nothing', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--outcome', 'pending_approval']);
  const before = hashTree(path.join(dir, '.ecc-opl'));
  const summary = run(dir, ['summary']);
  assert.strictEqual(summary.code, 0, summary.err);
  assert.deepStrictEqual(hashTree(path.join(dir, '.ecc-opl')), before);
  assert.ok(!fs.existsSync(path.join(dir, '.ecc-opl', 'work-items', id, 'progress.json')));
}));

test('defer and abandon are explicit owner lifecycle choices', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  assert.strictEqual(run(dir, ['defer', '--id', id]).code, 0);
  assert.strictEqual(manifest(dir, id).status, 'deferred');
  assert.strictEqual(run(dir, ['resolve']).out, 'none');
  assert.strictEqual(run(dir, ['append', '--id', id, '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'p']).code, 1);
  assert.strictEqual(run(dir, ['bind', '--slug', 'x']).code, 1);
  assert.strictEqual(run(dir, ['reopen', '--id', id]).out, id);
  assert.strictEqual(manifest(dir, id).status, 'active');
  assert.strictEqual(run(dir, ['close', '--id', id, '--abandon']).code, 0);
  assert.strictEqual(manifest(dir, id).status, 'closed');
  assert.strictEqual(manifest(dir, id).disposition, 'abandoned');
  const summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.status, 'abandoned');
  assert.strictEqual(summary.decisions.length, 0);
}));

test('a declared successor supersedes an old pending plan without inheriting approval', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const oldSha = 'a'.repeat(64);
  const newSha = 'b'.repeat(64);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/old.md',
    '--event-id', 'evt-old', '--plan-sha256', oldSha, '--outcome', 'pending_approval', '--scope', 'm1']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/new.md',
    '--event-id', 'evt-new', '--plan-sha256', newSha, '--supersedes', 'evt-old',
    '--amends', oldSha, '--outcome', 'pass', '--scope', 'm1']);
  run(dir, ['progress']);
  const p = progress(dir, id);
  assert.strictEqual(p.pendingApprovals.length, 0);
  assert.strictEqual(p.historicalPending.length, 1);
  assert.strictEqual(p.historicalPending[0].reason, 'superseded');
  assert.strictEqual(p.historicalPending[0].supersededBy.eventId, 'evt-new');
  assert.strictEqual(p.superseded.length, 1);
  assert.strictEqual(p.lifecycle.plan.state, 'REVIEWED');
  assert.ok(p.decisions.some((d) => d.kind === 'plan_reviewed_awaiting_approval'));
  assert.ok(!p.decisions.some((d) => d.kind === 'pending_approval'));
  assert.ok(!p.decisions.some((d) => d.kind === 'approved_not_started'));
}));

test('generic pass does not approve; an approval artifact with the digest does', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const sha = 'c'.repeat(64);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--plan-sha256', sha, '--outcome', 'pending_approval']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--plan-sha256', sha, '--outcome', 'pass']);
  run(dir, ['progress']);
  let p = progress(dir, id);
  assert.strictEqual(p.pendingApprovals.length, 0);
  assert.strictEqual(p.lifecycle.plan.state, 'REVIEWED');
  assert.ok(!p.decisions.some((d) => d.kind === 'approved_not_started'));

  run(dir, ['append', '--workflow', 'work-item', '--artifact', 'approval', '--path', 'approval/a.md',
    '--event-id', 'evt-approve', '--plan-sha256', sha, '--outcome', 'pass']);
  run(dir, ['progress']);
  p = progress(dir, id);
  assert.strictEqual(p.lifecycle.plan.state, 'APPROVED');
  assert.ok(p.decisions.some((d) => d.kind === 'approved_not_started'));
}));

test('an approval artifact resolves a still-pending plan without a generic pass', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const sha = 'e'.repeat(64);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--plan-sha256', sha, '--outcome', 'pending_approval']);
  run(dir, ['append', '--workflow', 'work-item', '--artifact', 'approval', '--path', 'approval/a.md',
    '--event-id', 'evt-approve', '--plan-sha256', sha, '--outcome', 'pass']);
  run(dir, ['progress']);
  const p = progress(dir, id);
  assert.strictEqual(p.pendingApprovals.length, 0);
  assert.strictEqual(p.lifecycle.plan.state, 'APPROVED');
  assert.strictEqual(p.resolved, 1);
}));

test('declared lineage resolves a failure; a scope mismatch is rejected', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/a.red.md',
    '--event-id', 'evt-red', '--outcome', 'fail', '--scope', 's1']);
  const mismatch = run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/b.md',
    '--supersedes', 'evt-red', '--outcome', 'pass', '--scope', 's2']);
  assert.strictEqual(mismatch.code, 1);
  assert.match(mismatch.err, /scope/);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/a.green.md',
    '--event-id', 'evt-green', '--supersedes', 'evt-red', '--outcome', 'pass', '--scope', 's1']);
  run(dir, ['progress']);
  const p = progress(dir, id);
  assert.strictEqual(p.failures.length, 0);
  assert.strictEqual(p.superseded.length, 1);
  assert.ok(p.superseded[0].resolvedAt);
  assert.strictEqual(p.lifecycle.tdd, 'PASSED');
}));

test('amendment impact is scope-aware and reports unknown links', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const sha = 'd'.repeat(64);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/base.md',
    '--event-id', 'evt-base', '--plan-sha256', sha, '--outcome', 'pass', '--scope', 'm1']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/amend.md',
    '--event-id', 'evt-amend', '--amends', sha, '--outcome', 'pass', '--scope', 'm1']);
  run(dir, ['append', '--workflow', 'implementation', '--artifact', 'implementation',
    '--path', 'impl/m1.md', '--plan-sha256', sha, '--outcome', 'pass', '--scope', 'm1']);
  run(dir, ['append', '--workflow', 'implementation', '--artifact', 'implementation',
    '--path', 'impl/unscoped.md', '--outcome', 'pass']);
  run(dir, ['progress']);
  const p = progress(dir, id);
  assert.strictEqual(p.amendments.length, 1);
  const amendment = p.amendments[0];
  assert.strictEqual(amendment.amends, sha);
  assert.strictEqual(amendment.targetPath, 'plan/base.md');
  assert.ok(amendment.impacted.some((entry) => entry.path === 'impl/m1.md'));
  assert.ok(amendment.unknown.some((entry) => entry.path === 'impl/unscoped.md'));
}));

test('lifecycle uses NOT_RECORDED, not NOT_RUN, and derives statuses from evidence', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  let summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.lifecycle.plan.state, 'NOT_RECORDED');
  assert.strictEqual(summary.lifecycle.tdd, 'NOT_RECORDED');
  assert.ok(!JSON.stringify(summary).includes('NOT_RUN'));

  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--outcome', 'pending_approval']);
  summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.lifecycle.plan.state, 'PENDING_APPROVAL');

  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/t.md',
    '--outcome', 'incomplete']);
  summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.lifecycle.tdd, 'INCOMPLETE');
  assert.ok(summary.decisions.some((d) => d.kind === 'interrupted_tdd'));

  run(dir, ['append', '--workflow', 'update-docs', '--artifact', 'documentation',
    '--path', 'docs/x.md', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'implementation', '--artifact', 'implementation',
    '--path', 'impl/i.md', '--outcome', 'pass']);
  summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.lifecycle.docs.state, 'STALE');
  assert.ok(summary.decisions.some((d) => d.kind === 'stale_docs'));
}));

test('read-only summary tolerates concurrent writers', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const helper = JSON.stringify(HELPER);
  const node = JSON.stringify(process.execPath);
  const script = `for i in $(seq 1 12); do ${node} ${helper} append --id ${id} --workflow tdd --artifact test --path p$i --outcome pass >/dev/null & done; ${node} ${helper} summary > summary.json; wait`;
  const result = spawnSync('bash', ['-c', script], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
  const parsed = JSON.parse(fs.readFileSync(path.join(dir, 'summary.json'), 'utf8'));
  assert.strictEqual(parsed.scope, 'workspace');
  assert.ok(!fs.existsSync(path.join(dir, '.ecc-opl', 'work-items', id, 'progress.json')));
}));

test('workspace summary counts closed, deferred and archived items', () => withProject((dir) => {
  const closed = run(dir, ['bind', '--slug', 'closed-item']).out;
  run(dir, ['close', '--id', closed]);
  const deferred = run(dir, ['bind', '--slug', 'deferred-item']).out;
  run(dir, ['defer', '--id', deferred]);
  const archived = run(dir, ['bind', '--slug', 'archived-item']).out;
  run(dir, ['close', '--id', archived]);
  run(dir, ['archive', archived]);
  const parsed = JSON.parse(run(dir, ['summary']).out);
  assert.strictEqual(parsed.counts.closed, 1);
  assert.strictEqual(parsed.counts.deferred, 1);
  assert.strictEqual(parsed.counts.archived, 1);
  assert.ok(parsed.items.some((item) => item.id === deferred && item.status === 'deferred'));
}));

test('runtime workflow state is session-only context, not lifecycle evidence', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  fs.mkdirSync(path.join(dir, '.opencode', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.opencode', 'workflows', 'active.json'), JSON.stringify({
    workflow: 'tdd', phase: 'red', workItem: id,
    updatedAt: '2026-01-01T00:00:00Z', gates: { planApproved: false },
  }));
  const summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.runtime.present, true);
  assert.strictEqual(summary.runtime.relevant, true);
  assert.strictEqual(summary.runtime.authoritative, false);
  assert.strictEqual(summary.lifecycle.plan.state, 'NOT_RECORDED');
  const workspace = JSON.parse(run(dir, ['summary']).out);
  assert.strictEqual(workspace.runtime.relevantToCurrent, true);
  assert.strictEqual(workspace.runtime.authoritative, false);
  assert.strictEqual(workspace.compatibility.install.state, 'NOT_RECORDED');
}));

test('compatibility reports a matching install receipt without inferring approval', () => withInstalledRoot(({ eccRoot, consumer, runInstalled }) => {
  const id = runInstalled(['bind', '--slug', 'compat']).out;
  runInstalled(['append', '--workflow', 'plan', '--artifact', 'plan',
    '--path', 'plan/p.md', '--outcome', 'pending_approval']);
  fs.mkdirSync(path.join(consumer, '.opencode', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(consumer, '.opencode', 'workflows', 'active.json'), JSON.stringify({
    workflow: 'plan', phase: 'approval', workItem: id, gates: { approved: true },
  }));
  writeInstallState(eccRoot);
  const summary = JSON.parse(runInstalled(['summary']).out);
  assert.strictEqual(summary.compatibility.advisory, true);
  assert.strictEqual(summary.compatibility.install.state, 'RECORDED');
  assert.strictEqual(summary.compatibility.install.target, 'opencode');
  assert.strictEqual(summary.compatibility.install.eccVersion, '2.2.3');
  assert.strictEqual(summary.compatibility.install.drift, false);
  assert.strictEqual(summary.compatibility.install.checked, 4);
  assert.strictEqual(
    summary.compatibility.install.checks.filter((check) => check.state === 'match').length,
    4,
  );
  const agyPolicy = summary.compatibility.install.checks.find((check) => check.role === 'policy-rules');
  assert.strictEqual(agyPolicy.state, 'NOT_RECORDED');
  assert.strictEqual(summary.compatibility.version.node.satisfied, true);
  assert.strictEqual(summary.compatibility.hostBehavior.state, 'NOT_RECORDED');
  assert.strictEqual(summary.decisions.filter((decision) => decision.kind === 'pending_approval').length, 1);
  assert.strictEqual(summary.currentItem.lifecycle.plan, 'PENDING_APPROVAL');
  const item = JSON.parse(runInstalled(['summary', '--id', id]).out);
  assert.strictEqual(item.compatibility.install.state, 'RECORDED');
  assert.strictEqual(item.runtime.gates.approved, true, 'runtime gates are reported as context only');
  assert.strictEqual(item.current.pendingApprovals.length, 1);
}));

test('compatibility reports installed-file drift without failing the summary', () => withInstalledRoot(({ eccRoot, runInstalled }) => {
  writeInstallState(eccRoot);
  fs.appendFileSync(path.join(eccRoot, 'scripts', 'lib', 'work-item', 'work-item.js'), '\n// drift probe\n');
  const summary = JSON.parse(runInstalled(['summary']).out);
  assert.strictEqual(summary.compatibility.install.state, 'RECORDED');
  assert.strictEqual(summary.compatibility.install.drift, true);
  const helper = summary.compatibility.install.checks.find((check) => check.role === 'helper');
  assert.strictEqual(helper.state, 'drift');
  assert.notStrictEqual(helper.recorded, helper.actual);
}));

test('compatibility isolates a malformed install receipt', () => withInstalledRoot(({ eccRoot, runInstalled }) => {
  for (const bad of ['{not json', 'null', '[]', '"string"']) {
    fs.writeFileSync(path.join(eccRoot, 'ecc-install-state.json'), bad);
    const summary = JSON.parse(runInstalled(['summary']).out);
    assert.strictEqual(summary.compatibility.install.state, 'UNREADABLE', `receipt ${bad}`);
    assert.ok(summary.compatibility.install.error);
  }
  fs.writeFileSync(path.join(eccRoot, 'ecc-install-state.json'), JSON.stringify({
    target: { root: 123 }, operations: [{ destinationPath: 123 }],
  }));
  const summary = JSON.parse(runInstalled(['summary']).out);
  assert.strictEqual(summary.compatibility.install.state, 'RECORDED');
  assert.strictEqual(summary.compatibility.install.checked, 0);
}));

test('compatibility reports a symlinked managed file as unmanaged', () => withInstalledRoot(({ eccRoot, runInstalled }) => {
  writeInstallState(eccRoot);
  const policy = path.join(eccRoot, 'instructions', 'ECC-COMMON.md');
  fs.rmSync(policy);
  fs.symlinkSync(path.join(eccRoot, 'scripts', 'package.json'), policy);
  const summary = JSON.parse(runInstalled(['summary']).out);
  const check = summary.compatibility.install.checks.find((entry) => entry.role === 'policy');
  assert.strictEqual(check.state, 'unmanaged');
  assert.strictEqual(summary.compatibility.install.drift, true);
}));

test('compatibility reports a missing managed file and still exits 0', () => withInstalledRoot(({ eccRoot, runInstalled }) => {
  writeInstallState(eccRoot);
  fs.rmSync(path.join(eccRoot, 'instructions', 'ECC-COMMON.md'));
  const summary = JSON.parse(runInstalled(['summary']).out);
  const check = summary.compatibility.install.checks.find((entry) => entry.role === 'policy');
  assert.strictEqual(check.state, 'missing');
  assert.strictEqual(summary.compatibility.install.drift, true);
}));

test('compatibility does not flag identical OpenCode and AGY state as ambiguous', () => withInstalledRoot(({ consumer, runInstalled }) => {
  const state = JSON.stringify({ workflow: 'tdd', phase: 'red', workItem: 'WI-20261204-001-alpha' });
  fs.mkdirSync(path.join(consumer, '.opencode', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(consumer, '.opencode', 'workflows', 'active.json'), state);
  fs.mkdirSync(path.join(consumer, '.agents', 'ecc-opl', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(consumer, '.agents', 'ecc-opl', 'workflows', 'active.json'), state);
  const summary = JSON.parse(runInstalled(['summary']).out);
  assert.strictEqual(summary.runtime.state, 'RECORDED');
  assert.strictEqual(summary.runtime.ambiguous, false);
  assert.strictEqual(summary.compatibility.ambiguousRuntime, false);
}));

test('a usable runtime source survives a malformed other host', () => withInstalledRoot(({ consumer, runInstalled }) => {
  fs.mkdirSync(path.join(consumer, '.opencode', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(consumer, '.opencode', 'workflows', 'active.json'), '{not json');
  fs.mkdirSync(path.join(consumer, '.agents', 'ecc-opl', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(consumer, '.agents', 'ecc-opl', 'workflows', 'active.json'), JSON.stringify({
    workflow: 'verify', phase: 'run', workItem: 'WI-20261204-002-beta',
  }));
  const summary = JSON.parse(runInstalled(['summary']).out);
  assert.strictEqual(summary.runtime.state, 'RECORDED');
  assert.strictEqual(summary.runtime.workItem, 'WI-20261204-002-beta');
  assert.ok(summary.runtime.sources.find((source) => source.host === 'opencode').error);
  assert.strictEqual(summary.runtime.ambiguous, false);
}));

test('compatibility returns null for a compound Node range', () => withInstalledRoot(({ eccRoot, runInstalled }) => {
  const pkgFile = path.join(eccRoot, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  pkg.engines.node = '>=18 <21';
  fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
  const summary = JSON.parse(runInstalled(['summary']).out);
  assert.strictEqual(summary.compatibility.version.node.satisfied, null);
}));

test('compatibility distinguishes OpenCode and AGY runtime state and flags ambiguity', () => withInstalledRoot(({ consumer, runInstalled }) => {
  fs.mkdirSync(path.join(consumer, '.opencode', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(consumer, '.opencode', 'workflows', 'active.json'), JSON.stringify({
    workflow: 'tdd', phase: 'red', workItem: 'WI-20261204-001-alpha',
  }));
  fs.mkdirSync(path.join(consumer, '.agents', 'ecc-opl', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(consumer, '.agents', 'ecc-opl', 'workflows', 'active.json'), JSON.stringify({
    workflow: 'verify', phase: 'run', workItem: 'WI-20261204-002-beta',
  }));
  const summary = JSON.parse(runInstalled(['summary']).out);
  assert.strictEqual(summary.runtime.state, 'AMBIGUOUS');
  assert.strictEqual(summary.runtime.ambiguous, true);
  assert.deepStrictEqual(summary.runtime.sources.map((source) => source.host), ['opencode', 'antigravity']);
  assert.deepStrictEqual(summary.compatibility.runtimeHosts, ['opencode', 'antigravity']);
  assert.strictEqual(summary.compatibility.ambiguousRuntime, true);
  assert.strictEqual(summary.runtime.sources[0].present, true);
  assert.strictEqual(summary.runtime.sources[1].present, true);
}));

test('declared resolved_by closes a failure but never a pending approval', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/fail.md',
    '--event-id', 'evt-fail', '--outcome', 'fail']);
  run(dir, ['append', '--workflow', 'implementation', '--artifact', 'implementation',
    '--path', 'impl/fix.md', '--event-id', 'evt-fix', '--resolved-by', 'evt-fail', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--event-id', 'evt-pending', '--outcome', 'pending_approval']);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p2.md',
    '--event-id', 'evt-pass', '--resolved-by', 'evt-pending', '--outcome', 'pass']);
  run(dir, ['progress']);
  let p = progress(dir, id);
  assert.strictEqual(p.failures.length, 0, 'a declared resolution retires the failure');
  assert.strictEqual(p.pendingApprovals.length, 1, 'a generic pass does not resolve approval');

  run(dir, ['append', '--workflow', 'work-item', '--artifact', 'approval', '--path', 'approval/a.md',
    '--event-id', 'evt-approve', '--resolved-by', 'evt-pending', '--outcome', 'pass']);
  run(dir, ['progress']);
  p = progress(dir, id);
  assert.strictEqual(p.pendingApprovals.length, 0, 'an approval artifact resolves the pending state');
}));

test('audit and performance evidence carries revision, scope and freshness', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'security-audit', '--artifact', 'report',
    '--path', 'audit/security.md', '--revision', 'r1', '--scope', 'auth', '--outcome', 'pass']);
  run(dir, ['append', '--workflow', 'performance-audit', '--artifact', 'report',
    '--path', 'audit/perf.md', '--revision', 'r2', '--outcome', 'pass']);
  const summary = JSON.parse(run(dir, ['summary', '--id', id]).out);
  assert.strictEqual(summary.lifecycle.audits.security.state, 'PASSED');
  assert.strictEqual(summary.lifecycle.audits.security.latest.revision, 'r1');
  assert.strictEqual(summary.lifecycle.audits.security.latest.scope, 'auth');
  assert.strictEqual(summary.lifecycle.audits.performance.state, 'PASSED');
  assert.strictEqual(summary.lifecycle.audits.performance.latest.revision, 'r2');
  assert.strictEqual(summary.lifecycle.audits.database.state, 'NOT_RECORDED');
  assert.strictEqual(summary.lifecycle.audits.accessibility.state, 'NOT_RECORDED');
}));

test('workspace summary rejects a symlinked item directory', () => withProject((dir) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-outside-item-'));
  try {
    fs.writeFileSync(path.join(outside, 'manifest.json'), JSON.stringify({
      id: 'WI-20261204-001-link', slug: 'link', status: 'active',
    }));
    fs.mkdirSync(path.join(dir, '.ecc-opl', 'work-items'), { recursive: true });
    fs.symlinkSync(
      outside,
      path.join(dir, '.ecc-opl', 'work-items', 'WI-20261204-001-link'),
      'dir',
    );
    const parsed = JSON.parse(run(dir, ['summary']).out);
    assert.strictEqual(parsed.unknown[0].id, 'WI-20261204-001-link');
    assert.match(parsed.unknown[0].reason, /symlink/);
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
  }
}));

test('a non-pass event cannot resolve a failure through resolved_by', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/f.md',
    '--event-id', 'evt-f', '--outcome', 'fail']);
  const rejected = run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/b.md',
    '--event-id', 'evt-b', '--resolved-by', 'evt-f', '--outcome', 'blocked']);
  assert.strictEqual(rejected.code, 1);
  assert.match(rejected.err, /requires --outcome pass/);
  run(dir, ['progress']);
  assert.strictEqual(progress(dir, id).failures.length, 1);
}));

test('summary and append reject a symlinked item directory', () => withProject((dir) => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-outside-link-'));
  try {
    fs.writeFileSync(path.join(outside, 'manifest.json'), JSON.stringify({
      id: 'WI-20261204-001-link', slug: 'link', status: 'active', workflows: [],
    }));
    fs.mkdirSync(path.join(dir, '.ecc-opl', 'work-items'), { recursive: true });
    fs.symlinkSync(outside, path.join(dir, '.ecc-opl', 'work-items', 'WI-20261204-001-link'), 'dir');
    const summary = run(dir, ['summary', '--id', 'WI-20261204-001-link']);
    assert.notStrictEqual(summary.code, 0);
    assert.match(summary.err, /symlink/i);
    const append = run(dir, ['append', '--id', 'WI-20261204-001-link', '--workflow', 'plan',
      '--artifact', 'plan', '--path', 'p']);
    assert.notStrictEqual(append.code, 0);
    assert.ok(!fs.existsSync(path.join(outside, 'timeline.jsonl')), 'must not write outside');
  } finally {
    fs.rmSync(outside, { recursive: true, force: true });
  }
}));

test('workspace summary isolates null manifests and null timeline lines', () => withProject((dir) => {
  const a = run(dir, ['bind', '--slug', 'a']).out;
  const b = run(dir, ['bind', '--slug', 'b']).out;
  const c = run(dir, ['bind', '--slug', 'c']).out;
  fs.writeFileSync(path.join(dir, '.ecc-opl', 'work-items', a, 'manifest.json'), 'null\n');
  fs.appendFileSync(path.join(dir, '.ecc-opl', 'work-items', b, 'timeline.jsonl'), 'null\n');
  const parsed = JSON.parse(run(dir, ['summary']).out);
  assert.strictEqual(parsed.counts.malformed, 2);
  assert.strictEqual(parsed.unknown.length, 2);
  assert.ok(parsed.items.some((item) => item.id === c), 'healthy item must remain visible');
}));

test('workspace decisions aggregate before the per-item display cap', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'many']).out;
  assert.match(id, /^WI-/);
  for (let i = 0; i < 10; i += 1) {
    run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan',
      '--path', `plan/p${i}.md`, '--outcome', 'pending_approval']);
  }
  const wide = JSON.parse(run(dir, ['summary', '--decision-limit', '20']).out);
  assert.strictEqual(wide.decisions.filter((d) => d.kind === 'pending_approval').length, 10);
  assert.strictEqual(wide.items[0].decisions.length, 5);
  assert.strictEqual(wide.truncated.decisions, false);
  const narrow = JSON.parse(run(dir, ['summary', '--decision-limit', '5']).out);
  assert.strictEqual(narrow.decisions.filter((d) => d.kind === 'pending_approval').length, 5);
  assert.strictEqual(narrow.truncated.decisions, true);
  assert.ok(narrow.truncated.omittedDecisions >= 5);
}));

test('a resolved failure is PASSED in lifecycle, not FAILED', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'test', '--path', 'impl/f.md',
    '--event-id', 'evt-f', '--outcome', 'fail']);
  run(dir, ['append', '--workflow', 'implementation', '--artifact', 'implementation',
    '--path', 'impl/fix.md', '--event-id', 'evt-fix', '--resolved-by', 'evt-f', '--outcome', 'pass']);
  run(dir, ['progress']);
  const p = progress(dir, id);
  assert.strictEqual(p.failures.length, 0);
  assert.strictEqual(p.resolved, 1);
  assert.strictEqual(p.lifecycle.tdd, 'PASSED');
}));

test('empty workspace is NOT_FOUND, not a clean empty project', () => withProject((dir) => {
  const parsed = JSON.parse(run(dir, ['summary']).out);
  assert.strictEqual(parsed.workspace.present, false);
  assert.strictEqual(parsed.workspace.state, 'NOT_FOUND');
  assert.strictEqual(parsed.counts.items, 0);
}));

test('workspace summary reports nonconforming WI directories', () => withProject((dir) => {
  fs.mkdirSync(path.join(dir, '.ecc-opl', 'work-items', 'WI-not-an-id'), { recursive: true });
  const parsed = JSON.parse(run(dir, ['summary']).out);
  assert.strictEqual(parsed.counts.ignored, 1);
  assert.ok(parsed.unknown.some((entry) => entry.id === 'WI-not-an-id'
    && /invalid work item directory/.test(entry.reason)));
}));

test('a digest-bearing pending approval needs a matching approval digest', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const sha = 'f'.repeat(64);
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--event-id', 'evt-pending', '--plan-sha256', sha, '--outcome', 'pending_approval']);
  run(dir, ['append', '--workflow', 'work-item', '--artifact', 'approval', '--path', 'approval/a.md',
    '--event-id', 'evt-approve-a', '--resolved-by', 'evt-pending', '--outcome', 'pass']);
  run(dir, ['progress']);
  assert.strictEqual(progress(dir, id).pendingApprovals.length, 1, 'a digest-less approval cannot clear it');
  run(dir, ['append', '--workflow', 'work-item', '--artifact', 'approval', '--path', 'approval/b.md',
    '--event-id', 'evt-approve-b', '--plan-sha256', sha, '--resolved-by', 'evt-pending', '--outcome', 'pass']);
  run(dir, ['progress']);
  const p = progress(dir, id);
  assert.strictEqual(p.pendingApprovals.length, 0);
  assert.strictEqual(p.lifecycle.plan.state, 'APPROVED');
}));

test('an unrelated workflow cannot supersede a pending approval', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'plan', '--artifact', 'plan', '--path', 'plan/p.md',
    '--event-id', 'evt-pending', '--outcome', 'pending_approval']);
  const rejected = run(dir, ['append', '--workflow', 'verify', '--artifact', 'report',
    '--path', 'verify/r.md', '--supersedes', 'evt-pending', '--outcome', 'pass']);
  assert.strictEqual(rejected.code, 1);
  assert.match(rejected.err, /cannot supersede a pending plan\/plan approval/);
  run(dir, ['progress']);
  assert.strictEqual(progress(dir, id).pendingApprovals.length, 1);
}));

test('a changed requirement digest does not inherit the earlier execution result', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const reqA = 'a'.repeat(64);
  const reqB = 'b'.repeat(64);
  const testSha = 'c'.repeat(64);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'green', '--path', 'tests/t.test.js',
    '--outcome', 'pass', '--requirement-id', 'IS-1', '--requirement-sha256', reqA, '--test-sha256', testSha]);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'green', '--path', 'tests/t.test.js',
    '--outcome', 'fail', '--requirement-id', 'IS-1', '--requirement-sha256', reqB, '--test-sha256', testSha]);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  const states = p.workflows.tdd.states;
  assert.strictEqual(states.length, 2, 'changed requirement content is a new identity');
  const failed = states.find((s) => s.current.outcome === 'fail');
  assert.strictEqual(failed.resolvedAt, null, 'the earlier pass must not resolve the new content');
}));

test('a changed test digest does not inherit the earlier execution result', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const req = 'd'.repeat(64);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'green', '--path', 'tests/t.test.js',
    '--outcome', 'pass', '--requirement-sha256', req, '--test-sha256', '1'.repeat(64)]);
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'green', '--path', 'tests/t.test.js',
    '--outcome', 'fail', '--requirement-sha256', req, '--test-sha256', '2'.repeat(64)]);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const states = progress(dir, id).workflows.tdd.states;
  assert.strictEqual(states.length, 2, 'modified test source is a new identity');
  assert.strictEqual(states.find((s) => s.current.outcome === 'fail').resolvedAt, null);
}));

test('the same requirement and test digests keep one identity across later runs', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  const req = 'e'.repeat(64);
  const testSha = 'f'.repeat(64);
  for (const note of ['first run', 'after an unrelated plan revision']) {
    run(dir, ['append', '--workflow', 'tdd', '--artifact', 'green', '--path', 'tests/t.test.js',
      '--outcome', 'pass', '--requirement-sha256', req, '--test-sha256', testSha, '--note', note]);
  }
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const states = progress(dir, id).workflows.tdd.states;
  assert.strictEqual(states.length, 1, 'unchanged requirement content keeps its identity');
  assert.strictEqual(states[0].history.length, 2);
}));

test('semantic dispositions are recorded and summarized', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['append', '--workflow', 'tdd', '--artifact', 'green', '--path', 'tests/t.test.js',
    '--outcome', 'partial', '--requirement-sha256', 'a'.repeat(64), '--test-sha256', 'b'.repeat(64)]);
  assert.strictEqual(run(dir, ['progress']).code, 0);
  const p = progress(dir, id);
  assert.strictEqual(p.currentOutcomes.partial, 1);
  assert.strictEqual(p.workflows.tdd.states[0].current.outcome, 'partial');
}));

test('an invalid requirement or test digest is rejected', () => withProject((dir) => {
  run(dir, ['bind', '--slug', 'x']);
  for (const flagName of ['requirement-sha256', 'test-sha256', 'implementation-sha256']) {
    const rejected = run(dir, ['append', '--workflow', 'tdd', '--artifact', 'green',
      '--path', 'tests/t.test.js', '--outcome', 'pass', `--${flagName}`, 'not-a-digest']);
    assert.strictEqual(rejected.code, 1, `${flagName} must be validated`);
    assert.match(rejected.err, new RegExp(`--${flagName} must be 64 hex`));
  }
}));

test('a fixture work item declares itself at creation and unmarked items stay real', () => withProject((dir) => {
  const fixtureId = run(dir, ['bind', '--slug', 'fixture-proof', '--fixture']).out;
  const fixtureManifest = JSON.parse(fs.readFileSync(
    path.join(dir, '.ecc-opl', 'work-items', fixtureId, 'manifest.json'), 'utf8'));
  assert.strictEqual(fixtureManifest.fixture, true);

  const realId = run(dir, ['bind', '--slug', 'real-proof']).out;
  const realManifest = JSON.parse(fs.readFileSync(
    path.join(dir, '.ecc-opl', 'work-items', realId, 'manifest.json'), 'utf8'));
  assert.ok(!Object.prototype.hasOwnProperty.call(realManifest, 'fixture'),
    'an unmarked item must not carry a fixture field at all');
}));

let passed = 0;
let failed = 0;
for (const t of tests) {
  try { t.fn(); console.log(`  PASS ${t.name}`); passed += 1; }
  catch (error) { console.log(`  FAIL ${t.name}\n    ${error.message}`); failed += 1; }
}
console.log(`\nResults: Passed: ${passed}, Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
