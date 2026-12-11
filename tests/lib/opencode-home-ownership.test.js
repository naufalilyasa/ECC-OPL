/**
 * Ownership behaviour of the OpenCode home config operation.
 *
 * Covers the plan-side ownership decision and the preflight guard, which is the
 * only place a managed-file drift can still be caught before a write.
 *
 * Run with: node tests/lib/opencode-home-ownership.test.js
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { planInstallTargetScaffold } = require('../../scripts/lib/install-targets/registry');
const { prepareUserOwnedFileGuard } = require('../../scripts/lib/install/ownership-guard');

const repoRoot = path.resolve(__dirname, '../..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-home-ownership-'));
const templatePath = path.join(repoRoot, '.opencode/opencode.json');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${name}`);
    console.log(`     ${error.message}`);
  }
}

function planConfigOperation(root) {
  const scaffold = planInstallTargetScaffold({
    target: 'opencode',
    repoRoot,
    homeDir: root,
    env: { OPENCODE_CONFIG_DIR: root },
    modules: [{ id: 'platform-configs', paths: ['.opencode'] }],
    exemptValidationCodes: ['opencode-plugin-not-built'],
  });
  const operation = scaffold.operations
    .find(candidate => String(candidate.destinationPath).endsWith(`${path.sep}opencode.json`));
  assert.ok(operation, 'home config operation is planned');
  return operation;
}

function guardPlan(root, operation) {
  const installStatePath = path.join(root, 'ecc-install-state.json');
  const plan = {
    adapter: { id: 'opencode-home' },
    targetRoot: root,
    installStatePath,
  };
  const migration = { appliedOperations: [operation], bridgeState: null, finalState: null };
  return { plan, installStatePath, migration };
}

test('a fresh install records the config as managed', () => {
  const root = path.join(tmpRoot, 'fresh');
  fs.mkdirSync(root, { recursive: true });
  assert.strictEqual(planConfigOperation(root).ownership, 'managed');
});

test('a pre-existing unrecorded config is recorded as shared', () => {
  const root = path.join(tmpRoot, 'preexisting');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'opencode.json'), '{"model":"owner"}');
  assert.strictEqual(planConfigOperation(root).ownership, 'shared');
});

test('reinstall keeps managed ownership recorded by the ledger', () => {
  const root = path.join(tmpRoot, 'reinstall');
  fs.mkdirSync(root, { recursive: true });
  const configPath = path.join(root, 'opencode.json');
  fs.writeFileSync(configPath, '{"model":"owner"}');
  fs.writeFileSync(path.join(root, 'ecc-install-state.json'), JSON.stringify({
    target: { id: 'opencode-home', root, installStatePath: path.join(root, 'ecc-install-state.json') },
    operations: [{ ownership: 'managed', destinationPath: configPath }],
  }));
  assert.strictEqual(planConfigOperation(root).ownership, 'managed');
});

test('a drifted managed config is skipped at preflight, not written', () => {
  const root = path.join(tmpRoot, 'drift');
  fs.mkdirSync(root, { recursive: true });
  const configPath = path.join(root, 'opencode.json');
  fs.writeFileSync(configPath, '{"model":"edited-by-owner"}');
  const operation = {
    kind: 'copy-file',
    sourcePath: templatePath,
    destinationPath: configPath,
    ownership: 'managed',
    allowUnrecordedMerge: true,
  };
  const { plan, installStatePath, migration } = guardPlan(root, operation);
  const recordedState = {
    target: { id: 'opencode-home', root, installStatePath },
    operations: [{
      ownership: 'managed',
      destinationPath: configPath,
      contentSha256: crypto.createHash('sha256').update('{"model":"as-installed"}').digest('hex'),
    }],
  };

  const result = prepareUserOwnedFileGuard(plan, migration, recordedState);
  assert.strictEqual(result.skippedOperations.length, 1);
  assert.strictEqual(result.appliedOperations.length, 0);
  assert.match(result.warnings.join('\n'), /user-modified managed file/);
  assert.strictEqual(fs.readFileSync(configPath, 'utf8'), '{"model":"edited-by-owner"}');
});

test('a matching managed config is merged and its retired entries reported', () => {
  const root = path.join(tmpRoot, 'merge');
  fs.mkdirSync(root, { recursive: true });
  const configPath = path.join(root, 'opencode.json');
  const content = JSON.stringify({
    model: 'owner-model',
    agent: { 'intent-gate': { prompt: '{file:prompts/agents/intent-gate.txt}' } },
  });
  fs.writeFileSync(configPath, content);
  const operation = {
    kind: 'copy-file',
    sourcePath: templatePath,
    destinationPath: configPath,
    ownership: 'managed',
    contentTransform: 'opencode-home-config-merge',
    allowUnrecordedMerge: true,
  };
  const { plan, installStatePath, migration } = guardPlan(root, operation);
  const recordedState = {
    target: { id: 'opencode-home', root, installStatePath },
    operations: [{
      ownership: 'managed',
      destinationPath: configPath,
      contentSha256: crypto.createHash('sha256').update(content).digest('hex'),
    }],
  };

  const result = prepareUserOwnedFileGuard(plan, migration, recordedState);
  assert.strictEqual(result.appliedOperations.length, 1, 'the merge is not skipped');
  assert.deepStrictEqual(result.skippedOperations, undefined);
  assert.match(result.warnings.join('\n'), /Removed retired ECC registrations.*agent:intent-gate/);
});

test('an unrecorded non-merge destination is still skipped and never adopted', () => {
  const root = path.join(tmpRoot, 'unrecorded');
  fs.mkdirSync(root, { recursive: true });
  const destinationPath = path.join(root, 'other.json');
  fs.writeFileSync(destinationPath, '{"owner":true}');
  const operation = {
    kind: 'copy-file',
    sourcePath: templatePath,
    destinationPath,
    ownership: 'managed',
  };
  const { plan, migration } = guardPlan(root, operation);

  const result = prepareUserOwnedFileGuard(plan, migration, null);
  assert.strictEqual(result.skippedOperations.length, 1);
  assert.match(result.warnings.join('\n'), /Skipped user-owned file/);
});

function planHomeOperations(root, modulePaths) {
  return planInstallTargetScaffold({
    target: 'opencode',
    repoRoot,
    homeDir: root,
    env: { OPENCODE_CONFIG_DIR: root },
    modules: [{ id: 'platform-configs', paths: modulePaths }],
    exemptValidationCodes: ['opencode-plugin-not-built'],
  }).operations;
}

function blockOperations(root, modulePaths) {
  return planHomeOperations(root, modulePaths)
    .filter(operation => operation.destinationPath === path.join(root, 'AGENTS.md'));
}

test('the OpenCode home plans exactly one AGENTS.md discovery block', () => {
  const root = path.join(tmpRoot, 'agents-block');
  fs.mkdirSync(root, { recursive: true });
  const operations = blockOperations(root, ['.opencode']);
  assert.strictEqual(operations.length, 1);
  assert.ok(['copy-path', 'copy-file'].includes(operations[0].kind), 'scaffold file operation');
  assert.strictEqual(operations[0].contentTransform, 'opencode-home-agents-block-merge');
  assert.strictEqual(operations[0].ownership, 'managed');
  assert.strictEqual(operations[0].allowUnrecordedMerge, undefined);
});

test('the block is planned without a scripts source and stays before the boundary', () => {
  const root = path.join(tmpRoot, 'agents-block-no-scripts');
  fs.mkdirSync(root, { recursive: true });
  assert.strictEqual(blockOperations(root, ['.opencode']).length, 1);
  const withScripts = planHomeOperations(root, ['.opencode', 'scripts/lib/install/apply.js']);
  const blockIndex = withScripts.findIndex(operation => (
    operation.destinationPath === path.join(root, 'AGENTS.md')
  ));
  const boundaryIndex = withScripts.findIndex(operation => (
    operation.destinationPath === path.join(root, 'scripts', 'package.json')
  ));
  assert.ok(blockIndex >= 0, 'block is planned alongside scripts');
  assert.ok(boundaryIndex > blockIndex, 'the CommonJS boundary stays last');
});

test('a pre-existing AGENTS.md plans the block as shared', () => {
  const root = path.join(tmpRoot, 'agents-block-shared');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(path.join(root, 'AGENTS.md'), 'owner instructions\n');
  assert.strictEqual(blockOperations(root, ['.opencode'])[0].ownership, 'shared');
});

test('a recorded AGENTS.md ownership is kept on reinstall', () => {
  const root = path.join(tmpRoot, 'agents-block-recorded');
  fs.mkdirSync(root, { recursive: true });
  const agentsPath = path.join(root, 'AGENTS.md');
  fs.writeFileSync(agentsPath, 'owner instructions\n');
  fs.writeFileSync(path.join(root, 'ecc-install-state.json'), JSON.stringify({
    target: { id: 'opencode-home', root, installStatePath: path.join(root, 'ecc-install-state.json') },
    operations: [{ ownership: 'shared', destinationPath: agentsPath }],
  }));
  assert.strictEqual(blockOperations(root, ['.opencode'])[0].ownership, 'shared');
});

test('without .opencode no AGENTS.md block is planned', () => {
  const root = path.join(tmpRoot, 'agents-block-absent');
  fs.mkdirSync(root, { recursive: true });
  assert.strictEqual(blockOperations(root, ['rules']).length, 0);
});

console.log(`Passed: ${passed}, Failed: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
