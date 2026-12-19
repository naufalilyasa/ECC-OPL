'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

let resolver = null;
try {
  resolver = require('../../scripts/lib/agent-config/resolver');
} catch (error) {
  resolver = null;
}
const AgentConfigError = resolver && resolver.AgentConfigError;
const loadAgentConfig = resolver && resolver.loadAgentConfig;
const resolveAgentConfig = resolver && resolver.resolveAgentConfig;
const validateAgentConfig = resolver && resolver.validateAgentConfig;

test('resolver module is implemented', () => {
  assert.ok(resolver, 'resolver module must exist');
});

const ROLE = 'planner';
const CURRENT = 'opencode';

function fixture() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-agent-config-'));
  const home = path.join(base, 'home');
  const project = path.join(base, 'project');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(project, '.ecc-opl'), { recursive: true });
  return {
    base,
    home,
    project,
    globalPath: path.join(home, '.config', 'ecc-opl', 'config.jsonc'),
    projectPath: path.join(project, '.ecc-opl', 'config.jsonc'),
    writeGlobal(text) { fs.writeFileSync(this.globalPath, text); },
    writeProject(text) { fs.writeFileSync(this.projectPath, text); },
    cleanup() { fs.rmSync(base, { recursive: true, force: true }); },
  };
}

function resolve(f, overrides = {}) {
  return resolveAgentConfig({
    role: ROLE,
    currentRuntime: CURRENT,
    knownRoles: [ROLE],
    homeDir: f.home,
    projectRoot: f.project,
    ...overrides,
  });
}

test('both files absent fall back to built-in defaults with a warning', () => {
  const f = fixture();
  try {
    const result = resolve(f);
    assert.equal(result.role, ROLE);
    assert.equal(result.runtime, CURRENT);
    assert.equal(result.model, null);
    assert.equal(result.variant, null);
    assert.equal(result.delegation, 'native');
    assert.equal(result.requiresOwnerOptIn, false);
    assert.equal(result.authorizedToDispatch, false);
    assert.ok(result.warnings.includes('no unified configuration'));
    assert.ok(Array.isArray(result.sources));
  } finally {
    f.cleanup();
  }
});

test('global config applies and a project without a file inherits it', () => {
  const f = fixture();
  try {
    f.writeGlobal(`{
      "version": 1,
      "defaults": { "model": "provider/global", "variant": "high", "delegation": "native" }
    }`);
    const result = resolve(f);
    assert.equal(result.model, 'provider/global');
    assert.equal(result.variant, 'high');
    assert.equal(result.runtime, CURRENT);
  } finally {
    f.cleanup();
  }
});

test('project overrides global field-wise and explicit null clears model/variant', () => {
  const f = fixture();
  try {
    f.writeGlobal(`{
      "version": 1,
      "defaults": { "model": "provider/global", "variant": "high", "delegation": "native" }
    }`);
    f.writeProject(`{
      "version": 1,
      "roles": { "planner": { "runtime": "antigravity-cli", "model": null, "variant": null } }
    }`);
    const result = resolve(f);
    assert.equal(result.runtime, 'antigravity-cli');
    assert.equal(result.model, null);
    assert.equal(result.variant, null);
    assert.equal(result.delegation, 'native');
  } finally {
    f.cleanup();
  }
});

test('merge is deterministic, order-independent and project role wins', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"roles":{"planner":{"model":"p/global","variant":"low"}}}');
    f.writeProject('{"version":1,"defaults":{"delegation":"none"},"roles":{"planner":{"model":"p/project"}}}');
    const a = resolve(f);
    const b = resolve(f);
    assert.deepEqual(a, b);
    assert.equal(a.model, 'p/project');
    assert.equal(a.delegation, 'none');
  } finally {
    f.cleanup();
  }
});

test('two roles keep their own source trail', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"roles":{"planner":{"model":"p/planner"},"reviewer":{"model":"p/reviewer"}}}');
    const planner = resolve(f, { role: 'planner' });
    const reviewer = resolve(f, { role: 'reviewer', knownRoles: ['reviewer'] });
    const plannerModels = planner.sources.filter(s => s.field === 'model').map(s => s.layer);
    const reviewerModels = reviewer.sources.filter(s => s.field === 'model').map(s => s.layer);
    assert.ok(plannerModels.includes('global-role'));
    assert.ok(reviewerModels.includes('global-role'));
    assert.ok(!planner.sources.some(s => s.role === 'reviewer'));
    assert.ok(!reviewer.sources.some(s => s.role === 'planner'));
    assert.ok(planner.sources.every(s => s.role === undefined || s.role === 'planner'));
    assert.ok(reviewer.sources.every(s => s.role === undefined || s.role === 'reviewer'));
  } finally {
    f.cleanup();
  }
});

test('shuffled key order produces an identical resolution', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"roles":{"planner":{"variant":"low","model":"p/x"}},"defaults":{"delegation":"none","runtime":"current"}}');
    const a = resolve(f);
    f.writeGlobal('{"defaults":{"runtime":"current","delegation":"none"},"roles":{"planner":{"model":"p/x","variant":"low"}},"version":1}');
    const b = resolve(f);
    assert.deepEqual(a, b);
  } finally {
    f.cleanup();
  }
});

test('bad delegation and bad model type are schema errors', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"defaults":{"delegation":"auto"}}');
    assert.throws(() => resolve(f), error => error.code === 'CONFIG_SCHEMA_INVALID');
    f.writeGlobal('{"version":1,"defaults":{"model":123}}');
    assert.throws(() => resolve(f), error => error.code === 'CONFIG_SCHEMA_INVALID');
  } finally {
    f.cleanup();
  }
});

test('unknown, provider, apiKey and spawn keys are rejected with a schema path', () => {
  const f = fixture();
  try {
    for (const [body, key] of [
      ['{"version":1,"provider":"x"}', 'provider'],
      ['{"version":1,"apiKey":"secret"}', 'apiKey'],
      ['{"version":1,"roles":{"planner":{"spawn":true}}}', 'spawn'],
      ['{"version":1,"roles":{"planner":{"permissions":{}}}}', 'permissions'],
    ]) {
      f.writeGlobal(body);
      assert.throws(() => resolve(f), error => {
        assert.equal(error.code, 'CONFIG_SCHEMA_INVALID');
        assert.equal(error.file, f.globalPath);
        assert.ok(typeof error.path === 'string');
        assert.ok(error.message.includes(key), `diagnostic must name ${key}: ${error.message}`);
        assert.ok(/\[additionalProperties\]/.test(error.message), 'diagnostic must name the keyword');
        return true;
      });
    }
  } finally {
    f.cleanup();
  }
});

test('invalid JSONC and non-object roots have distinct codes', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1, /* unfinished');
    assert.throws(() => resolve(f), error => error.code === 'CONFIG_JSONC_INVALID');
    f.writeGlobal('[]');
    assert.throws(() => resolve(f), error => error.code === 'CONFIG_NOT_OBJECT');
  } finally {
    f.cleanup();
  }
});

test('unsupported version is reported explicitly', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":3}');
    assert.throws(() => resolve(f), error => error.code === 'CONFIG_VERSION_UNSUPPORTED');
  } finally {
    f.cleanup();
  }
});

test('invalid config runtime is a schema error; invalid caller runtime is RUNTIME_UNKNOWN', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"defaults":{"runtime":"bogus"}}');
    assert.throws(() => resolve(f), error => error.code === 'CONFIG_SCHEMA_INVALID');
    f.writeGlobal('{"version":1}');
    assert.throws(
      () => resolve(f, { currentRuntime: 'bogus-runtime' }),
      error => error.code === 'RUNTIME_UNKNOWN',
    );
  } finally {
    f.cleanup();
  }
});

test('role contract: knownRoles, declared custom role, unknown role, inherited property', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"roles":{"custom-role":{"model":"p/c"}}}');
    assert.equal(resolve(f).role, ROLE);
    assert.throws(
      () => resolve(f, { role: 'custom-role' }),
      error => error.code === 'ROLE_UNKNOWN',
      'a supplied vocabulary is authoritative: declared is not known',
    );
    assert.equal(resolve(f, { role: 'custom-role', knownRoles: ['custom-role'] }).model, 'p/c');
    assert.throws(
      () => resolve(f, { role: 'missing-role', knownRoles: [ROLE] }),
      error => error.code === 'ROLE_UNKNOWN',
    );
    assert.throws(
      () => resolve(f, { role: 'constructor', knownRoles: [] }),
      error => error.code === 'ROLE_UNKNOWN',
    );
    for (const bad of ['Planner', 'foo bar', '../../etc/passwd', '-leading']) {
      assert.throws(
        () => resolve(f, { role: bad, knownRoles: [bad] }),
        error => error.code === 'ROLE_UNKNOWN',
      );
    }
  } finally {
    f.cleanup();
  }
});

test('role lookup does not resolve inherited object properties', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1}');
    for (const role of ['toString', 'hasOwnProperty', 'constructor']) {
      assert.throws(
        () => resolve(f, { role, knownRoles: [] }),
        error => error.code === 'ROLE_UNKNOWN',
      );
    }
  } finally {
    f.cleanup();
  }
});

test('herdr delegation is advisory and never authorizes dispatch', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"roles":{"planner":{"delegation":"herdr"}}}');
    const result = resolve(f);
    assert.equal(result.delegation, 'herdr');
    assert.equal(result.requiresOwnerOptIn, true);
    assert.equal(result.authorizedToDispatch, false);
  } finally {
    f.cleanup();
  }
});

test('loadAgentConfig returns config, sources and warnings', () => {
  const f = fixture();
  try {
    const loaded = loadAgentConfig({ homeDir: f.home, projectRoot: f.project });
    assert.equal(loaded.config.version, 1);
    assert.ok(Array.isArray(loaded.sources));
    assert.ok(loaded.warnings.includes('no unified configuration'));
  } finally {
    f.cleanup();
  }
});

test('validateAgentConfig reports errors without throwing and accepts a valid object', () => {
  const ok = validateAgentConfig({ version: 1, defaults: { runtime: 'current' } }, { source: 'test' });
  assert.equal(ok.valid, true);
  const bad = validateAgentConfig({ version: 1, provider: 'x' }, { source: 'test' });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length > 0);
  assert.equal(bad.errors[0].code, 'CONFIG_SCHEMA_INVALID');
});

test('resolver is pure: no writes and no filesystem mutation', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":1,"roles":{"planner":{"delegation":"herdr"}}}');
    const snapshot = () => {
      const rows = [];
      const walk = dir => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else rows.push(`${full}:${fs.readFileSync(full, 'utf8')}`);
        }
      };
      walk(f.base);
      return rows.sort();
    };
    const before = snapshot();
    resolve(f);
    resolve(f, { role: 'planner' });
    const after = snapshot();
    assert.deepEqual(after, before);
  } finally {
    f.cleanup();
  }
});

test('AgentConfigError exposes code, file, path and message', () => {
  const f = fixture();
  try {
    f.writeGlobal('{"version":3}');
    try {
      resolve(f);
      assert.fail('expected an error');
    } catch (error) {
      assert.ok(error instanceof AgentConfigError);
      assert.equal(typeof error.code, 'string');
      assert.equal(error.file, f.globalPath);
      assert.equal(typeof error.path, 'string');
      assert.ok(error.message.length > 0);
    }
  } finally {
    f.cleanup();
  }
});
