'use strict';

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createInstallState, readInstallState } = require('../../scripts/lib/install-state');
const { adoptFile, ownerOverrideFile, sha256 } = require('../../scripts/lib/install/adoption');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');
const { applyInstallPlan } = require('../../scripts/lib/install/apply');

let passed = 0;
let failed = 0;
function test(name, fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-adopt-'));
  try {
    fn({ root });
    passed++;
    console.log(`  PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`  FAIL ${name}: ${error.stack}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function writeState(targetRoot, sourceRoot) {
  fs.mkdirSync(targetRoot, { recursive: true });
  const installStatePath = path.join(targetRoot, 'ecc-install-state.json');
  const state = createInstallState({
    adapter: { id: 'antigravity-cli', target: 'antigravity-cli', kind: 'project' },
    targetRoot,
    installStatePath,
    request: { profile: null, modules: [], includeComponents: [], excludeComponents: [], legacyLanguages: [], legacyMode: false },
    resolution: { selectedModules: [], skippedModules: [] },
    source: { repoVersion: 'test', repoCommit: 'test', manifestVersion: 1 },
    operations: [],
  });
  fs.writeFileSync(installStatePath, `${JSON.stringify(state, null, 2)}\n`);
  return installStatePath;
}

function makeFile(root, relative, content) {
  const absolute = path.join(root, relative);
  fs.mkdirSync(path.dirname(absolute), { recursive: true });
  fs.writeFileSync(absolute, content);
  return absolute;
}

// Brief A: failure injection and a whole-fixture mutation snapshot.
test('AUD-07 owner override dry-run creates neither backup nor receipt', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  const relativePath = 'scripts/example.js';
  const destination = makeFile(targetRoot, relativePath, 'owner bytes');
  makeFile(sourceRoot, relativePath, 'replacement');
  const stateBefore = fs.readFileSync(installStatePath);
  const backupPath = path.join(root, 'new-backup-directory', 'backup');
  const result = ownerOverrideFile({ installStatePath, sourceRoot, relativePath,
    ownerDecision: 'fixture authorization', reason: 'AUD-07', backupPath, dryRun: true });
  assert.equal(result.dryRun, true);
  assert.equal(fs.existsSync(path.dirname(backupPath)), false);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'owner bytes');
  assert.deepEqual(fs.readFileSync(installStatePath), stateBefore);
});

test('AUD-08 receipt persistence failure restores replacement without claiming ownership', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  const relativePath = 'scripts/example.js';
  const destination = makeFile(targetRoot, relativePath, 'owner bytes');
  makeFile(sourceRoot, relativePath, 'replacement');
  const before = fs.readFileSync(installStatePath);
  assert.throws(() => ownerOverrideFile({ installStatePath, sourceRoot, relativePath,
    ownerDecision: 'fixture authorization', reason: 'AUD-08', backupPath: path.join(root, 'backup') }, {
    writeInstallState() {
      assert.equal(fs.readFileSync(destination, 'utf8'), 'replacement', 'failure is after replacement');
      throw new Error('injected receipt persistence failure');
    },
  }), /receipt.*restored|restored.*receipt/i);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'owner bytes');
  assert.deepEqual(fs.readFileSync(installStatePath), before);
});

// AR1-06: the manual-recovery branch must be covered by a committed regression,
// not only described in a report. A receipt failure whose backup can no longer be
// trusted as the pre-override bytes has no safe rollback source.
test('AR1-06 owner override reports manual recovery when the backup no longer matches after a receipt failure', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  const destination = makeFile(targetRoot, 'scripts/example.js', 'owner bytes');
  makeFile(sourceRoot, 'scripts/example.js', 'replacement');
  const backupPath = path.join(root, 'backup');
  const before = fs.readFileSync(installStatePath);

  assert.throws(() => ownerOverrideFile({ installStatePath, sourceRoot, relativePath: 'scripts/example.js',
    ownerDecision: 'fixture authorization', reason: 'AR1-06', backupPath }, {
    writeInstallState() {
      // The override already replaced the live file; the backup is now no longer
      // the pre-override bytes, so no trustworthy rollback source exists.
      fs.writeFileSync(backupPath, 'corrupted after the fact');
      throw new Error('injected receipt persistence failure');
    },
  }), /Manual recovery required/);

  assert.equal(fs.readFileSync(destination, 'utf8'), 'replacement',
    'the replacement stays in place for manual recovery');
  assert.deepEqual(fs.readFileSync(installStatePath), before, 'no ownership is claimed');
});

// AR1-06: a concurrent destination edit during the receipt failure must never be
// overwritten by the compensation. The CAS refuses and the outcome is explicit.
test('AR1-06 compensation refuses to overwrite a concurrent destination edit and reports a partial operation', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  const destination = makeFile(targetRoot, 'scripts/example.js', 'owner bytes');
  makeFile(sourceRoot, 'scripts/example.js', 'replacement');
  const before = fs.readFileSync(installStatePath);

  let caught = null;
  try {
    ownerOverrideFile({ installStatePath, sourceRoot, relativePath: 'scripts/example.js',
      ownerDecision: 'fixture authorization', reason: 'AR1-06', backupPath: path.join(root, 'backup') }, {
      writeInstallState() {
        // The owner edits the destination between the replacement and the receipt.
        fs.writeFileSync(destination, 'owner concurrent edit');
        throw new Error('injected receipt persistence failure');
      },
    });
  } catch (error) { caught = error; }

  assert.ok(caught, 'a compensation refusal must throw');
  assert.match(caught.message, /PARTIAL OPERATION/);
  assert.match(caught.message, /retained/);
  assert.equal(caught.partialOperation.compensated, false);
  assert.equal(caught.partialOperation.ownershipClaimed, false);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'owner concurrent edit',
    'the concurrent edit must be preserved');
  assert.deepEqual(fs.readFileSync(installStatePath), before, 'no ownership is claimed');
});

// --- adoption happy path ---------------------------------------------------
test('adopts a byte-identical destination with full provenance', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  const content = 'exact payload bytes\n';
  makeFile(targetRoot, 'scripts/lib/work-item/work-item.js', content);
  makeFile(sourceRoot, 'scripts/lib/work-item/work-item.js', content);

  const result = adoptFile({
    installStatePath,
    sourceRoot,
    relativePath: 'scripts/lib/work-item/work-item.js',
    moduleId: 'work-item',
    reason: 'owner decision 2026-12-10 cc-reminder adoption',
  });

  assert.strictEqual(result.adopted, true);
  const state = readInstallState(installStatePath);
  assert.strictEqual(state.operations.length, 1);
  const operation = state.operations[0];
  assert.strictEqual(operation.ownership, 'managed');
  assert.strictEqual(operation.destinationPath, path.join(targetRoot, 'scripts/lib/work-item/work-item.js'));
  assert.strictEqual(operation.contentSha256, sha256(Buffer.from(content)));
  assert.strictEqual(operation.adoption.mode, 'adoption-by-identity');
  assert.strictEqual(operation.adoption.sourceSha256, operation.adoption.liveSha256);
  assert.strictEqual(operation.adoption.reason, 'owner decision 2026-12-10 cc-reminder adoption');
  assert.ok(operation.adoption.adoptedAt);
});

// --- adoption refuses byte mismatch ---------------------------------------
test('refuses adoption when a single byte differs, leaving state untouched', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  makeFile(targetRoot, 'scripts/lib/work-item/work-item.js', 'stale pre-delivery build\n');
  makeFile(sourceRoot, 'scripts/lib/work-item/work-item.js', 'current source build\n');

  assert.throws(
    () => adoptFile({
      installStatePath,
      sourceRoot,
      relativePath: 'scripts/lib/work-item/work-item.js',
      reason: 'owner decision 2026-12-10 cc-reminder adoption',
    }),
    /differ from the source payload/,
  );
  assert.strictEqual(readInstallState(installStatePath).operations.length, 0);
});

// --- adoption requires an explicit authorization invocation ----------------
test('refuses adoption without an explicit reason and never runs from install', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  makeFile(targetRoot, 'scripts/lib/work-item/work-item.js', 'payload\n');
  makeFile(sourceRoot, 'scripts/lib/work-item/work-item.js', 'payload\n');

  assert.throws(
    () => adoptFile({ installStatePath, sourceRoot, relativePath: 'scripts/lib/work-item/work-item.js' }),
    /reason/i,
  );

  // The normal install path preserves an unrecorded foreign file and records
  // nothing: adoption is never a silent side effect of install.
  const plan = createManifestInstallPlan({
    projectRoot: path.join(root, 'project'),
    homeDir: path.join(root, 'home'),
    env: {},
    target: 'antigravity',
    moduleIds: ['rules-core'],
  });
  fs.mkdirSync(path.join(root, 'project'), { recursive: true });
  fs.mkdirSync(path.join(root, 'home'), { recursive: true });
  const foreignOp = plan.operations.find(op => op.kind === 'copy-file');
  fs.mkdirSync(path.dirname(foreignOp.destinationPath), { recursive: true });
  fs.writeFileSync(foreignOp.destinationPath, 'user-authored\n');
  applyInstallPlan(plan);
  const state = readInstallState(plan.installStatePath);
  assert.ok(!state.operations.some(op => op.adoption), 'install must never record an adoption');
  assert.ok(!state.operations.some(op => op.destinationPath === foreignOp.destinationPath));
  assert.strictEqual(fs.readFileSync(foreignOp.destinationPath, 'utf8'), 'user-authored\n');
});

// --- install-after-adoption ------------------------------------------------
test('install after adoption treats the adopted file as managed (no skip)', ({ root }) => {
  const projectRoot = path.join(root, 'project');
  const homeDir = path.join(root, 'home');
  fs.mkdirSync(projectRoot);
  fs.mkdirSync(homeDir);
  const plan = createManifestInstallPlan({ projectRoot, homeDir, env: {}, target: 'antigravity', moduleIds: ['skill-image'] });
  const op = plan.operations.find(item => (
    item.kind === 'copy-file'
    && !item.contentTransform
    // Markdown renders can rewrite relative links at apply time; a byte-stable
    // payload keeps adoption and the post-install digest comparable.
    && !/\.md$/i.test(item.sourceRelativePath)
    && path.resolve(path.join(plan.targetRoot, item.sourceRelativePath)) === path.resolve(item.destinationPath)
    && fs.existsSync(item.sourcePath)
  ));
  assert.ok(op, 'plan must contain a plain, path-aligned copy operation');
  const relativePath = op.sourceRelativePath.replace(/\\/g, '/');

  // Simulate a pre-existing, byte-identical, unrecorded destination.
  fs.mkdirSync(path.dirname(op.destinationPath), { recursive: true });
  fs.copyFileSync(op.sourcePath, op.destinationPath);

  const first = applyInstallPlan(plan);
  assert.ok(first.warnings.some(w => w.includes('Skipped user-owned file') && w.includes(op.destinationPath)));
  assert.ok(!readInstallState(plan.installStatePath).operations.some(o => o.destinationPath === op.destinationPath));

  adoptFile({
    installStatePath: plan.installStatePath,
    sourceRoot: plan.sourceRoot,
    relativePath,
    moduleId: 'skill-image',
    reason: 'owner decision 2026-12-10 cc-reminder adoption',
  });
  const adopted = readInstallState(plan.installStatePath).operations.find(o => o.destinationPath === op.destinationPath);
  assert.ok(adopted, 'adopted file must be recorded');
  assert.strictEqual(adopted.adoption.mode, 'adoption-by-identity');

  const second = applyInstallPlan(plan);
  assert.ok(!second.warnings.some(w => w.includes('Skipped user-owned file') && w.includes(op.destinationPath)),
    'adopted file must no longer be skipped');
  assert.strictEqual(fs.readFileSync(op.destinationPath, 'utf8'), fs.readFileSync(op.sourcePath, 'utf8'));
  const afterSecond = readInstallState(plan.installStatePath).operations
    .find(o => o.destinationPath === op.destinationPath);
  assert.ok(afterSecond, 'adopted file must stay recorded after a reinstall');
  assert.strictEqual(afterSecond.ownership, 'managed');
  assert.strictEqual(afterSecond.adoption.mode, 'adoption-by-identity',
    'adoption provenance must survive a plain reinstall');
});

// --- owner override --------------------------------------------------------
test('owner override verifies a byte-identical backup, replaces stale bytes, and records provenance', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  const live = 'stale pre-delivery build\n';
  const source = 'current source build\n';
  const destination = makeFile(targetRoot, 'scripts/lib/work-item/work-item.js', live);
  makeFile(sourceRoot, 'scripts/lib/work-item/work-item.js', source);
  const backupPath = path.join(root, 'backups', 'work-item.js.pre-override');

  const result = ownerOverrideFile({
    installStatePath,
    sourceRoot,
    relativePath: 'scripts/lib/work-item/work-item.js',
    moduleId: 'work-item',
    backupPath,
    ownerDecision: 'owner decision 2026-12-10 12:02 WIB',
    reason: 'replace stale pre-delivery helper with current source',
  });

  assert.strictEqual(result.previousSha256, sha256(Buffer.from(live)));
  assert.strictEqual(result.newSha256, sha256(Buffer.from(source)));
  assert.strictEqual(fs.readFileSync(backupPath, 'utf8'), live);
  assert.strictEqual(sha256(fs.readFileSync(backupPath)), sha256(Buffer.from(live)));
  assert.strictEqual(fs.readFileSync(destination, 'utf8'), source);

  const operation = readInstallState(installStatePath).operations.find(o => o.destinationPath === destination);
  assert.strictEqual(operation.ownership, 'managed');
  assert.strictEqual(operation.contentSha256, sha256(Buffer.from(source)));
  assert.strictEqual(operation.ownerOverride.previousSha256, sha256(Buffer.from(live)));
  assert.strictEqual(operation.ownerOverride.newSha256, sha256(Buffer.from(source)));
  assert.strictEqual(operation.ownerOverride.backedUpTo, backupPath);
  assert.strictEqual(operation.ownerOverride.ownerDecision, 'owner decision 2026-12-10 12:02 WIB');
});

test('owner override refuses when live already equals source, or when a conflicting backup exists', ({ root }) => {
  const targetRoot = path.join(root, 'target');
  const sourceRoot = path.join(root, 'source');
  const installStatePath = writeState(targetRoot, sourceRoot);
  makeFile(targetRoot, 'scripts/lib/work-item/work-item.js', 'identical\n');
  makeFile(sourceRoot, 'scripts/lib/work-item/work-item.js', 'identical\n');
  assert.throws(
    () => ownerOverrideFile({
      installStatePath, sourceRoot, relativePath: 'scripts/lib/work-item/work-item.js',
      backupPath: path.join(root, 'b1'), ownerDecision: 'd', reason: 'r',
    }),
    /use adoption/,
  );

  makeFile(targetRoot, 'scripts/lib/work-item/work-item.js', 'stale\n');
  makeFile(sourceRoot, 'scripts/lib/work-item/work-item.js', 'current\n');
  const conflictingBackup = makeFile(root, 'conflict-backup', 'different bytes\n');
  assert.throws(
    () => ownerOverrideFile({
      installStatePath, sourceRoot, relativePath: 'scripts/lib/work-item/work-item.js',
      backupPath: conflictingBackup, ownerDecision: 'd', reason: 'r',
    }),
    /backup already exists/,
  );
  assert.strictEqual(fs.readFileSync(path.join(targetRoot, 'scripts/lib/work-item/work-item.js'), 'utf8'), 'stale\n');
});

process.exitCode = failed === 0 ? 0 : 1;
console.log(`\ninstall-adopt: ${passed} passed, ${failed} failed`);
