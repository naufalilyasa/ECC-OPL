'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const {
  ADOPTION_CONSENT,
  ADOPTION_MANIFEST,
  adoptApprovalOriginal,
  inspectAdoptions,
  rollbackApprovalAdoption,
} = require('../../scripts/lib/install/approval-migration');
const { createInstallPlanFromRequest } = require('../../scripts/lib/install/runtime');
const { applyInstallPlan } = require('../../scripts/lib/install/apply');
const { prepareUserOwnedFileGuard } = require('../../scripts/lib/install/ownership-guard');

const SOURCE_ROOT = path.resolve(__dirname, '../..');

const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const readUtf8 = filePath => fs.readFileSync(filePath, 'utf8');

const PREFLIGHT_ENTRY = ADOPTION_MANIFEST.find(entry => entry.id === 'approval-preflight-plan');
const GATE_ENTRY = ADOPTION_MANIFEST.find(entry => entry.id === 'approval-workflow-gate');
const WORKFLOW_STATE_RELATIVE = path.join('scripts', 'lib', 'workflow-state.js');

// Canonicalize the temp root: on macOS os.tmpdir() reports /var/... while the
// path-safety helpers resolve through /private/var, so every expected path in
// these fixtures must use the same real root the module computes.
function tempHome(t) {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-adoption-'));
  const home = fs.realpathSync(raw);
  t.after(() => fs.rmSync(raw, { recursive: true, force: true }));
  return home;
}

function buildPlan(home) {
  const targetRoot = path.join(home, '.config/opencode');
  return {
    adapter: { id: 'opencode-home', target: 'opencode', kind: 'home' },
    targetRoot,
    installStatePath: path.join(targetRoot, 'ecc-install-state.json'),
    sourceRoot: SOURCE_ROOT,
    request: {
      profile: null,
      modules: ['shared-script-utils'],
      includeComponents: [],
      excludeComponents: [],
      legacyLanguages: [],
      legacyMode: false,
      hookConsent: 'declined',
    },
    resolution: { selectedModules: ['shared-script-utils'], skippedModules: [] },
    source: { repoVersion: null, repoCommit: null, manifestVersion: 1 },
  };
}

function installRequest() {
  return {
    mode: 'manifest',
    target: 'opencode',
    profileId: null,
    moduleIds: ['shared-script-utils'],
    includeComponentIds: [],
    excludeComponentIds: [],
    hookConsent: 'declined',
  };
}

function installerOptions(home) {
  return { sourceRoot: SOURCE_ROOT, homeDir: home, projectRoot: home, env: {} };
}

function destinationPath(plan, entry) {
  return path.join(plan.targetRoot, entry.destinationRelativePath);
}

function writeOriginal(plan, entry, bytes) {
  const destination = destinationPath(plan, entry);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, bytes);
  return destination;
}

function recordedOperation(plan, destination) {
  const state = JSON.parse(fs.readFileSync(plan.installStatePath, 'utf8'));
  return state.operations.find(operation => (
    operation.destinationPath && path.resolve(operation.destinationPath) === path.resolve(destination)
  ));
}

test('adoption without explicit consent is refused and preserves the original', t => {
  const plan = buildPlan(tempHome(t));
  const original = 'original preflight bytes\n';
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, original);
  const digest = sha256(Buffer.from(original));

  assert.throws(() => adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: digest,
    consent: 'enabled',
  }), /explicit consent is required/);
  assert.throws(() => adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: digest,
  }), /explicit consent is required/);
  assert.equal(readUtf8(destination), original);
  assert.equal(fs.existsSync(plan.installStatePath), false);
});

test('adoption refuses an original whose bytes do not match the expected digest', t => {
  const plan = buildPlan(tempHome(t));
  const original = 'owner-modified preflight\n';
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, original);

  assert.throws(() => adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: sha256(Buffer.from('something else\n')),
    consent: ADOPTION_CONSENT,
  }), /does not match the expected digest/);
  assert.equal(readUtf8(destination), original);
  assert.equal(inspectAdoptions(plan).find(entry => entry.id === PREFLIGHT_ENTRY.id).status, 'unmanaged');
});

test('adoption validates the expected original digest, preserves a backup, installs the candidate and records ownership', t => {
  const plan = buildPlan(tempHome(t));
  const candidate = fs.readFileSync(path.join(SOURCE_ROOT, PREFLIGHT_ENTRY.sourceRelativePath));
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, candidate);
  const originalDigest = sha256(candidate);

  const result = adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: originalDigest,
    consent: ADOPTION_CONSENT,
  });

  assert.equal(result.status, 'adopted');
  assert.equal(result.originalSha256, originalDigest);
  assert.equal(result.candidateSha256, sha256(candidate));
  assert.equal(readUtf8(destination), candidate.toString());
  assert.equal(fs.readFileSync(result.backupPath).equals(candidate), true);
  const operation = recordedOperation(plan, destination);
  assert.equal(operation.ownership, 'managed');
  assert.equal(operation.contentSha256, sha256(candidate));
  assert.equal(inspectAdoptions(plan).find(entry => entry.id === PREFLIGHT_ENTRY.id).status, 'adopted');
});

test('adoption is idempotent and reports already-adopted without rewriting', t => {
  const plan = buildPlan(tempHome(t));
  const candidate = fs.readFileSync(path.join(SOURCE_ROOT, PREFLIGHT_ENTRY.sourceRelativePath));
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, candidate);
  const options = {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: sha256(candidate),
    consent: ADOPTION_CONSENT,
  };

  const first = adoptApprovalOriginal(plan, options);
  const before = fs.statSync(destination).mtimeMs;
  const second = adoptApprovalOriginal(plan, options);
  assert.equal(first.status, 'adopted');
  assert.equal(second.status, 'already-adopted');
  assert.equal(second.backupPath, first.backupPath);
  assert.equal(fs.statSync(destination).mtimeMs, before);
  assert.equal(fs.readdirSync(path.join(plan.targetRoot, '.ecc-adoption/backup')).length, 1);
});

test('rollback restores the preserved original and clears recorded ownership', t => {
  const plan = buildPlan(tempHome(t));
  const original = Buffer.from('original preflight bytes\n');
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, original);
  const result = adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: sha256(original),
    consent: ADOPTION_CONSENT,
  });
  assert.equal(readUtf8(destination), fs.readFileSync(
    path.join(SOURCE_ROOT, PREFLIGHT_ENTRY.sourceRelativePath)
  ).toString());

  const rolledBack = rollbackApprovalAdoption(plan, { adoptionId: PREFLIGHT_ENTRY.id });
  assert.equal(rolledBack.status, 'rolled-back');
  assert.equal(rolledBack.restoredSha256, sha256(original));
  assert.equal(fs.readFileSync(destination).equals(original), true);
  assert.equal(fs.existsSync(result.backupPath), false);
  assert.equal(recordedOperation(plan, destination), undefined);
  assert.equal(inspectAdoptions(plan).find(entry => entry.id === PREFLIGHT_ENTRY.id).status, 'unmanaged');
});

test('rollback preserves an adopted file the user edited after adoption', t => {
  const plan = buildPlan(tempHome(t));
  const original = Buffer.from('original preflight bytes\n');
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, original);
  adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: sha256(original),
    consent: ADOPTION_CONSENT,
  });
  fs.writeFileSync(destination, 'user edit after adoption\n');

  assert.throws(() => rollbackApprovalAdoption(plan, { adoptionId: PREFLIGHT_ENTRY.id }),
    /was modified after adoption and was preserved/);
  assert.equal(readUtf8(destination), 'user edit after adoption\n');
});

test('adoption leaves unrelated user files untouched', t => {
  const plan = buildPlan(tempHome(t));
  const unrelated = path.join(plan.targetRoot, 'scripts/lib/utils.js');
  fs.mkdirSync(path.dirname(unrelated), { recursive: true });
  fs.writeFileSync(unrelated, 'user util bytes\n');

  writeOriginal(plan, PREFLIGHT_ENTRY, Buffer.from('original preflight bytes\n'));
  adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: sha256(Buffer.from('original preflight bytes\n')),
    consent: ADOPTION_CONSENT,
  });
  assert.equal(readUtf8(unrelated), 'user util bytes\n');
  assert.equal(fs.existsSync(
    path.join(plan.targetRoot, '.ecc-adoption/backup/scripts/lib/utils.js')
  ), false);
});

test('workflow gate adoption requires the workflow-state dependency to already be managed', t => {
  const plan = buildPlan(tempHome(t));
  const candidate = fs.readFileSync(path.join(SOURCE_ROOT, GATE_ENTRY.sourceRelativePath));
  writeOriginal(plan, GATE_ENTRY, candidate);

  assert.throws(() => adoptApprovalOriginal(plan, {
    adoptionId: GATE_ENTRY.id,
    expectedOriginalSha256: sha256(candidate),
    consent: ADOPTION_CONSENT,
  }), /required dependency .* is not recorded as ECC-managed/);
  assert.equal(readUtf8(destinationPath(plan, GATE_ENTRY)), candidate.toString());
  assert.equal(fs.existsSync(plan.installStatePath), false);
});

test('adopted preflight is updateable by the installer ownership guard, not skipped as user-owned', t => {
  const plan = buildPlan(tempHome(t));
  const candidate = fs.readFileSync(path.join(SOURCE_ROOT, PREFLIGHT_ENTRY.sourceRelativePath));
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, candidate);
  adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: sha256(candidate),
    consent: ADOPTION_CONSENT,
  });

  // The installer ownership guard refuses an unmanaged destination but must
  // treat an adopted, digest-matching destination as ordinary managed content.
  const migration = prepareUserOwnedFileGuard(plan, {
    appliedOperations: [{
      kind: 'copy-file',
      moduleId: 'shared-script-utils',
      sourceRelativePath: PREFLIGHT_ENTRY.sourceRelativePath,
      destinationPath: destination,
      strategy: 'copy-file',
      ownership: 'managed',
      scaffoldOnly: false,
      contentSha256: sha256(candidate),
    }],
  });
  assert.equal((migration.skippedOperations || []).length, 0);
  assert.equal((migration.warnings || []).some(warning => /Preserved|Skipped user-owned/.test(warning)), false);
});

test('unrelated unmanaged originals are still refused by the ordinary installer', t => {
  const home = tempHome(t);
  const plan = buildPlan(home);
  const original = 'owner-owned\n';
  const destination = writeOriginal(plan, PREFLIGHT_ENTRY, original);
  assert.throws(() => adoptApprovalOriginal(plan, {
    adoptionId: PREFLIGHT_ENTRY.id,
    expectedOriginalSha256: sha256(Buffer.from('not the original\n')),
    consent: ADOPTION_CONSENT,
  }), /does not match the expected digest/);

  assert.throws(() => applyInstallPlan(
    createInstallPlanFromRequest(installRequest(), installerOptions(home))
  ), /unowned or edited/i);
  assert.equal(readUtf8(destination), original);
});

test('adopted gate survives an ordinary shared-script-utils reinstall', t => {
  const home = tempHome(t);
  const plan = buildPlan(home);
  const candidate = fs.readFileSync(path.join(SOURCE_ROOT, GATE_ENTRY.sourceRelativePath));
  const request = { ...installRequest(), moduleIds: ['shared-script-utils', 'hooks-runtime'], hookConsent: 'enabled' };

  // Establish the managed workflow-state dependency the gate needs, then plant
  // the unmanaged gate original and adopt it. Hook consent is enabled because a
  // declined install deliberately refuses to deactivate an unowned plugin.
  applyInstallPlan(createInstallPlanFromRequest(request, installerOptions(home)));
  writeOriginal(plan, GATE_ENTRY, candidate);
  adoptApprovalOriginal(plan, {
    adoptionId: GATE_ENTRY.id,
    expectedOriginalSha256: sha256(candidate),
    consent: ADOPTION_CONSENT,
  });

  // The gate is not a path any ordinary module plans, so its adoption must not
  // be mistaken for a dropped file and unlinked by stale reconciliation.
  applyInstallPlan(createInstallPlanFromRequest(request, installerOptions(home)));
  assert.equal(fs.existsSync(destinationPath(plan, GATE_ENTRY)), true);
  assert.equal(readUtf8(destinationPath(plan, GATE_ENTRY)), candidate.toString());
  assert.equal(recordedOperation(plan, destinationPath(plan, GATE_ENTRY)).ownership, 'managed');
});

test('every manifest entry exposes its destination and classification for the opencode target', t => {
  const plan = buildPlan(tempHome(t));
  const descriptions = inspectAdoptions(plan);
  assert.deepEqual(descriptions.map(entry => entry.id), ADOPTION_MANIFEST.map(entry => entry.id));
  const gate = descriptions.find(entry => entry.id === GATE_ENTRY.id);
  assert.equal(gate.status, 'absent');
  // The OpenCode home root already is ~/.config/opencode, so plugins live at
  // <root>/plugins, not <root>/.opencode/plugins.
  assert.equal(gate.destinationPath, path.join(plan.targetRoot, 'plugins', 'workflow-gate.ts'));
  assert.equal(WORKFLOW_STATE_RELATIVE, path.join('scripts', 'lib', 'workflow-state.js'));
});
