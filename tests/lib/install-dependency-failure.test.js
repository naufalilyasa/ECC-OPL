'use strict';

// P6 installer reliability: a missing transform dependency must fail before any
// completed ownership state is claimed, remain recoverable, and leave user files
// untouched. Fake only the module loader; the install libraries are the real ones.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const REPO = path.resolve(__dirname, '..', '..');
const { applyInstallPlan } = require('../../scripts/lib/install/apply');
const { createInstallState, readInstallState } = require('../../scripts/lib/install-state');
const { describeMissingDependencyError } = require('../../scripts/lib/missing-dependency');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-p6-install-dependency-'));
  const targetRoot = path.join(root, '.agents');
  const installStatePath = path.join(targetRoot, 'ecc-install-state.json');
  const operation = {
    kind: 'copy-file',
    moduleId: 'antigravity-cli-workflows-full',
    sourcePath: path.join(REPO, '.opencode', 'commands', 'plan.md'),
    sourceRelativePath: '.opencode/commands/plan.md',
    destinationPath: path.join(targetRoot, 'skills', 'opl-plan', 'SKILL.md'),
    strategy: 'copy-file',
    ownership: 'managed',
    scaffoldOnly: false,
    contentTransform: 'antigravity-command-to-skill',
  };
  const statePreview = createInstallState({
    adapter: { id: 'antigravity-cli', target: 'antigravity-cli', kind: 'project' },
    targetRoot,
    installStatePath,
    request: { profile: null, modules: ['antigravity-cli-workflows-full'], includeComponents: [], excludeComponents: [] },
    resolution: { selectedModules: ['antigravity-cli-workflows-full'], skippedModules: [] },
    source: { repoVersion: '0.0.0', repoCommit: null, manifestVersion: 1 },
    operations: [operation],
  });
  return {
    root,
    targetRoot,
    installStatePath,
    operation,
    plan: {
      mode: 'manifest',
      sourceRoot: REPO,
      target: 'antigravity-cli',
      adapter: { id: 'antigravity-cli', target: 'antigravity-cli', kind: 'project' },
      targetRoot,
      installRoot: targetRoot,
      installStatePath,
      operations: [operation],
      warnings: [],
      statePreview,
    },
    cleanup() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

function withoutJsYaml(fn) {
  const original = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request === 'js-yaml') {
      const error = new Error("Cannot find module 'js-yaml'");
      error.code = 'MODULE_NOT_FOUND';
      throw error;
    }
    return original.call(this, request, parent, isMain);
  };
  try {
    return fn();
  } finally {
    Module._load = original;
  }
}

test('a missing js-yaml transform dependency fails without claiming unwritten files', () => {
  const f = fixture();
  try {
    let failure;
    withoutJsYaml(() => {
      try {
        applyInstallPlan(f.plan);
      } catch (error) {
        failure = error;
      }
    });
    assert.ok(failure, 'the transform must throw when js-yaml is unavailable');
    assert.equal(failure.code, 'MODULE_NOT_FOUND');
    const actionable = describeMissingDependencyError(failure);
    assert.match(actionable, /js-yaml/);
    assert.match(actionable, /js-yaml@4\.3\.2/);
    assert.equal(fs.existsSync(f.operation.destinationPath), false);
    if (fs.existsSync(f.installStatePath)) {
      const state = readInstallState(f.installStatePath);
      assert.ok(!(state.operations || []).some(operation => (
        operation.destinationPath === f.operation.destinationPath
      )), 'a failed transform must not claim the unwritten destination');
    }
  } finally {
    f.cleanup();
  }
});

test('a retry after the dependency is available succeeds with accurate ownership', () => {
  const f = fixture();
  try {
    withoutJsYaml(() => {
      assert.throws(() => applyInstallPlan(f.plan), /Cannot find module 'js-yaml'/);
    });
    const applied = applyInstallPlan(f.plan);
    assert.equal(applied.applied, true);
    assert.equal(fs.existsSync(f.operation.destinationPath), true);
    const state = readInstallState(f.installStatePath);
    const recorded = (state.operations || []).find(operation => (
      operation.destinationPath === f.operation.destinationPath
    ));
    assert.ok(recorded, 'the successful retry must record ownership');
    assert.equal(recorded.ownership, 'managed');
  } finally {
    f.cleanup();
  }
});
