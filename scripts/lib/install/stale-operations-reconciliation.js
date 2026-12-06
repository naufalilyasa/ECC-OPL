'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { assertWithinTrustedRoot } = require('../path-safety');
const { isHookRuntimeOperation } = require('./hook-consent');
const { classifyMissingSource } = require('../retired-managed-sources');

/**
 * Stale managed copy-file reconciliation (issue #3232).
 *
 * Install-state is cumulative: every reinstall merges the previous managed
 * operations with the new plan so selective `--modules` installs keep earlier
 * ownership. Without reconciliation, a copy-file operation that a selected
 * module no longer ships (a removed source, or a file whose kind/destination
 * changed) stays in install-state forever and doctor reports it as missing or
 * drifted on every run.
 *
 * prepareStaleOperationsReconciliation identifies those records: managed
 * copy-file operations whose module is selected by the current plan but whose
 * destination is no longer planned by any operation. The records stay in the
 * bridge/checkpoint states so a failed install keeps its ownership;
 * withoutStaleOperations drops them only from the successful final state and
 * the dry-run preview.
 *
 * The final state has three dispositions:
 * - The nine exact B6-retired mappings are archived outside active paths when
 *   the receipt still proves managed ownership, the destination matches the
 *   exact retired source mapping, and the recorded digest still matches.
 * - Historical runtime markers remain tracked; they are not stale bytes.
 * - Every other stale path keeps the existing verify-then-delete contract:
 *   unchanged managed copies are deleted, modified/unverifiable files are
 *   preserved with warnings, and their legacy records are removed.
 *
 * Archive recovery is receipt-driven, never inferred from archive existence
 * alone. A crash after the exclusive link but before unlink is recovered by
 * revalidating that both names are the same inode and digest. A crash after
 * unlink but before the receipt commit is recovered only when the existing
 * archive matches the recorded digest and exact mapping. Conflicting archives,
 * recreated owner paths, unsafe paths and unverifiable records fail closed and
 * retain their receipt records. Archives are retained; this module never
 * prunes historical `.ecc-retired` content.
 */

const SHA256_PATTERN = /^[a-f0-9]{64}$/i;
const RETIREMENT_ARCHIVE_DIR = '.ecc-retired';
const RETIREMENT_ACTIONS = new Set(['archive', 'recover-unlink', 'recover-archive']);

function comparablePath(filePath) {
  const resolvedPath = path.resolve(filePath);
  return process.platform === 'win32' ? resolvedPath.toLowerCase() : resolvedPath;
}

function normalizeRelative(filePath) {
  return String(filePath || '').split(path.sep).join('/');
}

function destinationKeys(operations) {
  return new Set((operations || [])
    .filter(operation => operation && typeof operation.destinationPath === 'string')
    .map(operation => comparablePath(operation.destinationPath)));
}

function materializesWholeModules(plan) {
  // Legacy language installs are cumulative inside one module: pure legacy
  // plans share a module id across languages and Antigravity legacy-compat
  // filters rules-core by language, so an absent operation is not stale there.
  if (plan.mode === 'legacy') {
    return false;
  }
  const request = plan.statePreview && plan.statePreview.request;
  return !(request && request.legacyMode && plan.target === 'antigravity');
}

function hooksDeclined(plan) {
  const request = plan.statePreview && plan.statePreview.request;
  return plan.hookConsent === 'declined' || Boolean(request && request.hookConsent === 'declined');
}

function prepareStaleOperationsReconciliation(plan, migration) {
  const unchanged = { ...migration, staleOperationCandidates: [] };
  const finalOperations = migration && migration.finalState && migration.finalState.operations;
  const resolution = plan && plan.statePreview && plan.statePreview.resolution;
  if (!Array.isArray(finalOperations) || !resolution || !materializesWholeModules(plan)) {
    return unchanged;
  }

  const selectedModules = new Set(resolution.selectedModules || []);
  const plannedDestinations = destinationKeys([
    ...(plan.operations || []),
    ...(plan.statePreview.operations || []),
  ]);
  // Claude flat-skill migration deliberately keeps nested legacy copies that
  // conflict with user-owned flat skills; those records are not stale.
  const retainedLegacyDestinations = destinationKeys(migration.retainedLegacyOperations);
  const skipHookRuntime = hooksDeclined(plan);
  const seen = new Set();
  const staleOperationCandidates = finalOperations.filter(operation => {
    if (
      !operation
      || operation.kind !== 'copy-file'
      || operation.ownership !== 'managed'
      || typeof operation.destinationPath !== 'string'
      || !selectedModules.has(operation.moduleId)
      // Declining hooks strips hook files without the module dropping them.
      || (skipHookRuntime && isHookRuntimeOperation(operation))
    ) {
      return false;
    }
    const key = comparablePath(operation.destinationPath);
    if (plannedDestinations.has(key) || retainedLegacyDestinations.has(key) || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });

  return { ...migration, staleOperationCandidates };
}

function withoutStaleOperations(state, migration) {
  const candidates = (migration && migration.staleOperationCandidates) || [];
  const legacy = candidates.filter(op =>
    op && classifyMissingSource(op.sourceRelativePath) === 'missing-source-files');
  const packagingOnly = candidates.filter(op =>
    op && classifyMissingSource(op.sourceRelativePath) === 'packaging-only-metadata');
  const staleDestinations = destinationKeys([
    ...legacy,
    ...packagingOnly,
    ...((migration && migration.archivedRetiredOperations) || []),
  ]);
  if (!state || !Array.isArray(state.operations) || staleDestinations.size === 0) {
    return state;
  }
  return {
    ...state,
    operations: state.operations.filter(operation => !(
      operation
      && operation.kind === 'copy-file'
      && typeof operation.destinationPath === 'string'
      && staleDestinations.has(comparablePath(operation.destinationPath))
    )),
  };
}

function baseEffect(candidate, action, extra = {}) {
  return {
    action,
    destinationPath: path.resolve(candidate.destinationPath),
    sourceRelativePath: candidate.sourceRelativePath || null,
    archivePath: null,
    contentSha256: null,
    ownership: candidate.ownership || null,
    receiptDisposition: 'retained',
    conditions: [],
    recheck: null,
    reason: null,
    ...extra,
  };
}

function candidateDestinationRelative(candidate, plan) {
  return normalizeRelative(path.relative(
    path.resolve(plan.targetRoot),
    path.resolve(candidate.destinationPath)
  ));
}

// The destination-relative path a managed operation for this source path would
// have. Home targets sync the native root's children directly into the target
// root, so a source under the native root maps without that segment
// (e.g. opencode-home: `.opencode/tools/index.ts` -> `<root>/tools/index.ts`).
// Adapters without a native root keep the exact source-relative mapping.
function expectedManagedDestinationRelative(candidate, plan) {
  const source = normalizeRelative(candidate.sourceRelativePath);
  const nativeRoot = plan && plan.adapter && plan.adapter.nativeRootRelativePath
    ? normalizeRelative(plan.adapter.nativeRootRelativePath)
    : null;
  if (nativeRoot && source.startsWith(`${nativeRoot}/`)) {
    return source.slice(nativeRoot.length + 1);
  }
  return source;
}

function retirementArchivePath(candidate, plan, digest) {
  return path.join(
    path.resolve(plan.targetRoot),
    RETIREMENT_ARCHIVE_DIR,
    digest,
    candidateDestinationRelative(candidate, plan) + '.disabled'
  );
}

function inspectArchivePath(archivePath, targetRoot) {
  // inspectDestinationPath checks every path segment with lstat and returns
  // null only when the name (or a parent) is absent. Symlinks and non-regular
  // archives throw PreservedStaleFile so recovery fails closed.
  return inspectDestinationPath(archivePath, targetRoot);
}

function inspectRetirementCandidate(candidate, plan) {
  const digest = typeof candidate.contentSha256 === 'string'
    ? candidate.contentSha256.toLowerCase()
    : null;
  const base = baseEffect(candidate, 'preserve');
  base.contentSha256 = digest && SHA256_PATTERN.test(digest) ? digest : null;
  if (candidate.ownership !== 'managed') {
    return { effect: { ...base, reason: 'its receipt record is not managed ownership' } };
  }
  if (!base.contentSha256) {
    return { effect: { ...base, reason: 'its record has no valid content digest, so it cannot be verified unchanged' } };
  }
  let relative;
  try {
    assertWithinTrustedRoot(path.resolve(candidate.destinationPath), plan.targetRoot, 'reconcile retired managed file');
    relative = candidateDestinationRelative(candidate, plan);
  } catch (error) {
    return { effect: { ...base, reason: error.message } };
  }
  if (relative !== expectedManagedDestinationRelative(candidate, plan)) {
    return { effect: { ...base, reason: 'its destination does not match the adapter-aware retired source mapping' } };
  }
  const archivePath = retirementArchivePath(candidate, plan, base.contentSha256);
  base.archivePath = archivePath;
  try {
    assertWithinTrustedRoot(archivePath, plan.targetRoot, 'reconcile retired managed archive');
    const liveStat = inspectDestinationPath(candidate.destinationPath, plan.targetRoot);
    const archiveStat = inspectArchivePath(archivePath, plan.targetRoot);
    if (!liveStat) {
      if (!archiveStat) {
        return {
          effect: {
            ...base,
            action: 'already-absent',
            receiptDisposition: 'removed',
            conditions: ['destination-absent', 'no-archive-present'],
            recheck: 'Apply revalidates the exact mapping and confirms the destination is still absent before removing the record.',
          },
          liveStat,
          archiveStat,
        };
      }
      const archived = hashFileNoFollow(archivePath);
      if (archived.digest !== base.contentSha256) {
        return {
          effect: { ...base, reason: `the existing archive does not match the recorded digest (found ${archived.digest})` },
          liveStat,
          archiveStat,
        };
      }
      return {
        effect: {
          ...base,
          action: 'recover-archive',
          receiptDisposition: 'removed',
          conditions: ['destination-absent', 'existing-archive-digest-matches', 'exact-retired-mapping'],
          recheck: 'Apply rehashes the existing archive and revalidates containment; no live file is deleted or overwritten.',
        },
        liveStat,
        archiveStat,
      };
    }
    if (archiveStat) {
      if (!sameFile(liveStat, archiveStat)) {
        return {
          effect: {
            ...base,
            reason: 'the destination and the existing archive are different files; owner recreation or a conflicting archive is preserved',
          },
          liveStat,
          archiveStat,
        };
      }
      const live = hashFileNoFollow(candidate.destinationPath);
      const archived = hashFileNoFollow(archivePath);
      if (live.digest !== base.contentSha256 || archived.digest !== base.contentSha256
        || !sameFile(live.stat, archived.stat)) {
        return {
          effect: { ...base, reason: 'the destination and existing archive are linked but do not match the recorded digest' },
          liveStat,
          archiveStat,
        };
      }
      return {
        effect: {
          ...base,
          action: 'recover-unlink',
          receiptDisposition: 'removed',
          conditions: ['destination-and-archive-same-inode', 'recorded-digest-matches', 'exact-retired-mapping'],
          recheck: 'Apply rehashes both names, revalidates identity and containment, then unlinks only the destination name.',
        },
        liveStat,
        archiveStat,
      };
    }
    const hashed = hashFileNoFollow(candidate.destinationPath);
    if (hashed.digest !== base.contentSha256 || !sameFile(hashed.stat, liveStat)) {
      return { effect: { ...base, reason: 'its content changed after install' }, liveStat, archiveStat };
    }
    return {
      effect: {
        ...base,
        action: 'archive',
        receiptDisposition: 'removed',
        conditions: ['destination-unchanged', 'exact-retired-mapping', 'archive-name-exclusive', 'identity-rechecked-before-unlink'],
        recheck: 'Apply rehashes the destination, creates the archive with an exclusive hard link, revalidates identity and digest, then unlinks the destination.',
      },
      liveStat,
      archiveStat,
      hashed,
    };
  } catch (error) {
    return { effect: { ...base, reason: error.message } };
  }
}

function describeLegacyDeletionEffect(candidate, plan) {
  const base = baseEffect(candidate, 'delete', { receiptDisposition: 'removed' });
  base.contentSha256 = typeof candidate.contentSha256 === 'string' && SHA256_PATTERN.test(candidate.contentSha256)
    ? candidate.contentSha256.toLowerCase()
    : null;
  try {
    const stat = inspectDestinationPath(candidate.destinationPath, plan.targetRoot);
    if (!stat) {
      return {
        ...base,
        action: 'already-absent',
        conditions: ['destination-absent'],
        recheck: 'Apply revalidates the legacy verify-then-delete contract before dropping the record.',
      };
    }
    if (!base.contentSha256) {
      return { ...base, action: 'preserve', reason: 'its record has no content digest, so it cannot be verified unchanged' };
    }
    const hashed = hashFileNoFollow(candidate.destinationPath);
    if (hashed.digest !== base.contentSha256 || !sameFile(hashed.stat, stat)) {
      return { ...base, action: 'preserve', reason: 'its content changed after install' };
    }
    return {
      ...base,
      action: 'delete',
      conditions: ['destination-unchanged', 'existing-legacy-verify-then-delete'],
      recheck: 'Apply rehashes and revalidates identity immediately before unlinking under the existing legacy contract.',
    };
  } catch (error) {
    return { ...base, action: 'preserve', reason: error.message };
  }
}

function describeRuntimeMarkerEffect(candidate) {
  return baseEffect(candidate, 'runtime-marker', {
    receiptDisposition: 'retained',
    conditions: ['historical-runtime-marker'],
    recheck: 'No file or receipt mutation; the marker remains tracked.',
  });
}

// npm never packs `.npmignore`, so a package-based plan cannot carry it. The
// installed copy is packaging metadata, not a capability: preserve the bytes
// and drop only the managed record so doctor stays clean and no generic
// verify-then-delete path can remove a file the package excluded.
function describePackagingOnlyMetadataEffect(candidate) {
  return baseEffect(candidate, 'preserve', {
    receiptDisposition: 'removed',
    conditions: ['packaging-only-metadata', 'installed-copy-preserved'],
    recheck: 'Apply revalidates containment but does not delete the installed copy; the managed record is dropped.',
    reason: 'packaging-only metadata is not delivered by npm; the installed copy is preserved',
  });
}

function buildStaleOperationEffects(migration, plan) {
  const candidates = (migration && migration.staleOperationCandidates) || [];
  if (!plan || !plan.targetRoot) {
    return [];
  }
  return candidates.map(candidate => {
    const classification = classifyMissingSource(candidate.sourceRelativePath);
    if (classification === 'retired-managed-source') {
      return inspectRetirementCandidate(candidate, plan).effect;
    }
    if (classification === 'packaging-only-metadata') {
      return describePackagingOnlyMetadataEffect(candidate);
    }
    if (classification === 'runtime-only-marker') {
      return describeRuntimeMarkerEffect(candidate);
    }
    return describeLegacyDeletionEffect(candidate, plan);
  });
}

function describeStaleOperationsPreview(migration, plan) {
  const candidates = (migration && migration.staleOperationCandidates) || [];
  if (candidates.length === 0) {
    return [];
  }
  const effects = buildStaleOperationEffects(migration, plan);
  const lines = [
    `${candidates.length} previously managed file(s) are no longer part of this install plan; `
    + 'the structured preview reports the conditional action and receipt disposition for each path. '
    + 'Exact B6-retired unchanged managed copies are archived; other unchanged stale copies use the '
    + 'existing verify-then-delete reconciliation. Owner drift and conflicting archives are preserved; '
    + 'runtime markers remain tracked. Dry-run statePreview remains conservative and does not claim '
    + 'these effects until apply verifies them.',
  ];
  for (const effect of effects) {
    const destination = effect.destinationPath;
    if (effect.action === 'archive') {
      lines.push(`Retirement preview: ${destination} -> ${effect.archivePath}; the receipt record is removed only after the archive and identity checks pass.`);
    } else if (effect.action === 'recover-unlink') {
      lines.push(`Retirement recovery preview: ${destination} and ${effect.archivePath} are already the same verified file; apply unlinks only the destination name and removes the record.`);
    } else if (effect.action === 'recover-archive') {
      lines.push(`Retirement recovery preview: ${destination} is absent and ${effect.archivePath} already matches the recorded digest; apply only removes the record.`);
    } else if (effect.action === 'already-absent') {
      lines.push(`Retirement preview: ${destination} is already absent; apply removes the record.`);
    } else if (effect.action === 'runtime-marker') {
      lines.push(`Runtime marker ${destination} remains tracked; no file or record is removed.`);
    } else if (Array.isArray(effect.conditions) && effect.conditions.includes('packaging-only-metadata')) {
      lines.push(`Packaging-only metadata ${destination} is preserved; its managed record is dropped because npm never delivers .npmignore bytes.`);
    } else if (effect.action === 'delete') {
      lines.push(`Stale preview: ${destination} is unchanged and will be deleted under the existing verify-then-delete contract; its record is removed.`);
    } else {
      lines.push(`Stale preview: ${destination} will be preserved: ${effect.reason}; ${effect.receiptDisposition === 'removed' ? 'its legacy record is removed' : 'its record is retained'}.`);
    }
  }
  return lines;
}

class PreservedStaleFile extends Error {}

function lstatOrNull(filePath) {
  try {
    return fs.lstatSync(filePath, { bigint: true });
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      return null;
    }
    throw error;
  }
}

// Returns the destination's lstat, or null when it is absent. Every segment
// from the root to the destination is checked with lstat so an in-root
// symlink can never redirect the delete onto its target.
function inspectDestinationPath(destinationPath, targetRoot) {
  const resolvedRoot = path.resolve(targetRoot);
  const resolvedTarget = path.resolve(destinationPath);
  const relativePath = path.relative(resolvedRoot, resolvedTarget);
  if (
    !relativePath
    || relativePath === '..'
    || relativePath.startsWith(`..${path.sep}`)
    || path.isAbsolute(relativePath)
  ) {
    throw new PreservedStaleFile('it is outside the install root');
  }
  assertWithinTrustedRoot(resolvedTarget, resolvedRoot, 'reconcile stale install file');

  const segments = relativePath.split(path.sep);
  let currentPath = resolvedRoot;
  for (let index = 0; index <= segments.length; index += 1) {
    if (index > 0) {
      currentPath = path.join(currentPath, segments[index - 1]);
    }
    const stat = lstatOrNull(currentPath);
    if (!stat) {
      return null;
    }
    if (stat.isSymbolicLink()) {
      throw new PreservedStaleFile(index === segments.length
        ? 'it is a symlink'
        : `its path passes through the symlink ${currentPath}`);
    }
    if (index < segments.length && !stat.isDirectory()) {
      throw new PreservedStaleFile(`${currentPath} is not a directory`);
    }
    if (index === segments.length && !stat.isFile()) {
      throw new PreservedStaleFile('it is not a regular file');
    }
    if (index === segments.length) {
      return stat;
    }
  }
  return null;
}

function hashFileNoFollow(filePath) {
  const flags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
  const descriptor = fs.openSync(filePath, flags);
  try {
    const before = fs.fstatSync(descriptor, { bigint: true });
    if (!before.isFile()) {
      throw new PreservedStaleFile('it is not a regular file');
    }
    const content = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor, { bigint: true });
    if (!sameFile(before, after)) {
      throw new PreservedStaleFile('it changed while being verified');
    }
    return {
      digest: crypto.createHash('sha256').update(content).digest('hex'),
      stat: after,
    };
  } finally {
    fs.closeSync(descriptor);
  }
}

function sameFile(left, right) {
  return Boolean(left && right)
    && left.ino === right.ino
    && left.dev === right.dev
    && left.size === right.size
    && left.mtimeNs === right.mtimeNs
    && left.ctimeNs === right.ctimeNs;
}

function removeEmptyParents(filePath, targetRoot) {
  const resolvedRoot = path.resolve(targetRoot);
  let currentPath = path.dirname(path.resolve(filePath));
  while (
    comparablePath(currentPath) !== comparablePath(resolvedRoot)
    && comparablePath(currentPath).startsWith(`${comparablePath(resolvedRoot)}${path.sep}`)
  ) {
    const stat = lstatOrNull(currentPath);
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory() || fs.readdirSync(currentPath).length > 0) {
      return;
    }
    fs.rmdirSync(currentPath);
    currentPath = path.dirname(currentPath);
  }
}

// Removes one stale destination. Returns true when removed, false when it was
// already absent, and throws PreservedStaleFile when it must be kept.
function removeUnchangedStaleFile(candidate, targetRoot) {
  const initialStat = inspectDestinationPath(candidate.destinationPath, targetRoot);
  if (!initialStat) {
    return false;
  }
  if (typeof candidate.contentSha256 !== 'string' || !SHA256_PATTERN.test(candidate.contentSha256)) {
    throw new PreservedStaleFile('its record has no content digest, so it cannot be verified unchanged');
  }

  const destinationPath = path.resolve(candidate.destinationPath);
  const hashed = hashFileNoFollow(destinationPath);
  if (hashed.digest !== candidate.contentSha256.toLowerCase()) {
    throw new PreservedStaleFile('its content changed after install');
  }
  // Revalidate right before unlinking; the path must still name the exact
  // regular file that was hashed.
  const finalStat = inspectDestinationPath(destinationPath, targetRoot);
  if (!sameFile(initialStat, hashed.stat) || !sameFile(finalStat, hashed.stat)) {
    throw new PreservedStaleFile('it changed while being verified');
  }
  fs.unlinkSync(destinationPath);
  try {
    removeEmptyParents(destinationPath, targetRoot);
  } catch (_error) {
    // Pruning emptied directories is best effort; the stale file is gone.
  }
  return true;
}

function recordRetirement(migration, tx, candidate, effect) {
  tx.effects.push(effect);
  migration.archivedRetiredOperations.push(candidate);
}

// A link may exist even when the post-link verification or unlink failed. This
// helper models that partial effect: it either removes the redundant recovery
// link (destination still intact), accepts a verified archive when the
// destination is already gone, or preserves both names and fails closed.
function resolvePartialArchive(pending, candidate, plan, tx, cause) {
  const index = tx.pending.indexOf(pending);
  if (index >= 0) {
    tx.pending.splice(index, 1);
  }
  let live = null;
  let archive = null;
  let inspectionError = null;
  try {
    live = inspectDestinationPath(candidate.destinationPath, plan.targetRoot);
  } catch (error) {
    inspectionError = error;
  }
  if (!inspectionError) {
    try {
      archive = inspectArchivePath(pending.archivePath, plan.targetRoot);
    } catch (error) {
      inspectionError = error;
    }
  }
  if (inspectionError) {
    // A path that cannot be inspected (for example, a destination swapped for
    // a symlink) is not the same as an absent path. Preserve both names and
    // retain the receipt record instead of inferring recovery from an archive.
    return {
      disposition: 'preserved',
      message: `${cause.message}; partial-state inspection failed (${inspectionError.message}); the destination, archive and receipt record were preserved`,
    };
  }
  if (live && archive && sameFile(live, archive)) {
    try {
      fs.unlinkSync(pending.archivePath);
      return {
        disposition: 'rolled-back',
        message: `${cause.message}; the redundant recovery link was removed because the destination is unchanged`,
      };
    } catch (error) {
      return {
        disposition: 'preserved',
        message: `${cause.message}; the recovery copy remains at ${pending.archivePath} (${error.message})`,
      };
    }
  }
  if (!live && archive) {
    let digest = null;
    try { digest = hashFileNoFollow(pending.archivePath).digest; } catch (_error) { /* fail closed */ }
    if (digest && digest === String(candidate.contentSha256).toLowerCase()) {
      return {
        disposition: 'recovered',
        message: `${cause.message}; the destination was already absent and the verified archive remains at ${pending.archivePath}`,
      };
    }
    return {
      disposition: 'preserved',
      message: `${cause.message}; the archive at ${pending.archivePath} does not match the recorded digest and was preserved`,
    };
  }
  if (live && !archive) {
    return {
      disposition: 'preserved',
      message: `${cause.message}; the destination remains at ${candidate.destinationPath}`,
    };
  }
  if (live && archive) {
    return {
      disposition: 'preserved',
      message: `${cause.message}; the destination and a different recovery copy at ${pending.archivePath} were both preserved`,
    };
  }
  return {
    disposition: 'preserved',
    message: `${cause.message}; no live or archived bytes were removed`,
  };
}

function executeArchive(candidate, plan, inspected, tx, migration) {
  const effect = inspected.effect;
  const archivePath = effect.archivePath;
  const pending = {
    operation: candidate,
    archivePath,
    phase: 'linking',
    expectedStat: inspected.liveStat,
  };
  tx.pending.push(pending);
  try {
    // Re-assert containment before mkdir so a symlinked .ecc-retired cannot
    // create empty directories outside the trusted root.
    assertWithinTrustedRoot(path.dirname(archivePath), plan.targetRoot, 'archive retired managed file');
    fs.mkdirSync(path.dirname(archivePath), { recursive: true });
    assertWithinTrustedRoot(archivePath, plan.targetRoot, 'archive retired managed file');
    const liveBefore = inspectDestinationPath(candidate.destinationPath, plan.targetRoot);
    if (!liveBefore || !sameFile(liveBefore, inspected.liveStat)) {
      throw new PreservedStaleFile('destination changed before archive');
    }
    const hashed = hashFileNoFollow(candidate.destinationPath);
    if (hashed.digest !== effect.contentSha256 || !sameFile(hashed.stat, liveBefore)) {
      throw new PreservedStaleFile('destination changed before archive');
    }
    const existingArchive = lstatOrNull(archivePath);
    if (existingArchive) {
      const existing = inspectArchivePath(archivePath, plan.targetRoot);
      if (!existing || !sameFile(existing, liveBefore)) {
        throw new PreservedStaleFile('archive destination already exists');
      }
      // A concurrent or interrupted run already created the exact link; fall
      // through to the shared identity/digest recheck and unlink.
      pending.phase = 'linked';
    } else {
      fs.linkSync(candidate.destinationPath, archivePath);
      pending.phase = 'linked';
    }
    const archived = hashFileNoFollow(archivePath);
    const live = inspectDestinationPath(candidate.destinationPath, plan.targetRoot);
    if (archived.digest !== hashed.digest || !sameFile(live, archived.stat)
      || live.ino !== hashed.stat.ino || live.dev !== hashed.stat.dev
      || live.size !== hashed.stat.size || live.mtimeNs !== hashed.stat.mtimeNs) {
      throw new PreservedStaleFile('destination changed during archive; recovery copy preserved');
    }
    fs.unlinkSync(candidate.destinationPath);
    pending.phase = 'committed';
    const index = tx.pending.indexOf(pending);
    if (index >= 0) {
      tx.pending.splice(index, 1);
    }
    tx.archived.push(pending);
    recordRetirement(migration, tx, candidate, effect);
  } catch (error) {
    const outcome = resolvePartialArchive(pending, candidate, plan, tx, error);
    if (outcome.disposition === 'recovered') {
      tx.archived.push({ operation: candidate, archivePath: pending.archivePath });
      recordRetirement(migration, tx, candidate, {
        ...effect,
        action: 'recover-archive',
        conditions: ['destination-absent', 'existing-archive-digest-matches'],
        recheck: 'Recovered during apply after a partial archive; the verified archive remains and the record is removed.',
      });
      tx.warnings.push(`Recovered retired managed archive ${candidate.destinationPath}: ${outcome.message}`);
      return;
    }
    throw new Error(outcome.message);
  }
}

function executeRecoverUnlink(candidate, plan, inspected, tx, migration) {
  const effect = inspected.effect;
  const live = inspectDestinationPath(candidate.destinationPath, plan.targetRoot);
  const archive = inspectArchivePath(effect.archivePath, plan.targetRoot);
  if (!live || !archive || !sameFile(live, archive)) {
    throw new PreservedStaleFile('recovery link disappeared or changed');
  }
  const hashedLive = hashFileNoFollow(candidate.destinationPath);
  const hashedArchive = hashFileNoFollow(effect.archivePath);
  if (hashedLive.digest !== effect.contentSha256 || hashedArchive.digest !== effect.contentSha256
    || !sameFile(hashedLive.stat, hashedArchive.stat)) {
    throw new PreservedStaleFile('recovery link no longer matches the recorded digest');
  }
  fs.unlinkSync(candidate.destinationPath);
  tx.archived.push({ operation: candidate, archivePath: effect.archivePath });
  recordRetirement(migration, tx, candidate, effect);
}

function executeAlreadySettled(candidate, plan, inspected, tx, migration) {
  const effect = inspected.effect;
  if (effect.action === 'recover-archive') {
    const archive = inspectArchivePath(effect.archivePath, plan.targetRoot);
    if (!archive) {
      throw new PreservedStaleFile('existing archive disappeared before recovery');
    }
    const hashed = hashFileNoFollow(effect.archivePath);
    if (hashed.digest !== effect.contentSha256 || !sameFile(hashed.stat, archive)) {
      throw new PreservedStaleFile('existing archive changed before recovery');
    }
    tx.archived.push({ operation: candidate, archivePath: effect.archivePath });
  } else if (effect.action === 'already-absent') {
    if (inspectDestinationPath(candidate.destinationPath, plan.targetRoot)) {
      throw new PreservedStaleFile('destination reappeared before reconciliation');
    }
  }
  recordRetirement(migration, tx, candidate, effect);
}

function archiveRetiredOperations(migration, plan, hooks = {}) {
  const tx = { archived: [], pending: [], warnings: [], effects: [] };
  migration.archivedRetiredOperations = [];
  migration.retirementEffects = tx.effects;
  try {
    for (const candidate of migration.staleOperationCandidates || []) {
      if (!candidate || candidate.ownership !== 'managed'
        || classifyMissingSource(candidate.sourceRelativePath) !== 'retired-managed-source') {
        continue;
      }
      try {
        const inspected = inspectRetirementCandidate(candidate, plan);
        const effect = inspected.effect;
        if (effect.action === 'preserve') {
          tx.effects.push(effect);
          tx.warnings.push(`Preserved retired managed conflict ${candidate.destinationPath}: ${effect.reason}`);
        } else if (effect.action === 'archive') {
          executeArchive(candidate, plan, inspected, tx, migration);
        } else if (effect.action === 'recover-unlink') {
          executeRecoverUnlink(candidate, plan, inspected, tx, migration);
        } else {
          executeAlreadySettled(candidate, plan, inspected, tx, migration);
        }
      } catch (error) {
        tx.warnings.push(`Preserved retired managed conflict ${candidate.destinationPath}: ${error.message}`);
        tx.effects.push(baseEffect(candidate, 'preserve', { reason: error.message }));
      }
      if (hooks.afterArchive) hooks.afterArchive(tx);
    }
  } catch (error) {
    try {
      rollbackRetiredOperations(tx, plan);
    } catch (rollbackError) {
      error.rollbackError = rollbackError;
      error.message = `${error.message} Retirement rollback incomplete: ${rollbackError.message}`;
    }
    migration.archivedRetiredOperations = [];
    throw error;
  }
  migration.retirementWarnings = tx.warnings;
  return tx;
}

function rollbackRetiredOperations(tx, plan) {
  const conflicts = [];
  for (const entry of [...(tx.archived || [])].reverse()) {
    try {
      const candidate = entry.operation;
      assertWithinTrustedRoot(entry.archivePath, plan.targetRoot, 'restore retired managed archive');
      assertWithinTrustedRoot(candidate.destinationPath, plan.targetRoot, 'restore retired managed file');
      if (lstatOrNull(candidate.destinationPath)) {
        throw new Error(`Rollback conflict preserved at ${candidate.destinationPath}`);
      }
      const archive = inspectArchivePath(entry.archivePath, plan.targetRoot);
      if (!archive) {
        throw new Error(`Rollback archive missing at ${entry.archivePath}`);
      }
      const hashed = hashFileNoFollow(entry.archivePath);
      if (hashed.digest !== String(candidate.contentSha256).toLowerCase()) {
        throw new Error(`Rollback archive changed; preserved at ${entry.archivePath}`);
      }
      fs.linkSync(entry.archivePath, candidate.destinationPath);
      fs.unlinkSync(entry.archivePath);
    } catch (error) {
      conflicts.push(error.message);
    }
  }
  if (conflicts.length) {
    throw new Error(`Rollback conflicts preserved: ${conflicts.join('; ')}`);
  }
}

/* Legacy deletion retained as a compatibility implementation for non-B6 stale
 * paths. Retirement uses the receipt-driven archive path above. */
function completeLegacyStaleOperationsReconciliation(migration, plan) {
  const removedPaths = [];
  const warnings = [];
  const effects = [];
  for (const candidate of (migration && migration.staleOperationCandidates) || []) {
    // Do not pre-hash here: removeUnchangedStaleFile owns the verify-then-delete
    // race checks and must produce the established warning text on failure.
    let effect = baseEffect(candidate, 'delete', { receiptDisposition: 'removed' });
    effect.contentSha256 = typeof candidate.contentSha256 === 'string'
      && SHA256_PATTERN.test(candidate.contentSha256)
      ? candidate.contentSha256.toLowerCase()
      : null;
    effect.conditions = ['destination-unchanged', 'existing-legacy-verify-then-delete'];
    effect.recheck = 'Apply rehashes and revalidates identity immediately before unlinking under the existing legacy contract.';
    try {
      if (removeUnchangedStaleFile(candidate, plan.targetRoot)) {
        removedPaths.push(path.resolve(candidate.destinationPath));
        effect = { ...effect, action: 'delete', reason: null };
      } else {
        effect = {
          ...effect,
          action: 'already-absent',
          conditions: ['destination-absent'],
          recheck: 'Apply revalidated the legacy verify-then-delete contract and found the destination already absent.',
        };
      }
    } catch (error) {
      const reason = error instanceof PreservedStaleFile
        ? error.message
        : `it could not be verified or removed (${error.message})`;
      warnings.push(
        `Preserved orphaned file ${candidate.destinationPath}: ECC no longer installs it and `
        + `stopped tracking it, but ${reason}; remove it manually if unwanted.`
      );
      effect = { ...effect, action: 'preserve', reason };
    }
    effects.push(effect);
  }
  return { removedPaths, warnings, effects };
}

function orderEffectsForCandidates(effects, candidates) {
  const byDestination = new Map((effects || []).map(effect => [
    comparablePath(effect.destinationPath),
    effect,
  ]));
  return (candidates || [])
    .map(candidate => byDestination.get(comparablePath(candidate.destinationPath)))
    .filter(Boolean);
}

function completeStaleOperationsReconciliation(migration, plan) {
  // Retirement is committed before the receipt by archiveRetiredOperations.
  // Legacy deletion owns only non-B6 stale paths; runtime markers stay tracked;
  // packaging-only metadata keeps its bytes and drops only the record.
  const candidates = (migration && migration.staleOperationCandidates) || [];
  const legacyCandidates = candidates.filter(op =>
    op && classifyMissingSource(op.sourceRelativePath) === 'missing-source-files');
  const legacy = completeLegacyStaleOperationsReconciliation(
    { ...migration, staleOperationCandidates: legacyCandidates },
    plan
  );
  const retirementEffects = (migration && migration.retirementEffects) || [];
  const packagingOnlyEffects = candidates
    .filter(op => op && classifyMissingSource(op.sourceRelativePath) === 'packaging-only-metadata')
    .map(op => describePackagingOnlyMetadataEffect(op));
  const markerEffects = candidates
    .filter(op => op && classifyMissingSource(op.sourceRelativePath) === 'runtime-only-marker')
    .map(op => describeRuntimeMarkerEffect(op));
  const archivedPaths = retirementEffects
    .filter(effect => RETIREMENT_ACTIONS.has(effect.action))
    .map(effect => ({
      destinationPath: effect.destinationPath,
      archivePath: effect.archivePath,
      action: effect.action,
    }));
  return {
    removedPaths: legacy.removedPaths,
    archivedPaths,
    effects: orderEffectsForCandidates(
      [...retirementEffects, ...packagingOnlyEffects, ...legacy.effects, ...markerEffects],
      candidates
    ),
    warnings: [...legacy.warnings, ...((migration && migration.retirementWarnings) || [])],
  };
}

module.exports = {
  buildStaleOperationEffects,
  completeLegacyStaleOperationsReconciliation,
  archiveRetiredOperations,
  rollbackRetiredOperations,
  completeStaleOperationsReconciliation,
  describeStaleOperationsPreview,
  prepareStaleOperationsReconciliation,
  withoutStaleOperations,
};
