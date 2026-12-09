'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { analyzeAmendmentImpact, CLASSIFICATION } = require('../../scripts/lib/amendment-impact');
const { requirementDigest } = require('../../scripts/lib/work-item/work-item');

const cli = path.resolve(__dirname, '../../scripts/incremental-verification.js');
const itemId = 'WI-20261210-901-incremental-fixture';
const requirementId = 'REQ-1';
const sha = input => createHash('sha256').update(input).digest('hex');

function fixture(t, { amended = 'Expected value.', script = 'console.log("recorded test ran");', recorded = script,
  implementation = 'module.exports = 42;', timeline = true } = {}) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'incremental-verification-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const itemDir = path.join(root, '.ecc-opl/work-items', itemId);
  fs.mkdirSync(itemDir, { recursive: true });
  const put = (relative, content) => {
    const file = path.join(root, relative);
    fs.writeFileSync(file, content);
    return file;
  };
  const manifestPath = path.join(itemDir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({ id: itemId, status: 'active' }));
  const event = { artifact: 'acceptance', event_id: 'recorded-pass', outcome: 'pass',
    requirement_id: requirementId, requirement_sha256: requirementDigest('Expected value.'),
    test_sha256: sha(recorded), implementation_sha256: sha('module.exports = 42;') };
  const timelinePath = path.join(itemDir, 'timeline.jsonl');
  fs.writeFileSync(timelinePath, timeline ? `${JSON.stringify(event)}\n` : '');
  const plan = content => `| IS-1 | ${content} [REQ:${requirementId}] |\n`;
  const options = { root, itemId, basePath: put('base.md', plan('Expected value.')),
    amendedPath: put('amended.md', plan(amended)), testPath: put('recorded.cjs', script),
    implementationPath: put('impl.cjs', implementation) };
  return { ...options, options, manifestPath, timelinePath, itemDir, event,
    run: (flags = ['--run-test']) => spawnSync(process.execPath, [cli, '--item', itemId,
      '--base', options.basePath, '--amended', options.amendedPath, '--test', options.testPath,
      '--implementation', options.implementationPath, ...flags], { cwd: root, encoding: 'utf8' }) };
}

function report(result, exit) {
  assert.equal(result.status, exit, result.stderr || result.stdout);
  return JSON.parse(result.stdout);
}

test('uses the A-10 classification unchanged and re-hashes a REUSE binding without running a test', t => {
  const f = fixture(t, { script: 'throw Error("must not run");' });
  const result = report(f.run(), 0);
  const [row] = result.requirements;
  assert.deepEqual(result.analysis, analyzeAmendmentImpact(f.options));
  assert.equal(row.initialClassification, CLASSIFICATION.REUSE);
  assert.equal(row.action, 'check-binding');
  assert.equal(row.result, 'binding-intact');
  assert.equal(row.execution, null);
  assert.deepEqual(row.digests.test, { recorded: f.event.test_sha256,
    before: f.event.test_sha256, after: f.event.test_sha256 });
  assert.deepEqual(row.digests.implementation, { recorded: f.event.implementation_sha256,
    before: f.event.implementation_sha256, after: f.event.implementation_sha256 });
  assert.equal(result.targetSnapshot.before, result.targetSnapshot.after);
});

test('executes a recorded Node test for REVALIDATE, labels fixture and leaves target bytes unchanged', t => {
  const f = fixture(t, { amended: 'Updated requirement.' });
  const before = [f.manifestPath, f.timelinePath].map(file => fs.readFileSync(file));
  const result = report(f.run(['--run-test', '--fixture', '--item-dir', f.itemDir]), 0);
  const [row] = result.requirements;
  assert.equal(result.syntheticFixture, true);
  assert.equal(row.initialClassification, CLASSIFICATION.REVALIDATE);
  assert.equal(row.action, 'run-test');
  assert.equal(row.result, 'test-passed');
  assert.equal(row.execution.exitCode, 0);
  assert.equal(row.execution.stdout, 'recorded test ran\n');
  assert.equal(row.execution.executable, process.execPath);
  assert.deepEqual(row.execution.args, ['--input-type=commonjs', '-']);
  assert.equal(row.execution.testPath, f.testPath);
  assert.equal(row.execution.testSha256, f.event.test_sha256);
  assert.equal(result.targetSnapshot.before, result.targetSnapshot.after);
  assert.deepEqual(result.targetSnapshot.changes, []);
  assert.deepEqual([f.manifestPath, f.timelinePath].map(file => fs.readFileSync(file)), before);
  assert.doesNotMatch(JSON.stringify(result), /verificationStatus|PASS_VERIFIED/);
});

test('runs hashed CommonJS bytes with sibling module resolution and a scrubbed environment', t => {
  const f = fixture(t, { amended: 'Updated requirement.', script: `
    const assert = require('node:assert/strict');
    assert.equal(require('./impl.cjs'), 42);
    assert.equal(process.env.INCREMENTAL_TEST_SENTINEL, undefined);
    console.log('sibling assertion passed');
  ` });
  const result = spawnSync(process.execPath, [cli, '--item', itemId, '--base', f.basePath,
    '--amended', f.amendedPath, '--test', f.testPath, '--implementation', f.implementationPath, '--run-test'],
  { cwd: f.root, encoding: 'utf8', env: { ...process.env, INCREMENTAL_TEST_SENTINEL: 'not inherited' } });
  assert.equal(report(result, 0).requirements[0].execution.stdout, 'sibling assertion passed\n');
});

test('downgrades an A-10 reuse candidate when the preceding test run changes its implementation binding', t => {
  const f = fixture(t, { amended: 'Updated requirement.', script:
    `require('node:fs').writeFileSync('impl.cjs', 'module.exports = 0;');` });
  for (const file of [f.basePath, f.amendedPath]) {
    fs.appendFileSync(file, '| IS-2 | Another requirement. [REQ:REQ-2] |\n');
  }
  fs.appendFileSync(f.timelinePath, `${JSON.stringify({ ...f.event, event_id: 'recorded-2',
    requirement_id: 'REQ-2', requirement_sha256: requirementDigest('Another requirement.') })}\n`);
  const [first, second] = report(f.run(), 2).requirements;
  assert.equal(first.result, 'sources-changed-during-run');
  assert.equal(first.digests.implementation.after, sha('module.exports = 0;'));
  assert.equal(second.initialClassification, CLASSIFICATION.REUSE);
  assert.equal(second.effectiveClassification, CLASSIFICATION.REVALIDATE);
  assert.match(second.downgradeReason, /implementation/);
  assert.equal(second.execution.exitCode, 0);
  assert.equal(second.digests.implementation.before, first.digests.implementation.after);
});

test('does not execute a missing binding, a different test digest, or without explicit opt-in', t => {
  for (const [settings, flags, expected] of [
    [{ timeline: false }, undefined, /recorded test digest/],
    [{ recorded: 'original test' }, undefined, /does not match/],
    [{ amended: 'Updated requirement.' }, [], /--run-test/],
  ]) {
    const f = fixture(t, settings);
    const [row] = report(f.run(flags), 2).requirements;
    assert.equal(row.action, 'none');
    assert.equal(row.result, 'test-not-run');
    assert.equal(row.execution, null);
    assert.match(row.reason, expected);
  }
});

test('reports a missing recorded test file instead of executing a replacement', t => {
  const f = fixture(t, { amended: 'Updated requirement.' });
  fs.unlinkSync(f.testPath);
  const [row] = report(f.run(), 2).requirements;
  assert.equal(row.result, 'test-not-run');
  assert.match(row.reason, /No readable current test file/);
  assert.equal(row.digests.test.before, null);
  assert.equal(row.execution, null);
});

test('does not silently select another runner for an unsupported recorded test file', t => {
  const f = fixture(t, { amended: 'Updated requirement.' });
  const unsupported = path.join(f.root, 'recorded.txt');
  fs.renameSync(f.testPath, unsupported);
  const [row] = report(f.run(['--test', unsupported, '--run-test']), 2).requirements;
  assert.equal(row.digests.test.before, f.event.test_sha256);
  assert.equal(row.execution, null);
  assert.match(row.reason, /standalone \.cjs/);
});

test('empty plans produce incomplete evidence, not a clean verification', t => {
  const f = fixture(t);
  fs.writeFileSync(f.amendedPath, '{"requirements": []}');
  const result = report(f.run(), 2);
  assert.deepEqual(result.requirements, []);
  assert.equal(result.targetSnapshot.before, result.targetSnapshot.after);
});

test('CLI help is read-only and missing required options are rejected', t => {
  const f = fixture(t);
  const invoke = args => spawnSync(process.execPath, [cli, ...args], { cwd: f.root, encoding: 'utf8' });
  const help = invoke(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--run-test/);
  const missing = invoke(['--item', itemId]);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /--item, --base and --amended are required/);
});

test('records a failing run against a changed implementation without upgrading status', t => {
  const f = fixture(t, { script: 'console.error("failed check"); process.exitCode = 7;',
    implementation: 'module.exports = 0;' });
  const [row] = report(f.run(), 2).requirements;
  assert.equal(row.initialClassification, CLASSIFICATION.REVALIDATE);
  assert.equal(row.result, 'test-failed');
  assert.equal(row.execution.exitCode, 7);
  assert.equal(row.execution.stderr, 'failed check\n');
  assert.notEqual(row.digests.implementation.recorded, row.digests.implementation.before);
  assert.equal(row.digests.implementation.before, row.digests.implementation.after);
});

test('captures an output-limit error instead of recording a test pass', t => {
  const f = fixture(t, { amended: 'Updated requirement.', script: `process.stdout.write('x'.repeat(2 ** 21));` });
  // The parent CLI emits the captured output as JSON; give the outer test runner more room.
  const result = spawnSync(process.execPath, [cli, '--item', itemId, '--base', f.basePath,
    '--amended', f.amendedPath, '--test', f.testPath, '--run-test'], {
    cwd: f.root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
  });
  const [row] = report(result, 2).requirements;
  assert.equal(row.result, 'test-error');
  assert.equal(row.execution.error, 'ENOBUFS');
});

test('reports writes by the test without hiding, deleting, or treating them as clean execution', t => {
  const artifact = `.ecc-opl/work-items/${itemId}/test-output.txt`;
  const f = fixture(t, { amended: 'Updated requirement.',
    script: `require('node:fs').writeFileSync(${JSON.stringify(artifact)}, 'test output');` });
  const result = report(f.run(), 2);
  assert.equal(result.requirements[0].execution.exitCode, 0);
  assert.match(result.requirements[0].targetFinding, /Target tree changed/);
  assert.notEqual(result.targetSnapshot.before, result.targetSnapshot.after);
  assert.deepEqual(result.targetSnapshot.changes, [{ path: 'test-output.txt', change: 'added' }]);
  assert.equal(fs.readFileSync(path.join(f.root, artifact), 'utf8'), 'test output');
});

test('retains execution evidence if a bound source becomes unreadable as a file', t => {
  const f = fixture(t, { amended: 'Updated requirement.', script: `
    const fs = require('node:fs');
    fs.unlinkSync('impl.cjs');
    fs.mkdirSync('impl.cjs');
  ` });
  const [row] = report(f.run(), 2).requirements;
  assert.equal(row.execution.exitCode, 0);
  assert.equal(row.result, 'sources-changed-during-run');
  assert.equal(row.digests.implementation.after, null);
  assert.match(row.digests.implementation.readError, /Expected a regular file/);
});

test('records plan drift after a run and does not execute subsequent rows against stale plans', t => {
  const f = fixture(t, { amended: 'Updated requirement.', script:
    `require('node:fs').appendFileSync('amended.md', '\\nDrifted plan\\n');` });
  fs.appendFileSync(f.amendedPath, '| IS-2 | Another requirement. [REQ:REQ-2] |\n');
  const [first, second] = report(f.run(), 2).requirements;
  assert.equal(first.execution.exitCode, 0);
  assert.match(first.planFinding, /Plan inputs changed/);
  assert.equal(second.result, 'action-not-run');
  assert.match(second.reason, /Plan inputs changed/);
});

test('rejects symlink escapes from the workspace and unlabelled item overrides', t => {
  const f = fixture(t, { amended: 'Updated requirement.' });
  assert.match(f.run(['--run-test', '--item-dir', f.itemDir]).stderr, /--fixture/);
  assert.match(f.run(['--fixture']).stderr, /--item-dir/);
  const directory = f.run(['--test', f.root, '--run-test']);
  assert.equal(directory.status, 1);
  assert.match(directory.stderr, /Expected a regular file/);
  fs.unlinkSync(f.testPath);
  fs.symlinkSync(__filename, f.testPath);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /outside the workspace/);
  assert.equal(result.stdout, '');
});
