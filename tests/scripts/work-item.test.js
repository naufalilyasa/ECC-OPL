/**
 * Tests for scripts/lib/work-item/work-item.js — the .ecc-opl/ routing helper.
 * Everything runs from a temp project dir to prove cwd-based resolution.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HELPER = path.join(__dirname, '..', '..', 'scripts', 'lib', 'work-item', 'work-item.js');

function run(cwd, args) {
  const result = spawnSync(process.execPath, [HELPER, ...args], { cwd, encoding: 'utf8' });
  return { code: result.status, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() };
}

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

function withProject(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-work-item-'));
  try { return fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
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
  assert.strictEqual(p.nextActions.length, 1);
  assert.match(p.nextActions[0], /await owner approval for plan/);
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

// Review probe: rebinding a closed item left its manifest closed.
test('binding a closed item reopens it', () => withProject((dir) => {
  const id = run(dir, ['bind', '--slug', 'x']).out;
  run(dir, ['close']);
  assert.strictEqual(run(dir, ['bind', '--id', id]).out, id);
  assert.strictEqual(manifest(dir, id).status, 'active');
  assert.strictEqual(run(dir, ['resolve']).out, id);
  const again = run(dir, ['close']);
  assert.strictEqual(again.code, 0);
  assert.strictEqual(run(dir, ['reopen', '--id', id]).out, id);
  assert.strictEqual(manifest(dir, id).status, 'active');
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
  assert.match(rules, /!reports\/\*\*/);
}));

test('local ignore mode writes prefixed rules to .git/info/exclude only', () => withProject((dir) => {
  fs.mkdirSync(path.join(dir, '.git', 'info'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'app.txt'), 'x');
  assert.strictEqual(run(dir, ['bind', '--slug', 'x', '--ignore-mode', 'local']).code, 0);
  assert.ok(!fs.existsSync(path.join(dir, '.ecc-opl', '.gitignore')));
  const exclude = fs.readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8');
  assert.match(exclude, /^\.ecc-opl\/\*$/m, 'exclude rules must be project-scoped');
  assert.match(exclude, /!\.ecc-opl\/reports\/\*\*/);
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
    ['archive', '../../outside'],
  ]) {
    const result = run(dir, args);
    assert.strictEqual(result.code, 1, args.join(' '));
    assert.match(result.err, /invalid work item id/);
  }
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

let passed = 0;
let failed = 0;
for (const t of tests) {
  try { t.fn(); console.log(`  PASS ${t.name}`); passed += 1; }
  catch (error) { console.log(`  FAIL ${t.name}\n    ${error.message}`); failed += 1; }
}
console.log(`\nResults: Passed: ${passed}, Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
