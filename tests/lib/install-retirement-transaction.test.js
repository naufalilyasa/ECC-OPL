'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { archiveRetiredOperations, rollbackRetiredOperations, withoutStaleOperations } = require('../../scripts/lib/install/stale-operations-reconciliation');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc retirement 空 '));
  const operation = { kind: 'copy-file', ownership: 'managed', moduleId: 'shared-script-utils',
    sourceRelativePath: 'scripts/lib/install-targets/adal-project.js',
    destinationPath: path.join(root, 'scripts/lib/install-targets/adal-project.js'), contentSha256: hash('old') };
  fs.mkdirSync(path.dirname(operation.destinationPath), { recursive: true });
  fs.writeFileSync(operation.destinationPath, 'old');
  return { root, operation, migration: { staleOperationCandidates: [operation] } };
}
test('exact retired managed path archived, inactive and removed from successful receipt only', () => {
  const f = fixture();
  try {
    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(fs.existsSync(f.operation.destinationPath), false);
    assert.equal(fs.readFileSync(tx.archived[0].archivePath, 'utf8'), 'old');
    assert.throws(() => require.resolve(f.operation.destinationPath), { code: 'MODULE_NOT_FOUND' });
    assert.equal(withoutStaleOperations({ operations: [f.operation] }, f.migration).operations.length, 0);
    rollbackRetiredOperations(tx, { targetRoot: f.root });
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'old');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
test('owner edit before archive is preserved with receipt, unrelated marker stays tracked', () => {
  const f = fixture();
  try {
    fs.writeFileSync(f.operation.destinationPath, 'owner');
    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.archived.length, 0);
    assert.equal(tx.warnings.length, 1);
    const marker = { ...f.operation, sourceRelativePath: '.opencode/markers/code-review-quick.md' };
    assert.equal(withoutStaleOperations({ operations: [f.operation, marker] }, f.migration).operations.length, 2);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'owner');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
test('failure after archive restores scoped bytes, retains concurrent unrelated owner change', () => {
  const f = fixture();
  try {
    const unrelated = path.join(f.root, 'owner.txt');
    assert.throws(() => archiveRetiredOperations(f.migration, { targetRoot: f.root }, {
      afterArchive() { fs.writeFileSync(unrelated, 'concurrent'); throw new Error('injected failure'); },
    }), /injected failure/);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'old');
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'concurrent');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
test('rollback refuses overwrite of concurrent edit and archive symlink escape', () => {
  const f = fixture();
  try {
    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    fs.writeFileSync(f.operation.destinationPath, 'new owner');
    assert.throws(() => rollbackRetiredOperations(tx, { targetRoot: f.root }), /preserved|conflict/i);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'new owner');
    assert.equal(fs.readFileSync(tx.archived[0].archivePath, 'utf8'), 'old');
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
test('archive refuses symlink parent escape and retains ownership record', () => {
  const f = fixture();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc outside '));
  try {
    fs.symlinkSync(outside, path.join(f.root, '.ecc-retired'), 'dir');
    const tx = archiveRetiredOperations(f.migration, { targetRoot: f.root });
    assert.equal(tx.archived.length, 0);
    assert.equal(tx.warnings.length, 1);
    assert.equal(fs.readFileSync(f.operation.destinationPath, 'utf8'), 'old');
    assert.deepEqual(fs.readdirSync(outside), []);
    assert.equal(withoutStaleOperations({ operations: [f.operation] }, f.migration).operations.length, 1);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); fs.rmSync(outside, { recursive: true, force: true }); }
});
test('all nine exact B6 retired mappings archive, historical marker remains active', () => {
  const f = fixture();
  try {
    const relatives = ['adal-project.js', 'codebuddy-project.js', 'copilot-project.js',
      'gemini-project.js', 'joycode-project.js', 'openclaw-home.js', 'qwen-home.js']
      .map(name => 'scripts/lib/install-targets/' + name)
      .concat(['scripts/lib/install/copilot-agent.js', 'scripts/lib/install/copilot-rule.js']);
    const ops = relatives.map(sourceRelativePath => ({ ...f.operation, sourceRelativePath,
      destinationPath: path.join(f.root, sourceRelativePath) }));
    const marker = { ...f.operation, sourceRelativePath: '.opencode/markers/code-review-quick.md',
      destinationPath: path.join(f.root, '.opencode/markers/code-review-quick.md') };
    for (const op of [...ops, marker]) { fs.mkdirSync(path.dirname(op.destinationPath), { recursive: true }); fs.writeFileSync(op.destinationPath, 'old'); }
    const migration = { staleOperationCandidates: [...ops, marker] };
    const tx = archiveRetiredOperations(migration, { targetRoot: f.root });
    assert.equal(tx.archived.length, 9);
    assert.ok(ops.every(op => !fs.existsSync(op.destinationPath)));
    assert.equal(fs.readFileSync(marker.destinationPath, 'utf8'), 'old');
    assert.deepEqual(withoutStaleOperations({ operations: [...ops, marker] }, migration).operations, [marker]);
  } finally { fs.rmSync(f.root, { recursive: true, force: true }); }
});
