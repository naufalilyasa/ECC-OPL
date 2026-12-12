'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AF-02.
 *
 * Acceptance is the verdict's wording: six command/role definitions are
 * consistent between the doctor and the routing CLI; the no-config, init,
 * example and override controls hold; route availability is resolved BEFORE the
 * workflow is armed in /plan and /tdd; and the passive doctor dependency closure
 * stays safe (no Ajv through it).
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const decision = require('../../scripts/agent-routing/decision');
const { resolveManagedDispatch } = require('../../scripts/agent-routing/workflow-bridge');
const { diagnoseAgentConfig } = require('../../scripts/lib/agent-config/doctor');
const { initializeAgentConfig } = require('../../scripts/lib/agent-config/init');
const { loadAgentConfig, resolveAgentConfig, validateAgentConfig } = require('../../scripts/lib/agent-config/resolver');
const { readCanonicalRoles } = require('../../scripts/lib/doctor-capability');
const { stripJsonc } = require('../../scripts/lib/jsonc');

const repoRoot = path.join(__dirname, '..', '..');

function tempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-af02-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

nodeTest('AF-02.1 the six command/role definitions have one source', () => {
  const entries = decision.MANAGED_DELEGATIONS;
  assert.equal(entries.length, 6);
  for (const entry of entries) {
    assert.equal(typeof entry.command, 'string');
    assert.equal(typeof entry.role, 'string');
    assert.ok(decision.COMMAND_CLASSES[entry.command], `${entry.command} must be a known command class`);
    if (entry.capability === decision.MANDATORY_ROLE) {
      assert.equal(
        decision.SPECIALIST_ROLE_BY_COMMAND[entry.command],
        entry.role,
        `${entry.command} mandatory role must be the specialist role`,
      );
    } else {
      assert.equal(entry.capability, null);
      assert.notEqual(decision.SPECIALIST_ROLE_BY_COMMAND[entry.command], entry.role,
        `${entry.command} is not a mandatory delegation for ${entry.role}`);
    }
  }
  const pairs = entries.map(entry => `${entry.command}:${entry.role}`);
  assert.equal(new Set(pairs).size, 6, 'each command/role pair is defined once');
});

nodeTest('AF-02.2 doctor and CLI resolve the same six definitions identically', t => {
  const homeDir = tempRoot(t);
  const projectRoot = path.join(homeDir, 'project');
  fs.mkdirSync(projectRoot, { recursive: true });
  const roles = {
    planner: { runtime: 'opencode', delegation: 'native' },
    'plan-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' },
    'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' },
    'tdd-guide': { runtime: 'opencode', delegation: 'none' },
    'e2e-runner': { runtime: 'antigravity-cli', delegation: 'none' },
    'doc-updater': { runtime: 'opencode', delegation: 'native' },
  };
  writeJson(path.join(homeDir, '.config', 'ecc-opl', 'config.jsonc'), { version: 1, roles });

  const options = { currentRuntime: 'opencode', homeDir, projectRoot, env: {}, repoRoot };
  const diagnosed = diagnoseAgentConfig(options);
  assert.equal(diagnosed.routing.available, true);
  assert.deepEqual(
    diagnosed.routing.decisions.map(entry => `${entry.command}:${entry.role}`),
    decision.MANAGED_DELEGATIONS.map(entry => `${entry.command}:${entry.role}`),
    'the doctor consumes the shared definition, not a parallel list',
  );

  for (const entry of decision.MANAGED_DELEGATIONS) {
    const direct = resolveManagedDispatch({
      command: entry.command,
      role: entry.role,
      capability: entry.capability,
      currentRuntime: 'opencode',
      repositoryRoot: projectRoot,
      homeDir,
      projectRoot,
      env: {},
      knownRoles: [entry.role],
    });
    const reported = diagnosed.routing.decisions.find(row => row.command === entry.command && row.role === entry.role);
    assert.equal(reported.ok, direct.ok, `${entry.command}:${entry.role} ok`);
    if (direct.ok) {
      assert.equal(reported.mode, direct.mode);
      assert.equal(reported.runtime, direct.runtime);
      assert.equal(reported.delegation, direct.delegation);
    } else {
      assert.equal(reported.code, direct.code);
    }
  }
});

nodeTest('AF-02.3 the no-config control reports absence instead of a route', t => {
  const homeDir = tempRoot(t);
  const projectRoot = path.join(homeDir, 'project');
  fs.mkdirSync(projectRoot, { recursive: true });

  const canonical = readCanonicalRoles({ homeDir, env: {}, projectRoot });
  assert.equal(canonical.roles, null);
  assert.equal(canonical.error, 'config not found');

  const loaded = loadAgentConfig({ homeDir, projectRoot, env: {} });
  assert.ok(loaded.warnings.includes('no unified configuration'));
  assert.deepEqual(loaded.config.roles, {});

  const diagnosed = diagnoseAgentConfig({ currentRuntime: 'opencode', homeDir, projectRoot, env: {}, repoRoot });
  const planWorkflow = (diagnosed.routing.decisions || []).find(row => row.command === 'plan' && row.role === 'planner');
  assert.ok(planWorkflow && planWorkflow.ok, 'an absent config is not a routing error: builtin defaults stay native');
});

nodeTest('AF-02.4 the init control creates a readable scaffold and preserves it', t => {
  const homeDir = tempRoot(t);
  const projectRoot = path.join(homeDir, 'project');
  fs.mkdirSync(projectRoot, { recursive: true });

  const created = initializeAgentConfig({ scope: 'project', runtime: 'opencode', homeDir, projectRoot, env: {} });
  assert.equal(created.status, 'created');
  const loaded = loadAgentConfig({ homeDir, projectRoot, env: {} });
  assert.deepEqual(loaded.warnings, []);
  assert.equal(loaded.config.defaults.runtime, 'opencode');
  assert.deepEqual(loaded.config.roles, {});

  const again = initializeAgentConfig({ scope: 'project', runtime: 'opencode', homeDir, projectRoot, env: {} });
  assert.equal(again.status, 'preserved');
});

nodeTest('AF-02.5 the shipped example is a valid canonical config', () => {
  const example = JSON.parse(stripJsonc(fs.readFileSync(path.join(repoRoot, 'config.example.jsonc'), 'utf8')));
  const result = validateAgentConfig(example);
  assert.equal(result.valid, true, result.errors.map(error => error.message).join('; '));
});

nodeTest('AF-02.6 the project layer overrides the global layer field by field', t => {
  const homeDir = tempRoot(t);
  const projectRoot = path.join(homeDir, 'project');
  writeJson(path.join(homeDir, '.config', 'ecc-opl', 'config.jsonc'), {
    version: 1,
    roles: { planner: { runtime: 'antigravity-cli', model: 'global-model' } },
  });
  writeJson(path.join(projectRoot, '.ecc-opl', 'config.jsonc'), {
    version: 1,
    roles: { planner: { model: 'project-model' } },
  });

  const resolved = resolveAgentConfig({
    role: 'planner',
    currentRuntime: 'opencode',
    homeDir,
    projectRoot,
    env: {},
  });
  assert.equal(resolved.runtime, 'antigravity-cli', 'the global runtime survives a partial project override');
  assert.equal(resolved.model, 'project-model', 'the project field wins');
});

nodeTest('AF-02.7 route availability is resolved before the workflow is armed', () => {
  const plan = fs.readFileSync(path.join(repoRoot, '.opencode', 'commands', 'plan.md'), 'utf8');
  const planRoute = plan.indexOf('resolve --command plan --role planner');
  const planArm = plan.indexOf('node "$STATE" < <coordinator-input.json>');
  assert.ok(planRoute !== -1 && planArm !== -1);
  assert.ok(planRoute < planArm, '/plan must resolve the route before arming the state');

  const tdd = fs.readFileSync(path.join(repoRoot, '.opencode', 'commands', 'tdd.md'), 'utf8');
  const tddRoute = tdd.indexOf('resolve --command tdd --role tdd-guide');
  const tddArm = tdd.indexOf('--transition --task');
  assert.ok(tddRoute !== -1 && tddArm !== -1);
  assert.ok(tddRoute < tddArm, '/tdd must resolve the route before arming the state');
});

nodeTest('AF-02.8 the doctor dependency closure stays passive and Ajv-free', () => {
  const target = path.join(repoRoot, 'scripts', 'lib', 'doctor-capability.js');
  const script = `
    const Module = require('node:module');
    const load = Module._load;
    Module._load = function (request) {
      if (request === 'ajv' || /agent-config[\\\\/]resolver$/.test(request)) {
        throw new Error('forbidden dependency: ' + request);
      }
      return load.apply(this, arguments);
    };
    const capability = require(${JSON.stringify(target)});
    if (typeof capability.buildCapabilityReport !== 'function') throw new Error('capability surface missing');
    process.stdout.write('ok');
  `;
  const out = execFileSync(process.execPath, ['-e', script], { cwd: repoRoot, encoding: 'utf8' });
  assert.equal(out, 'ok');
});
