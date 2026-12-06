'use strict';

// R5.3 semantic acceptance: verify that recorded evidence still names the
// requirement content, the test source and the implementation it was produced
// against. Execution PASS stays distinct from acceptance PASS. No new gate: the
// validator only reports stale or misleading evidence.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { validateAcceptance } = require('../../scripts/lib/work-item/acceptance');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-acceptance-'));
}

function sha(value) {
  return require('node:crypto').createHash('sha256').update(value).digest('hex');
}

function fixture({ requirement, testSource, implementation }) {
  const dir = tempDir();
  const files = {
    requirement: path.join(dir, 'requirement.md'),
    test: path.join(dir, 'case.test.js'),
    implementation: path.join(dir, 'impl.js'),
  };
  fs.writeFileSync(files.requirement, requirement);
  fs.writeFileSync(files.test, testSource);
  fs.writeFileSync(files.implementation, implementation);
  return {
    dir,
    files,
    event: {
      workflow: 'tdd',
      artifact: 'green',
      outcome: 'pass',
      requirement_id: 'IS-1',
      requirement_sha256: sha(requirement),
      test_sha256: sha(testSource),
      implementation_sha256: sha(implementation),
      path: path.relative(dir, files.test),
    },
    sources: {
      requirement: files.requirement,
      test: files.test,
      implementation: files.implementation,
    },
  };
}

test('unchanged requirement, test and implementation accept the evidence', () => {
  const f = fixture({ requirement: 'The owner sees one canvas.\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  const result = validateAcceptance({ event: f.event, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'PASS');
  assert.equal(result.execution, 'pass');
  assert.equal(result.stale.length, 0);
});

test('same requirement id with changed content invalidates inherited acceptance', () => {
  const f = fixture({ requirement: 'The owner sees one canvas.\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  fs.writeFileSync(f.sources.requirement, 'The owner sees one canvas per section.\n');
  const result = validateAcceptance({ event: f.event, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'STALE');
  assert.equal(result.execution, 'pass', 'execution result is unchanged; only acceptance is stale');
  assert.deepEqual(result.stale.map(s => s.kind), ['requirement']);
});

test('a modified test source cannot inherit prior execution evidence', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  fs.writeFileSync(f.sources.test, 'assert(false)\n');
  const result = validateAcceptance({ event: f.event, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'STALE');
  assert.deepEqual(result.stale.map(s => s.kind), ['test']);
  assert.match(result.stale[0].reason, /test content changed/);
});

test('a changed implementation is reported separately from a test change', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  fs.writeFileSync(f.sources.implementation, 'export const x = 1;\n');
  const result = validateAcceptance({ event: f.event, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'STALE');
  assert.deepEqual(result.stale.map(s => s.kind), ['implementation']);
});

test('a failed execution is never reported as accepted', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  const result = validateAcceptance({ event: { ...f.event, outcome: 'fail' }, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'NOT_ACCEPTED');
  assert.equal(result.execution, 'fail');
});

test('a partial semantic disposition is preserved, not upgraded', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  const result = validateAcceptance({ event: { ...f.event, outcome: 'partial' }, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'PARTIAL');
  assert.equal(result.execution, 'partial');
});

test('a source that no longer exists is reported as unverifiable', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  fs.rmSync(f.sources.test);
  const result = validateAcceptance({ event: f.event, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'UNVERIFIABLE');
  assert.deepEqual(result.stale.map(s => s.kind), ['test']);
});

test('a path outside the root is refused', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  const outside = path.join(tempDir(), 'not-in-root.txt');
  fs.writeFileSync(outside, 'x');
  const result = validateAcceptance({ event: f.event, sources: { ...f.sources, test: outside }, root: f.dir });
  assert.equal(result.acceptance, 'UNVERIFIABLE');
  assert.match(result.stale.find(s => s.kind === 'test').reason, /outside/);
});

test('an event without digests cannot claim acceptance', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  const result = validateAcceptance({ event: { ...f.event, test_sha256: undefined }, sources: f.sources, root: f.dir });
  assert.equal(result.acceptance, 'UNVERIFIABLE');
  assert.match(result.stale.find(s => s.kind === 'test').reason, /no test digest/);
});

test('a requirements identity file is resolved by id and its source artifact is checked', () => {
  const dir = tempDir();
  const plan = path.join(dir, 'x.plan.md');
  // The identity is generated from a plan, so the source plan must actually
  // carry the requirement it names: a synthetic entry over an empty plan is not
  // a valid legacy identity.
  fs.writeFileSync(plan, '| Row | Statement | Reason |\n|---|---|---|\n| IS-1 | [REQ:AUTH-7] the stale session is rejected. | safety |\n');
  const identityFile = path.join(dir, 'requirements.json');
  const content = 'the stale session is rejected.';
  const planSha = sha(fs.readFileSync(plan));
  const identity = {
    version: 1,
    planSha256: planSha,
    source: { path: plan, sha256: planSha },
    requirements: [{
      id: 'AUTH-7',
      kind: 'acceptance',
      content,
      contentSha256: sha(content),
      source: { path: plan, sha256: planSha },
    }],
  };
  fs.writeFileSync(identityFile, JSON.stringify(identity));
  const event = { workflow: 'tdd', artifact: 'green', outcome: 'pass', requirement_id: 'AUTH-7', requirement_sha256: sha(content) };

  const ok = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.equal(ok.acceptance, 'PASS', JSON.stringify(ok.stale));

  fs.writeFileSync(plan, '# plan changed\n');
  const staleSource = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.equal(staleSource.acceptance, 'STALE');
  assert.match(staleSource.stale[0].reason, /source artifact changed/);

  fs.writeFileSync(identityFile, JSON.stringify({
    ...identity,
    requirements: [{ ...identity.requirements[0], content: 'changed', contentSha256: sha('changed') }],
  }));
  const staleContent = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.equal(staleContent.acceptance, 'STALE');
  assert.match(staleContent.stale[0].reason, /under the same id/);

  const unknownId = validateAcceptance({ event: { ...event, requirement_id: 'NOPE' }, sources: { requirement: identityFile }, root: dir });
  assert.equal(unknownId.acceptance, 'UNVERIFIABLE');
});

// RI-01: recorded digests without their sources are incomplete evidence, never
// an acceptance PASS. A legacy event that records no digests keeps its
// execution-only disposition.
test('RI-01: an event with recorded digests but no sources is not accepted', () => {
  const f = fixture({ requirement: 'r\n', testSource: 'assert(true)\n', implementation: 'export {}\n' });
  const result = validateAcceptance({ event: f.event, root: f.dir });
  assert.equal(result.execution, 'pass');
  assert.notEqual(result.acceptance, 'PASS');
  assert.equal(result.acceptance, 'UNVERIFIABLE');
  assert.deepEqual(result.checked, []);
  assert.deepEqual(result.stale.map(entry => entry.kind).sort(), ['implementation', 'requirement', 'test']);
});

test('RI-01: a legacy event without digests keeps the execution-only disposition', () => {
  const result = validateAcceptance({ event: { workflow: 'tdd', artifact: 'green', outcome: 'pass' } });
  assert.equal(result.execution, 'pass');
  assert.equal(result.acceptance, 'PASS');
});

// RI-02: the declared identity digest is not trusted. The entry content is
// re-hashed, the source requirement is regenerated from the source plan, and
// the entry must match both.
test('RI-02: an identity entry whose content changed under a retained digest is not accepted', () => {
  const dir = tempDir();
  const plan = path.join(dir, 'x.plan.md');
  fs.writeFileSync(plan, '| Row | Statement | Reason |\n|---|---|---|\n| IS-1 | new criterion | x |\n');
  const planSha = sha(fs.readFileSync(plan));
  const identityFile = path.join(dir, 'requirements.json');
  const oldDigest = sha('old criterion');
  fs.writeFileSync(identityFile, JSON.stringify({
    version: 1,
    planSha256: planSha,
    source: { path: plan, sha256: planSha },
    requirements: [{ id: 'IS-1', kind: 'ideal-state', content: 'new criterion', contentSha256: oldDigest, source: { path: plan, sha256: planSha } }],
  }));
  const event = { workflow: 'tdd', artifact: 'green', outcome: 'pass', requirement_id: 'IS-1', requirement_sha256: oldDigest };
  const result = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.notEqual(result.acceptance, 'PASS');
  assert.equal(result.acceptance, 'STALE');
  assert.match(result.stale[0].reason, /declared digest/);
});

test('RI-02: an identity entry that no longer represents the source requirement is not accepted', () => {
  const dir = tempDir();
  const plan = path.join(dir, 'x.plan.md');
  fs.writeFileSync(plan, '| Row | Statement | Reason |\n|---|---|---|\n| IS-1 | old criterion | x |\n');
  const oldPlanSha = sha(fs.readFileSync(plan));
  const oldContent = 'old criterion';
  fs.writeFileSync(plan, '| Row | Statement | Reason |\n|---|---|---|\n| IS-1 | new criterion | x |\n');
  const newPlanSha = sha(fs.readFileSync(plan));
  const identityFile = path.join(dir, 'requirements.json');
  fs.writeFileSync(identityFile, JSON.stringify({
    version: 1,
    planSha256: newPlanSha,
    source: { path: plan, sha256: newPlanSha },
    requirements: [{ id: 'IS-1', kind: 'ideal-state', content: oldContent, contentSha256: sha(oldContent), source: { path: plan, sha256: newPlanSha } }],
  }));
  const event = { workflow: 'tdd', artifact: 'green', outcome: 'pass', requirement_id: 'IS-1', requirement_sha256: sha(oldContent) };
  const result = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.equal(result.acceptance, 'STALE');
  assert.match(result.stale[0].reason, /source requirement/);
  assert.ok(oldPlanSha !== newPlanSha);
});

test('RI-02: a missing source path or digest is unverifiable, not accepted', () => {
  const dir = tempDir();
  const plan = path.join(dir, 'x.plan.md');
  fs.writeFileSync(plan, '| Row | Statement | Reason |\n|---|---|---|\n| IS-1 | criterion | x |\n');
  const content = 'criterion';
  const identityFile = path.join(dir, 'requirements.json');
  fs.writeFileSync(identityFile, JSON.stringify({
    version: 1,
    requirements: [{ id: 'IS-1', kind: 'ideal-state', content, contentSha256: sha(content) }],
  }));
  const event = { workflow: 'tdd', artifact: 'green', outcome: 'pass', requirement_id: 'IS-1', requirement_sha256: sha(content) };
  const result = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.equal(result.acceptance, 'UNVERIFIABLE');
  assert.match(result.stale[0].reason, /source path or digest/);
});

test('RI-02: an ambiguous requirement id is unverifiable', () => {
  const dir = tempDir();
  const plan = path.join(dir, 'x.plan.md');
  fs.writeFileSync(plan, '| Row | Statement | Reason |\n|---|---|---|\n| IS-1 | criterion | x |\n');
  const planSha = sha(fs.readFileSync(plan));
  const content = 'criterion';
  const entry = { id: 'IS-1', kind: 'ideal-state', content, contentSha256: sha(content), source: { path: plan, sha256: planSha } };
  const identityFile = path.join(dir, 'requirements.json');
  fs.writeFileSync(identityFile, JSON.stringify({ version: 1, planSha256: planSha, source: { path: plan, sha256: planSha }, requirements: [entry, { ...entry }] }));
  const event = { workflow: 'tdd', artifact: 'green', outcome: 'pass', requirement_id: 'IS-1', requirement_sha256: sha(content) };
  const result = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.equal(result.acceptance, 'UNVERIFIABLE');
  assert.match(result.stale[0].reason, /ambiguous/);
});

test('RI-02: an unrelated plan change does not invalidate an unchanged requirement once the identity is regenerated', () => {
  const dir = tempDir();
  const plan = path.join(dir, 'x.plan.md');
  const writePlan = (second) => fs.writeFileSync(plan, `| Row | Statement | Reason |\n|---|---|---|\n| IS-1 | stable criterion | x |\n| IS-2 | ${second} | y |\n`);
  writePlan('untouched');
  const firstSha = sha(fs.readFileSync(plan));
  const content = 'stable criterion';
  const identityFile = path.join(dir, 'requirements.json');
  writePlan('edited elsewhere');
  const secondSha = sha(fs.readFileSync(plan));
  fs.writeFileSync(identityFile, JSON.stringify({
    version: 1,
    planSha256: secondSha,
    source: { path: plan, sha256: secondSha },
    requirements: [{ id: 'IS-1', kind: 'ideal-state', content, contentSha256: sha(content), source: { path: plan, sha256: secondSha } }],
  }));
  const event = { workflow: 'tdd', artifact: 'green', outcome: 'pass', requirement_id: 'IS-1', requirement_sha256: sha(content) };
  const result = validateAcceptance({ event, sources: { requirement: identityFile }, root: dir });
  assert.equal(result.acceptance, 'PASS', JSON.stringify(result.stale));
  assert.ok(firstSha !== secondSha);
});
