'use strict';

// R1 unified managed dispatch resolution: one CLI/function that resolves a
// managed role through the canonical ECC configuration before any runtime or
// model is selected. Disposable HOME/project only; no live runtime is touched.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const bridge = require('../../scripts/agent-routing/workflow-bridge');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fixture({ global = null, project = null } = {}) {
  const home = tempDir('ecc-resolve-home-');
  const projectRoot = tempDir('ecc-resolve-project-');
  if (global) {
    fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
    fs.writeFileSync(path.join(home, '.config', 'ecc-opl', 'config.jsonc'), global);
  }
  if (project) {
    fs.mkdirSync(path.join(projectRoot, '.ecc-opl'), { recursive: true });
    fs.writeFileSync(path.join(projectRoot, '.ecc-opl', 'config.jsonc'), project);
  }
  return { home, projectRoot };
}

function resolve(options) {
  return bridge.resolveManagedDispatch({
    command: 'code-review-quick',
    role: 'code-reviewer',
    currentRuntime: 'opencode',
    env: {},
    ...options,
  });
}

test('a role without an explicit override resolves through the defaults layer', () => {
  const f = fixture({
    global: JSON.stringify({
      version: 1,
      defaults: { runtime: 'antigravity-cli', delegation: 'herdr' },
      roles: {},
    }),
  });
  const result = resolve({
    homeDir: f.home,
    projectRoot: f.projectRoot,
    capability: 'mandatory-review',
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.mode, 'external');
  assert.equal(result.runtime, 'antigravity-cli');
  assert.equal(result.delegation, 'herdr');
});

test('the runtime catalogue reads the actual OpenCode config precedence, including JSONC and V2 agents', () => {
  const home = tempDir('ecc-catalog-home-');
  const project = tempDir('ecc-catalog-project-');
  fs.mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true });
  fs.writeFileSync(path.join(home, '.config', 'opencode', 'opencode.jsonc'), `{
    // global JSONC is a real OpenCode config file
    "model": "global/model-a#high",
    "agents": { "reviewer": { "model": { "providerID": "p", "model": "global/model-b", "variant": "deep" } } },
  }`);
  fs.writeFileSync(path.join(project, 'opencode.json'), JSON.stringify({
    agent: { 'code-reviewer': { model: 'project/model-c#fast', variant: 'legacy-variant' } },
  }));
  fs.mkdirSync(path.join(project, '.opencode'), { recursive: true });
  fs.writeFileSync(path.join(project, '.opencode', 'opencode.jsonc'),
    '{ "provider": { "p": { "models": { "project/model-d": {} } } } }');
  const catalog = bridge.buildRuntimeCatalog({ currentRuntime: 'opencode', repositoryRoot: project, homeDir: home });
  const opencode = catalog.opencode;
  for (const model of ['global/model-a', 'global/model-b', 'project/model-c', 'project/model-d']) {
    assert.ok(opencode.models.includes(model), `missing ${model}`);
  }
  for (const variant of ['high', 'deep', 'fast', 'legacy-variant']) {
    assert.ok(opencode.variants.includes(variant), `missing variant ${variant}`);
  }
  assert.ok(opencode.sources.some(source => source.endsWith('opencode.jsonc')));
});

test('resolve is exported from the workflow bridge', () => {
  assert.equal(typeof bridge.resolveManagedDispatch, 'function');
});

test('the live-shaped default configuration resolves a specialist to native', () => {
  const f = fixture();
  const result = resolve({
    homeDir: f.home,
    projectRoot: f.projectRoot,
    capability: 'mandatory-review',
  });
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'native');
  assert.equal(result.runtime, 'opencode');
  assert.equal(result.delegation, 'native');
  assert.equal(result.authorizationRequired, false);
});

test('a herdr-configured specialist resolves to the external AGY route', () => {
  const f = fixture({
    global: JSON.stringify({
      version: 1,
      roles: { 'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' } },
    }),
  });
  const result = resolve({
    homeDir: f.home,
    projectRoot: f.projectRoot,
    capability: 'mandatory-review',
  });
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'external');
  assert.equal(result.runtime, 'antigravity-cli');
  assert.equal(result.peerKind, 'agy');
  assert.equal(result.delegation, 'herdr');
  assert.equal(result.authorizationRequired, true);
  assert.equal(result.mandatory, true);
});

test('project configuration overrides global configuration', () => {
  const f = fixture({
    global: JSON.stringify({
      version: 1,
      roles: { 'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' } },
    }),
    project: JSON.stringify({
      version: 1,
      roles: { 'code-reviewer': { runtime: 'opencode', delegation: 'native' } },
    }),
  });
  const result = resolve({
    homeDir: f.home,
    projectRoot: f.projectRoot,
    capability: 'mandatory-review',
  });
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'native');
  assert.equal(result.runtime, 'opencode');
});

test('a native route for a different runtime is reported, never silently substituted', () => {
  const f = fixture({
    global: JSON.stringify({
      version: 1,
      roles: { 'code-reviewer': { runtime: 'antigravity-cli', delegation: 'native' } },
    }),
  });
  const result = resolve({
    homeDir: f.home,
    projectRoot: f.projectRoot,
    capability: 'mandatory-review',
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ROUTING_RUNTIME_MISMATCH');
});

test('an unknown role is a typed error, not a throw', () => {
  const f = fixture();
  const result = resolve({
    role: 'not-a-real-role',
    homeDir: f.home,
    projectRoot: f.projectRoot,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ROLE_UNKNOWN');
});

test('an unsupported current runtime is a typed error', () => {
  const f = fixture();
  const result = resolve({
    currentRuntime: 'not-a-runtime',
    homeDir: f.home,
    projectRoot: f.projectRoot,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'RUNTIME_UNKNOWN');
});

test('the resolve CLI prints one JSON decision', () => {
  const f = fixture({
    global: JSON.stringify({
      version: 1,
      roles: { 'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' } },
    }),
  });
  const result = spawnSync(process.execPath, [
    path.join(REPO, 'scripts', 'agent-routing', 'workflow-bridge.js'),
    'resolve',
    '--command', 'code-review-quick',
    '--role', 'code-reviewer',
    '--capability', 'mandatory-review',
    '--current-runtime', 'opencode',
    '--repository', f.projectRoot,
    '--home', f.home,
    '--json',
  ], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: '' } });
  assert.equal(result.status, 0, result.stderr);
  const decision = JSON.parse(result.stdout.trim());
  assert.equal(decision.ok, true);
  assert.equal(decision.mode, 'external');
  assert.equal(decision.runtime, 'antigravity-cli');
  assert.equal(decision.peerKind, 'agy');
});

test('the resolve CLI fails closed with a typed code', () => {
  const f = fixture();
  const result = spawnSync(process.execPath, [
    path.join(REPO, 'scripts', 'agent-routing', 'workflow-bridge.js'),
    'resolve',
    '--command', 'code-review-quick',
    '--role', 'not-a-real-role',
    '--current-runtime', 'opencode',
    '--repository', f.projectRoot,
    '--home', f.home,
    '--json',
  ], { encoding: 'utf8', env: { ...process.env, XDG_CONFIG_HOME: '' } });
  assert.notEqual(result.status, 0);
  const decision = JSON.parse(result.stdout.trim());
  assert.equal(decision.ok, false);
  assert.equal(decision.code, 'ROLE_UNKNOWN');
});
