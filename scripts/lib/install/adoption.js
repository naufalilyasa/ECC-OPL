'use strict';

/**
 * Explicit, per-file adoption of an unrecorded destination file into install
 * state, plus a narrowly-scoped owner-authorized replacement path.
 *
 * Why this exists (#cc-reminder adoption): the ownership guard refuses to
 * overwrite a destination that is not recorded in install-state, and byte
 * equality on its own never grants ownership. Some destinations legitimately
 * predate ECC's record but hold the exact source payload; adopting them must be
 * an explicit, operator-invoked, recorded act — never a side effect of the
 * normal install flow.
 *
 * Invariants (do not loosen):
 *   - Adoption only succeeds when the live bytes are byte-identical to the
 *     source payload. A single differing byte is refused.
 *   - Adoption never runs from `install-apply`; it requires this explicit
 *     module/CLI. The global ownership guard is unchanged.
 *   - The owner-authorized replacement is a separate, explicit path that
 *     verifies a byte-identical backup BEFORE overwriting, records the old/new
 *     hashes and the owner decision, and writes the source bytes with a
 *     compare-and-swap on the live digest.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { readInstallState, writeInstallState } = require('../install-state');
const { assertWithinTrustedRoot } = require('../path-safety');
const { writeFileNoFollow } = require('./guarded-write');

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function comparablePath(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function requireText(value, label) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${label} is required and must be a non-empty string.`);
  }
  return value.trim();
}

function normalizeRelativePath(relativePath) {
  const text = requireText(relativePath, 'A target file relative path');
  const normalized = text.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/');
  if (segments.includes('..')) {
    throw new Error(`Refusing adoption path with traversal segments: ${relativePath}`);
  }
  if (normalized.length === 0) {
    throw new Error('A target file relative path is required.');
  }
  return normalized;
}

/**
 * Resolve the live destination (under the install target root) and the source
 * payload (under the source root) for one relative path. Both paths are proven
 * to stay inside their trusted root before anything is read or written.
 */
function resolveFilePaths({ state, sourceRoot, relativePath }) {
  const relative = normalizeRelativePath(relativePath);
  const targetRoot = requireText(state && state.target && state.target.root, 'install-state target.root');
  const resolvedSourceRoot = requireText(sourceRoot, '--source-root');
  const destinationPath = path.join(targetRoot, ...relative.split('/'));
  assertWithinTrustedRoot(destinationPath, targetRoot, 'adopt install file');
  const sourcePath = path.join(resolvedSourceRoot, ...relative.split('/'));
  assertWithinTrustedRoot(sourcePath, resolvedSourceRoot, 'adopt source file');
  return { relative, targetRoot, destinationPath, sourcePath };
}

function findOperationIndex(state, destinationPath) {
  const key = comparablePath(destinationPath);
  return state.operations.findIndex(operation => (
    operation && operation.destinationPath
    && comparablePath(operation.destinationPath) === key
  ));
}

function upsertOperation(state, operation) {
  const index = findOperationIndex(state, operation.destinationPath);
  const operations = index >= 0
    ? state.operations.map((existing, position) => (position === index ? operation : existing))
    : [...state.operations, operation];
  return { ...state, operations };
}

function baseOperation({ relative, destinationPath, moduleId, contentSha256 }) {
  return {
    kind: 'copy-file',
    moduleId: requireText(moduleId, '--module-id'),
    sourceRelativePath: relative,
    destinationPath,
    strategy: 'preserve-relative-path',
    ownership: 'managed',
    scaffoldOnly: false,
    contentSha256,
  };
}

/**
 * Adopt ONE destination file. Succeeds only when the live bytes exactly match
 * the source payload. Records the file as a managed operation carrying an
 * `adoption` provenance block (timestamp, source/live hashes, authorization).
 */
function adoptFile(options, dependencies = {}) {
  const persist = dependencies.writeInstallState || writeInstallState;
  const reason = requireText(options.reason, 'Adoption --reason (authorization reference)');
  const decision = typeof options.decision === 'string' && options.decision.trim()
    ? options.decision.trim()
    : reason;
  const at = options.at || new Date().toISOString();
  const installStatePath = requireText(options.installStatePath, '--install-state');
  const state = readInstallState(installStatePath);
  const { relative, destinationPath, sourcePath } = resolveFilePaths({
    state, sourceRoot: options.sourceRoot, relativePath: options.relativePath,
  });

  if (!fs.existsSync(destinationPath)) {
    throw new Error(`Refusing to adopt ${relative}: no live file at ${destinationPath}.`);
  }
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Refusing to adopt ${relative}: no source payload at ${sourcePath}.`);
  }

  const liveBytes = fs.readFileSync(destinationPath);
  const sourceBytes = fs.readFileSync(sourcePath);
  const liveSha256 = sha256(liveBytes);
  const sourceSha256 = sha256(sourceBytes);
  if (liveSha256 !== sourceSha256) {
    throw new Error(
      `Refusing to adopt ${relative}: live bytes differ from the source payload `
      + `(live ${liveSha256.slice(0, 12)}…, source ${sourceSha256.slice(0, 12)}…). `
      + 'Adoption requires byte-identical content; use --owner-override for an authorized replacement.'
    );
  }

  const operation = {
    ...baseOperation({
      relative, destinationPath, moduleId: options.moduleId || 'adopted-file', contentSha256: sourceSha256,
    }),
    adoption: {
      mode: 'adoption-by-identity',
      adoptedAt: at,
      sourceSha256,
      liveSha256,
      reason,
      decision,
    },
  };

  if (options.dryRun) {
    return { adopted: true, dryRun: true, operation, installStatePath };
  }

  const nextState = upsertOperation(state, operation);
  persist(installStatePath, nextState);
  return { adopted: true, dryRun: false, operation, installStatePath };
}

/**
 * Owner-authorized replacement of ONE stale destination with the current source
 * payload. Verifies a byte-identical backup BEFORE the overwrite, records the
 * previous/new hashes and the owner decision, and writes the source bytes with a
 * compare-and-swap against the live digest. Never lowers the global guard.
 */
function ownerOverrideFile(options, dependencies = {}) {
  const persist = dependencies.writeInstallState || writeInstallState;
  const writeFile = dependencies.writeFile || writeFileNoFollow;
  const ownerDecision = requireText(options.ownerDecision, 'Owner override --owner-decision');
  const reason = requireText(options.reason, 'Owner override --reason');
  const backupPath = path.resolve(requireText(options.backupPath, 'Owner override --backup'));
  const at = options.at || new Date().toISOString();
  const installStatePath = requireText(options.installStatePath, '--install-state');
  const state = readInstallState(installStatePath);
  const { relative, targetRoot, destinationPath, sourcePath } = resolveFilePaths({
    state, sourceRoot: options.sourceRoot, relativePath: options.relativePath,
  });

  if (!fs.existsSync(destinationPath)) {
    throw new Error(`Refusing override ${relative}: no live file at ${destinationPath}.`);
  }
  if (!fs.existsSync(sourcePath)) {
    throw new Error(`Refusing override ${relative}: no source payload at ${sourcePath}.`);
  }

  const liveBytes = fs.readFileSync(destinationPath);
  const sourceBytes = fs.readFileSync(sourcePath);
  const liveSha256 = sha256(liveBytes);
  const sourceSha256 = sha256(sourceBytes);
  if (liveSha256 === sourceSha256) {
    throw new Error(
      `Refusing override ${relative}: live bytes already equal the source payload; `
      + 'use adoption (--adopt) instead of an override.'
    );
  }

  // A dry run is a pure preview: no backup directory, no backup file, no
  // destination write, no ownership receipt. Report the planned hashes instead.
  if (options.dryRun) {
    return {
      overridden: true,
      dryRun: true,
      relative,
      destinationPath,
      backupPath,
      previousSha256: liveSha256,
      newSha256: sourceSha256,
      installStatePath,
    };
  }

  // Verify a byte-identical backup BEFORE touching the live file.
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  if (fs.existsSync(backupPath)) {
    const existingBackupSha = sha256(fs.readFileSync(backupPath));
    if (existingBackupSha !== liveSha256) {
      throw new Error(
        `Refusing override ${relative}: backup already exists at ${backupPath} with different bytes. `
        + 'Choose a new backup path; refusing to overwrite an earlier backup.'
      );
    }
  } else {
    fs.writeFileSync(backupPath, liveBytes);
  }
  const backupSha256 = sha256(fs.readFileSync(backupPath));
  if (backupSha256 !== liveSha256) {
    throw new Error(
      `Refusing override ${relative}: backup at ${backupPath} is not byte-identical to the live file.`
    );
  }

  // Compare-and-swap on the live digest so a concurrent edit is never lost.
  writeFile(destinationPath, sourceBytes, {
    action: 'apply owner-authorized override',
    expectedContent: { kind: 'sha256', digest: liveSha256 },
    validateDestination(candidate) {
      assertWithinTrustedRoot(candidate, targetRoot, 'apply owner override to install file');
      return candidate;
    },
  });

  const operation = {
    ...baseOperation({
      relative, destinationPath, moduleId: options.moduleId || 'owner-override', contentSha256: sourceSha256,
    }),
    ownerOverride: {
      mode: 'owner-authorized-replacement',
      at,
      previousSha256: liveSha256,
      newSha256: sourceSha256,
      backedUpTo: backupPath,
      backupSha256,
      ownerDecision,
      reason,
    },
  };

  // Replacement and receipt are one contract: if the receipt cannot be
  // persisted, the destination is restored from the verified backup and no
  // ownership is claimed. A corrupt backup is reported as manual recovery
  // instead of being silently treated as success.
  try {
    const nextState = upsertOperation(state, operation);
    persist(installStatePath, nextState);
  } catch (error) {
    let restoredBytes = null;
    try {
      restoredBytes = fs.readFileSync(backupPath);
    } catch {
      restoredBytes = null;
    }
    if (!restoredBytes || sha256(restoredBytes) !== liveSha256) {
      const manual = new Error(
        `Owner override ${relative} replaced the live file but the install-state receipt failed `
        + `(${error.message}), and the backup at ${backupPath} no longer matches the pre-override bytes. `
        + 'Manual recovery required; do not treat this file as managed.'
      );
      manual.cause = error;
      throw manual;
    }
    try {
      writeFile(destinationPath, restoredBytes, {
        action: 'restore pre-override bytes after receipt failure',
        expectedContent: { kind: 'sha256', digest: sourceSha256 },
        validateDestination(candidate) {
          assertWithinTrustedRoot(candidate, targetRoot, 'restore owner override');
          return candidate;
        },
      });
    } catch (compensationError) {
      // The destination was replaced, the receipt failed, and the compensating
      // restore was refused because the live bytes no longer match the replacement
      // (a concurrent edit). Never clobber the owner's bytes to force a clean
      // rollback: report an explicit partial operation instead.
      const partial = new Error(
        `Owner override ${relative} is a PARTIAL OPERATION: the live file was replaced with the source payload, `
        + `the install-state receipt could not be persisted (${error.message}), and the compensating restore was `
        + `refused because the destination no longer matches the replacement bytes (${compensationError.message}). `
        + `The concurrent change is left untouched; ownership is NOT claimed; the verified backup is retained at ${backupPath}. `
        + 'Manual recovery required; do not treat this file as managed.'
      );
      partial.partialOperation = {
        replaced: true, receiptFailed: true, compensated: false, ownershipClaimed: false, backupPath,
      };
      partial.cause = compensationError;
      throw partial;
    }
    const rolledBack = new Error(
      `Owner override ${relative} was rolled back: the install-state receipt could not be persisted `
      + `(${error.message}). The destination was restored to its pre-override bytes `
      + `(${liveSha256.slice(0, 12)}…); no ownership is claimed and the backup was retained.`
    );
    rolledBack.cause = error;
    throw rolledBack;
  }

  return {
    overridden: true,
    dryRun: false,
    operation,
    backupPath,
    previousSha256: liveSha256,
    newSha256: sourceSha256,
    installStatePath,
  };
}

module.exports = {
  adoptFile,
  ownerOverrideFile,
  // Exported for focused tests.
  sha256,
  resolveFilePaths,
};
