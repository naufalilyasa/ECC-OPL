#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { analyzeAmendmentImpact, resolveItemDir, CLASSIFICATION } = require('./lib/amendment-impact');
const { isWithinRoot, realpathNearestExisting } = require('./lib/path-safety');

const USAGE = `Usage: node scripts/incremental-verification.js --item <id> --base <plan-v1> --amended <plan-v2>
       [--test <standalone.cjs>] [--implementation <file>] [--run-test] [--fixture [--item-dir <dir>]]

Consumes A-10 and emits execution evidence as JSON on stdout. Save it outside the target
item (e.g. redirect to the current round's evidence directory). Does not run P2 or update status.
--run-test authorizes a trusted standalone CommonJS test and its dependencies. The matching
bytes run via stdin from the test's directory, with a scrubbed environment and a 30s timeout.
This is not a sandbox. Use a stable workspace.
Exit 0: all actions completed cleanly; 1: invalid inputs/tool error; 2: incomplete/failed or drift.`;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function workspacePath(root, file, type) {
  const resolved = realpathNearestExisting(path.resolve(root, file));
  if (!isWithinRoot(resolved, root)) throw new Error(`Path outside the workspace: ${file}`);
  const entry = fs.statSync(resolved, { throwIfNoEntry: false });
  if (entry && !(type === 'file' ? entry.isFile() : entry.isDirectory())) {
    throw new Error(`Expected a regular ${type}: ${file}`);
  }
  return resolved;
}

function readFile(root, file) {
  if (!file) return null;
  try {
    return fs.readFileSync(workspacePath(root, file, 'file'));
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null;
    throw error;
  }
}

function digestFile(root, file) {
  const bytes = readFile(root, file);
  return bytes ? sha256(bytes) : null;
}

function snapshot(dir) {
  const entries = new Map();
  function visit(relative) {
    const file = path.join(dir, relative);
    const entry = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!entry) return;
    if (entry.isSymbolicLink()) entries.set(relative, ['link', fs.readlinkSync(file)]);
    else if (entry.isDirectory()) {
      entries.set(relative, ['directory', entry.mode]);
      for (const name of fs.readdirSync(file).sort()) visit(path.join(relative, name));
    } else if (entry.isFile()) entries.set(relative, ['file', entry.mode, sha256(fs.readFileSync(file))]);
    else entries.set(relative, ['special', entry.mode]);
  }
  visit('');
  return entries;
}

function snapshotDiff(before, after) {
  return {
    before: sha256(JSON.stringify([...before])),
    after: sha256(JSON.stringify([...after])),
    changes: [...new Set([...before.keys(), ...after.keys()])].flatMap(file => {
      if (JSON.stringify(before.get(file)) === JSON.stringify(after.get(file))) return [];
      return [{ path: file || '.', change: !before.has(file) ? 'added' : !after.has(file) ? 'removed' : 'modified' }];
    }),
  };
}

function inputChanged(check) {
  try {
    return !check();
  } catch {
    // A replaced, unreadable, or out-of-scope input cannot prove stability.
    return true;
  }
}

function runRecordedTest(testPath, input, testSha256) {
  const executable = process.execPath;
  const args = ['--input-type=commonjs', '-'];
  const cwd = path.dirname(testPath);
  const start = Date.now();
  const child = spawnSync(executable, args, {
    // Execute the bytes we hashed, without reopening the original path.
    cwd, input, encoding: 'utf8', shell: false,
    timeout: 30_000, killSignal: 'SIGKILL', maxBuffer: 1024 * 1024,
    // Do not inherit preload flags, credentials or package-manager configuration.
    env: process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {},
  });
  return { executable, args, cwd, testPath, testSha256, durationMs: Date.now() - start,
    exitCode: child.status, signal: child.signal,
    stdout: child.stdout ?? '', stderr: child.stderr ?? '', error: child.error?.code ?? null };
}

function performAction(root, analysis, inputs, runTest, blocked) {
  const row = { requirementId: analysis.requirementId, initialClassification: analysis.classification,
    effectiveClassification: analysis.classification, action: 'none', execution: null };
  if (blocked) return { ...row, result: 'action-not-run', reason: blocked };

  const testBytes = readFile(root, inputs.testPath);
  const before = { test: testBytes ? sha256(testBytes) : null,
    implementation: digestFile(root, inputs.implementationPath) };
  const digests = Object.fromEntries(Object.keys(before).map(kind => [kind, {
    recorded: analysis.axes[kind].evidence.recordedDigest, before: before[kind], after: before[kind],
  }]));
  row.digests = digests;
  if (row.initialClassification === CLASSIFICATION.REUSE) {
    const drift = Object.keys(digests).filter(kind => !before[kind] || before[kind] !== digests[kind].recorded);
    if (!drift.length) return { ...row, action: 'check-binding', result: 'binding-intact' };
    row.effectiveClassification = CLASSIFICATION.REVALIDATE;
    row.downgradeReason = `Binding could not be confirmed at execution time: ${drift.join(', ')}`;
  }

  let reason;
  if (!digests.test.recorded) reason = 'No recorded test digest for this requirement';
  else if (!before.test) reason = 'No readable current test file was supplied';
  else if (before.test !== digests.test.recorded) reason = 'Current test does not match the recorded test digest';
  else if (!runTest) reason = 'Execution requires explicit --run-test authorization';
  else if (!/\.cjs$/i.test(inputs.testPath)) reason = 'Only standalone .cjs tests are supported';
  if (reason) return { ...row, result: 'test-not-run', reason };

  const execution = runRecordedTest(inputs.testPath, testBytes, before.test);
  for (const kind of Object.keys(digests)) {
    try {
      digests[kind].after = digestFile(root, inputs[`${kind}Path`]);
    } catch (error) {
      digests[kind].after = null;
      digests[kind].readError = error.message;
    }
  }
  const drift = Object.values(digests).some(digest => digest.before !== digest.after || digest.readError);
  const result = execution.error || execution.signal ? 'test-error' : execution.exitCode !== 0 ? 'test-failed'
    : drift ? 'sources-changed-during-run' : 'test-passed';
  return { ...row, action: 'run-test', result, execution };
}

function verify(values, root) {
  const itemId = values.item;
  const itemDir = workspacePath(root, values['item-dir'] || resolveItemDir(root, itemId), 'directory');
  const itemStore = ['work-items', 'archive'].some(dir => {
    const base = path.join(root, '.ecc-opl', dir);
    return itemDir.startsWith(`${base}${path.sep}`);
  });
  if (!itemStore) throw new Error('Target must be under this workspace’s .ecc-opl/work-items or archive');
  const timeline = path.join(itemDir, 'timeline.jsonl');
  if (workspacePath(root, timeline, 'file') !== timeline) throw new Error('Target timeline must not be a symlink');
  const inputs = { testPath: values.test && workspacePath(root, values.test, 'file'),
    implementationPath: values.implementation && workspacePath(root, values.implementation, 'file') };
  const basePath = workspacePath(root, values.base, 'file');
  const amendedPath = workspacePath(root, values.amended, 'file');
  const before = snapshot(itemDir);
  const analysis = analyzeAmendmentImpact({ root, itemId, itemDir, basePath, amendedPath, ...inputs });
  const plansChanged = () => inputChanged(() => [analysis.baseVersion, analysis.amendedVersion]
    .every(version => digestFile(root, version.path) === version.wholeFileSha256));
  const timelineChanged = () => inputChanged(() => workspacePath(root, timeline, 'file') === timeline
    && digestFile(root, timeline) === before.get('timeline.jsonl')?.[2]);
  let blocked;
  const requirements = analysis.requirements.map(row => {
    if (!blocked && timelineChanged()) blocked = 'Target timeline changed after the initial snapshot; analyze again';
    if (!blocked && plansChanged()) blocked = 'Plan inputs changed after A-10 classification; analyze again';
    const result = performAction(root, row, inputs, values['run-test'], blocked);
    if (result.execution) {
      try {
        if (snapshotDiff(before, snapshot(itemDir)).changes.length) {
          result.targetFinding = 'Target tree changed during test execution; inspect the snapshot diff';
        }
      } catch (error) {
        result.targetFinding = `Unable to snapshot target after execution: ${error.message}`;
      }
      if (plansChanged()) {
        result.planFinding = 'Plan inputs changed during test execution; analyze again';
      }
      blocked = result.targetFinding || result.planFinding;
    }
    return result;
  });
  let targetSnapshot;
  try {
    targetSnapshot = snapshotDiff(before, snapshot(itemDir));
  } catch (error) {
    targetSnapshot = { before: sha256(JSON.stringify([...before])), after: null, changes: null, issue: error.message };
  }
  return { tool: 'ecc-incremental-verification', mode: 'execution evidence only; no status updates',
    syntheticFixture: Boolean(values.fixture), analysis, requirements, targetSnapshot };
}

function main() {
  try {
    const options = Object.fromEntries(['item', 'item-dir', 'base', 'amended', 'test', 'implementation']
      .map(flag => [flag, { type: 'string' }]));
    const { values } = parseArgs({ options: { ...options, fixture: { type: 'boolean' },
      'run-test': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
    if (values.help) return console.log(USAGE);
    if (!values.item || !values.base || !values.amended) throw new Error('--item, --base and --amended are required');
    if (values['item-dir'] && !values.fixture) throw new Error('--item-dir requires --fixture');
    if (values.fixture && !values['item-dir']) throw new Error('--fixture requires --item-dir');

    const report = verify(values, fs.realpathSync(process.cwd()));
    console.log(JSON.stringify(report, null, 2));
    if (!report.requirements.length || report.targetSnapshot.before !== report.targetSnapshot.after
      || report.requirements.some(row => row.targetFinding || row.planFinding
        || !['binding-intact', 'test-passed'].includes(row.result))) {
      process.exitCode = 2;
    }
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  }
}

main();
