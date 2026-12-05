'use strict';

// Focused failure-injection coverage for receipt-driven retirement recovery.
// These tests exercise the existing lifecycle transaction only; no live root
// is touched and no new state store is introduced.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  archiveRetiredOperations,
  buildStaleOperationEffects,
  completeStaleOperationsReconciliation,
  describeStaleOperationsPreview,
  rollbackRetiredOperations,
  withoutStaleOperations,
} = require('../../scripts/lib/install/stale-operations-reconciliation');
const { applyInstallPlan, previewInstallPlan } = require('../../scripts/lib/install/apply');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');
const { readInstallState, writeInstallState } = require('../../scripts/lib/install-state');

const REPO = path.resolve(__dirname, '..', '..');
const RETIRED = 'scripts/lib/install-targets/adal-project.js';
const RETIRED_TWO = 'scripts/lib/install/copilot-agent.js';
const MARKER = '.opencode/markers/code-review-quick.md';

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function makeFixture(content = 'old', sourceRelativePath = RETIRED) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-retirement-recovery-'));
  const operation = {
    kind: 'copy-file',
    ownership: 'managed',
    moduleId: 'shared-script-utils',
    sourceRelativePath,
    destinationPath: path.join(root, sourceRelativePath),
    contentSha256: sha256(content),
  };
  fs.mkdirSync(path.dirname(operation.destinationPath), { recursive: true });
  fs.writeFileSync(operation.destinationPath, content);
  return { root, operation, migration: { staleOperationCandidates: [operation] } };
}

function archivePathFor(root, operation, content) {
  return path.join(root, '.ecc-retired', sha256(content), `${operation.sourceRelativePath}.disabled`);
}

function cleanup(fixture) {
  fs.rmSync(fixture.root, { recursive: true, force: true });
}

function trySymlink(target, link, type) {
  try {
    fs.symlinkSync(target, link, type);
    return true;
  } catch (error) {
    if (process.platform === 'win32' && (error.code === 'EPERM' || error.code === 'EACCES')) {
      return false;
    }
    throw error;
  }
}

function recordCount(fixture) {
  return withoutStaleOperations({ operations: [fixture.operation] }, fixture.migration).operations.length;
}

test('crash after exclusive link before unlink converges on rerun and preserves bytes', () => {
  const f = makeFixture();
  try {
    const archivePath = archivePathFor(f.root, f.operation, 'old');
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    fs.linkSync(f.operation.destinationPath, archivePath);

    const first = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(first.effects[0].action, 'recover-unlink');
    assert.equal(first.archived.length, 1);
    assert.equal(fs.existsSync(f.operation.destinationPath), false);
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'old');
    assert.equal(recordCount(f), 0);

    const second = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(second.effects[0].action, 'recover-archive');
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'old');
    assert.equal(recordCount(f), 0);

    const third = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(third.effects[0].action, 'recover-archive');
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'old');
    assert.equal(recordCount(f), 0);
  } finally { cleanup(f); }
});

test('crash after unlink before receipt converges without rewriting the verified archive', () => {
  const f = makeFixture();
  try {
    const archivePath = archivePathFor(f.root, f.operation, 'old');
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    fs.linkSync(f.operation.destinationPath, archivePath);
    fs.unlinkSync(f.operation.destinationPath);

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'recover-archive');
    assert.equal(tx.archived.length, 1);
    assert.equal(fs.existsSync(f.operation.destinationPath), false);
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'old');
    assert.equal(recordCount(f), 0);

    const rerun = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(rerun.effects[0].action, 'recover-archive');
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'old');
    assert.equal(recordCount(f), 0);
  } finally { cleanup(f); }
});

test('conflicting archive fails closed, preserves both names and retains the receipt', () => {
  const f = makeFixture();
  try {
    const archivePath = archivePathFor(f.root, f.operation, 'old');
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    fs.writeFileSync(archivePath, 'different archive bytes');

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'preserve');
    assert.equal(tx.archived.length, 0);
    assert.match(tx.warnings[0], /different files|does not match the recorded digest/);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'old');
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'different archive bytes');
    assert.equal(recordCount(f), 1);
  } finally { cleanup(f); }
});

test('conflicting archive with an absent destination fails closed and retains the receipt', () => {
  const f = makeFixture();
  try {
    const archivePath = archivePathFor(f.root, f.operation, 'old');
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    fs.writeFileSync(archivePath, 'different archive bytes');
    fs.unlinkSync(f.operation.destinationPath);

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'preserve');
    assert.match(tx.warnings[0], /does not match the recorded digest/);
    assert.equal(fs.existsSync(f.operation.destinationPath), false);
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'different archive bytes');
    assert.equal(recordCount(f), 1);
  } finally { cleanup(f); }
});

test('recreated owner path with identical bytes but a different inode fails closed', () => {
  const f = makeFixture();
  try {
    const archivePath = archivePathFor(f.root, f.operation, 'old');
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    fs.linkSync(f.operation.destinationPath, archivePath);
    fs.unlinkSync(f.operation.destinationPath);
    fs.writeFileSync(f.operation.destinationPath, 'old');

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'preserve');
    assert.match(tx.warnings[0], /different files/);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'old');
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'old');
    assert.equal(recordCount(f), 1);
  } finally { cleanup(f); }
});

test('invalid digest is rejected in preview and apply without printing undefined', () => {
  const f = makeFixture();
  try {
    f.operation.contentSha256 = 'not-a-digest';
    const effects = buildStaleOperationEffects(f.migration, { targetRoot: f.root });
    assert.equal(effects[0].action, 'preserve');
    assert.equal(effects[0].contentSha256, null);
    const warnings = describeStaleOperationsPreview(f.migration, { targetRoot: f.root });
    assert.equal(warnings.some(line => line.includes('undefined')), false);
    assert.equal(warnings.some(line => line.includes('no valid content digest')), true);

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'preserve');
    assert.match(tx.warnings[0], /no valid content digest/);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'old');
    assert.equal(recordCount(f), 1);
  } finally { cleanup(f); }
});

test('symlinked destination is preserved and never followed', () => {
  const f = makeFixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-retirement-outside-'));
  try {
    const outsideFile = path.join(outside, 'victim.js');
    fs.writeFileSync(outsideFile, 'old');
    fs.unlinkSync(f.operation.destinationPath);
    if (!trySymlink(outsideFile, f.operation.destinationPath, 'file')) {
      return;
    }

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'preserve');
    assert.match(tx.warnings[0], /symlink|outside the install root/);
    assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'old');
    assert.equal(fs.lstatSync(f.operation.destinationPath).isSymbolicLink(), true);
    assert.equal(recordCount(f), 1);
  } finally {
    cleanup(f);
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('destination outside the install root is preserved', () => {
  const f = makeFixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-retirement-outside-'));
  try {
    const outsideFile = path.join(outside, 'victim.js');
    fs.writeFileSync(outsideFile, 'old');
    f.operation.destinationPath = outsideFile;

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'preserve');
    assert.match(tx.warnings[0], /outside the install root/);
    assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'old');
    assert.equal(recordCount(f), 1);
  } finally {
    cleanup(f);
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('symlink swap during the link-to-inspect window fails closed and retains the receipt', () => {
  const f = makeFixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-retirement-outside-'));
  const originalLink = fs.linkSync;
  try {
    const outsideFile = path.join(outside, 'victim.js');
    fs.writeFileSync(outsideFile, 'old');
    fs.linkSync = function linkForTest(target, linkPath, ...args) {
      const result = originalLink.call(fs, target, linkPath, ...args);
      if (path.resolve(target) === path.resolve(f.operation.destinationPath)) {
        fs.unlinkSync(f.operation.destinationPath);
        fs.symlinkSync(outsideFile, f.operation.destinationPath, 'file');
      }
      return result;
    };

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.effects[0].action, 'preserve');
    assert.match(tx.warnings[0], /partial-state inspection failed|symlink/);
    assert.equal(fs.lstatSync(f.operation.destinationPath).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'old');
    assert.equal(recordCount(f), 1);
    assert.equal(fs.readFileSync(archivePathFor(f.root, f.operation, 'old'), 'utf8'), 'old');
  } finally {
    fs.linkSync = originalLink;
    cleanup(f);
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('partial link cleanup removes only the redundant recovery copy', () => {
  const f = makeFixture();
  const originalUnlink = fs.unlinkSync;
  try {
    fs.unlinkSync = function unlinkForTest(target, ...args) {
      if (path.resolve(target) === path.resolve(f.operation.destinationPath)) {
        throw new Error('injected unlink failure');
      }
      return originalUnlink.call(fs, target, ...args);
    };
    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.archived.length, 0);
    assert.equal(tx.effects[0].action, 'preserve');
    assert.match(tx.warnings[0], /redundant recovery link was removed/);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'old');
    assert.equal(fs.existsSync(archivePathFor(f.root, f.operation, 'old')), false);
    assert.equal(recordCount(f), 1);
  } finally {
    fs.unlinkSync = originalUnlink;
    cleanup(f);
  }
});

test('inner rollback conflict is visible in a wrapped CLI-style error', () => {
  const f = makeFixture();
  try {
    const wrapper = path.join(f.root, 'wrapper.js');
    fs.writeFileSync(wrapper, `
      const fs = require('fs');
      const crypto = require('crypto');
      const { archiveRetiredOperations } = require(${JSON.stringify(path.join(REPO, 'scripts/lib/install/stale-operations-reconciliation'))});
      const root = process.argv[2];
      const destinationPath = process.argv[3];
      const operation = {
        kind: 'copy-file',
        ownership: 'managed',
        moduleId: 'shared-script-utils',
        sourceRelativePath: ${JSON.stringify(RETIRED)},
        destinationPath,
        contentSha256: crypto.createHash('sha256').update('old').digest('hex'),
      };
      try {
        archiveRetiredOperations({ staleOperationCandidates: [operation] }, { targetRoot: root }, {
          afterArchive() {
            fs.writeFileSync(destinationPath, 'owner');
            throw new Error('hook failure');
          },
        });
      } catch (error) {
        console.error('Error: ' + error.message);
        process.exit(1);
      }
    `);
    const result = spawnSync(process.execPath, [wrapper, f.root, f.operation.destinationPath], {
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Retirement rollback incomplete/);
    assert.match(result.stderr, /Rollback conflicts preserved/);
    assert.ok(result.stderr.includes(f.operation.destinationPath));
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'owner');
    assert.equal(fs.readFileSync(archivePathFor(f.root, f.operation, 'old'), 'utf8'), 'old');
  } finally { cleanup(f); }
});

test('rollback attempts every archive and reports all conflicts', () => {
  const f = makeFixture();
  try {
    const second = {
      ...f.operation,
      sourceRelativePath: RETIRED_TWO,
      destinationPath: path.join(f.root, RETIRED_TWO),
    };
    fs.mkdirSync(path.dirname(second.destinationPath), { recursive: true });
    fs.writeFileSync(second.destinationPath, 'old');
    f.migration.staleOperationCandidates.push(second);

    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.archived.length, 2);
    fs.writeFileSync(f.operation.destinationPath, 'owner one');
    fs.writeFileSync(second.destinationPath, 'owner two');

    assert.throws(() => rollbackRetiredOperations(tx, { targetRoot: f.root }), error => {
      assert.match(error.message, /Rollback conflicts preserved/);
      assert.ok(error.message.includes(f.operation.destinationPath));
      assert.ok(error.message.includes(second.destinationPath));
      return true;
    });
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'owner one');
    assert.equal(fs.readFileSync(second.destinationPath, 'utf8'), 'owner two');
    for (const entry of tx.archived) {
      assert.equal(fs.readFileSync(entry.archivePath, 'utf8'), 'old');
    }
  } finally { cleanup(f); }
});

function applyFixture(content = 'retired-bytes') {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-retirement-apply-'));
  const plan = () => createManifestInstallPlan({
    sourceRoot: REPO,
    homeDir: path.join(temp, 'home'),
    projectRoot: temp,
    target: 'antigravity-cli',
    moduleIds: ['shared-script-utils'],
  });
  const first = plan();
  applyInstallPlan(first);
  const retiredDestination = path.join(first.targetRoot, RETIRED);
  fs.mkdirSync(path.dirname(retiredDestination), { recursive: true });
  fs.writeFileSync(retiredDestination, content);
  const legacyDestination = path.join(first.targetRoot, 'scripts/lib/obsolete/legacy.js');
  fs.mkdirSync(path.dirname(legacyDestination), { recursive: true });
  fs.writeFileSync(legacyDestination, 'legacy-bytes');
  const markerDestination = path.join(first.targetRoot, MARKER);
  fs.mkdirSync(path.dirname(markerDestination), { recursive: true });
  fs.writeFileSync(markerDestination, 'marker-bytes');
  const state = readInstallState(first.installStatePath);
  const record = (sourceRelativePath, destinationPath, bytes) => ({
    kind: 'copy-file',
    moduleId: 'shared-script-utils',
    sourcePath: path.join(REPO, sourceRelativePath),
    sourceRelativePath,
    destinationPath,
    strategy: 'preserve-relative-path',
    ownership: 'managed',
    scaffoldOnly: false,
    contentSha256: sha256(bytes),
  });
  writeInstallState(first.installStatePath, {
    ...state,
    operations: [
      ...state.operations,
      record(RETIRED, retiredDestination, content),
      record('scripts/lib/obsolete/legacy.js', legacyDestination, 'legacy-bytes'),
      record(MARKER, markerDestination, 'marker-bytes'),
    ],
  });
  return {
    temp,
    plan,
    targetRoot: first.targetRoot,
    installStatePath: first.installStatePath,
    retiredDestination,
    legacyDestination,
    markerDestination,
  };
}

function sortedEffects(effects) {
  return [...(effects || [])].sort((left, right) => (
    `${left.destinationPath}:${left.action}`.localeCompare(`${right.destinationPath}:${right.action}`)
  ));
}

test('preview and apply agree under unchanged inputs and separate archived from removed paths', () => {
  const f = applyFixture();
  try {
    const stateBefore = fs.readFileSync(f.installStatePath, 'utf8');
    const preview = previewInstallPlan(f.plan());
    assert.deepEqual(
      preview.staleOperationsPreview.map(effect => effect.action).sort(),
      ['archive', 'delete', 'runtime-marker']
    );
    assert.ok(fs.existsSync(f.retiredDestination));
    assert.ok(fs.existsSync(f.legacyDestination));
    assert.ok(fs.existsSync(f.markerDestination));
    assert.equal(fs.readFileSync(f.installStatePath, 'utf8'), stateBefore);

    const result = applyInstallPlan(f.plan());
    assert.deepEqual(sortedEffects(preview.staleOperationsPreview), sortedEffects(result.reconciliationEffects));
    assert.deepEqual(result.reconciledStalePaths, [path.resolve(f.legacyDestination)]);
    assert.equal(result.reconciledArchivedPaths.length, 1);
    assert.equal(result.reconciledArchivedPaths[0].destinationPath, path.resolve(f.retiredDestination));
    assert.equal(fs.existsSync(f.retiredDestination), false);
    assert.equal(fs.existsSync(f.legacyDestination), false);
    assert.equal(fs.existsSync(f.markerDestination), true);
    assert.equal(fs.readFileSync(result.reconciledArchivedPaths[0].archivePath, 'utf8'), 'retired-bytes');

    const rerun = applyInstallPlan(f.plan());
    assert.deepEqual(rerun.reconciliationEffects.filter(effect => effect.action !== 'runtime-marker'), []);
    assert.deepEqual(rerun.reconciledArchivedPaths, []);
    assert.equal(fs.existsSync(f.retiredDestination), false);
    assert.equal(fs.existsSync(f.markerDestination), true);
    const state = readInstallState(f.installStatePath);
    assert.equal(state.operations.some(op => op.destinationPath === f.retiredDestination), false);
    assert.equal(state.operations.some(op => op.destinationPath === f.legacyDestination), false);
    assert.equal(state.operations.some(op => op.destinationPath === f.markerDestination), true);
  } finally { fs.rmSync(f.temp, { recursive: true, force: true }); }
});

test('changed owner input reclassifies preview archive to apply preserve', () => {
  const f = applyFixture();
  try {
    const preview = previewInstallPlan(f.plan());
    const previewRetired = preview.staleOperationsPreview.find(effect => (
      effect.destinationPath === path.resolve(f.retiredDestination)
    ));
    assert.equal(previewRetired.action, 'archive');
    fs.writeFileSync(f.retiredDestination, 'owner edit after preview');

    const result = applyInstallPlan(f.plan());
    const appliedRetired = result.reconciliationEffects.find(effect => (
      effect.destinationPath === path.resolve(f.retiredDestination)
    ));
    assert.equal(appliedRetired.action, 'preserve');
    assert.match(appliedRetired.reason, /content changed after install/);
    assert.equal(fs.readFileSync(f.retiredDestination, 'utf8'), 'owner edit after preview');
    const state = readInstallState(f.installStatePath);
    assert.equal(state.operations.some(op => op.destinationPath === f.retiredDestination), true);
    assert.ok(result.warnings.some(warning => warning.includes('Preserved retired managed conflict')));
  } finally { fs.rmSync(f.temp, { recursive: true, force: true }); }
});

test('apply-level rollback conflict is appended to the operator error message', () => {
  const f = applyFixture();
  try {
    let writes = 0;
    assert.throws(() => applyInstallPlan(f.plan(), {
      beforeInstallStateWrite() {
        writes += 1;
        if (writes === 2) {
          fs.writeFileSync(f.retiredDestination, 'owner during receipt failure');
          throw new Error('receipt-injected');
        }
      },
    }), error => {
      assert.match(error.message, /receipt-injected/);
      assert.match(error.message, /Retirement rollback incomplete/);
      assert.ok(error.message.includes(f.retiredDestination));
      return true;
    });
    assert.equal(fs.readFileSync(f.retiredDestination, 'utf8'), 'owner during receipt failure');
    const archivePath = path.join(f.targetRoot, '.ecc-retired', sha256('retired-bytes'), `${RETIRED}.disabled`);
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'retired-bytes');
    const state = readInstallState(f.installStatePath);
    assert.equal(state.operations.some(op => op.destinationPath === f.retiredDestination), true);
  } finally { fs.rmSync(f.temp, { recursive: true, force: true }); }
});

test('complete reconciliation retains unknown and conflicting records', () => {
  const f = makeFixture();
  try {
    const unknown = {
      ...f.operation,
      sourceRelativePath: 'scripts/lib/obsolete/unknown.js',
      destinationPath: path.join(f.root, 'scripts/lib/obsolete/unknown.js'),
    };
    fs.mkdirSync(path.dirname(unknown.destinationPath), { recursive: true });
    fs.writeFileSync(unknown.destinationPath, 'unknown-bytes');
    unknown.contentSha256 = sha256('unknown-bytes');
    f.migration.staleOperationCandidates.push(unknown);

    const reconciliation = completeStaleOperationsReconciliation(f.migration, { targetRoot: f.root });
    assert.equal(reconciliation.removedPaths.length, 1);
    assert.deepEqual(reconciliation.archivedPaths, []);
    const unknownEffect = reconciliation.effects.find(effect => (
      effect.destinationPath === path.resolve(unknown.destinationPath)
    ));
    assert.equal(unknownEffect.action, 'delete');
    assert.equal(fs.existsSync(unknown.destinationPath), false);
  } finally { cleanup(f); }
});
