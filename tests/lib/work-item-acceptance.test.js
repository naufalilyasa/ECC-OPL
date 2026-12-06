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
