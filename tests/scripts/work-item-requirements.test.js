'use strict';

// R5.1 requirement generation: individual executable acceptance criteria carry
// a deterministic content identity and a source binding, so TDD and review can
// consume them instead of an optional manual field.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HELPER = path.join(__dirname, '..', '..', 'scripts', 'lib', 'work-item', 'work-item.js');

const PLAN = `# Plan: example

## Affected User and Ideal State

| Row | Statement | Reason |
|---|---|---|
| IS-1 | The owner sees one Canvas per run | fewer tabs |
| GAP-1 | Today the artifact path is the session identity | takeover risk |

## Requirements

### Must have
- The helper resolves on both runtimes.

## Implementation Phases

### Task 1: Bind the session to the run
- **Action**: add run identity to the session.
- **Acceptance**: a second run cannot take over a live Canvas.
- **QA**: happy - two runs stay isolated; failure - the same run resumes.
  Closes: GAP-1

### Task 2: Keep the receipt exact
- **Action**: record only owned values.
- **Acceptance**: an owner-set model is preserved.
  Closes: GAP-1
`;

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function run(cwd, args) {
  const result = spawnSync(process.execPath, [HELPER, ...args], { cwd, encoding: 'utf8' });
  let json = null;
  try { json = JSON.parse(result.stdout); } catch { /* reported by the caller */ }
  return { code: result.status, out: result.stdout, err: result.stderr, json };
}

test('AUD-02 bound writer A remains A when active pointer moves to B', t => {
  const dir = tempDir('audit-bound-writer-');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const a = run(dir, ['bind', '--slug', 'bound-a']).out.trim();
  const plan = path.join(dir, '.ecc-opl', 'work-items', a, 'plan', 'a.plan.md');
  fs.writeFileSync(plan, PLAN);
  const b = run(dir, ['bind', '--slug', 'bound-b']).out.trim();
  const bDir = path.join(dir, '.ecc-opl', 'work-items', b);
  const before = fs.readFileSync(path.join(bDir, 'timeline.jsonl'));
  const unbound = run(dir, ['requirements', '--plan', plan, '--write']);
  assert.notEqual(unbound.code, 0, 'a bound plan must not be written through pointer B');
  const written = run(dir, ['requirements', '--id', a, '--plan', plan, '--write']);
  assert.equal(written.code, 0, written.err);
  assert.equal(written.json.workItem, a);
  assert.equal(fs.existsSync(path.join(bDir, 'plan', 'requirements.json')), false);
  assert.deepEqual(fs.readFileSync(path.join(bDir, 'timeline.jsonl')), before);
});

test('a plan is decomposed into identified executable criteria', () => {
  const dir = tempDir('ecc-req-');
  try {
    const plan = path.join(dir, 'x.plan.md');
    fs.writeFileSync(plan, PLAN);
    const result = run(dir, ['requirements', '--plan', plan, '--json']);
    assert.equal(result.code, 0, result.err);
    assert.equal(result.json.planSha256, require('node:crypto').createHash('sha256').update(fs.readFileSync(plan)).digest('hex'));
    const ids = result.json.requirements.map(r => r.id);
    assert.ok(ids.includes('IS-1'));
    assert.ok(ids.includes('GAP-1'));
    assert.ok(ids.includes('T1-A1'));
    assert.ok(ids.includes('T1-Q1'));
    assert.ok(ids.includes('T2-A1'));
    const acceptance = result.json.requirements.find(r => r.id === 'T1-A1');
    assert.equal(acceptance.kind, 'acceptance');
    assert.equal(acceptance.content, 'a second run cannot take over a live Canvas.');
    assert.match(acceptance.contentSha256, /^[0-9a-f]{64}$/);
    assert.equal(acceptance.source.path, plan);
    assert.equal(acceptance.source.sha256, result.json.planSha256);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('generation is deterministic and id-stable across content changes', () => {
  const dir = tempDir('ecc-req-');
  try {
    const plan = path.join(dir, 'x.plan.md');
    fs.writeFileSync(plan, PLAN);
    const first = run(dir, ['requirements', '--plan', plan, '--json']).json;
    const second = run(dir, ['requirements', '--plan', plan, '--json']).json;
    assert.deepEqual(first, second, 'same bytes, same identity');
    fs.writeFileSync(plan, PLAN.replace('a second run cannot take over a live Canvas.', 'a second run cannot take over a live Canvas or its queue.'));
    const changed = run(dir, ['requirements', '--plan', plan, '--json']).json;
    const oldT1 = first.requirements.find(r => r.id === 'T1-A1');
    const newT1 = changed.requirements.find(r => r.id === 'T1-A1');
    assert.equal(newT1.id, oldT1.id, 'the id is stable');
    assert.notEqual(newT1.contentSha256, oldT1.contentSha256, 'the content digest changes');
    const unrelated = (id) => first.requirements.find(r => r.id === id).contentSha256 === changed.requirements.find(r => r.id === id).contentSha256;
    assert.equal(unrelated('T2-A1'), true, 'unrelated criteria keep their digest');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('an explicit requirement marker wins over the derived id', () => {
  const dir = tempDir('ecc-req-');
  try {
    const plan = path.join(dir, 'x.plan.md');
    fs.writeFileSync(plan, '### Task 1: x\n- **Acceptance**: [REQ:AUTH-7] the stale session is rejected.\n');
    const result = run(dir, ['requirements', '--plan', plan, '--json']);
    const requirement = result.json.requirements.find(r => r.id === 'AUTH-7');
    assert.ok(requirement);
    assert.equal(requirement.content, 'the stale session is rejected.');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('--write persists the identity under the bound work item', () => {
  const dir = tempDir('ecc-req-');
  try {
    const plan = path.join(dir, 'x.plan.md');
    fs.writeFileSync(plan, PLAN);
    const id = run(dir, ['bind', '--slug', 'requirement-identity']).out.trim();
    const result = run(dir, ['requirements', '--id', id, '--plan', plan, '--write', '--json']);
    assert.equal(result.code, 0, result.err);
    const stored = path.join(dir, '.ecc-opl', 'work-items', id, 'plan', 'requirements.json');
    assert.ok(fs.existsSync(stored));
    const parsed = JSON.parse(fs.readFileSync(stored, 'utf8'));
    assert.equal(parsed.requirements.length, result.json.requirements.length);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a missing plan is a usage error', () => {
  const dir = tempDir('ecc-req-');
  try {
    const result = run(dir, ['requirements', '--plan', path.join(dir, 'missing.plan.md'), '--json']);
    assert.equal(result.code, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('recorded evidence is re-validated against current source bytes', () => {
  const dir = tempDir('ecc-req-');
  try {
    const crypto = require('node:crypto');
    const digest = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
    const requirement = path.join(dir, 'criterion.md');
    const testFile = path.join(dir, 'x.test.js');
    const implFile = path.join(dir, 'x.js');
    fs.writeFileSync(requirement, 'the stale session is rejected.\n');
    fs.writeFileSync(testFile, 'test("reject", () => {});\n');
    fs.writeFileSync(implFile, 'module.exports = 1;\n');
    const boundId = run(dir, ['bind', '--slug', 'validate-evidence']).out.trim();
    const append = run(dir, ['append', '--id', boundId, '--workflow', 'tdd', '--artifact', 'green',
      '--path', 'record.md', '--outcome', 'pass', '--event-id', 'ev-1',
      '--requirement-id', 'AUTH-7', '--requirement-sha256', digest(requirement),
      '--test-sha256', digest(testFile), '--implementation-sha256', digest(implFile)]);
    assert.equal(append.code, 0, append.err);

    const pass = run(dir, ['validate', '--event-id', 'ev-1', '--requirement', requirement,
      '--test', testFile, '--implementation', implFile, '--root', dir]);
    assert.equal(pass.code, 0, pass.err);
    assert.equal(pass.json.execution, 'pass');
    assert.equal(pass.json.acceptance, 'PASS');
    assert.deepEqual(pass.json.checked.map(c => c.kind).sort(), ['implementation', 'requirement', 'test']);

    fs.writeFileSync(requirement, 'the stale session is rejected with 419.\n');
    const stale = run(dir, ['validate', '--event-id', 'ev-1', '--requirement', requirement,
      '--test', testFile, '--implementation', implFile, '--root', dir]).json;
    assert.equal(stale.execution, 'pass', 'execution result is preserved');
    assert.equal(stale.acceptance, 'STALE', 'acceptance is not inherited');
    assert.deepEqual(stale.stale.map(s => s.kind), ['requirement'], 'only the changed source is reassessed');

    const outside = run(dir, ['validate', '--event-id', 'ev-1', '--requirement', path.join(os.tmpdir(), 'elsewhere.md'), '--root', dir]).json;
    assert.equal(outside.acceptance, 'UNVERIFIABLE');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the CLI can validate against a stored identity without a module cycle', () => {
  const dir = tempDir('ecc-req-');
  try {
    const plan = path.join(dir, 'x.plan.md');
    fs.writeFileSync(plan, PLAN);
    const id = run(dir, ['bind', '--slug', 'requirement-identity']).out.trim();
    run(dir, ['requirements', '--id', id, '--plan', plan, '--write', '--json']);
    const stored = path.join(dir, '.ecc-opl', 'work-items', id, 'plan', 'requirements.json');
    const identity = JSON.parse(fs.readFileSync(stored, 'utf8'));
    const entry = identity.requirements.find(r => r.id === 'T1-A1');
    const append = run(dir, ['append', '--id', id, '--workflow', 'tdd', '--artifact', 'green', '--path', 'x.tdd.md',
      '--outcome', 'pass', '--event-id', 'green-T1', '--requirement-id', entry.id, '--requirement-sha256', entry.contentSha256]);
    assert.equal(append.code, 0, append.err);
    const validated = run(dir, ['validate', '--event-id', 'green-T1', '--requirement', stored]);
    assert.equal(validated.code, 0, validated.err);
    assert.equal(validated.json.acceptance, 'PASS');
    assert.doesNotMatch(validated.err, /circular dependency/, 'the shared identity module never cycles through the CLI entry');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
