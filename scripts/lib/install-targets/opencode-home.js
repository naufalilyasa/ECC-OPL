const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildValidationIssue,
  createInstallTargetAdapter,
  createManagedOperation,
  isForeignPlatformPath,
} = require('./helpers');
const { resolveOpencodeConfigRoot } = require('../opencode-paths');

const COMPILED_PLUGIN_DIST_DIR = path.join('.opencode', 'dist');
const REQUIRED_COMPILED_ARTEFACTS = Object.freeze([
  { relativePath: path.join(COMPILED_PLUGIN_DIST_DIR, 'index.js'), expectedType: 'file' },
  { relativePath: path.join(COMPILED_PLUGIN_DIST_DIR, 'plugins'), expectedType: 'directory' },
]);
const BUILD_COMMAND_HINT = 'node scripts/build-opencode.js (or: npm run build:opencode)';

// Vendored runtime dependencies must resolve from `<configRoot>/scripts/node_modules`,
// which is where Node looks from `<configRoot>/scripts/lib/agent-config/resolver.js`.
// The source tree keeps them outside `node_modules` so they survive git and npm pack.
const VENDORED_RUNTIME_SOURCE = 'vendor/agent-routing';

function isVendoredRuntimeSource(sourceRelativePath) {
  const normalized = String(sourceRelativePath || '').replace(/\\/g, '/');
  return normalized === VENDORED_RUNTIME_SOURCE || normalized.startsWith(`${VENDORED_RUNTIME_SOURCE}/`);
}

function vendoredRuntimeRelative(sourceRelativePath) {
  return String(sourceRelativePath || '')
    .replace(/\\/g, '/')
    .slice(VENDORED_RUNTIME_SOURCE.length)
    .replace(/^\/+/, '');
}

// Errors that mean "this artefact does not exist at the expected path / type".
// Anything else (EACCES, EIO, ...) is a genuine system fault we surface to the
// caller rather than masking as a missing artefact.
const MISSING_ARTEFACT_ERROR_CODES = new Set(['ENOENT', 'ENOTDIR']);

function isExpectedType(absolutePath, expectedType) {
  let stat;
  try {
    stat = fs.statSync(absolutePath);
  } catch (error) {
    if (error && MISSING_ARTEFACT_ERROR_CODES.has(error.code)) {
      return false;
    }
    throw error;
  }
  return expectedType === 'file' ? stat.isFile() : stat.isDirectory();
}

// A reinstall must not silently downgrade a config ECC created wholesale to a
// shared file: uninstall would then leave it behind. The ledger is authoritative
// when it already records this destination; only an unrecorded pre-existing file
// is shared.
function recordedHomeConfigOwnership(installStatePath, homeConfigPath) {
  if (!installStatePath || !fs.existsSync(installStatePath)) return null;
  let state;
  try {
    state = JSON.parse(fs.readFileSync(installStatePath, 'utf8'));
  } catch (_error) {
    return null;
  }
  const recorded = (state && Array.isArray(state.operations) ? state.operations : [])
    .find(operation => operation && operation.destinationPath
      && path.resolve(operation.destinationPath) === path.resolve(homeConfigPath));
  return recorded && recorded.ownership ? recorded.ownership : null;
}

function defaultValidateOpencodeHome(input = {}) {
  if (!input.homeDir && !os.homedir()) {
    return [
      buildValidationIssue(
        'error',
        'missing-home-dir',
        'homeDir is required for home install targets'
      ),
    ];
  }

  if (!input.repoRoot) {
    return [];
  }

  const missingPaths = REQUIRED_COMPILED_ARTEFACTS
    .map(artefact => ({
      relativePath: artefact.relativePath,
      absolutePath: path.join(input.repoRoot, artefact.relativePath),
      expectedType: artefact.expectedType,
    }))
    .filter(entry => !isExpectedType(entry.absolutePath, entry.expectedType));

  if (missingPaths.length > 0) {
    const missingList = missingPaths.map(entry => entry.relativePath).join(', ');
    return [
      buildValidationIssue(
        'error',
        'opencode-plugin-not-built',
        'OpenCode install requires the compiled plugin payload under '
          + `${COMPILED_PLUGIN_DIST_DIR}, but the following artefact(s) were `
          + `missing or had the wrong type: ${missingList}. Run `
          + `${BUILD_COMMAND_HINT} from the repo root before re-running the `
          + 'installer.',
        {
          missingPaths: missingPaths.map(entry => entry.absolutePath),
          missingRelativePaths: missingPaths.map(entry => entry.relativePath),
          expectedTypes: missingPaths.map(entry => entry.expectedType),
        }
      ),
    ];
  }

  return [];
}

module.exports = createInstallTargetAdapter({
  id: 'opencode-home',
  target: 'opencode',
  kind: 'home',
  rootSegments: ['.config', 'opencode'],
  resolveRoot: resolveOpencodeConfigRoot,
  installStatePathSegments: ['ecc-install-state.json'],
  nativeRootRelativePath: '.opencode',
  planOperations(input, adapter) {
    const modules = Array.isArray(input.modules)
      ? input.modules
      : (input.module ? [input.module] : []);
    const operations = modules.flatMap(module => (Array.isArray(module.paths) ? module.paths : [])
      .filter(sourcePath => !isForeignPlatformPath(sourcePath, adapter.target))
      .flatMap(sourcePath => {
        if (isVendoredRuntimeSource(sourcePath)) {
          return [createManagedOperation({
            moduleId: module.id,
            sourceRelativePath: sourcePath,
            destinationPath: path.join(
              adapter.resolveRoot(input),
              'scripts',
              'node_modules',
              vendoredRuntimeRelative(sourcePath),
            ),
            strategy: 'preserve-relative-path',
          })];
        }
        const operation = adapter.createScaffoldOperation(module.id, sourcePath, input);
        if (operation.sourceRelativePath !== '.opencode') {
          return [operation];
        }
        // Keep the repository template's sibling skills path for direct use,
        // but point home installs at the skills copied inside the config root.
        // The home config is merged, not overwritten: owner-managed providers,
        // models, permissions, plugins, and extra registrations stay intact.
        // An existing config becomes a shared file so uninstall retains it.
        const homeConfigPath = path.join(operation.destinationPath, 'opencode.json');
        const homeConfigOperation = createManagedOperation({
          moduleId: module.id,
          sourceRelativePath: '.opencode/opencode.json',
          destinationPath: homeConfigPath,
          strategy: operation.strategy,
          ownership: recordedHomeConfigOwnership(input.installStatePath, homeConfigPath)
            || (fs.existsSync(homeConfigPath) ? 'shared' : 'managed'),
          contentTransform: 'opencode-home-config-merge',
        });
        return [operation, { ...homeConfigOperation, allowUnrecordedMerge: true }];
      }));
    // The global AGENTS.md block is planned whenever the OpenCode home surface is
    // selected, independent of whether a scripts operation happens to exist. It
    // is appended after every module operation so dedupeCopyFileOperations (last
    // copy-file per destination wins) can never shadow it.
    const opencodeRootOperation = operations.find(operation => (
      String(operation.sourceRelativePath).replace(/\\/g, '/') === '.opencode'
    ));
    if (!opencodeRootOperation) return operations;
    const agentsPath = path.join(adapter.resolveRoot(input), 'AGENTS.md');
    const blockOperation = createManagedOperation({
      moduleId: opencodeRootOperation.moduleId,
      sourceRelativePath: 'manifests/install-assets/opencode-agents-discovery-block.md',
      destinationPath: agentsPath,
      strategy: 'preserve-relative-path',
      ownership: recordedHomeConfigOwnership(input.installStatePath, agentsPath)
        || (fs.existsSync(agentsPath) ? 'shared' : 'managed'),
      contentTransform: 'opencode-home-agents-block-merge',
    });
    const withBlock = [...operations, blockOperation];
    const scriptOperation = withBlock.find(operation => (
      String(operation.sourceRelativePath).replace(/\\/g, '/').startsWith('scripts/')
    ));
    if (!scriptOperation) return withBlock;
    // OpenCode's root is ESM, while ECC runtime scripts remain CommonJS.
    // Record this boundary so install, repair and uninstall share ownership.
    return [...withBlock, createManagedOperation({
      moduleId: scriptOperation.moduleId,
      sourceRelativePath: 'manifests/install-assets/commonjs-scripts-package.json',
      destinationPath: path.join(adapter.resolveRoot(input), 'scripts', 'package.json'),
      strategy: 'preserve-relative-path',
    })];
  },
  validate: defaultValidateOpencodeHome,
});
