'use strict';

// A filtered, additive OpenCode install selects no hook activation file. It must
// not be mistaken for a plan that deactivates the hooks it deliberately leaves
// untouched, and it must never rewrite or remove the recorded activation files.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..', '..');
const { assertOpenCodeHookDeactivationReady, applyInstallPlan } = require('../../scripts/lib/install/apply');
const { createInstallState } = require('../../scripts/lib/install-state');

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p5-activation-'));
  const statePath = path.join(root, 'ecc-install-state.json');
  const activationPath = path.join(root, 'dist', 'plugins', 'ecc-hooks.js');
  fs.mkdirSync(path.dirname(activationPath), { recursive: true });
  const content = 'module.exports = { active: true };\n';
  fs.writeFileSync(activationPath, content);
  const state = createInstallState({
    adapter: { id: 'opencode', target: 'opencode', kind: 'home' },
    targetRoot: root,
    installStatePath: statePath,
    request: { modules: ['platform-configs'] },
    resolution: { selectedModules: ['platform-configs'], skippedModules: [] },
    source: { repoVersion: '0.0.0', repoCommit: null, manifestVersion: 1 },
    operations: [{
      kind: 'copy-file',
      moduleId: 'platform-configs',
      sourceRelativePath: '.opencode/dist/plugins/ecc-hooks.js',
      destinationPath: activationPath,
      ownership: 'managed',
      strategy: 'copy',
      scaffoldOnly: false,
      contentSha256: sha256(content),
    }],
  });
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
  const plan = {
    adapter: { id: 'opencode', target: 'opencode', kind: 'home' },
    target: 'opencode',
    targetRoot: root,
    installStatePath: statePath,
    sourceRoot: REPO,
    operations: [],
    statePreview: state,
  };
  return { root, statePath, activationPath, content, plan };
}

test('an additive filtered plan preserves recorded OpenCode activation files', () => {
  const f = fixture();
  try {
    assert.throws(
      () => assertOpenCodeHookDeactivationReady(f.plan),
      /user-owned, modified, unverifiable or stale activation/,
      'a plan with no activation replacement must still be refused by default',
    );
    const snapshot = assertOpenCodeHookDeactivationReady({ ...f.plan, preserveOpenCodeActivation: true });
    assert.equal(snapshot.size, 0, 'untouched activation files are not deactivation candidates');
    assert.equal(fs.readFileSync(f.activationPath, 'utf8'), f.content);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test('the preservation flag cannot be used to suppress a real deactivation operation', () => {
  const f = fixture();
  try {
    assert.throws(
      () => assertOpenCodeHookDeactivationReady({
        ...f.plan,
        preserveOpenCodeActivation: true,
        operations: [{
          kind: 'copy-file',
          sourceRelativePath: '.opencode/dist/plugins/ecc-hooks.js',
          destinationPath: f.activationPath,
          contentTransform: 'opencode-disable-ecc-hooks',
        }],
      }),
      /cannot accompany activation operations/,
    );
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test('an unrecorded active plugin alias is preserved by the additive flag', () => {
  const f = fixture();
  try {
    const aliasPath = path.join(f.root, 'plugins', 'index.js');
    fs.mkdirSync(path.dirname(aliasPath), { recursive: true });
    fs.copyFileSync(path.join(REPO, '.opencode', 'plugins', 'index.ts'), aliasPath);
    assert.throws(
      () => assertOpenCodeHookDeactivationReady(f.plan),
      /user-owned, modified, unverifiable or stale activation/,
    );
    const snapshot = assertOpenCodeHookDeactivationReady({ ...f.plan, preserveOpenCodeActivation: true });
    assert.equal(snapshot.size, 0);
    assert.equal(fs.readFileSync(aliasPath).length, fs.readFileSync(path.join(REPO, '.opencode', 'plugins', 'index.ts')).length);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});

test('an apply-level additive plan leaves the activation file and its record intact', () => {
  const f = fixture();
  try {
    const applied = applyInstallPlan({ ...f.plan, preserveOpenCodeActivation: true });
    assert.equal(applied.applied, true);
    assert.equal(fs.readFileSync(f.activationPath, 'utf8'), f.content);
    const state = JSON.parse(fs.readFileSync(f.statePath, 'utf8'));
    assert.equal(state.operations.filter(operation => operation.destinationPath === f.activationPath).length, 1);
  } finally {
    fs.rmSync(f.root, { recursive: true, force: true });
  }
});
