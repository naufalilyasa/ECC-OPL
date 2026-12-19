'use strict';

// P3 distribution — installer plan, target isolation, packed artifact, installed
// dependency resolution, reinstall and owner-owned file protection.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');
const { applyInstallPlan } = require('../../scripts/lib/install/apply');

const MODULE = 'agent-routing-core';
const AGY_TARGET = 'antigravity-cli';
const OPENCODE_TARGET = 'opencode';

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function normalize(value) {
  return String(value || '').replace(/\\/g, '/');
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function read(file) {
  return fs.readFileSync(file);
}

// An exported source tree has no node_modules; only assert the negative when the
// repository copy actually exists, so the suite reproduces from the archive.
function assertNotRepoSideModules(resolvedPath) {
  const repoSideModules = path.join(REPO, 'node_modules');
  if (!fs.existsSync(repoSideModules)) return;
  assert.equal(
    normalize(resolvedPath).startsWith(`${normalize(fs.realpathSync(repoSideModules))}/`),
    false,
    'installed ajv must not resolve from the repository node_modules',
  );
}

function runNpm(args, options = {}) {
  let binary = 'npm';
  let commandArgs = args;
  if (process.platform === 'win32') {
    const dirs = [path.dirname(process.execPath), ...(process.env.PATH || '').split(path.delimiter)];
    const candidates = [process.env.npm_execpath,
      ...dirs.filter(Boolean).map(dir => path.join(dir, 'node_modules/npm/bin/npm-cli.js'))];
    const cli = candidates.find(file => file && path.basename(file) === 'npm-cli.js' && fs.existsSync(file));
    if (!cli) throw new Error('npm-cli.js not found; use a Node installation with npm');
    binary = process.execPath;
    commandArgs = [cli, ...args];
  }
  return spawnSync(binary, commandArgs, {
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 32 * 1024 * 1024,
    shell: false,
    ...options,
  });
}

function manifest() {
  return JSON.parse(fs.readFileSync(path.join(REPO, 'manifests', 'install-modules.json'), 'utf8'));
}

function profiles() {
  return JSON.parse(fs.readFileSync(path.join(REPO, 'manifests', 'install-profiles.json'), 'utf8'));
}

function planFor(options) {
  const projectRoot = options.projectRoot || tempDir('ecc-p3-project-');
  const homeDir = options.homeDir || tempDir('ecc-p3-home-');
  return createManifestInstallPlan({
    sourceRoot: options.sourceRoot || REPO,
    projectRoot,
    homeDir,
    target: options.target,
    moduleIds: options.moduleIds || [MODULE],
    ...(options.profileId ? { profileId: options.profileId } : {}),
    ...(options.env ? { env: options.env } : {}),
  });
}

function destinations(plan) {
  return plan.operations.map(operation => normalize(operation.destinationPath));
}

// ---------------------------------------------------------------------------
// Manifest wiring
// ---------------------------------------------------------------------------

test('the routing module is declared once, for exactly two targets, after hooks-runtime', () => {
  const data = manifest();
  const entries = data.modules.filter(module => module.id === MODULE);
  assert.equal(entries.length, 1);
  const module = entries[0];
  assert.deepEqual(module.targets, [OPENCODE_TARGET, AGY_TARGET]);
  assert.deepEqual([...module.paths].sort(), [
    'schemas/agent-config.schema.json',
    'schemas/agent-config-v2.schema.json',
    'scripts/agent-routing',
    'scripts/lib/agent-config/doctor.js',
    'scripts/lib/agent-config/jsonc-model-edit.js',
    'scripts/lib/agent-config/native-projection.js',
    'scripts/lib/agent-config/resolver.js',
    'scripts/lib/agent-config/schema-cache.js',
    'scripts/lib/agent-config/selection.js',
    'scripts/lib/jsonc.js',
    'vendor/agent-routing',
  ].sort());
  assert.deepEqual(module.dependencies, ['shared-script-utils'],
    'the routing module must declare the work-item helper dependency it records evidence with');
  assert.equal(module.defaultInstall, false);
  assert.equal(module.cost, 'light');
  assert.ok(module.description.length > 40);

  const ids = data.modules.map(entry => entry.id);
  assert.ok(ids.indexOf(MODULE) > ids.indexOf('hooks-runtime'), 'module order decides shared-destination ownership');
  assert.equal(new Set(ids).size, ids.length);

  const full = profiles().profiles.full.modules;
  assert.ok(full.includes(MODULE), 'full profile must include every module');
  assert.equal(full.filter(id => id === MODULE).length, 1);
});

test('every declared routing path exists in the repository', () => {
  const module = manifest().modules.find(entry => entry.id === MODULE);
  for (const relativePath of module.paths) {
    assert.equal(fs.existsSync(path.join(REPO, relativePath)), true, `${relativePath} must exist`);
  }
});

// ---------------------------------------------------------------------------
// Plan shape and target isolation
// ---------------------------------------------------------------------------

test('the Antigravity plan delivers the routing modules, schema, resolver and Ajv closure', () => {
  const plan = planFor({ target: AGY_TARGET });
  const root = path.join(plan.targetRoot);
  const paths = destinations(plan);

  assert.ok(paths.includes(normalize(path.join(root, 'scripts', 'agent-routing', 'index.js'))));
  assert.ok(paths.includes(normalize(path.join(root, 'scripts', 'agent-routing', 'decision.js'))));
  assert.ok(paths.includes(normalize(path.join(root, 'scripts', 'lib', 'agent-config', 'resolver.js'))));
  assert.ok(paths.includes(normalize(path.join(root, 'scripts', 'lib', 'jsonc.js'))));
  assert.ok(paths.includes(normalize(path.join(root, 'schemas', 'agent-config.schema.json'))));
  assert.ok(paths.includes(normalize(path.join(root, 'scripts', 'package.json'))));
  assert.ok(paths.includes(normalize(path.join(root, 'scripts', 'lib', 'work-item', 'work-item.js'))));
  assert.ok(paths.includes(normalize(path.join(root, 'scripts', 'lib', 'state-store', 'file-lock.js'))));

  const vendored = paths.filter(entry => entry.includes('/scripts/node_modules/'));
  assert.ok(vendored.length > 0, 'AGY must plan vendored dependency operations');
  assert.ok(vendored.some(entry => entry.endsWith('/scripts/node_modules/ajv/package.json')));
  assert.ok(vendored.some(entry => entry.endsWith('/scripts/node_modules/fast-uri/package.json')));
  assert.equal(vendored.some(entry => entry.endsWith('/package.json') === false && entry.includes('/scripts/node_modules//')), false);

  for (const destination of paths) {
    assert.ok(
      destination.startsWith(`${normalize(root)}/scripts/`)
        || destination.startsWith(`${normalize(root)}/schemas/`)
        || destination === normalize(path.join(root, 'ecc-install-state.json')),
      `unexpected AGY destination ${destination}`,
    );
  }
});

test('the OpenCode plan delivers the same closure under the config root', () => {
  const homeDir = tempDir('ecc-p3-oc-home-');
  const configRoot = path.join(homeDir, '.config', 'opencode');
  const plan = planFor({
    target: OPENCODE_TARGET,
    homeDir,
    env: { ...process.env, OPENCODE_CONFIG_DIR: configRoot },
  });
  const paths = destinations(plan);
  assert.ok(paths.includes(normalize(path.join(configRoot, 'scripts', 'agent-routing', 'index.js'))));
  assert.ok(paths.includes(normalize(path.join(configRoot, 'scripts', 'lib', 'agent-config', 'resolver.js'))));
  assert.ok(paths.includes(normalize(path.join(configRoot, 'scripts', 'lib', 'jsonc.js'))));
  assert.ok(paths.includes(normalize(path.join(configRoot, 'schemas', 'agent-config.schema.json'))));
  assert.ok(paths.includes(normalize(path.join(configRoot, 'scripts', 'node_modules', 'ajv', 'package.json'))));
  assert.ok(paths.includes(normalize(path.join(configRoot, 'scripts', 'lib', 'work-item', 'work-item.js'))));
  assert.ok(paths.includes(normalize(path.join(configRoot, 'scripts', 'lib', 'state-store', 'file-lock.js'))));
  assert.ok(paths.includes(normalize(path.join(configRoot, 'scripts', 'package.json'))));
  assert.equal(paths.some(entry => entry.endsWith('/opencode.json')), false, 'routing must not merge the owner config');
});

test('no target other than opencode and antigravity-cli plans a routing operation', () => {
  const targets = ['claude', 'claude-project', 'cursor', 'antigravity', 'codex', 'zed', 'hermes', 'kimi'];
  for (const target of targets) {
    const plan = planFor({ target });
    const owned = plan.operations.filter(operation => operation.moduleId === MODULE);
    assert.equal(owned.length, 0, `${target} must plan no ${MODULE} operation`);
    const routingDestinations = destinations(plan).filter(entry => (
      entry.includes('/scripts/agent-routing/') || entry.includes('/vendor/agent-routing')
    ));
    assert.deepEqual(routingDestinations, [], `${target} must not receive the routing tree`);
  }
});

test('the full profile collapses the shared resolver and JSONC destinations onto the routing module', () => {
  const homeDir = tempDir('ecc-p3-full-home-');
  const configRoot = path.join(homeDir, '.config', 'opencode');
  const plan = planFor({
    target: OPENCODE_TARGET,
    homeDir,
    profileId: 'full',
    env: { ...process.env, OPENCODE_CONFIG_DIR: configRoot },
  });
  for (const shared of ['scripts/lib/agent-config/resolver.js', 'scripts/lib/jsonc.js']) {
    const destination = normalize(path.join(configRoot, shared));
    const matches = plan.operations.filter(operation => normalize(operation.destinationPath) === destination);
    assert.equal(matches.length, 1, `${shared} must collapse to one operation`);
    assert.equal(matches[0].moduleId, MODULE, `${shared} ownership must follow the later module`);
    assert.equal(
      sha256(read(matches[0].sourcePath)),
      sha256(read(path.join(REPO, shared))),
      `${shared} bytes must be unchanged`,
    );
  }
});

test('the routing plan touches no provider, authentication, permission or workflow-gate destination', () => {
  for (const target of [AGY_TARGET, OPENCODE_TARGET]) {
    const plan = planFor({ target });
    for (const destination of destinations(plan)) {
      assert.doesNotMatch(destination, /auth\.json|credentials|providers?|permissions?|active\.json|settings\.json/i);
    }
  }
});

// ---------------------------------------------------------------------------
// Installed resolution
// ---------------------------------------------------------------------------

test('the installed Antigravity copy loads its resolver, schema and vendored Ajv from the install root', () => {
  const projectRoot = tempDir('ecc-p3-agy-install-');
  const plan = planFor({ target: AGY_TARGET, projectRoot });
  const result = applyInstallPlan(plan);
  assert.equal(result.applied, true);

  const root = path.join(projectRoot, '.agents');
  const installedIndex = path.join(root, 'scripts', 'agent-routing', 'index.js');
  assert.equal(fs.existsSync(installedIndex), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'scripts', 'package.json'), 'utf8')).type, 'commonjs');

  const installed = require(installedIndex);
  assert.equal(typeof installed.resolveRoutingDecision, 'function');

  const homeDir = path.join(projectRoot, 'home');
  fs.mkdirSync(path.join(homeDir, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, '.ecc-opl'), { recursive: true });
  const decision = installed.resolveRoutingDecision({
    role: 'planner',
    currentRuntime: AGY_TARGET,
    knownRoles: ['planner'],
    runtimeCatalog: {},
    homeDir,
    projectRoot,
  });
  assert.equal(decision.mode, 'native');
  assert.equal(decision.runtime, AGY_TARGET);

  const realRoot = fs.realpathSync(root);
  const resolvedAjv = fs.realpathSync(require.resolve('ajv', { paths: [path.join(root, 'scripts')] }));
  assert.ok(normalize(resolvedAjv).startsWith(`${normalize(realRoot)}/scripts/node_modules/`), resolvedAjv);
  assertNotRepoSideModules(resolvedAjv);
  assert.equal(installed.verifyAssignmentResult(`ASSIGNMENT: A1\nVERDICT: APPROVE\nREVIEWED_SHA256: n/a\nBLOCKERS_OPEN: 0\nFINDINGS: <none>\nRESULT: COMPLETE`, { assignmentId: 'A1', artifactSha256: 'n/a' }).ok, true);
  assert.equal(typeof installed.planSupplementalReview, 'function');
  assert.equal(typeof installed.planMandatoryReview, 'function');
  assert.equal(typeof installed.resolveReviewScope, 'function');
  assert.equal(installed.MANDATORY_ROLE, 'mandatory-review');
});

test('reinstall is idempotent and a user-owned routing file is preserved', () => {
  const projectRoot = tempDir('ecc-p3-agy-reinstall-');
  const options = { target: AGY_TARGET, projectRoot };
  const first = applyInstallPlan(planFor(options));
  assert.equal(first.applied, true);
  const decisionPath = path.join(projectRoot, '.agents', 'scripts', 'agent-routing', 'decision.js');
  const installedDigest = sha256(read(decisionPath));

  const second = applyInstallPlan(planFor(options));
  assert.equal(second.applied, true);
  assert.equal(sha256(read(decisionPath)), installedDigest);
  const state = JSON.parse(fs.readFileSync(path.join(projectRoot, '.agents', 'ecc-install-state.json'), 'utf8'));
  const records = (state.operations || []).filter(operation => normalize(operation.destinationPath) === normalize(decisionPath));
  assert.equal(records.length, 1);

  fs.writeFileSync(decisionPath, 'module.exports = { ownerOwned: true };\n');
  const third = applyInstallPlan(planFor(options));
  assert.equal(read(decisionPath).toString('utf8'), 'module.exports = { ownerOwned: true };\n');
  assert.ok(third.skippedOperations.some(operation => normalize(operation.destinationPath) === normalize(decisionPath)));
  assert.ok(third.warnings.some(warning => /preserved user-modified managed file/i.test(warning)));
});

// ---------------------------------------------------------------------------
// Packed artifact
// ---------------------------------------------------------------------------

test('the packed tarball carries the routing tree, schema, resolver and Ajv closure', () => {
  const packRoot = tempDir('ecc-p3-pack-');
  const pack = runNpm(['pack', '--json', '--ignore-scripts', '--pack-destination', packRoot], { cwd: REPO });
  assert.equal(pack.status, 0, pack.stderr);
  const packed = JSON.parse(pack.stdout);
  const tarball = path.join(packRoot, packed[0].filename);
  assert.equal(fs.existsSync(tarball), true);

  const extractRoot = tempDir('ecc-p3-pack-extract-');
  const extract = spawnSync('tar', ['-xzf', tarball, '-C', extractRoot], { encoding: 'utf8' });
  assert.equal(extract.status, 0, extract.stderr);
  const packageRoot = path.join(extractRoot, 'package');
  for (const relativePath of [
    'scripts/agent-routing/index.js',
    'scripts/agent-routing/decision.js',
    'scripts/agent-routing/herdr.js',
    'scripts/agent-routing/verdict.js',
    'scripts/agent-routing/workflow-bridge.js',
    'scripts/lib/agent-config/jsonc-model-edit.js',
    'scripts/lib/agent-config/native-projection.js',
    'scripts/lib/agent-config/resolver.js',
    'scripts/lib/agent-config/selection.js',
    'scripts/lib/jsonc.js',
    'schemas/agent-config.schema.json',
    'vendor/agent-routing/NOTICE.md',
    'vendor/agent-routing/ajv/package.json',
    'vendor/agent-routing/fast-uri/package.json',
  ]) {
    assert.equal(fs.existsSync(path.join(packageRoot, relativePath)), true, `${relativePath} must be packed`);
  }

  const projectRoot = tempDir('ecc-p3-pack-project-');
  const plan = createManifestInstallPlan({
    sourceRoot: packageRoot,
    projectRoot,
    homeDir: tempDir('ecc-p3-pack-home-'),
    target: AGY_TARGET,
    moduleIds: [MODULE],
  });
  const paths = destinations(plan);
  assert.ok(paths.some(entry => entry.endsWith('/scripts/node_modules/ajv/package.json')));
  assert.ok(paths.some(entry => entry.endsWith('/scripts/agent-routing/index.js')));

  // Planning from the tarball is not enough: the packed install must actually
  // load and resolve its own dependency closure.
  const applied = applyInstallPlan(plan);
  assert.equal(applied.applied, true);
  const installRoot = path.join(projectRoot, '.agents');
  const installed = require(path.join(installRoot, 'scripts', 'agent-routing', 'index.js'));
  assert.equal(typeof installed.resolveRoutingDecision, 'function');
  const realInstallRoot = fs.realpathSync(installRoot);
  const resolvedAjv = fs.realpathSync(require.resolve('ajv', { paths: [path.join(installRoot, 'scripts')] }));
  assert.ok(normalize(resolvedAjv).startsWith(`${normalize(realInstallRoot)}/scripts/node_modules/`), resolvedAjv);
  assertNotRepoSideModules(resolvedAjv);
});

// ---------------------------------------------------------------------------
// Baseline gates
// ---------------------------------------------------------------------------

test('the manifest validator passes with no missing-path references', () => {
  const run = spawnSync(process.execPath, ['scripts/ci/validate-install-manifests.js'], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 120000,
  });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  const errors = `${run.stdout}${run.stderr}`.split('\n').filter(line => line.startsWith('ERROR:'));
  assert.deepEqual(errors, [], `the manifest validator must not report errors: ${errors.join(' | ')}`);
});
