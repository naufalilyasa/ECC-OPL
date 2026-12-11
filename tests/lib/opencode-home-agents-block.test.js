/**
 * Integration tests for the managed OpenCode AGENTS.md discovery block:
 * plan -> preview -> apply -> no-op reinstall -> block upgrade -> repair ->
 * uninstall, atomic publication, snapshot rejection, mode preservation,
 * failure-checkpoint ledger truthfulness and rollback.
 *
 * Run with: node tests/lib/opencode-home-agents-block.test.js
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
  describeManagedBlockRecord,
  hasManagedBlockRecord,
  isManagedBlockOperation,
  mergeManagedBlock,
  parseManagedBlock,
  readAgentsBlockSnapshot,
  renderManagedBlock,
} = require('../../scripts/lib/install/agents-block');
const { applyInstallPlan, previewInstallPlan, writeAgentsBlockAtomic } = require('../../scripts/lib/install/apply');
const { createInstallPlanFromRequest } = require('../../scripts/lib/install/runtime');
const {
  buildDoctorReport,
  repairInstalledStates,
  uninstallInstalledStates,
} = require('../../scripts/lib/install-lifecycle');

const REPO_ROOT = path.join(__dirname, '..', '..');
const TEMPLATE_BODY = fs.readFileSync(
  path.join(REPO_ROOT, 'manifests', 'install-assets', 'opencode-agents-discovery-block.md'),
  'utf8'
);
const CANONICAL_BLOCK = renderManagedBlock(TEMPLATE_BODY);
const OWNER_CONTENT = 'owner line\r\n[plan](commands/plan.md)\r\nno trailing newline';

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
    console.log(`     ${error.stack ? error.stack.split('\n').slice(0, 4).join('\n     ') : error.message}`);
  }
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

const tempDirs = [];

function tempHome(prefix = 'opencode-agents-block-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function cleanupAll() {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function planFor(root) {
  return createInstallPlanFromRequest(
    { mode: 'manifest', target: 'opencode', moduleIds: ['platform-configs'] },
    {
      sourceRoot: REPO_ROOT,
      homeDir: root,
      projectRoot: root,
      env: { OPENCODE_CONFIG_DIR: root },
      exemptValidationCodes: ['opencode-plugin-not-built'],
    }
  );
}

function lifecycleOptions(root) {
  return {
    repoRoot: REPO_ROOT,
    homeDir: root,
    projectRoot: root,
    env: { OPENCODE_CONFIG_DIR: root },
    targets: ['opencode'],
  };
}

function agentsPath(root) {
  return path.join(root, 'AGENTS.md');
}

function installStatePath(root) {
  return path.join(root, 'ecc-install-state.json');
}

function blockPlanOperations(plan) {
  return (plan.operations || []).filter(isManagedBlockOperation);
}

function blockOperation(plan) {
  const operations = blockPlanOperations(plan);
  assert.strictEqual(operations.length, 1, 'exactly one AGENTS.md block operation');
  return operations[0];
}

function readAgents(root) {
  return fs.readFileSync(agentsPath(root), 'utf8');
}

function treeSnapshot(root) {
  const entries = new Map();
  const walk = dir => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(entryPath);
      } else if (entry.isFile()) {
        const stat = fs.statSync(entryPath);
        entries.set(path.relative(root, entryPath), {
          ino: String(stat.ino),
          size: stat.size,
          digest: sha256(fs.readFileSync(entryPath)),
        });
      }
    }
  };
  walk(root);
  return entries;
}

function recordedOperation(root, destinationPath = agentsPath(root)) {
  const state = JSON.parse(fs.readFileSync(installStatePath(root), 'utf8'));
  return state.operations.find(operation => operation.destinationPath === destinationPath);
}

// --- Plan surface ---------------------------------------------------------

test('the plan carries exactly one AGENTS.md block operation targeting the home root', () => {
  const root = tempHome();
  const plan = planFor(root);
  const operation = blockOperation(plan);
  assert.strictEqual(operation.destinationPath, agentsPath(root));
  assert.strictEqual(operation.contentTransform, 'opencode-home-agents-block-merge');
  assert.strictEqual(operation.ownership, 'managed');
  // The home config op keeps the owner's AGENTS.md entry alongside the ECC policy path.
  const configOperation = plan.operations.find(candidate => (
    candidate.destinationPath === path.join(root, 'opencode.json')
  ));
  assert.ok(configOperation, 'home config operation is planned');
});

// --- Preview --------------------------------------------------------------

test('preview is read-only: no file is created or changed', () => {
  const root = tempHome();
  fs.mkdirSync(root, { recursive: true });
  const before = treeSnapshot(root);
  const preview = previewInstallPlan(planFor(root));
  assert.strictEqual(preview.applied, false);
  assert.deepStrictEqual(treeSnapshot(root), before);
});

// --- Apply ----------------------------------------------------------------

test('apply creates a managed block-only AGENTS.md and records its identity', () => {
  const root = tempHome();
  const result = applyInstallPlan(planFor(root));
  assert.strictEqual(result.applied, true);
  const content = readAgents(root);
  assert.ok(content.startsWith(BEGIN_MARKER));
  assert.ok(content.endsWith(END_MARKER));
  const record = recordedOperation(root);
  assert.strictEqual(record.ownership, 'managed');
  assert.strictEqual(record.managedBlock.format, MANAGED_BLOCK_FORMAT);
  assert.strictEqual(record.managedBlock.blockSha256, parseManagedBlock(content).blockSha256);
  assert.strictEqual(record.contentSha256, sha256(content));
});

test('apply on a pre-existing owner file preserves every owner byte and records shared', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  const result = applyInstallPlan(planFor(root));
  assert.strictEqual(result.applied, true);
  assert.strictEqual(readAgents(root), `${CANONICAL_BLOCK}\n${OWNER_CONTENT}`);
  const record = recordedOperation(root);
  assert.strictEqual(record.ownership, 'shared');
  assert.strictEqual(record.managedBlock.separator, '\n');
  assert.strictEqual(record.managedBlock.position, 0);
  assert.strictEqual(record.managedBlock.ownerSha256, sha256(OWNER_CONTENT));
  assert.ok(readAgents(root).includes('[plan](commands/plan.md)'),
    'an owner markdown link outside the markers is not rewritten');
  const homeConfig = JSON.parse(fs.readFileSync(path.join(root, 'opencode.json'), 'utf8'));
  assert.ok(homeConfig.instructions.includes('AGENTS.md'),
    'the owner AGENTS.md instruction entry survives');
  assert.ok(homeConfig.instructions.includes(path.join(root, 'instructions', 'ECC-COMMON.md')),
    'the absolute ECC-COMMON path is added once');
});

test('apply preserves the file mode of an existing owner AGENTS.md', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  fs.chmodSync(agentsPath(root), 0o640);
  applyInstallPlan(planFor(root));
  assert.strictEqual(fs.statSync(agentsPath(root)).mode & 0o777, 0o640);
});

test('reinstall is a byte-identical no-op: no write, stable ledger record', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  const before = readAgentsBlockSnapshot(agentsPath(root));
  const beforeRecord = recordedOperation(root).managedBlock;
  applyInstallPlan(planFor(root));
  const after = readAgentsBlockSnapshot(agentsPath(root));
  assert.strictEqual(after.ino, before.ino, 'the file was not replaced');
  assert.ok(after.raw.equals(before.raw));
  assert.deepStrictEqual(recordedOperation(root).managedBlock, beforeRecord);
});

test('block-only upgrade changes the block region and leaves owner bytes identical', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  // Simulate an older installed template by rewriting the block and the ledger.
  const previous = mergeManagedBlock(OWNER_CONTENT, `${TEMPLATE_BODY}\nold line\n`);
  fs.writeFileSync(agentsPath(root), previous.content);
  const state = JSON.parse(fs.readFileSync(installStatePath(root), 'utf8'));
  const index = state.operations.findIndex(op => op.destinationPath === agentsPath(root));
  state.operations[index] = {
    ...state.operations[index],
    contentSha256: sha256(previous.content),
    managedBlock: describeManagedBlockRecord(previous.content),
  };
  fs.writeFileSync(installStatePath(root), `${JSON.stringify(state, null, 2)}\n`);
  const ownerBefore = previous.ownerSha256;
  applyInstallPlan(planFor(root));
  const after = readAgents(root);
  assert.strictEqual(after, `${CANONICAL_BLOCK}\n${OWNER_CONTENT}`);
  assert.strictEqual(parseManagedBlock(after).ownerSha256, ownerBefore);
  assert.strictEqual(ownerBefore, sha256(OWNER_CONTENT));
});

test('a concurrent owner edit after preflight is rejected before rename, edit preserved', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  let editedContent = null;
  assert.throws(() => applyInstallPlan(planFor(root), {
    beforeOperationWrite({ operation }) {
      if (isManagedBlockOperation(operation)) {
        editedContent = `${readAgents(root)}concurrent edit\n`;
        fs.writeFileSync(operation.destinationPath, editedContent);
      }
    },
  }), /AGENTS\.md changed during install/);
  assert.strictEqual(readAgents(root), editedContent, 'the concurrent edit is preserved');
  const stateText = fs.existsSync(installStatePath(root))
    ? fs.readFileSync(installStatePath(root), 'utf8')
    : '{}';
  const claimed = JSON.parse(stateText).operations
    .filter(operation => operation.destinationPath === agentsPath(root));
  assert.ok(claimed.every(operation => !operation.managedBlock),
    'no ledger entry claims the block that was never published');
});

// --- Ledger failure and rollback ------------------------------------------

test('a ledger write failure restores the prior owner bytes and claims nothing', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  const before = fs.readFileSync(agentsPath(root));
  assert.throws(() => applyInstallPlan(planFor(root), {
    beforeInstallStateWrite() {
      // Fail only after the block is on disk, so the rollback is exercised.
      if (fs.existsSync(agentsPath(root)) && readAgents(root).startsWith(BEGIN_MARKER)) {
        throw new Error('injected ledger failure');
      }
    },
  }), /injected ledger failure/);
  assert.ok(fs.readFileSync(agentsPath(root)).equals(before), 'owner file is byte-identical');
  const stateText = fs.existsSync(installStatePath(root))
    ? fs.readFileSync(installStatePath(root), 'utf8')
    : '';
  assert.ok(!stateText.includes('managedBlock'), 'no checkpoint claims the rolled-back block');
});

test('rollback reports rollback-unrecovered instead of clobbering a concurrent edit', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  const concurrent = `${CANONICAL_BLOCK}\n${OWNER_CONTENT}\nconcurrent owner edit\n`;
  assert.throws(() => applyInstallPlan(planFor(root), {
    beforeInstallStateWrite() {
      if (fs.existsSync(agentsPath(root)) && readAgents(root).startsWith(BEGIN_MARKER)) {
        fs.writeFileSync(agentsPath(root), concurrent);
        throw new Error('injected ledger failure after concurrent edit');
      }
    },
  }), /rollback-unrecovered/);
  assert.strictEqual(readAgents(root), concurrent, 'the concurrent edit is preserved');
});

test('a write failure after staging leaves the prior bytes intact', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  const before = fs.readFileSync(agentsPath(root));
  const originalRename = fs.renameSync;
  let failedRename = false;
  fs.renameSync = (from, to) => {
    if (!failedRename && String(to).endsWith('AGENTS.md')) {
      failedRename = true;
      throw new Error('injected rename failure');
    }
    return originalRename(from, to);
  };
  try {
    assert.throws(() => applyInstallPlan(planFor(root)), /injected rename failure/);
  } finally {
    fs.renameSync = originalRename;
  }
  assert.ok(failedRename, 'the block rename was injected');
  assert.ok(fs.readFileSync(agentsPath(root)).equals(before), 'old bytes survive a failed publication');
});

test('publication rejects an owner change between snapshot and write', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  const snapshot = readAgentsBlockSnapshot(agentsPath(root));
  const changed = `${OWNER_CONTENT}\nowner change\n`;
  fs.writeFileSync(agentsPath(root), changed);
  assert.throws(() => writeAgentsBlockAtomic(agentsPath(root), 'new block\n', snapshot),
    /AGENTS\.md changed during install/);
  assert.strictEqual(readAgents(root), changed, 'the owner change is preserved');
});

test('a restrictive umask never changes the requested AGENTS.md mode', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  fs.chmodSync(agentsPath(root), 0o640);
  let previousUmask = process.umask(0o077);
  try {
    applyInstallPlan(planFor(root));
  } finally {
    process.umask(previousUmask);
  }
  assert.strictEqual(fs.statSync(agentsPath(root)).mode & 0o777, 0o640);

  const freshRoot = tempHome();
  previousUmask = process.umask(0o077);
  try {
    applyInstallPlan(planFor(freshRoot));
  } finally {
    process.umask(previousUmask);
  }
  assert.strictEqual(fs.statSync(agentsPath(freshRoot)).mode & 0o777, 0o644);
});

test('rollback restores the prior mode under a restrictive umask', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  fs.chmodSync(agentsPath(root), 0o640);
  const previousUmask = process.umask(0o077);
  try {
    assert.throws(() => applyInstallPlan(planFor(root), {
      beforeInstallStateWrite() {
        if (fs.existsSync(agentsPath(root)) && readAgents(root).startsWith(BEGIN_MARKER)) {
          throw new Error('injected ledger failure');
        }
      },
    }), /injected ledger failure/);
  } finally {
    process.umask(previousUmask);
  }
  assert.strictEqual(fs.statSync(agentsPath(root)).mode & 0o777, 0o640);
  assert.strictEqual(readAgents(root), OWNER_CONTENT);
});

// --- Doctor ---------------------------------------------------------------

test('doctor reports ok after an owner-region edit and drifted after an inside-block edit', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));

  fs.writeFileSync(agentsPath(root), `${readAgents(root)}\nowner addition\n`);
  let report = buildDoctorReport(lifecycleOptions(root));
  let result = report.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(result.issues.filter(issue => /managed file/.test(issue.message)).length, 0,
    'owner-region edit is not drift');

  fs.writeFileSync(agentsPath(root), mergeManagedBlock(readAgents(root), 'edited body').content);
  report = buildDoctorReport(lifecycleOptions(root));
  result = report.results.find(entry => entry.adapter.target === 'opencode');
  assert.ok(result.issues.some(issue => issue.code === 'drifted-managed-files'),
    'inside-block edit is drift');
});

// --- Repair ---------------------------------------------------------------

test('a healthy recorded shared block repairs as ok and keeps its record', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  const before = recordedOperation(root).managedBlock;
  const repair = repairInstalledStates(lifecycleOptions(root));
  const result = repair.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(result.status, 'ok', `expected ok, got ${result.status}: ${result.error || ''}`);
  assert.deepStrictEqual(result.plannedRepairs, []);
  assert.strictEqual(hasManagedBlockRecord(recordedOperation(root)), true);
  assert.deepStrictEqual(recordedOperation(root).managedBlock, before);
});

test('repair recreates a managed file the owner deleted and refreshes the record', () => {
  const root = tempHome();
  applyInstallPlan(planFor(root));
  fs.rmSync(agentsPath(root));
  const dryRun = repairInstalledStates({ ...lifecycleOptions(root), dryRun: true });
  const dryResult = dryRun.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(dryResult.status, 'planned');
  assert.ok(dryResult.plannedRepairs.includes(agentsPath(root)));
  assert.ok(!fs.existsSync(agentsPath(root)), 'dry-run writes nothing');

  const repair = repairInstalledStates(lifecycleOptions(root));
  const result = repair.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(result.status, 'repaired', `expected repaired, got ${result.status}: ${result.error || ''}`);
  assert.ok(fs.existsSync(agentsPath(root)));
  assert.strictEqual(fs.statSync(agentsPath(root)).mode & 0o777, 0o644);
  assert.strictEqual(hasManagedBlockRecord(recordedOperation(root)), true);
  assert.strictEqual(recordedOperation(root).managedBlock.blockSha256,
    parseManagedBlock(readAgents(root)).blockSha256);
});

test('repair refuses an inside-block edit, keeps the record and the marker, dry-run lists nothing', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  const edited = mergeManagedBlock(readAgents(root), 'edited body').content;
  fs.writeFileSync(agentsPath(root), edited);
  // A reinstall detects the edit, retains the record and persists the marker.
  applyInstallPlan(planFor(root));
  assert.strictEqual(recordedOperation(root).managedBlockConflict, 'managed-block-edited');

  const dryRun = repairInstalledStates({ ...lifecycleOptions(root), dryRun: true });
  const dryResult = dryRun.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(dryResult.status, 'error');
  assert.ok(!dryResult.plannedRepairs.includes(agentsPath(root)));

  const repair = repairInstalledStates(lifecycleOptions(root));
  const result = repair.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(result.status, 'error');
  assert.strictEqual(readAgents(root), edited, 'the edited file is untouched');
  const record = recordedOperation(root);
  assert.ok(record, 'AGENTS.md stays in the ledger');
  assert.strictEqual(record.managedBlockConflict, 'managed-block-edited');
  assert.ok(record.managedBlock, 'the block identity is retained');
});

test('repair refuses a block record without identity', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  const state = JSON.parse(fs.readFileSync(installStatePath(root), 'utf8'));
  const index = state.operations.findIndex(op => op.destinationPath === agentsPath(root));
  delete state.operations[index].managedBlock;
  fs.writeFileSync(installStatePath(root), `${JSON.stringify(state, null, 2)}\n`);
  const repair = repairInstalledStates(lifecycleOptions(root));
  const result = repair.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(result.status, 'error');
});

// --- Conflict recovery ----------------------------------------------------

test('a restored canonical block clears the marker on install and repairs as ok', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  const canonical = readAgents(root);
  fs.writeFileSync(agentsPath(root), mergeManagedBlock(canonical, 'edited body').content);
  applyInstallPlan(planFor(root));
  assert.strictEqual(recordedOperation(root).managedBlockConflict, 'managed-block-edited');

  fs.writeFileSync(agentsPath(root), canonical);
  applyInstallPlan(planFor(root));
  assert.strictEqual(recordedOperation(root).managedBlockConflict, undefined);
  assert.strictEqual(recordedOperation(root).managedBlock.blockSha256,
    parseManagedBlock(canonical).blockSha256);
  assert.strictEqual(recordedOperation(root).contentSha256, sha256(canonical));

  const repair = repairInstalledStates(lifecycleOptions(root));
  const result = repair.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(result.status, 'ok', `expected ok, got ${result.status}: ${result.error || ''}`);
});

test('a deleted block after a recorded conflict is recreated by repair and the marker clears', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  fs.writeFileSync(agentsPath(root), mergeManagedBlock(readAgents(root), 'edited body').content);
  applyInstallPlan(planFor(root));
  assert.strictEqual(recordedOperation(root).managedBlockConflict, 'managed-block-edited');

  fs.rmSync(agentsPath(root));
  const repair = repairInstalledStates(lifecycleOptions(root));
  const result = repair.results.find(entry => entry.adapter.target === 'opencode');
  assert.strictEqual(result.status, 'repaired', `expected repaired, got ${result.status}: ${result.error || ''}`);
  assert.ok(fs.existsSync(agentsPath(root)));
  assert.strictEqual(recordedOperation(root).managedBlockConflict, undefined);
  assert.strictEqual(recordedOperation(root).managedBlock.blockSha256,
    parseManagedBlock(readAgents(root)).blockSha256);
});

test('an unrecorded ECC-shaped block is never adopted', () => {
  const root = tempHome();
  const original = `${CANONICAL_BLOCK}\nowner\n`;
  fs.writeFileSync(agentsPath(root), original);
  const result = applyInstallPlan(planFor(root));
  assert.ok(result.warnings.some(warning => /without ownership evidence/.test(warning)));
  assert.strictEqual(readAgents(root), original);
  const state = JSON.parse(fs.readFileSync(installStatePath(root), 'utf8'));
  assert.strictEqual(
    state.operations.find(operation => operation.destinationPath === agentsPath(root)),
    undefined
  );
});

// --- Uninstall ------------------------------------------------------------

test('uninstall restores the exact owner bytes and mode, then drops the ledger', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  fs.chmodSync(agentsPath(root), 0o640);
  applyInstallPlan(planFor(root));
  const result = uninstallInstalledStates(lifecycleOptions(root));
  const entry = result.results.find(candidate => candidate.adapter.target === 'opencode');
  assert.strictEqual(entry.status, 'uninstalled', JSON.stringify(entry));
  assert.strictEqual(readAgents(root), OWNER_CONTENT);
  assert.strictEqual(fs.statSync(agentsPath(root)).mode & 0o777, 0o640);
});

test('uninstall removes a block-only managed AGENTS.md entirely', () => {
  const root = tempHome();
  applyInstallPlan(planFor(root));
  const result = uninstallInstalledStates(lifecycleOptions(root));
  const entry = result.results.find(candidate => candidate.adapter.target === 'opencode');
  assert.strictEqual(entry.status, 'uninstalled', JSON.stringify(entry));
  assert.ok(!fs.existsSync(agentsPath(root)));
});

test('uninstall retains an edited block as partial, never as a generic error', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  const edited = mergeManagedBlock(readAgents(root), 'edited body').content;
  fs.writeFileSync(agentsPath(root), edited);
  const result = uninstallInstalledStates(lifecycleOptions(root));
  const entry = result.results.find(candidate => candidate.adapter.target === 'opencode');
  assert.strictEqual(entry.status, 'partial', JSON.stringify(entry));
  assert.strictEqual(readAgents(root), edited);
});

test('uninstall retains a symlinked AGENTS.md as partial', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  const victim = path.join(root, 'victim.md');
  fs.writeFileSync(victim, 'victim\n');
  fs.rmSync(agentsPath(root));
  fs.symlinkSync(victim, agentsPath(root), 'file');
  const result = uninstallInstalledStates(lifecycleOptions(root));
  const entry = result.results.find(candidate => candidate.adapter.target === 'opencode');
  assert.strictEqual(entry.status, 'partial', JSON.stringify(entry));
  assert.ok(fs.lstatSync(agentsPath(root)).isSymbolicLink());
});

test('uninstall dry-run lists only a valid recorded block as a planned removal', () => {
  const root = tempHome();
  fs.writeFileSync(agentsPath(root), OWNER_CONTENT);
  applyInstallPlan(planFor(root));
  let dryRun = uninstallInstalledStates({ ...lifecycleOptions(root), dryRun: true });
  let entry = dryRun.results.find(candidate => candidate.adapter.target === 'opencode');
  assert.ok(entry.plannedRemovals.includes(agentsPath(root)));
  assert.match(entry.warning, /will be removed from the file/);

  const edited = mergeManagedBlock(readAgents(root), 'edited body').content;
  fs.writeFileSync(agentsPath(root), edited);
  dryRun = uninstallInstalledStates({ ...lifecycleOptions(root), dryRun: true });
  entry = dryRun.results.find(candidate => candidate.adapter.target === 'opencode');
  assert.ok(!entry.plannedRemovals.includes(agentsPath(root)));
  assert.match(entry.warning, /will be retained/);
  assert.strictEqual(readAgents(root), edited, 'dry-run is non-mutating');
});

cleanupAll();

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exitCode = 1;
}
