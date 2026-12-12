'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AR2-02.
 *
 * Acceptance is the verdict's wording: the routing CLI consumes the shared six
 * command/role definitions, prints one argv per definition under each of the
 * four configuration controls, agrees with the doctor in every case, and works
 * from the installed closure alone.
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

function tempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-ar202-'));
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

nodeTest('AR2-02.1 the routing CLI consumes the shared six definitions and prints an argv each', () => {
  const entries = managedResolutions({ currentRuntime: 'opencode', repositoryRoot: repoRoot, projectRoot: repoRoot });
  assert.equal(entries.length, decision.MANAGED_DELEGATIONS.length);
  assert.deepEqual(entries.map(entry => `${entry.command}:${entry.role}`),
    decision.MANAGED_DELEGATIONS.map(entry => `${entry.command}:${entry.role}`));
  for (const entry of entries) {
    assert.equal(entry.argv[0], 'resolve');
    const flag = name => entry.argv[entry.argv.indexOf(name) + 1];
    assert.equal(flag('--command'), entry.command);
    assert.equal(flag('--role'), entry.role);
    if (entry.capability) assert.equal(flag('--capability'), entry.capability);
    else assert.equal(entry.argv.includes('--capability'), false);
    assert.equal(flag('--current-runtime'), 'opencode');
    assert.equal(entry.resolution.ok, true);
  }
});

nodeTest('AR2-02.2 six printed argv x four config controls agree with the doctor', t => {
  for (const [control, setup] of Object.entries(CONFIG_CONTROLS)) {
    const home = tempRoot(t);
    const project = tempRoot(t);
    setup({ home, project });
    const options = { currentRuntime: 'opencode', homeDir: home, projectRoot: project, env: {}, repoRoot };
    const diagnosed = diagnoseAgentConfig(options);
    assert.equal(diagnosed.routing.available, true, control);
    const entries = managedResolutions({ ...options, repositoryRoot: project });
    assert.equal(entries.length, 6, control);

    for (const [index, entry] of entries.entries()) {
      const reported = diagnosed.routing.decisions[index];
      assert.equal(reported.command, entry.command, control);
      assert.equal(reported.role, entry.role, control);
      assert.equal(reported.ok, entry.resolution.ok, `${control}: ${entry.command}:${entry.role} ok`);
      if (entry.resolution.ok) {
        assert.equal(reported.mode, entry.resolution.mode, `${control}: ${entry.command}:${entry.role} mode`);
        assert.equal(reported.runtime, entry.resolution.runtime, `${control}: ${entry.command}:${entry.role} runtime`);
        assert.equal(reported.delegation, entry.resolution.delegation, `${control}: ${entry.command}:${entry.role} delegation`);
      } else {
        assert.equal(reported.code, entry.resolution.code, `${control}: ${entry.command}:${entry.role} code`);
      }
    }
  }
});

nodeTest('AR2-02.3 the installed closure resolves all six without the repository', t => {
  const root = tempRoot(t);
  const home = tempRoot(t);
  installRoutingCore(root);

  const output = execFileSync(
    process.execPath,
    [path.join(root, 'scripts', 'agent-routing', 'workflow-bridge.js'), 'resolve', '--managed',
      '--current-runtime', 'opencode', '--repository', root, '--home', home, '--project', root, '--json'],
    { cwd: root, encoding: 'utf8', env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config') } },
  );
  const parsed = JSON.parse(output);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.entries.length, 6);
  for (const entry of parsed.entries) assert.equal(entry.resolution.ok, true, `${entry.command}:${entry.role}`);
});
