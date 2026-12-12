'use strict';

/**
 * ECC-CONFIG-CONSULT-001 stage 1: schema fallback + modelPolicy, authoritative
 * role vocabulary, and the doctor's effective matrix with drift detection.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  loadAgentConfig,
  resolveAgentConfig,
  validateAgentConfig,
  validateEffectiveConfig,
} = require('../../scripts/lib/agent-config/resolver');
const { diagnoseAgentConfig } = require('../../scripts/lib/agent-config/doctor');

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'config-consult-s1-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const home = path.join(base, 'home');
  const project = path.join(base, 'project');
  const native = path.join(home, '.config', 'opencode');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(project, '.ecc-opl'), { recursive: true });
  fs.mkdirSync(native, { recursive: true });
  return {
    home,
    project,
    env: { XDG_CONFIG_HOME: path.join(home, '.config') },
    globalPath: path.join(home, '.config', 'ecc-opl', 'config.jsonc'),
    projectPath: path.join(project, '.ecc-opl', 'config.jsonc'),
    nativePath: path.join(native, 'opencode.json'),
    writeGlobal(value) { fs.writeFileSync(this.globalPath, typeof value === 'string' ? value : JSON.stringify(value)); },
    writeProject(value) { fs.writeFileSync(this.projectPath, typeof value === 'string' ? value : JSON.stringify(value)); },
    writeNative(value) { fs.writeFileSync(this.nativePath, JSON.stringify(value)); },
  };
}

function resolve(f, overrides = {}) {
  return resolveAgentConfig({
    role: 'planner',
    currentRuntime: 'opencode',
    knownRoles: ['planner'],
    homeDir: f.home,
    projectRoot: f.project,
    env: f.env,
    ...overrides,
  });
}

nodeTest('S1.1 the schema accepts modelPolicy and fallback while old role shapes stay valid', () => {
  const legacy = validateAgentConfig({ version: 1, roles: { planner: { model: 'p/x', variant: 'low' } } });
  assert.equal(legacy.valid, true, JSON.stringify(legacy.errors));

  const extended = validateAgentConfig({
    version: 1,
    roles: {
      planner: { modelPolicy: 'fallback', fallback: { model: 'p/y', variant: 'high' } },
      'code-reviewer': { modelPolicy: 'strict', fallback: { model: null, variant: null } },
    },
  });
  assert.equal(extended.valid, true, JSON.stringify(extended.errors));

  for (const bad of [
    { version: 1, roles: { planner: { modelPolicy: 'sometimes' } } },
    { version: 1, roles: { planner: { fallback: { model: 'p/y', extra: true } } } },
    { version: 1, roles: { planner: { fallback: 'p/y' } } },
  ]) {
    assert.equal(validateAgentConfig(bad).valid, false, JSON.stringify(bad));
  }
});

nodeTest('S1.2 the resolver applies modelPolicy and fallback through the layer precedence', t => {
  const f = fixture(t);
  f.writeGlobal({
    version: 1,
    defaults: { modelPolicy: 'fallback', fallback: { model: 'p/global' } },
  });
  const inherited = resolve(f);
  assert.equal(inherited.modelPolicy, 'fallback');
  assert.deepEqual(inherited.fallback, { model: 'p/global' });

  f.writeProject({ version: 1, roles: { planner: { modelPolicy: 'strict', fallback: { variant: 'low' } } } });
  const projected = resolve(f);
  assert.equal(projected.modelPolicy, 'strict', 'the project role wins over global defaults');
  assert.deepEqual(projected.fallback, { variant: 'low' }, 'a project role replaces the fallback object');

  fs.rmSync(f.projectPath);
  fs.rmSync(f.globalPath);
  const bare = resolve(f);
  assert.equal(bare.modelPolicy, 'inherit');
  assert.equal(bare.fallback, null);
});

nodeTest('S1.3 only a null model inherits; fallback is validated independently and is no candidate', t => {
  const f = fixture(t);
  const runtimeCatalog = { opencode: { models: ['known/model'], variants: ['low', 'high'] } };
  const diagnose = () => validateEffectiveConfig({
    ...loadAgentConfig({ homeDir: f.home, projectRoot: f.project, env: f.env }),
    currentRuntime: 'opencode',
    runtimeCatalog,
  });

  f.writeGlobal({ version: 1, roles: { planner: { model: null } } });
  const inherited = diagnose();
  assert.equal(inherited.diagnostics.filter(d => /MODEL|FALLBACK/.test(d.code)).length, 0, 'null inherits silently');
  assert.equal(inherited.valid, true);

  f.writeGlobal({ version: 1, roles: { planner: { model: 'missing/model' } } });
  const explicit = diagnose();
  assert.ok(explicit.diagnostics.some(d => d.code === 'CONFIG_MODEL_UNAVAILABLE' && d.severity === 'error'));
  assert.equal(explicit.valid, false, 'an explicit unavailable model is never a silent inherit');

  // The fallback is validated even when the primary is available.
  f.writeGlobal({ version: 1, roles: { planner: { model: 'known/model', fallback: { model: 'nope/model' } } } });
  assert.ok(diagnose().diagnostics.some(d => d.code === 'CONFIG_MODEL_FALLBACK_UNKNOWN' && d.severity === 'error'));

  // A nullable variant is accepted; a declared one must exist.
  f.writeGlobal({ version: 1, roles: { planner: { model: 'known/model', fallback: { model: 'known/model', variant: null } } } });
  assert.ok(!diagnose().diagnostics.some(d => d.code.startsWith('CONFIG_') && d.code.includes('FALLBACK')));

  f.writeGlobal({ version: 1, roles: { planner: { model: 'missing/model', fallback: { model: 'known/model', variant: 'bogus' } } } });
  assert.ok(diagnose().diagnostics.some(d => d.code === 'CONFIG_VARIANT_FALLBACK_UNKNOWN' && d.severity === 'error'));

  // An unavailable primary is an error, never a fallback candidate.
  f.writeGlobal({ version: 1, roles: { planner: { model: 'missing/model', modelPolicy: 'fallback', fallback: { model: 'known/model', variant: 'low' } } } });
  const unavailable = diagnose();
  assert.ok(unavailable.diagnostics.some(d => d.code === 'CONFIG_MODEL_UNAVAILABLE' && d.severity === 'error'));
  assert.ok(!unavailable.diagnostics.some(d => d.code === 'CONFIG_MODEL_FALLBACK'), 'no would-be-applied claim');
  assert.equal(unavailable.valid, false);
});

nodeTest('S1.4 a supplied role vocabulary is authoritative over a declared role', t => {
  const f = fixture(t);
  f.writeGlobal({ version: 1, roles: { 'custom-role': { model: 'p/c' } } });
  assert.throws(
    () => resolve(f, { role: 'custom-role' }),
    error => error.code === 'ROLE_UNKNOWN',
    'being declared in the file is not proof the role exists in the vocabulary',
  );
  assert.equal(resolve(f, { role: 'custom-role', knownRoles: ['custom-role'] }).model, 'p/c');
});

nodeTest('S1.5 the doctor reports the effective matrix for every canonical role', (t) => {
  const f = fixture(t);
  f.writeGlobal({
    version: 1,
    roles: {
      planner: { runtime: 'opencode', delegation: 'none' },
      'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' },
      'advisory-review': { runtime: 'antigravity-cli', delegation: 'herdr' },
    },
  });
  f.writeNative({ agent: { planner: { mode: 'subagent' }, 'code-reviewer': { mode: 'subagent' } } });

  const report = diagnoseAgentConfig({ homeDir: f.home, projectRoot: f.project, env: f.env, currentRuntime: 'opencode', repoRoot: f.project });
  assert.ok(Array.isArray(report.matrix), 'matrix must be reported');
  assert.deepEqual(report.matrix.map(row => row.role).sort(), ['advisory-review', 'code-reviewer', 'planner']);
  const reviewer = report.matrix.find(row => row.role === 'code-reviewer');
  assert.equal(reviewer.runtime, 'antigravity-cli');
  assert.equal(reviewer.delegation, 'herdr');
  assert.equal(reviewer.route, 'code-review-quick');
  assert.equal(reviewer.projection.present, true);
  const planner = report.matrix.find(row => row.role === 'planner');
  assert.equal(planner.route, 'plan');
  const advisory = report.matrix.find(row => row.role === 'advisory-review');
  assert.equal(advisory.projection.present, false);
});

nodeTest('S1.6 the doctor separates native projection from external eligibility', (t) => {
  const f = fixture(t);
  f.writeGlobal({
    version: 1,
    roles: {
      planner: { runtime: 'opencode', delegation: 'native', model: 'p/planner', variant: 'high' },
      'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr', model: null },
      'advisory-review': { runtime: 'antigravity-cli', delegation: 'herdr' },
      'ghost-role': { runtime: 'opencode' },
    },
  });
  f.writeNative({
    agent: {
      planner: { mode: 'subagent', model: 'native/planner', variant: 'low' },
      'code-reviewer': { mode: 'subagent', variant: 'native-only' },
      general: { mode: 'subagent' },
    },
  });

  const report = diagnoseAgentConfig({ homeDir: f.home, projectRoot: f.project, env: f.env, currentRuntime: 'opencode', repoRoot: f.project });
  const kinds = report.drift.map(entry => `${entry.kind}:${entry.role}`);
  assert.ok(kinds.includes('model-mismatch:planner'), kinds.join(','));
  assert.ok(kinds.includes('variant-mismatch:planner'), kinds.join(','));
  assert.ok(!kinds.includes('variant-mismatch:code-reviewer'), 'a null canonical variant inherits');
  assert.ok(!kinds.includes('external-role-projected:code-reviewer'), 'eligibility is not projection drift');
  assert.ok(kinds.includes('role-not-projected:advisory-review'), kinds.join(','));
  assert.ok(kinds.includes('undeclared-agent:general'), kinds.join(','));
  assert.ok(kinds.includes('role-unknown:ghost-role'), kinds.join(','));
  assert.equal(report.drift.find(entry => entry.kind === 'role-unknown' && entry.role === 'ghost-role').severity, 'error');
  assert.equal(report.valid, false, 'an unknown role makes the report invalid');

  const byRole = Object.fromEntries(report.matrix.map(row => [row.role, row]));
  assert.equal(byRole['code-reviewer'].eligibility, 'external');
  assert.equal(byRole['code-reviewer'].projection.present, true);
  assert.equal(byRole['advisory-review'].eligibility, 'external');
  assert.equal(byRole['advisory-review'].projection.present, false);
  assert.equal(byRole.planner.eligibility, 'native');
});

nodeTest('S1.7 a null canonical model inherits the native model without drift', (t) => {
  const f = fixture(t);
  f.writeGlobal({ version: 1, roles: { planner: { runtime: 'opencode', delegation: 'native', model: null } } });
  f.writeNative({ agent: { planner: { mode: 'subagent', model: 'native/model' } } });
  const report = diagnoseAgentConfig({ homeDir: f.home, projectRoot: f.project, env: f.env, currentRuntime: 'opencode', repoRoot: f.project });
  assert.deepEqual(report.drift.filter(entry => entry.kind === 'model-mismatch'), [], 'null inherits the native model');
  assert.equal(report.valid, true);
});

nodeTest('S1.8 the doctor uses the same canonical model catalogue as routing', (t) => {
  const f = fixture(t);
  f.writeNative({
    provider: { '9router': { npm: '@ai-sdk/openai-compatible', models: { 'host/model': { name: 'Host' } } } },
    agent: { planner: { mode: 'subagent' } },
  });
  f.writeGlobal({ version: 1, roles: { planner: { model: 'host/model' } } });
  const known = diagnoseAgentConfig({ homeDir: f.home, projectRoot: f.project, env: f.env, currentRuntime: 'opencode', repoRoot: f.project });
  assert.ok(!known.diagnostics.some(d => d.code === 'CONFIG_CATALOGUE_MISSING'), 'the native catalogue is consulted');
  assert.ok(!known.diagnostics.some(d => d.code === 'CONFIG_MODEL_UNAVAILABLE'), 'a native model is available');

  f.writeGlobal({ version: 1, roles: { planner: { model: 'missing/model' } } });
  const unknown = diagnoseAgentConfig({ homeDir: f.home, projectRoot: f.project, env: f.env, currentRuntime: 'opencode', repoRoot: f.project });
  assert.ok(unknown.diagnostics.some(d => d.code === 'CONFIG_MODEL_UNAVAILABLE' && d.severity === 'error'));
  assert.equal(unknown.valid, false);
});
