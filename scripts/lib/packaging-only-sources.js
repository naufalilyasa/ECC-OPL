'use strict';

// Source-relative paths that exist only to control npm packaging. npm always
// omits `.npmignore` (and `.gitignore`) from the tarball, so a plan generated
// from the packed package can never deliver these bytes. The install plan
// omits them explicitly in every source mode; an installed copy from an older
// receipt is preserved by stale reconciliation while its managed record is
// dropped. They are packaging metadata, not installable capabilities.
const PACKAGING_ONLY_SOURCE_PATHS = Object.freeze([
  '.opencode/.npmignore',
]);

function normalizeSourceRelativePath(value) {
  return String(value || '')
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/+$/, '');
}

function isPackagingOnlySource(relativePath) {
  const normalized = normalizeSourceRelativePath(relativePath);
  return PACKAGING_ONLY_SOURCE_PATHS.includes(normalized);
}

module.exports = {
  PACKAGING_ONLY_SOURCE_PATHS,
  isPackagingOnlySource,
  normalizeSourceRelativePath,
};
