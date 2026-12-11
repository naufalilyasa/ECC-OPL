'use strict';

const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

const { readInstallState } = require('../install-state');
const { assertWithinTrustedRoot } = require('../path-safety');
const { hasEditedCodexUserConfig } = require('./codex-user-config');
const { inspectOpenCodeHomeConfigMerge } = require('./content-transform');
const {
  MANAGED_BLOCK_FORMAT,
  inspectManagedBlock,
  isManagedBlockOperation,
} = require('./agents-block');

/**
 * A merge operation rewrites only the ECC-managed registration surfaces of the
 * destination and keeps every other key from the bytes on disk, so it cannot
 * destroy owner content. It bypasses the user-owned-file guard only when the
 * plan marks the destination as an explicit merge target: an unrecorded config
 * is otherwise preserved and warned about, never adopted (issue #3546).
 */
function isMergeTarget(operation) {
  return Boolean(operation) && operation.allowUnrecordedMerge === true;
}

function isNonDestructiveMerge(operation) {
  return isMergeTarget(operation)
    && operation.contentTransform === 'opencode-home-config-merge';
}

// The discovery block has its own stricter inspection path; it is not a
// generic merge and never relies on allowUnrecordedMerge.
function isManagedBlockMerge(operation) {
  return isManagedBlockOperation(operation);
}

function pathExists(filePath) {
  try {
    fs.lstatSync(filePath);
    return true;
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return false;
    }
    throw error;
  }
}

function comparablePath(filePath) {
  const resolvedPath = path.resolve(filePath);
  return process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath;
}

// Read the current destination bytes without following a symlink out of the
// install root, and prove the descriptor still points at the path we checked.
function readDestinationContent(plan, destinationPath) {
  assertWithinTrustedRoot(destinationPath, plan.targetRoot, 'inspect managed file');
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const descriptor = fs.openSync(destinationPath, flags);
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    const current = fs.lstatSync(destinationPath, { bigint: true });
    if (!opened.isFile() || !current.isFile() || current.isSymbolicLink()
      || opened.ino !== current.ino || opened.dev !== current.dev) {
      throw new Error(`Refusing to inspect changed managed file: ${destinationPath}`);
    }
    assertWithinTrustedRoot(destinationPath, plan.targetRoot, 'inspect managed file');
    return fs.readFileSync(descriptor, 'utf8');
  } finally {
    fs.closeSync(descriptor);
  }
}

// Read the current destination bytes without following a symlink out of the
// install root, and prove the descriptor still points at the path we checked.
function readDestinationDigest(plan, destinationPath) {
  assertWithinTrustedRoot(destinationPath, plan.targetRoot, 'inspect managed file');
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const descriptor = fs.openSync(destinationPath, flags);
  try {
    const opened = fs.fstatSync(descriptor, { bigint: true });
    const current = fs.lstatSync(destinationPath, { bigint: true });
    if (!opened.isFile() || !current.isFile() || current.isSymbolicLink()
      || opened.ino !== current.ino || opened.dev !== current.dev) {
      throw new Error(`Refusing to inspect changed managed file: ${destinationPath}`);
    }
    assertWithinTrustedRoot(destinationPath, plan.targetRoot, 'inspect managed file');
    return crypto.createHash('sha256').update(fs.readFileSync(descriptor)).digest('hex');
  } finally {
    fs.closeSync(descriptor);
  }
}

/**
 * A managed file stays updateable only while its bytes still match the digest
 * ECC recorded when it wrote them. A missing digest cannot prove that, so it
 * counts as drift: preserving the user's bytes beats silently refreshing them.
 */
function hasDriftedFromRecordedContent(plan, operation, previousOperation) {
  if (!operation || operation.kind !== 'copy-file' || !operation.destinationPath) {
    return false;
  }
  let digest;
  try {
    digest = readDestinationDigest(plan, operation.destinationPath);
  } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw error;
  }
  const recorded = previousOperation && previousOperation.contentSha256;
  if (!/^[a-f0-9]{64}$/i.test(recorded || '')) return true;
  return digest !== recorded.toLowerCase();
}

/**
 * #2964: the shared copy path used to write every copy-file operation
 * unconditionally and record the destination as `ownership: 'managed'` even
 * when the file already existed and was authored by the user. The visible
 * symptom is a lost edit; the dangerous one is the install-state record,
 * which makes a later uninstall delete the user's file.
 *
 * This guard generalises the Claude flat-skill migration conflict pattern to
 * every adapter copy operation: when a destination exists and is NOT recorded
 * as an ECC-managed operation in the previous install-state, the operation is
 * skipped with a warning instead of overwriting and claiming ownership.
 *
 * All managed targets share this ownership boundary (#2964).
 */
function prepareUserOwnedFileGuard(plan, migration, recordedState) {
  const previousState = recordedState === undefined
    ? (pathExists(plan.installStatePath) ? readInstallState(plan.installStatePath) : null)
    : recordedState;
  if (previousState && (
    previousState.target.id !== plan.adapter.id
    || comparablePath(previousState.target.root) !== comparablePath(plan.targetRoot)
    || comparablePath(previousState.target.installStatePath) !== comparablePath(plan.installStatePath)
  )) {
    throw new Error(`Refusing install: install-state target does not match the current plan at ${plan.installStatePath}.`);
  }
  // Recorded files remain updateable by reinstall/repair. Preserve their prior
  // digests if an attempt fails before writing them so uninstall detects drift.
  // A recorded discovery block is included even when its ownership is `shared`:
  // a pre-existing owner AGENTS.md is deliberately recorded as shared, and
  // without this filter it would be invisible to the guard, doctor, repair and
  // uninstall.
  const previousManagedOperations = new Map(
    ((previousState && previousState.operations) || [])
      .filter(operation => (
        operation
        && (operation.ownership === 'managed' || isManagedBlockOperation(operation))
        && operation.destinationPath
      ))
      .map(operation => [comparablePath(operation.destinationPath), operation])
  );
  const managedDestinations = new Set(previousManagedOperations.keys());

  const plannedOperations = (migration && migration.appliedOperations) || [];
  const plannedDestinations = new Set(plannedOperations.map(operation => comparablePath(operation.destinationPath)));
  // Stale operation reconciliation owns records the plan no longer contains.
  // Skip them here so a drifted, digestless, non-regular, symlinked, or
  // out-of-root stale destination is preserved and reported by the stale path
  // instead of being converted into a generic user-owned skip that drops the
  // conflict record before reconciliation can see it.
  const staleDestinations = new Set(
    ((migration && migration.staleOperationCandidates) || [])
      .filter(operation => operation && typeof operation.destinationPath === 'string')
      .map(operation => comparablePath(operation.destinationPath))
  );
  // Selective reinstalls retain earlier modules in the ledger. Inspect those
  // entries too, without turning them into additional writes in this install.
  const retainedOperations = ((migration.finalState && migration.finalState.operations) || [])
    .filter(operation => !plannedDestinations.has(comparablePath(operation.destinationPath))
      && previousManagedOperations.has(comparablePath(operation.destinationPath))
      && !staleDestinations.has(comparablePath(operation.destinationPath)));
  const skippedOperations = [];
  const warnings = [];
  const conflictDestinations = new Map();
  for (const operation of [...plannedOperations, ...retainedOperations]) {
    const previousOperation = previousManagedOperations.get(comparablePath(operation.destinationPath));
    if (isManagedBlockMerge(operation)) {
      const destinationExists = pathExists(operation.destinationPath);
      const inspection = inspectManagedBlock({
        currentContent: destinationExists ? readDestinationContent(plan, operation.destinationPath) : '',
        templateBody: fs.readFileSync(operation.sourcePath, 'utf8'),
        // Identity comes only from the ledger, never from the planned operation
        // itself, so a carried field can never make an edited block acceptable.
        recordedOperation: previousOperation || null,
        ownership: operation.ownership,
        destinationExists,
      });
      if (inspection.action === 'error') {
        throw new Error(inspection.message);
      }
      if (inspection.action === 'skip' && inspection.code === 'unrecorded-managed-block') {
        // No ownership evidence: preserve the file and claim nothing. The skip
        // machinery then removes it from appliedOperations and both states, so
        // no ledger entry is created (#2964).
        skippedOperations.push(operation);
        warnings.push(`Preserved ECC-shaped discovery block ${operation.destinationPath} without ownership evidence; ECC does not adopt it.`);
        continue;
      }
      if (inspection.action === 'skip') {
        // Retained conflict: keep the previous record and its marker, but never
        // write over the edited block. This is not adoption.
        conflictDestinations.set(comparablePath(operation.destinationPath), inspection.code);
        warnings.push(`Preserved modified managed discovery block ${operation.destinationPath}: the block differs from the recorded identity. Repair refuses it until the block is restored or removed.`);
        continue;
      }
      continue;
    }
    // Codex user config keeps its dedicated contract; every other target uses
    // the recorded-content digest so an edited managed file is preserved.
    const editedConfig = previousOperation
      && hasEditedCodexUserConfig(plan, operation, previousOperation);
    const drifted = !editedConfig && previousOperation
      && hasDriftedFromRecordedContent(plan, operation, previousOperation);
    // The merge may write into an unrecorded destination, but it must not paper
    // over an edited managed file: that is a different case, and preflight is
    // where it has to be caught.
    const mergeTarget = isNonDestructiveMerge(operation) && !drifted && !editedConfig;
    if (
      operation
      && operation.kind === 'copy-file'
      && !mergeTarget
      && operation.destinationPath
      && pathExists(operation.destinationPath)
      && (!managedDestinations.has(comparablePath(operation.destinationPath)) || editedConfig || drifted)
    ) {
      skippedOperations.push(operation);
      warnings.push(editedConfig
        ? `Preserved user configuration ${operation.destinationPath}: changed or unverifiable since installation. ECC no longer manages this file; apply future configuration updates manually.`
        : drifted
          ? `Preserved user-modified managed file ${operation.destinationPath}: bytes differ from the recorded digest, or no digest was recorded. ECC no longer manages this file; apply future updates manually.`
          : `Skipped user-owned file ${operation.destinationPath}: the existing file is not recorded in ECC install-state.`);
      continue;
    }
    if (mergeTarget && operation.destinationPath && pathExists(operation.destinationPath)) {
      const inspection = inspectOpenCodeHomeConfigMerge(
        fs.readFileSync(operation.sourcePath, 'utf8'),
        operation.destinationPath,
      );
      if (inspection.skip) {
        skippedOperations.push(operation);
        warnings.push(inspection.skip === 'jsonc'
          ? `Preserved JSONC configuration ${operation.destinationPath}: ECC registration synchronization skipped because comments cannot survive a rewrite.`
          : `Preserved configuration ${operation.destinationPath}: ECC registration synchronization skipped because its contents are not a JSON object.`);
        continue;
      }
      if (inspection.removed.length > 0) {
        warnings.push(`Removed retired ECC registrations from ${operation.destinationPath}: ${inspection.removed.join(', ')}.`);
      }
      if (inspection.preserved.length > 0) {
        warnings.push(`Preserved ${inspection.preserved.length} registration(s) in ${operation.destinationPath} without ownership evidence: ${inspection.preserved.join(', ')}.`);
      }
    }
  }

  const skippedDestinations = new Set(
    skippedOperations.map(operation => comparablePath(operation.destinationPath))
  );
  // The repair migration rebuilds operations from the desired plan and keeps
  // only adoption/ownerOverride provenance, so a recorded block identity would
  // be lost and every healthy repair would refuse. Restore exactly the recorded
  // contentSha256 and managedBlock on a narrow identity match. A conflict
  // marker is never carried: it comes only from the active conflict path.
  const carryRecordedBlockIdentity = operations => (operations || []).map(operation => {
    if (!isManagedBlockOperation(operation) || !operation.destinationPath) return operation;
    const destination = comparablePath(operation.destinationPath);
    if (skippedDestinations.has(destination)) return operation;
    const previous = previousManagedOperations.get(destination);
    if (!previous || !previous.managedBlock
      || previous.managedBlock.format !== MANAGED_BLOCK_FORMAT) {
      return operation;
    }
    if (previous.kind !== operation.kind
      || previous.sourceRelativePath !== operation.sourceRelativePath
      || previous.strategy !== operation.strategy
      || previous.contentTransform !== operation.contentTransform) {
      return operation;
    }
    const carried = { ...operation, managedBlock: previous.managedBlock };
    if (previous.contentSha256) carried.contentSha256 = previous.contentSha256;
    return carried;
  });

  if (skippedOperations.length === 0 && conflictDestinations.size === 0) {
    return {
      ...migration,
      managedDestinations,
      previousManagedOperations,
      warnings: [...((migration && migration.warnings) || []), ...warnings],
      bridgeState: migration.bridgeState
        ? { ...migration.bridgeState, operations: carryRecordedBlockIdentity(migration.bridgeState.operations) }
        : migration.bridgeState,
      finalState: migration.finalState
        ? { ...migration.finalState, operations: carryRecordedBlockIdentity(migration.finalState.operations) }
        : migration.finalState,
    };
  }

  const appliedOperations = plannedOperations.filter(operation => (
    !skippedDestinations.has(comparablePath(operation.destinationPath))
    && !conflictDestinations.has(comparablePath(operation.destinationPath))
  ));
  const filterStateOperations = operations => carryRecordedBlockIdentity((operations || [])
    .filter(operation => !skippedDestinations.has(comparablePath(operation.destinationPath)))
    .map(operation => {
      const destination = comparablePath(operation.destinationPath);
      if (!conflictDestinations.has(destination)) return operation;
      // Retaining is not adoption: the previous record stays verbatim and only
      // the current marker is added. No field is recomputed from the file.
      const previous = previousManagedOperations.get(destination);
      return previous
        ? { ...previous, managedBlockConflict: conflictDestinations.get(destination) }
        : operation;
    }));

  // Never leave a skipped destination inside the install-state: recording it
  // would claim ownership of a file ECC did not create and make uninstall
  // delete it (#2964).
  const bridgeState = migration.bridgeState
    ? {
      ...migration.bridgeState,
      operations: filterStateOperations(migration.bridgeState.operations),
    }
    : migration.bridgeState;
  const finalState = migration.finalState
    ? {
      ...migration.finalState,
      operations: filterStateOperations(migration.finalState.operations),
    }
    : migration.finalState;

  return {
    ...migration,
    managedDestinations,
    previousManagedOperations,
    appliedOperations,
    skippedOperations: [
      ...((migration && migration.skippedOperations) || []),
      ...skippedOperations,
    ],
    warnings: [...((migration && migration.warnings) || []), ...warnings],
    bridgeState,
    finalState,
    // Only keep bridge persistence when operations actually remain; a fully
    // skipped plan installs nothing and must not claim anything.
    requiresBridgeState: Boolean(migration.requiresBridgeState)
      && appliedOperations.length > 0,
  };
}

function assertNoNewUserOwnedFile(migration, operation, plan) {
  const previousOperation = migration.previousManagedOperations.get(comparablePath(operation.destinationPath));
  if (plan && hasEditedCodexUserConfig(plan, operation, previousOperation)) {
    throw new Error(`Refusing to overwrite user configuration changed after planning: ${operation.destinationPath}. Rerun to preserve it.`);
  }
  // A discovery block validates its own region (repairCopyFile) and its
  // write-time concurrency check is the snapshot guard in the write helper. A
  // full-file digest would refuse an owner-region edit the block contract
  // exists to allow.
  if (isManagedBlockOperation(operation)) {
    return;
  }
  // The destination is rechecked here, immediately before the write, so an edit
  // that landed after preflight is preserved instead of silently replaced.
  if (plan && previousOperation && hasDriftedFromRecordedContent(plan, operation, previousOperation)) {
    throw new Error(`Refusing to overwrite a user-modified managed file: ${operation.destinationPath}. Rerun the installer to preserve it.`);
  }
  if (operation.kind !== 'copy-file'
    || isNonDestructiveMerge(operation)
    || migration.managedDestinations.has(comparablePath(operation.destinationPath))
    || !pathExists(operation.destinationPath)) {
    return;
  }
  throw new Error(`Refusing install: a user-owned file appeared at ${operation.destinationPath} after planning. Rerun the installer to preserve it.`);
}

function preserveUnwrittenFiles(state, migration, writtenDestinations) {
  const writtenPaths = new Set([...writtenDestinations].map(comparablePath));
  const flatSkillDestinations = migration && migration.flatSkillDestinations instanceof Set
    ? migration.flatSkillDestinations
    : new Set();
  return {
    ...state,
    operations: state.operations.filter(operation => (
      operation.kind !== 'copy-file'
      || migration.managedDestinations.has(comparablePath(operation.destinationPath))
      || writtenPaths.has(comparablePath(operation.destinationPath))
      || flatSkillDestinations.has(comparablePath(operation.destinationPath))
    )).map(operation => {
      const destination = comparablePath(operation.destinationPath);
      if (operation.kind !== 'copy-file' || writtenPaths.has(destination)) return operation;
      const previous = migration.previousManagedOperations.get(destination);
      if (!previous) return operation;
      if (isManagedBlockOperation(operation) && operation.managedBlockConflict) {
        // Re-attach the active marker only because the current operation still
        // carries it; the previous record and its managedBlock stay intact.
        return { ...previous, managedBlockConflict: operation.managedBlockConflict };
      }
      return previous;
    }),
  };
}

module.exports = {
  assertNoNewUserOwnedFile,
  prepareUserOwnedFileGuard,
  preserveUnwrittenFiles,
};
