'use strict';

// Packed-delivery closure: the tarball that ships to consumers must carry
// every source file the retained receipt-selected plan installs. The earlier
// candidate omitted five custom skill families and scripts/preflight-plan.js
// from the package.json allowlist, so a plan generated from the extracted
// package silently lost 39 managed sources. This test inspects the real
// `npm pack` file list and compares it with the plan for the retained modules.

const test = require('node:test');
const { after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..', '..');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');

// The module set recorded by the live OpenCode receipt. This is the retained
// profile the delivery must reproduce, not the lean fresh-install profile.
const RETAINED_MODULES = [
  'commands-core',
  'hooks-runtime',
  'platform-configs',
  'framework-language',
  'database',
  'skill-unified-memory',
  'workflow-quality',
  'orchestration',
  'shared-script-utils',
  'security',
  'agent-routing-core',
];

const RETAINED_SKILL_FAMILIES = [
  'skills/better-typography',
  'skills/design-build',
  'resources/design-patterns/typography-system',
  'skills/ux-typography',
  'skills/workflow-state',
];

let packed = null;

function ensureOpenCodeDist() {
  const required = ['index.js', 'plugins', 'tools']
    .map(name => path.join(REPO, '.opencode', 'dist', name));
  if (required.every(candidate => fs.existsSync(candidate))) return;
  // Other suites deliberately remove the compiled payload; rebuild it with the
  // same script the package prepack runs so this check stays self-contained.
  execFileSync(process.execPath, [path.join(REPO, 'scripts', 'build-opencode.js')], {
    cwd: REPO,
    stdio: 'ignore',
    timeout: 300000,
  });
}

function packOnce() {
  if (!packed) {
    ensureOpenCodeDist();
    const destination = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-packed-closure-'));
    // --ignore-scripts keeps this check independent of the TypeScript build;
    // the packlist itself is the contract under test.
    const output = execFileSync('npm', [
      'pack', '--json', '--ignore-scripts', '--pack-destination', destination,
    ], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: 300000,
      maxBuffer: 64 * 1024 * 1024,
    });
    const [entry] = JSON.parse(output);
    packed = { destination, entry };
  }
  return packed;
}

after(() => {
  if (packed) {
    fs.rmSync(packed.destination, { recursive: true, force: true });
  }
});

function planFrom(sourceRoot, homeDir) {
  return createManifestInstallPlan({
    sourceRoot,
    target: 'opencode',
    homeDir,
    moduleIds: RETAINED_MODULES,
  });
}

function operationKey(operation) {
  return [operation.kind, operation.sourceRelativePath, operation.destinationPath].join('\u0000');
}

test('the packed tarball carries every source in the retained receipt-selected plan', () => {
  const { entry } = packOnce();
  const packedFiles = new Set(entry.files.map(file => file.path));
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-packed-home-'));
  const plan = planFrom(REPO, homeDir);

  const missing = [];
  for (const operation of plan.operations) {
    if (!['copy-file', 'merge-json'].includes(operation.kind)) continue;
    if (!packedFiles.has(operation.sourceRelativePath)) {
      missing.push(operation.sourceRelativePath);
    }
  }
  assert.deepEqual(missing, [], 'every planned source must be inside the packed tarball');

  for (const prefix of RETAINED_SKILL_FAMILIES) {
    assert.ok(
      [...packedFiles].some(file => file === prefix || file.startsWith(`${prefix}/`)),
      `${prefix} must be packed`
    );
  }
  assert.ok(packedFiles.has('scripts/preflight-plan.js'), 'scripts/preflight-plan.js must be packed');

  // Packaging-only metadata is excluded by the plan explicitly. npm can
  // never deliver .npmignore, so it must not look like a silent omission.
  assert.equal(
    plan.operations.some(operation => operation.sourceRelativePath === '.opencode/.npmignore'),
    false,
    'packaging-only metadata must not be an install operation'
  );
});

test('the plan from the extracted tarball equals the plan from the source checkout', () => {
  const { destination, entry } = packOnce();
  const extractDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-packed-extract-'));
  try {
    execFileSync('tar', ['-xzf', path.join(destination, entry.filename), '-C', extractDir], {
      timeout: 120000,
    });
    const packageRoot = path.join(extractDir, 'package');
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-packed-home-'));
    const sourcePlan = planFrom(REPO, homeDir);
    const packedPlan = planFrom(packageRoot, homeDir);

    assert.deepEqual(
      packedPlan.operations.map(operationKey).sort(),
      sourcePlan.operations.map(operationKey).sort(),
      'the extracted package must produce the same operation set as the source checkout'
    );
  } finally {
    fs.rmSync(extractDir, { recursive: true, force: true });
  }
});
