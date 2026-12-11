/**
 * DC-08 matrix, block contract and ownership-guard decisions for the managed
 * OpenCode AGENTS.md discovery block.
 *
 * Run with: node tests/lib/install-agents-block.test.js
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  BEGIN_MARKER,
  END_MARKER,
  MANAGED_BLOCK_FORMAT,
  assertAgentsBlockSnapshotUnchanged,
  describeManagedBlockRecord,
  hasManagedBlockRecord,
  inspectManagedBlock,
  isManagedBlockOperation,
  mergeManagedBlock,
  parseManagedBlock,
  readAgentsBlockSnapshot,
  removeManagedBlock,
  renderManagedBlock,
} = require('../../scripts/lib/install/agents-block');
const { transformInstallContent } = require('../../scripts/lib/install/content-transform');
const { prepareUserOwnedFileGuard } = require('../../scripts/lib/install/ownership-guard');
const { createInstallState, writeInstallState } = require('../../scripts/lib/install-state');

const REPO_ROOT = path.join(__dirname, '..', '..');
const TEMPLATE_PATH = path.join(REPO_ROOT, 'manifests', 'install-assets', 'opencode-agents-discovery-block.md');
const TEMPLATE_BODY = fs.readFileSync(TEMPLATE_PATH, 'utf8');
const CANONICAL_BLOCK = renderManagedBlock(TEMPLATE_BODY);
const PREVIOUS_BODY = `${TEMPLATE_BODY}\nA previous template line.\n`;
const PREVIOUS_BLOCK = renderManagedBlock(PREVIOUS_BODY);

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  \u2713 ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  \u2717 ${name}`);
    console.log(`     ${error.message}`);
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// Every DC-08 row must be exercised by at least one assertion in this suite.
// Rows 3 and 10 are asserted here at unit level as well as in the integration
// suite (no-op reinstall and snapshot rejection before publication).
const DC08_ROWS = new Map([
  [1, 'File absent'], [2, 'File exists, no block'], [3, 'Reinstall'],
  [4, 'Upgrade block only'], [5, 'Uninstall restores owner'], [6, 'Edit outside block'],
  [7, 'Edit inside block'], [8, 'Broken/duplicate markers'], [9, 'Registry inconsistent'],
  [10, 'Write failure'], [11, 'Unexpected symlink'], [12, 'Concurrent modification'],
  [13, 'CRLF / empty / no trailing newline'],
]);
const dc08Hits = new Map([...DC08_ROWS.keys()].map(row => [row, 0]));

function cover(row) {
  assert.ok(dc08Hits.has(row), `unknown DC-08 row ${row}`);
  dc08Hits.set(row, dc08Hits.get(row) + 1);
}

const tempDirs = [];

function tempDir(prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function cleanupAll() {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// --- Guard fixtures -------------------------------------------------------

function guardState(root, operations, targetRoot) {
  const installStatePath = path.join(root, 'ecc-install-state.json');
  const state = createInstallState({
    adapter: { id: 'opencode-home', target: 'opencode', kind: 'home' },
    targetRoot,
    installStatePath,
    request: {
      profile: null, modules: ['platform-configs'], includeComponents: [],
      excludeComponents: [], legacyLanguages: [], legacyMode: false, hookConsent: 'enabled',
    },
    resolution: { selectedModules: ['platform-configs'], skippedModules: [] },
    operations,
    source: { repoVersion: '0.0.0-test', repoCommit: 'abc123', manifestVersion: 1 },
  });
  writeInstallState(installStatePath, state);
  return state;
}

function guardPlan(root) {
  return {
    targetRoot: root,
    installStatePath: path.join(root, 'ecc-install-state.json'),
    adapter: { id: 'opencode-home', target: 'opencode', kind: 'home' },
  };
}

function blockOperation(destinationPath, overrides = {}) {
  return {
    kind: 'copy-file',
    moduleId: 'platform-configs',
    sourceRelativePath: 'manifests/install-assets/opencode-agents-discovery-block.md',
    destinationPath,
    strategy: 'preserve-relative-path',
    ownership: 'shared',
    scaffoldOnly: false,
    contentTransform: 'opencode-home-agents-block-merge',
    sourcePath: TEMPLATE_PATH,
    ...overrides,
  };
}

function recordedBlockOperation(destinationPath, fileContent, overrides = {}) {
  const record = describeManagedBlockRecord(fileContent);
  return blockOperation(destinationPath, {
    managedBlock: record,
    contentSha256: sha256(fileContent),
    ...overrides,
  });
}

function guardMigration(operation) {
  return {
    appliedOperations: [operation],
    finalState: { operations: [{ ...operation }] },
    bridgeState: { operations: [{ ...operation }] },
    requiresBridgeState: true,
    warnings: [],
    skippedOperations: [],
  };
}

function runGuard(root, migration, plan = guardPlan(root)) {
  return prepareUserOwnedFileGuard(plan, migration);
}

function stateOperation(result, destinationPath) {
  return (result.finalState.operations || []).find(operation => (
    operation.destinationPath === destinationPath
  ));
}

function bridgeOperation(result, destinationPath) {
  return (result.bridgeState.operations || []).find(operation => (
    operation.destinationPath === destinationPath
  ));
}

function writeFile(root, name, content) {
  const filePath = path.join(root, name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

// --- Pure contract: parse -------------------------------------------------

test('parse: absent content has no block', () => {
  const parsed = parseManagedBlock('owner text\n');
  assert.strictEqual(parsed.status, 'absent');
  assert.strictEqual(parsed.block, undefined);
});

test('parse: one BEGIN and one END is valid, with byte offsets and separator', () => {
  const content = `prefix\n${CANONICAL_BLOCK}\nowner tail\n`;
  const parsed = parseManagedBlock(content);
  assert.strictEqual(parsed.status, 'valid');
  assert.strictEqual(parsed.block, CANONICAL_BLOCK);
  assert.strictEqual(parsed.separator, '\n');
  assert.strictEqual(parsed.position, 'prefix\n'.length);
  assert.strictEqual(parsed.blockSha256, sha256(CANONICAL_BLOCK));
  // A separator after a non-prefix block stays in the owner region (the
  // recorded separator is removed only for a prefix block).
  assert.strictEqual(parsed.ownerSha256, sha256('prefix\n\nowner tail\n'));
  cover(2);
});

test('parse: END before BEGIN is malformed', () => {
  const parsed = parseManagedBlock(`${END_MARKER}\nbody\n${BEGIN_MARKER}\n`);
  assert.strictEqual(parsed.status, 'malformed');
  cover(8);
});

test('parse: BEGIN without END is malformed', () => {
  assert.strictEqual(parseManagedBlock(`${BEGIN_MARKER}\nbody\n`).status, 'malformed');
  cover(8);
});

test('parse: two BEGIN markers are duplicate', () => {
  const content = `${CANONICAL_BLOCK}\n${CANONICAL_BLOCK}\n`;
  assert.strictEqual(parseManagedBlock(content).status, 'duplicate');
  cover(8);
});

test('parse: a quoted marker inside a fence still counts (never a silent second block)', () => {
  const fenced = '```md\n<!-- ECC-MANAGED-DISCOVERY:BEGIN -->\nquoted\n<!-- ECC-MANAGED-DISCOVERY:END -->\n```\n';
  assert.strictEqual(parseManagedBlock(fenced).status, 'valid');
  assert.strictEqual(parseManagedBlock(`${fenced}\n${CANONICAL_BLOCK}\n`).status, 'duplicate');
  cover(8);
});

test('parse: CRLF owner content keeps a CRLF separator after the block', () => {
  const content = `${CANONICAL_BLOCK}\r\nowner\r\ntext\r\n`;
  const parsed = parseManagedBlock(content);
  assert.strictEqual(parsed.status, 'valid');
  assert.strictEqual(parsed.separator, '\r\n');
  cover(13);
});

// --- Pure contract: render / merge / remove --------------------------------

test('render: body without a trailing newline gains exactly one LF', () => {
  const rendered = renderManagedBlock('## ECC\n\nbody');
  assert.ok(rendered.startsWith(`${BEGIN_MARKER}\n`));
  assert.ok(rendered.endsWith(`\n${END_MARKER}`));
  assert.ok(rendered.includes('body\n'));
});

test('merge: absent owner inserts at prefix; no-trailing-newline owner survives', () => {
  const merged = mergeManagedBlock('abc', TEMPLATE_BODY);
  assert.strictEqual(merged.action, 'insert-prefix');
  assert.strictEqual(merged.content, `${CANONICAL_BLOCK}\nabc`);
  assert.strictEqual(merged.separator, '\n');
  assert.strictEqual(merged.position, 0);
  cover(1);
});

test('merge: absent empty owner writes the block only, separator empty', () => {
  const merged = mergeManagedBlock('', TEMPLATE_BODY);
  assert.strictEqual(merged.action, 'insert-prefix');
  assert.strictEqual(merged.content, CANONICAL_BLOCK);
  assert.strictEqual(merged.separator, '');
  cover(1);
  cover(13);
});

test('merge: CRLF owner region is never normalized', () => {
  const owner = 'a\r\nb';
  const merged = mergeManagedBlock(owner, TEMPLATE_BODY);
  assert.strictEqual(merged.content, `${CANONICAL_BLOCK}\n${owner}`);
  cover(13);
});

test('merge: same body is unchanged (no-op reinstall)', () => {
  const current = `${CANONICAL_BLOCK}\nowner\n`;
  const merged = mergeManagedBlock(current, TEMPLATE_BODY);
  assert.strictEqual(merged.action, 'unchanged');
  assert.strictEqual(merged.content, current);
  const record = describeManagedBlockRecord(current);
  const again = describeManagedBlockRecord(merged.content);
  assert.deepStrictEqual(again, record, 'ledger record is stable across a no-op');
  cover(3);
});

test('merge: block-only upgrade rewrites only the block region', () => {
  const owner = 'owner line\nsecond line\n';
  const current = `${PREVIOUS_BLOCK}\n${owner}`;
  const merged = mergeManagedBlock(current, TEMPLATE_BODY);
  assert.strictEqual(merged.action, 'replace');
  assert.strictEqual(merged.content, `${CANONICAL_BLOCK}\n${owner}`);
  assert.strictEqual(merged.ownerSha256, sha256(owner));
  cover(4);
});

test('merge: malformed or duplicate markers throw and produce no merged content', () => {
  assert.throws(() => mergeManagedBlock(`${CANONICAL_BLOCK}\n${CANONICAL_BLOCK}\n`, TEMPLATE_BODY),
    error => error.code === 'duplicate');
  assert.throws(() => mergeManagedBlock(`${BEGIN_MARKER}\nbody\n`, TEMPLATE_BODY),
    error => error.code === 'malformed');
  cover(8);
});

test('remove: restores the exact owner bytes including no trailing newline', () => {
  const merged = mergeManagedBlock('abc', TEMPLATE_BODY);
  const record = describeManagedBlockRecord(merged.content);
  const removed = removeManagedBlock(merged.content, record);
  assert.strictEqual(removed.status, 'removed');
  assert.strictEqual(removed.content, 'abc');
  cover(5);
});

test('remove: restores exact CRLF owner bytes and keeps a non-matching separator', () => {
  const owner = 'x\r\ny\r\n';
  const merged = mergeManagedBlock(owner, TEMPLATE_BODY);
  const record = describeManagedBlockRecord(merged.content);
  const removed = removeManagedBlock(merged.content, record);
  assert.strictEqual(removed.content, owner);
  const mismatched = removeManagedBlock(merged.content, { ...record, separator: '\r\n' });
  assert.strictEqual(mismatched.status, 'removed');
  assert.ok(mismatched.content.endsWith('\nx\r\ny\r\n'), 'separator kept when it differs from the ledger');
  cover(5);
  cover(13);
});

test('remove: edited block is retained, never removed', () => {
  const record = describeManagedBlockRecord(PREVIOUS_BLOCK);
  const edited = mergeManagedBlock(`${CANONICAL_BLOCK}\nowner\n`, 'changed body').content;
  const removed = removeManagedBlock(edited, record);
  assert.strictEqual(removed.status, 'retained-edited');
  assert.strictEqual(removed.content, edited);
  cover(7);
});

test('remove: absent or malformed markers are retained', () => {
  const record = describeManagedBlockRecord(CANONICAL_BLOCK);
  assert.strictEqual(removeManagedBlock('owner\n', record).status, 'retained-absent');
  assert.strictEqual(removeManagedBlock(`${BEGIN_MARKER}\n`, record).status, 'retained-malformed');
  cover(8);
});

// --- Pure contract: inspect ----------------------------------------------

test('inspect: absent destination merges', () => {
  const inspection = inspectManagedBlock({
    currentContent: '', templateBody: TEMPLATE_BODY, recordedOperation: null,
    ownership: 'managed', destinationExists: false,
  });
  assert.strictEqual(inspection.action, 'merge');
  cover(1);
});

test('inspect: existing owner file without markers adopts as shared', () => {
  const inspection = inspectManagedBlock({
    currentContent: 'owner\n', templateBody: TEMPLATE_BODY, recordedOperation: null,
    ownership: 'shared', destinationExists: true,
  });
  assert.strictEqual(inspection.action, 'merge');
  assert.ok(inspection.block.content.startsWith(BEGIN_MARKER));
  cover(2);
});

test('inspect: markers without a record are skipped as unrecorded', () => {
  const inspection = inspectManagedBlock({
    currentContent: `${CANONICAL_BLOCK}\nowner\n`, templateBody: TEMPLATE_BODY,
    recordedOperation: null, ownership: 'shared', destinationExists: true,
  });
  assert.strictEqual(inspection.action, 'skip');
  assert.strictEqual(inspection.code, 'unrecorded-managed-block');
  cover(9);
});

test('inspect: record without markers or malformed markers is a hard error', () => {
  const recorded = recordedBlockOperation('/tmp/AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
  const missing = inspectManagedBlock({
    currentContent: 'owner\n', templateBody: TEMPLATE_BODY, recordedOperation: recorded,
    ownership: 'shared', destinationExists: true,
  });
  assert.strictEqual(missing.action, 'error');
  const malformed = inspectManagedBlock({
    currentContent: `${BEGIN_MARKER}\nowner\n`, templateBody: TEMPLATE_BODY,
    recordedOperation: recorded, ownership: 'shared', destinationExists: true,
  });
  assert.strictEqual(malformed.action, 'error');
  cover(9);
  cover(8);
});

test('inspect: matching digest merges, differing digest is skipped as edited', () => {
  const current = `${CANONICAL_BLOCK}\nowner edit\n`;
  const recorded = recordedBlockOperation('/tmp/AGENTS.md', current);
  assert.strictEqual(inspectManagedBlock({
    currentContent: current, templateBody: TEMPLATE_BODY, recordedOperation: recorded,
    ownership: 'shared', destinationExists: true,
  }).action, 'merge');
  const edited = `${mergeManagedBlock(current, 'edited body').content}`;
  const skip = inspectManagedBlock({
    currentContent: edited, templateBody: TEMPLATE_BODY, recordedOperation: recorded,
    ownership: 'shared', destinationExists: true,
  });
  assert.strictEqual(skip.action, 'skip');
  assert.strictEqual(skip.code, 'managed-block-edited');
  cover(6);
  cover(7);
});

// --- Pure contract: describe / predicates --------------------------------

test('describe: valid block yields the ledger record, invalid yields null', () => {
  const record = describeManagedBlockRecord(CANONICAL_BLOCK);
  assert.deepStrictEqual(record, {
    format: MANAGED_BLOCK_FORMAT,
    blockSha256: sha256(CANONICAL_BLOCK),
    ownerSha256: sha256(''),
    separator: '',
    position: 0,
  });
  assert.strictEqual(describeManagedBlockRecord('no block'), null);
  assert.strictEqual(describeManagedBlockRecord(`${BEGIN_MARKER}\n`), null);
});

test('predicates: only the block transform with a matching record is owned', () => {
  const operation = blockOperation('/tmp/AGENTS.md');
  assert.strictEqual(isManagedBlockOperation(operation), true);
  assert.strictEqual(hasManagedBlockRecord(operation), false);
  assert.strictEqual(hasManagedBlockRecord({ ...operation, managedBlock: { format: 'other/1' } }), false);
  assert.strictEqual(hasManagedBlockRecord({
    ...operation, managedBlock: describeManagedBlockRecord(CANONICAL_BLOCK),
  }), true);
  assert.strictEqual(isManagedBlockOperation({ ...operation, contentTransform: 'opencode-home-config-merge' }), false);
});

test('purity: inspect, merge, remove and describe perform no filesystem writes', () => {
  const original = {
    writeFileSync: fs.writeFileSync, renameSync: fs.renameSync,
    unlinkSync: fs.unlinkSync, rmSync: fs.rmSync, ftruncateSync: fs.ftruncateSync,
  };
  const fail = () => { throw new Error('pure helper attempted a filesystem write'); };
  try {
    fs.writeFileSync = fail; fs.renameSync = fail; fs.unlinkSync = fail;
    fs.rmSync = fail; fs.ftruncateSync = fail;
    const merged = mergeManagedBlock('owner\n', TEMPLATE_BODY);
    const record = describeManagedBlockRecord(merged.content);
    removeManagedBlock(merged.content, record);
    inspectManagedBlock({
      currentContent: merged.content, templateBody: TEMPLATE_BODY,
      recordedOperation: recordedBlockOperation('/tmp/AGENTS.md', merged.content),
      ownership: 'shared', destinationExists: true,
    });
  } finally {
    Object.assign(fs, original);
  }
});

// --- Destination transform and snapshot helpers --------------------------

test('transform: block transform merges the template and preserves owner bytes', () => {
  const root = tempDir('agents-block-transform-');
  const destinationPath = writeFile(root, 'AGENTS.md', 'owner\r\ntext');
  const content = transformInstallContent({
    contentTransform: 'opencode-home-agents-block-merge',
    destinationPath,
  }, TEMPLATE_BODY);
  assert.ok(content.startsWith(BEGIN_MARKER));
  assert.ok(content.endsWith('\nowner\r\ntext'));
  cover(2);
  cover(13);
});

test('transform: a symlinked destination throws and leaves the link untouched', () => {
  const root = tempDir('agents-block-symlink-');
  const victim = writeFile(root, 'victim.md', 'owner\n');
  const linkPath = path.join(root, 'AGENTS.md');
  fs.symlinkSync(victim, linkPath, 'file');
  assert.throws(() => transformInstallContent({
    contentTransform: 'opencode-home-agents-block-merge',
    destinationPath: linkPath,
  }, TEMPLATE_BODY));
  assert.strictEqual(fs.readlinkSync(linkPath), victim);
  assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'owner\n');
  cover(11);
});

test('transform: unknown transforms still throw', () => {
  assert.throws(() => transformInstallContent({
    contentTransform: 'not-a-transform', destinationPath: '/tmp/x',
  }, 'body'), /Unknown install content transform/);
});

test('snapshot: absent destination, file identity and mode are captured no-follow', () => {
  const root = tempDir('agents-block-snapshot-');
  const missing = readAgentsBlockSnapshot(path.join(root, 'AGENTS.md'));
  assert.strictEqual(missing.exists, false);
  const filePath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
  fs.chmodSync(filePath, 0o640);
  const snapshot = readAgentsBlockSnapshot(filePath);
  assert.strictEqual(snapshot.exists, true);
  assert.strictEqual(snapshot.raw.toString('utf8'), `${CANONICAL_BLOCK}\nowner\n`);
  assert.strictEqual(snapshot.mode, 0o640);
  assert.ok(snapshot.dev && snapshot.ino);
});

test('snapshot: a symlink is refused, never followed', () => {
  const root = tempDir('agents-block-snapshot-link-');
  const victim = writeFile(root, 'victim.md', 'owner\n');
  const linkPath = path.join(root, 'AGENTS.md');
  fs.symlinkSync(victim, linkPath, 'file');
  assert.throws(() => readAgentsBlockSnapshot(linkPath));
  cover(11);
});

test('snapshot: concurrent modification is rejected before publication', () => {
  const root = tempDir('agents-block-snapshot-race-');
  const filePath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
  const snapshot = readAgentsBlockSnapshot(filePath);
  fs.writeFileSync(filePath, `${CANONICAL_BLOCK}\nowner edited\n`);
  assert.throws(() => assertAgentsBlockSnapshotUnchanged(filePath, snapshot),
    /AGENTS\.md changed during install/);
  cover(12);
  cover(10);
});

// --- Ownership guard ------------------------------------------------------

test('guard: unrecorded owner file merges', () => {
  const root = tempDir('agents-block-guard-merge-');
  const destinationPath = writeFile(root, 'AGENTS.md', 'owner\n');
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  assert.strictEqual((result.skippedOperations || []).length, 0);
  assert.strictEqual(result.appliedOperations.length, 1);
  cover(2);
});

test('guard: unrecorded ECC block is skipped with a warning and no state entry', () => {
  const root = tempDir('agents-block-guard-unrecorded-');
  const destinationPath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  assert.strictEqual(result.skippedOperations.length, 1);
  assert.ok(result.warnings.some(warning => /without ownership evidence/.test(warning)));
  assert.strictEqual(stateOperation(result, destinationPath), undefined);
  assert.strictEqual(bridgeOperation(result, destinationPath), undefined);
  cover(9);
});

test('guard: recorded matching block merges despite owner-region edits and keeps identity', () => {
  const root = tempDir('agents-block-guard-healthy-');
  const destinationPath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner edit\n`);
  const previous = recordedBlockOperation(destinationPath, `${CANONICAL_BLOCK}\nowner\n`);
  guardState(root, [previous], root);
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  assert.strictEqual(result.appliedOperations.length, 1);
  const final = stateOperation(result, destinationPath);
  assert.ok(final, 'block operation survives the guard');
  assert.strictEqual(final.managedBlock.blockSha256, previous.managedBlock.blockSha256);
  assert.strictEqual(final.contentSha256, previous.contentSha256);
  assert.strictEqual(hasManagedBlockRecord(final), true);
  assert.strictEqual(bridgeOperation(result, destinationPath).managedBlock.format, MANAGED_BLOCK_FORMAT);
  cover(6);
});

test('guard: healthy recorded block keeps its identity on the non-early return path', () => {
  const root = tempDir('agents-block-guard-nonearly-');
  const destinationPath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
  const otherPath = writeFile(root, 'unrelated.md', 'user file\n');
  const previous = recordedBlockOperation(destinationPath, `${CANONICAL_BLOCK}\nowner\n`);
  guardState(root, [previous], root);
  const migration = guardMigration(blockOperation(destinationPath));
  migration.appliedOperations.push({
    kind: 'copy-file', moduleId: 'rules-core',
    sourceRelativePath: 'rules/common/coding-style.md', destinationPath: otherPath,
    strategy: 'preserve-relative-path', ownership: 'managed', scaffoldOnly: false,
  });
  migration.finalState.operations.push({ ...migration.appliedOperations[1] });
  const result = runGuard(root, migration);
  assert.strictEqual(result.skippedOperations.length, 1);
  const final = stateOperation(result, destinationPath);
  assert.strictEqual(hasManagedBlockRecord(final), true);
  assert.strictEqual(final.contentSha256, previous.contentSha256);
});

test('guard: recorded mismatched block is retained with the previous record and marker', () => {
  const root = tempDir('agents-block-guard-edited-');
  const edited = mergeManagedBlock(`${PREVIOUS_BLOCK}\nowner\n`, 'edited body').content;
  const destinationPath = writeFile(root, 'AGENTS.md', edited);
  const previous = recordedBlockOperation(destinationPath, `${PREVIOUS_BLOCK}\nowner\n`);
  guardState(root, [previous], root);
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  assert.strictEqual(result.appliedOperations.length, 0);
  const final = stateOperation(result, destinationPath);
  assert.ok(final, 'conflict-only run must not exit through the early return');
  assert.strictEqual(final.managedBlockConflict, 'managed-block-edited');
  assert.strictEqual(final.managedBlock.blockSha256, previous.managedBlock.blockSha256);
  assert.strictEqual(final.contentSha256, previous.contentSha256);
  assert.notStrictEqual(final.managedBlock.blockSha256,
    describeManagedBlockRecord(edited).blockSha256,
    'no field is recomputed from the edited file');
  assert.strictEqual(bridgeOperation(result, destinationPath).managedBlockConflict, 'managed-block-edited');
  cover(7);
  cover(9);
});

test('guard: owner-restored canonical bytes clear a previous conflict marker', () => {
  const root = tempDir('agents-block-guard-recovered-');
  const destinationPath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
  const previous = recordedBlockOperation(destinationPath, `${CANONICAL_BLOCK}\nowner\n`, {
    managedBlockConflict: 'managed-block-edited',
  });
  guardState(root, [previous], root);
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  assert.strictEqual(result.appliedOperations.length, 1);
  const final = stateOperation(result, destinationPath);
  assert.strictEqual(final.managedBlockConflict, undefined);
  assert.strictEqual(final.managedBlock.blockSha256, previous.managedBlock.blockSha256);
  cover(7);
});

test('guard: deleted file carries identity without a stale conflict marker', () => {
  const root = tempDir('agents-block-guard-deleted-');
  const destinationPath = path.join(root, 'AGENTS.md');
  const previous = recordedBlockOperation(destinationPath, `${CANONICAL_BLOCK}\nowner\n`, {
    managedBlockConflict: 'managed-block-edited',
  });
  guardState(root, [previous], root);
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  assert.strictEqual(result.appliedOperations.length, 1);
  const final = stateOperation(result, destinationPath);
  assert.strictEqual(final.managedBlockConflict, undefined);
  assert.strictEqual(final.managedBlock.blockSha256, previous.managedBlock.blockSha256);
  assert.strictEqual(final.contentSha256, previous.contentSha256);
  cover(1);
  cover(7);
});

test('guard: previous record without managedBlock is not carried', () => {
  const root = tempDir('agents-block-guard-norecord-');
  const destinationPath = writeFile(root, 'AGENTS.md', `${PREVIOUS_BLOCK}\nowner\n`);
  const previous = blockOperation(destinationPath, { contentSha256: sha256('stale') });
  guardState(root, [previous], root);
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  const final = stateOperation(result, destinationPath);
  assert.strictEqual(final.managedBlock, undefined);
  assert.strictEqual(final.managedBlockConflict, 'managed-block-edited');
  cover(9);
});

test('guard: identity is not carried across strategy, transform or source path changes', () => {
  const variants = [
    { strategy: 'flatten-copy' },
    { contentTransform: 'opencode-home-config-merge' },
    { sourceRelativePath: 'manifests/install-assets/other.md' },
  ];
  for (const variant of variants) {
    const root = tempDir('agents-block-guard-variant-');
    const destinationPath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
    const previous = recordedBlockOperation(destinationPath, `${CANONICAL_BLOCK}\nowner\n`);
    guardState(root, [previous], root);
    const operation = { ...blockOperation(destinationPath), ...variant };
    const result = runGuard(root, guardMigration(operation));
    const final = stateOperation(result, destinationPath);
    if (variant.contentTransform) {
      // Not a block operation any more: the generic path applies.
      assert.ok(final === undefined || final.managedBlock === undefined);
    } else {
      assert.strictEqual(final.managedBlock, undefined, `not carried for ${JSON.stringify(variant)}`);
    }
  }
});

test('guard: carry never resurrects a previous conflict marker', () => {
  const root = tempDir('agents-block-guard-marker-');
  const destinationPath = writeFile(root, 'AGENTS.md', `${CANONICAL_BLOCK}\nowner\n`);
  const previous = recordedBlockOperation(destinationPath, `${CANONICAL_BLOCK}\nowner\n`, {
    managedBlockConflict: 'managed-block-edited',
  });
  guardState(root, [previous], root);
  const result = runGuard(root, guardMigration(blockOperation(destinationPath)));
  assert.strictEqual(stateOperation(result, destinationPath).managedBlockConflict, undefined);
});

// --- Completeness --------------------------------------------------------

test('DC-08 completeness: every matrix row has at least one assertion', () => {
  const uncovered = [...dc08Hits.entries()].filter(([, hits]) => hits === 0)
    .map(([row]) => `${row} (${DC08_ROWS.get(row)})`);
  assert.deepStrictEqual(uncovered, [], `uncovered DC-08 rows: ${uncovered.join(', ')}`);
});

cleanupAll();

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exitCode = 1;
}
