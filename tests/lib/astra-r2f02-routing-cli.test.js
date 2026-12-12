'use strict';

/**
 * ECC-ASTRA-FIX-R2-COR / AR2-F02.
 *
 * Counterexample: managedResolutions()/resolve --managed was 6/6, but the actual
 * printed argv under no-config resolved only 2/6 - planner, tdd-guide, e2e-runner
 * and doc-updater came back ROLE_UNKNOWN. The ordinary single-role CLI must
 * consume the canonical six-role definitions, so this test runs the printed argv
 * for real (6 x 4 config states = 24 invocations) against the doctor, and proves
 * the installed closure by actual invocation.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const decision = require('../../scripts/agent-routing/decision');
const { managedResolutions } = require('../../scripts/agent-routing/workflow-bridge');
const { diagnoseAgentConfig } = require('../../scripts/lib/agent-config/doctor');
const { initializeAgentConfig } = require('../../scripts/lib/agent-config/init');
const { stripJsonc } = require('../../scripts/lib/jsonc');

const repoRoot = path.join(__dirname, '..', '..');
const CLI = path.join(repoRoot, 'scripts', 'agent-routing', 'workflow-bridge.js');

function tempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f02-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

function copyDirectory(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyDirectory(source, target);
    else fs.copyFileSync(source, target);
  }
}

/** Install exactly what the agent-routing-core module ships, at its documented layout. */
function installRoutingCore(root) {
  const modules = JSON.parse(fs.readFileSync(path.join(repoRoot, 'manifests', 'install-modules.json'), 'utf8')).modules;
  const core = modules.find(module => module.id === 'agent-routing-core');
  assert.ok(core, 'agent-routing-core must exist in the install manifest');
  for (const relative of core.paths) {
    const source = path.join(repoRoot, relative);
    if (!fs.existsSync(source)) continue;
    if (relative === 'vendor/agent-routing') {
      // The documented mapping: vendor/agent-routing/<pkg> -> scripts/node_modules/<pkg>
      for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        copyDirectory(path.join(source, entry.name), path.join(root, 'scripts', 'node_modules', entry.name));
      }
      continue;
    }
    if (fs.statSync(source).isDirectory()) copyDirectory(source, path.join(root, relative));
    else {
      fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
      fs.copyFileSync(source, path.join(root, relative));
    }
  }
}

const ROLES = {
  planner: { runtime: 'opencode', delegation: 'native' },
  'plan-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' },
  'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' },
  'tdd-guide': { runtime: 'opencode', delegation: 'none' },
  'e2e-runner': { runtime: 'antigravity-cli', delegation: 'none' },
  'doc-updater': { runtime: 'opencode', delegation: 'native' },
};

const CONFIG_CONTROLS = {
  'no-config': () => {},
  init: ({ home, project }) => initializeAgentConfig({
    scope: 'project', runtime: 'opencode', homeDir: home, projectRoot: project, env: {},
  }),
  example: ({ home }) => {
    const example = JSON.parse(stripJsonc(fs.readFileSync(path.join(repoRoot, 'config.example.jsonc'), 'utf8')));
    writeJson(path.join(home, '.config', 'ecc-opl', 'config.jsonc'), example);
  },
  override: ({ home, project }) => {
    writeJson(path.join(home, '.config', 'ecc-opl', 'config.jsonc'), { version: 1, roles: ROLES });
    writeJson(path.join(project, '.ecc-opl', 'config.jsonc'), {
      version: 1,
      roles: { 'tdd-guide': { runtime: 'antigravity-cli' }, 'doc-updater': { model: null } },
    });
  },
};

function runArgv(cli, argv, { home, project }) {
  const options = {
    cwd: project,
    encoding: 'utf8',
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
    },
  };
  try {
    return JSON.parse(execFileSync(process.execPath, [cli, ...argv, '--json'], options));
  } catch (error) {
    // A refusal is a typed decision, not a crash: read it from stdout.
    if (error && typeof error.stdout === 'string' && error.stdout.trim() !== '') return JSON.parse(error.stdout);
    throw error;
  }
}

nodeTest('AR2-F02.1 the ordinary single-role CLI resolves the six canonical roles', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f02-home-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f02-project-'));
  try {
    const entries = managedResolutions({ currentRuntime: 'opencode', homeDir: home, projectRoot: project, repositoryRoot: project });
    assert.equal(entries.length, decision.MANAGED_DELEGATIONS.length);
    for (const entry of entries) {
      const result = runArgv(CLI, entry.argv, { home, project });
      assert.equal(result.ok, true, `${entry.command}:${entry.role}: ${result.code || ''} ${result.reason || ''}`);
      assert.equal(result.command, entry.command);
      assert.equal(result.role, entry.role);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(project, { recursive: true, force: true });
  }
});

nodeTest('AR2-F02.2 six printed argv x four config states agree with the doctor', t => {
  for (const [control, setup] of Object.entries(CONFIG_CONTROLS)) {
    const home = tempRoot(t);
    const project = tempRoot(t);
    setup({ home, project });
    const diagnosed = diagnoseAgentConfig({ currentRuntime: 'opencode', homeDir: home, projectRoot: project, env: {}, repoRoot });
    assert.equal(diagnosed.routing.available, true, control);
    const entries = managedResolutions({
      currentRuntime: 'opencode', homeDir: home, projectRoot: project, repositoryRoot: project,
    });
    assert.equal(entries.length, 6, control);

    for (const [index, entry] of entries.entries()) {
      const reported = diagnosed.routing.decisions[index];
      assert.equal(reported.command, entry.command, control);
      assert.equal(reported.role, entry.role, control);
      const actual = runArgv(CLI, entry.argv, { home, project });
      assert.equal(actual.ok, reported.ok, `${control}: ${entry.command}:${entry.role} ok`);
      if (reported.ok) {
        assert.equal(actual.mode, reported.mode, `${control}: ${entry.command}:${entry.role} mode`);
        assert.equal(actual.runtime, reported.runtime, `${control}: ${entry.command}:${entry.role} runtime`);
        assert.equal(actual.delegation, reported.delegation, `${control}: ${entry.command}:${entry.role} delegation`);
      } else {
        assert.equal(actual.code, reported.code, `${control}: ${entry.command}:${entry.role} code`);
      }
    }
  }
});

nodeTest('AR2-F02.3 the installed closure resolves all six by actual invocation', t => {
  const root = tempRoot(t);
  const home = tempRoot(t);
  installRoutingCore(root);
  const cli = path.join(root, 'scripts', 'agent-routing', 'workflow-bridge.js');
  assert.ok(fs.existsSync(cli), 'the shipped module must install the CLI');

  const entries = managedResolutions({ currentRuntime: 'opencode', homeDir: home, projectRoot: root, repositoryRoot: root });
  assert.equal(entries.length, 6);
  for (const entry of entries) {
    const result = runArgv(cli, entry.argv, { home, project: root });
    assert.equal(result.ok, true, `${entry.command}:${entry.role}: ${result.code || ''} ${result.reason || ''}`);
  }
});
