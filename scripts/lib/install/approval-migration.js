'use strict';

/**
 * Explicit adoption/migration for unmanaged originals of managed approval
 * runtime files (the original preflight and the candidate workflow gate).
 *
 * The ownership guard (#2964) correctly refuses to overwrite a destination that
 * is not recorded in ECC install-state, so an existing unmanaged original can
 * never be upgraded to the managed candidate through an ordinary install. This
 * module is the narrow, explicit alternative for the approval runtime files
 * only: with the caller's explicit consent and a validated original digest it
 * preserves the original as a backup, installs the candidate, records managed
 * ownership in install-state, and can roll back to the preserved original.
 *
 * Everything here fails closed. Missing consent, a missing or modified
 * original, or a digest that does not match the expectation leaves the user's
 * file byte-for-byte unchanged.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const {
  createInstallState,
  readInstallState,
  writeInstallState,
} = require('../install-state');
const { assertWithinTrustedRoot } = require('../path-safety');
const { writeFileAtomic } = require('../atomic-write');
const { writeFileNoFollow } = require('./guarded-write');

const OPENCODE_TARGET = 'opencode';
const ADOPTION_SIDECAR_DIR = '.ecc-adoption';
const BACKUP_DIR_NAME = 'backup';
const CONSENT_DECISION = 'adopt';

const DIGEST_PATTERN = /^[a-f0-9]{64}$/i;

/**
 * The only files this module may adopt. Each entry names the original
 * (unmanaged) destination the user may already have, and the managed candidate
 * in the current ECC source that replaces it. The expected original digest is
 * supplied by the caller per entry and is never embedded here: a digest is
 * evidence that must be produced, not asserted.
 */
const ADOPTION_MANIFEST = Object.freeze([
  Object.freeze({
    id: 'approval-preflight-plan',
    description: 'Original unmanaged plan-preflight script',
    target: OPENCODE_TARGET,
    sourceRelativePath: 'scripts/preflight-plan.js',
    destinationRelativePath: path.join('scripts', 'preflight-plan.js'),
    ownerModuleId: 'shared-script-utils',
  }),
  Object.freeze({
    id: 'approval-workflow-gate',
    description: 'Original unmanaged workflow gate plugin',
    target: OPENCODE_TARGET,
    sourceRelativePath: '.opencode/plugins/workflow-gate.ts',
    destinationRelativePath: path.join('plugins', 'workflow-gate.ts'),
    // The gate is not a path in any ordinary install module. Tagging the
    // adoption with its own owner id keeps stale-operation reconciliation from
    // treating it as a dropped module file on later shared-script-utils runs.
    ownerModuleId: 'approval-adoption',
    // The gate imports the shared workflow-state helper through the runtime
    // scripts tree, so it may only be adopted once that dependency is already
    // present and ECC-managed. Without this the adopted gate would load against
    // a dependency ECC does not own and cannot keep fresh.
    requiresManaged: [
      {
        sourceRelativePath: 'scripts/lib/workflow-state.js',
        destinationRelativePath: path.join('scripts', 'lib', 'workflow-state.js'),
      },
      {
        sourceRelativePath: 'scripts/lib/native-confirmation.js',
        destinationRelativePath: path.join('scripts', 'lib', 'native-confirmation.js'),
      },
    ],
  }),
]);

function comparablePath(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function pathExists(filePath) {
  try {
    fs.lstatSync(filePath);
    return true;
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return false;
    }
    throw error;
  }
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function isValidDigest(value) {
  return typeof value === 'string' && DIGEST_PATTERN.test(value);
}

function assertAdoptionTarget(plan) {
  if (!plan || !plan.adapter || plan.adapter.target !== OPENCODE_TARGET) {
    throw new Error('Approval adoption is only defined for the OpenCode target.');
  }
  if (typeof plan.targetRoot !== 'string' || typeof plan.installStatePath !== 'string') {
    throw new Error('Approval adoption requires a plan targetRoot and installStatePath.');
  }
  if (typeof plan.sourceRoot !== 'string' || !path.isAbsolute(plan.sourceRoot)) {
    throw new Error('Approval adoption requires an absolute plan sourceRoot.');
  }
}

function getManifestEntry(adoptionId, plan) {
  const entry = ADOPTION_MANIFEST.find(candidate => candidate.id === adoptionId);
  if (!entry) {
    throw new Error(`Unknown approval adoption id: ${adoptionId}`);
  }
  if (entry.target !== plan.adapter.target) {
    throw new Error(`Approval adoption ${adoptionId} does not apply to the ${plan.adapter.target} target.`);
  }
  return entry;
}

function getDestinationPath(plan, entry) {
  const destination = path.join(plan.targetRoot, entry.destinationRelativePath);
  return assertWithinTrustedRoot(destination, plan.targetRoot, 'adopt approval runtime file');
}

function getSourcePath(plan, entry) {
  const source = path.join(plan.sourceRoot, entry.sourceRelativePath);
  return assertWithinTrustedRoot(source, plan.sourceRoot, 'read approval runtime candidate');
}

/**
 * The adoption receipt lives beside the install-state, inside the managed
 * target root. It is deliberately not part of the frozen install-state schema:
 * it is migration provenance, not ownership.
 */
function getAdoptionRoot(plan) {
  return assertWithinTrustedRoot(
    path.join(plan.targetRoot, ADOPTION_SIDECAR_DIR),
    plan.targetRoot,
    'resolve approval adoption sidecar'
  );
}

function getReceiptPath(plan) {
  return assertWithinTrustedRoot(
    path.join(getAdoptionRoot(plan), 'adoptions.json'),
    plan.targetRoot,
    'resolve approval adoption receipt'
  );
}

function getBackupPath(plan, entry) {
  return assertWithinTrustedRoot(
    path.join(getAdoptionRoot(plan), BACKUP_DIR_NAME, entry.destinationRelativePath),
    plan.targetRoot,
    'resolve approval adoption backup'
  );
}

function readReceipt(plan) {
  const receiptPath = getReceiptPath(plan);
  if (!pathExists(receiptPath)) {
    return { schemaVersion: 'ecc.adoption.v1', adoptions: {} };
  }
  let receipt;
  try {
    receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  } catch (error) {
    throw new Error(`Approval adoption receipt is unreadable at ${receiptPath}: ${error.message}`);
  }
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt)
    || typeof receipt.adoptions !== 'object' || receipt.adoptions === null
    || Array.isArray(receipt.adoptions)) {
    throw new Error(`Approval adoption receipt is invalid at ${receiptPath}`);
  }
  return receipt;
}

function writeReceipt(plan, receipt) {
  const receiptPath = getReceiptPath(plan);
  fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
  writeFileAtomic(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  return receiptPath;
}

/**
 * Read the current bytes of a path without following a symlink, and prove the
 * descriptor still names the file the path pointed at.
 */
function readBytesNoFollow(filePath, action) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const descriptor = fs.openSync(filePath, flags, 0o600);
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    const current = fs.lstatSync(filePath, { bigint: true });
    if (!opened.isFile() || current.isSymbolicLink() || !current.isFile()
      || opened.ino !== current.ino || opened.dev !== current.dev) {
      throw new Error(`Refusing to ${action}: the path is not a regular file: ${filePath}`);
    }
    const content = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor, { bigint: true });
    if (after.ino !== opened.ino || after.dev !== opened.dev || after.size !== opened.size) {
      throw new Error(`Refusing to ${action}: the file changed while it was read: ${filePath}`);
    }
    return { content, stat: after };
  } finally {
    fs.closeSync(descriptor);
  }
}

function readCandidateBytes(plan, entry) {
  const sourcePath = getSourcePath(plan, entry);
  const { content } = readBytesNoFollow(sourcePath, 'read the approval runtime candidate');
  return content;
}

function findManagedOperation(state, plan, destinationRelativePath) {
  const expected = comparablePath(path.join(plan.targetRoot, destinationRelativePath));
  return (state?.operations || []).find(operation => (
    operation
    && operation.kind === 'copy-file'
    && operation.ownership === 'managed'
    && typeof operation.destinationPath === 'string'
    && comparablePath(operation.destinationPath) === expected
  )) || null;
}

/**
 * An entry that names required managed dependencies may only be adopted once
 * each dependency is already recorded as ECC-managed, so the adopted file never
 * depends on a helper ECC does not own.
 */
function assertRequiredDependencies(state, plan, entry) {
  for (const dependency of entry.requiresManaged || []) {
    if (!findManagedOperation(state, plan, dependency.destinationRelativePath)) {
      throw new Error(
        `Refusing approval adoption ${entry.id}: the required dependency ${dependency.destinationRelativePath} `
        + `is not recorded as ECC-managed in ${plan.installStatePath}. Install it first so the adopted file `
        + 'does not depend on unmanaged code.'
      );
    }
  }
}

function buildManagedOperation(plan, entry, contentDigest) {
  return {
    kind: 'copy-file',
    moduleId: entry.ownerModuleId || 'shared-script-utils',
    sourceRelativePath: entry.sourceRelativePath,
    destinationPath: getDestinationPath(plan, entry),
    strategy: 'copy-file',
    ownership: 'managed',
    scaffoldOnly: false,
    contentSha256: contentDigest.toLowerCase(),
  };
}

function readOrCreateState(plan) {
  if (pathExists(plan.installStatePath)) {
    return readInstallState(plan.installStatePath);
  }
  return createInstallState({
    adapter: plan.adapter,
    targetRoot: plan.targetRoot,
    installStatePath: plan.installStatePath,
    request: plan.request || {
      profile: plan.profileId || null,
      modules: [],
      includeComponents: [],
      excludeComponents: [],
      legacyLanguages: [],
      legacyMode: false,
    },
    resolution: plan.resolution || { selectedModules: [], skippedModules: [] },
    source: plan.source || { repoVersion: null, repoCommit: null, manifestVersion: 1 },
    operations: [],
  });
}

function assertStateMatchesPlan(state, plan) {
  if (!state || !state.target) return;
  const stateRoot = comparablePath(state.target.root);
  const planRoot = comparablePath(plan.targetRoot);
  const stateState = comparablePath(state.target.installStatePath);
  const planState = comparablePath(plan.installStatePath);
  if (stateRoot !== planRoot || stateState !== planState) {
    throw new Error(
      `Refusing approval adoption: install-state target does not match the current plan at ${plan.installStatePath}.`
    );
  }
}

function withOperation(state, operation) {
  const destination = comparablePath(operation.destinationPath);
  const operations = (state.operations || []).filter(existing => !(
    existing
    && existing.kind === 'copy-file'
    && typeof existing.destinationPath === 'string'
    && comparablePath(existing.destinationPath) === destination
  ));
  return { ...state, operations: [...operations, operation] };
}

function withoutOperation(state, destinationPath) {
  const destination = comparablePath(destinationPath);
  return {
    ...state,
    operations: (state.operations || []).filter(existing => !(
      existing
      && existing.kind === 'copy-file'
      && typeof existing.destinationPath === 'string'
      && comparablePath(existing.destinationPath) === destination
    )),
  };
}

/**
 * Describe every adoption this module supports for the plan's target, with the
 * destination, whether an original is present, and its current classification.
 * This is the surface a caller uses to decide what to ask consent for.
 */
function inspectAdoptions(plan) {
  assertAdoptionTarget(plan);
  const receipt = readReceipt(plan);
  let state = null;
  if (pathExists(plan.installStatePath)) {
    state = readInstallState(plan.installStatePath);
    assertStateMatchesPlan(state, plan);
  }
  return ADOPTION_MANIFEST
    .filter(entry => entry.target === plan.adapter.target)
    .map(entry => {
      const destinationPath = getDestinationPath(plan, entry);
      const managedOperation = state
        ? findManagedOperation(state, plan, entry.destinationRelativePath) : null;
      const recorded = receipt.adoptions[entry.id] || null;
      let originalPresent = false;
      let originalDigest = null;
      if (pathExists(destinationPath)) {
        try {
          const { content } = readBytesNoFollow(destinationPath, 'inspect the original');
          originalPresent = true;
          originalDigest = sha256(content);
        } catch (_error) {
          originalPresent = false;
        }
      }
      let status;
      if (managedOperation && recorded) status = 'adopted';
      else if (managedOperation) status = 'managed';
      else if (recorded) status = 'recorded';
      else if (!originalPresent) status = 'absent';
      else status = 'unmanaged';
      return {
        id: entry.id,
        description: entry.description,
        destinationPath,
        sourceRelativePath: entry.sourceRelativePath,
        originalPresent,
        originalDigest,
        managed: Boolean(managedOperation),
        adopted: Boolean(managedOperation && recorded),
        recorded: Boolean(recorded),
        status,
      };
    });
}

/**
 * Adopt one unmanaged original. The caller must pass an explicit consent
 * decision (`consent: ADOPTION_CONSENT`) and the expected SHA-256 of the
 * original bytes. On success the original is preserved under the adoption
 * sidecar, the candidate is installed, and install-state records managed
 * ownership so a later reinstall or uninstall treats it like any other managed
 * file. Already-adopted entries are reported without rewriting anything.
 */
function adoptApprovalOriginal(plan, {
  adoptionId,
  expectedOriginalSha256,
  consent,
} = {}) {
  assertAdoptionTarget(plan);
  const entry = getManifestEntry(adoptionId, plan);
  const destinationPath = getDestinationPath(plan, entry);
  const receipt = readReceipt(plan);
  let state = readOrCreateState(plan);
  assertStateMatchesPlan(state, plan);
  assertRequiredDependencies(state, plan, entry);
  if (consent !== CONSENT_DECISION) {
    throw new Error(
      `Refusing approval adoption ${adoptionId}: explicit consent is required (consent: '${CONSENT_DECISION}').`
    );
  }
  if (!isValidDigest(expectedOriginalSha256)) {
    throw new Error(`Refusing approval adoption ${adoptionId}: a valid expected original SHA-256 is required.`);
  }
  const expected = expectedOriginalSha256.toLowerCase();
  if (pathExists(plan.installStatePath)) {
    assertStateMatchesPlan(readInstallState(plan.installStatePath), plan);
  }

  const recorded = receipt.adoptions[adoptionId] || null;
  if (recorded) {
    const candidateBytes = readCandidateBytes(plan, entry);
    const candidateDigest = sha256(candidateBytes);
    if (!pathExists(destinationPath)
      || sha256(readBytesNoFollow(destinationPath, 'verify the adopted file').content) !== recorded.candidateSha256) {
      throw new Error(
        `Refusing approval adoption ${adoptionId}: the adopted file is missing or modified. Roll it back or restore it before retrying.`
      );
    }
    if (recorded.candidateSha256 !== candidateDigest) {
      throw new Error(
        `Refusing approval adoption ${adoptionId}: the source candidate differs from the adopted digest. Roll back and re-adopt to upgrade.`
      );
    }
    return {
      adoptionId,
      status: 'already-adopted',
      destinationPath,
      backupPath: recorded.backupPath,
      originalSha256: recorded.originalSha256,
      candidateSha256: recorded.candidateSha256,
    };
  }

  if (findManagedOperation(state, plan, entry.destinationRelativePath)) {
    throw new Error(
      `Refusing approval adoption ${adoptionId}: the destination is already recorded as ECC-managed in ${plan.installStatePath}.`
    );
  }

  const candidateBytes = readCandidateBytes(plan, entry);
  const candidateDigest = sha256(candidateBytes);
  let backupPath = null;
  let originalDigest = null;

  if (pathExists(destinationPath)) {
    // Preserve the original first. The rename keeps the inode, so the bytes the
    // digest was computed over are exactly the bytes that move to the backup.
    let original;
    try {
      original = readBytesNoFollow(destinationPath, 'validate the original');
    } catch (error) {
      throw new Error(`Refusing approval adoption ${adoptionId}: ${error.message}`);
    }
    originalDigest = sha256(original.content);
    if (originalDigest !== expected) {
      throw new Error(
        `Refusing approval adoption ${adoptionId}: the original at ${destinationPath} does not match the expected `
        + `digest (${originalDigest} != ${expected}). The file was preserved unchanged.`
      );
    }
    backupPath = getBackupPath(plan, entry);
    fs.mkdirSync(path.dirname(backupPath), { recursive: true });
    assertWithinTrustedRoot(backupPath, plan.targetRoot, 'preserve the approval runtime original');
    fs.renameSync(destinationPath, backupPath);
    let backupVerified = false;
    try {
      const preserved = readBytesNoFollow(backupPath, 'verify the preserved original');
      if (sha256(preserved.content) !== expected
        || preserved.stat.ino !== original.stat.ino
        || preserved.stat.dev !== original.stat.dev) {
        throw new Error('the preserved original does not match the validated original');
      }
      backupVerified = true;
      // Install the candidate only after the original is provably preserved.
      assertWithinTrustedRoot(destinationPath, plan.targetRoot, 'install approval runtime candidate');
      writeFileNoFollow(destinationPath, candidateBytes, {
        action: 'install the approval runtime candidate',
        expectedContent: { kind: 'absent' },
        validateDestination(destination) {
          return assertWithinTrustedRoot(destination, plan.targetRoot, 'install approval runtime candidate');
        },
      });
    } catch (error) {
      // Roll the original back into place so a failed adoption is a no-op.
      if (!backupVerified && pathExists(backupPath) && !pathExists(destinationPath)) {
        try {
          fs.renameSync(backupPath, destinationPath);
        } catch (_restoreError) {
          // The preserved original stays in the backup; report both paths.
        }
      }
      throw new Error(`Refusing approval adoption ${adoptionId}: ${error.message}`);
    }
  } else {
    // Absent destination: nothing to preserve, just install the candidate.
    assertWithinTrustedRoot(destinationPath, plan.targetRoot, 'install approval runtime candidate');
    writeFileAtomic(destinationPath, candidateBytes, { mode: 0o644 });
  }

  receipt.adoptions[adoptionId] = {
    id: adoptionId,
    destinationPath,
    backupPath,
    originalSha256: originalDigest || expected,
    candidateSha256: candidateDigest,
    sourceRelativePath: entry.sourceRelativePath,
    consent,
    adoptedAt: new Date().toISOString(),
  };
  writeReceipt(plan, receipt);

  state = withOperation(state, buildManagedOperation(plan, entry, candidateDigest));
  writeInstallState(plan.installStatePath, state);

  return {
    adoptionId,
    status: 'adopted',
    destinationPath,
    backupPath,
    originalSha256: receipt.adoptions[adoptionId].originalSha256,
    candidateSha256: candidateDigest,
  };
}

/**
 * Roll an adopted file back to the preserved original. The current file must
 * still be the adopted candidate bytes; a user edit is preserved and reported
 * instead of being overwritten.
 */
function rollbackApprovalAdoption(plan, { adoptionId } = {}) {
  assertAdoptionTarget(plan);
  const entry = getManifestEntry(adoptionId, plan);
  const destinationPath = getDestinationPath(plan, entry);
  const receipt = readReceipt(plan);
  const recorded = receipt.adoptions[adoptionId];
  if (!recorded) {
    throw new Error(`No approval adoption is recorded for ${adoptionId} at ${plan.installStatePath}.`);
  }
  if (!pathExists(recorded.backupPath) || !pathExists(destinationPath)) {
    throw new Error(
      `Refusing approval rollback ${adoptionId}: the adopted file or its preserved original is missing.`
    );
  }
  const current = readBytesNoFollow(destinationPath, 'verify the adopted file before rollback');
  if (sha256(current.content) !== recorded.candidateSha256) {
    throw new Error(
      `Refusing approval rollback ${adoptionId}: the file at ${destinationPath} was modified after adoption and was preserved.`
    );
  }
  const restored = readBytesNoFollow(recorded.backupPath, 'verify the preserved original');
  if (sha256(restored.content) !== recorded.originalSha256) {
    throw new Error(`Refusing approval rollback ${adoptionId}: the preserved original no longer matches its digest.`);
  }

  assertWithinTrustedRoot(destinationPath, plan.targetRoot, 'restore the approval runtime original');
  fs.renameSync(recorded.backupPath, destinationPath);

  if (pathExists(plan.installStatePath)) {
    const state = readInstallState(plan.installStatePath);
    assertStateMatchesPlan(state, plan);
    writeInstallState(plan.installStatePath, withoutOperation(state, destinationPath));
  }
  delete receipt.adoptions[adoptionId];
  writeReceipt(plan, receipt);

  return {
    adoptionId,
    status: 'rolled-back',
    destinationPath,
    restoredSha256: recorded.originalSha256,
  };
}

module.exports = {
  ADOPTION_CONSENT: CONSENT_DECISION,
  ADOPTION_MANIFEST,
  adoptApprovalOriginal,
  inspectAdoptions,
  rollbackApprovalAdoption,
};
