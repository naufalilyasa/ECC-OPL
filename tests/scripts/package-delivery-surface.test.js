'use strict';

// D2 — the package surface ships the delivery docs and the documented
// recommended explicit module set resolves without changing either lean
// profile or silently broadening the optional Antigravity catalogue.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..', '..');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');

const RECOMMENDED = [
  'commands-core',
  'agents-core',
  'workflow-quality',
  'shared-script-utils',
  'agent-routing-core',
];

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function planFor({ target, moduleIds, projectRoot, homeDir, profileId }) {
  return createManifestInstallPlan({
    sourceRoot: REPO,
    projectRoot,
    homeDir,
    target,
    ...(moduleIds ? { moduleIds } : {}),
    ...(profileId ? { profileId } : {}),
  });
}

test('both delivery docs are declared in the package file surface', () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'));
  for (const relativePath of ['docs/W1-W4-DELIVERY.md', 'docs/CUSTOM-WORKFLOW.md']) {
    assert.ok(packageJson.files.includes(relativePath), `${relativePath} must be packed`);
    assert.equal(fs.existsSync(path.join(REPO, relativePath)), true, `${relativePath} must exist`);
  }
});

test('lean minimal and opencode profiles intentionally omit agent-routing-core', () => {
  for (const profileId of ['minimal', 'opencode']) {
    const plan = planFor({
      target: profileId === 'opencode' ? 'opencode' : 'claude',
      projectRoot: tempDir('ecc-d2-lean-project-'),
      homeDir: tempDir('ecc-d2-lean-home-'),
      profileId,
    });
    assert.equal(plan.selectedModuleIds.includes('agent-routing-core'), false,
      `${profileId} is lean and must not silently become the routing profile`);
  }
});

test('the documented explicit module set resolves the complete OpenCode and AGY closure', () => {
  const shared = ['agent-routing-core', 'commands-core', 'platform-configs',
    'shared-script-utils', 'skill-unified-memory', 'workflow-quality'];
  const expected = {
    opencode: [...shared].sort(),
    'antigravity-cli': [...shared, 'agents-core'].sort(),
  };
  for (const target of ['opencode', 'antigravity-cli']) {
    const plan = planFor({
      target,
      projectRoot: tempDir(`ecc-d2-${target}-project-`),
      homeDir: tempDir(`ecc-d2-${target}-home-`),
      moduleIds: RECOMMENDED,
    });
    assert.deepEqual([...plan.selectedModuleIds].sort(), expected[target]);
    if (target === 'opencode') {
      assert.deepEqual(plan.skippedModuleIds, ['agents-core'],
        'OpenCode has no agents-core target; report the skip instead of silently changing the module');
    }
    assert.ok(plan.operations.some(operation => operation.moduleId === 'agent-routing-core'));
    for (const optional of ['security', 'orchestration', 'media-generation',
      'antigravity-cli-workflows-full', 'hermes-hooks']) {
      assert.equal(plan.selectedModuleIds.includes(optional), false,
        `${target} must not silently include optional module ${optional}`);
    }
  }
});
