'use strict';

// D2 — explicit safe config initialization and a resolvable local schema.
// The scaffold never overwrites an owner config and never imports native
// provider/auth configuration.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { initializeAgentConfig } = require('../../scripts/lib/agent-config/init');
const { loadAgentConfig, validateEffectiveConfig } = require('../../scripts/lib/agent-config/resolver');
const { stripJsonc } = require('../../scripts/lib/jsonc');

const REPO = path.resolve(__dirname, '..', '..');
const SCHEMA = path.join(REPO, 'schemas', 'agent-config.schema.json');
const CLI = path.join(REPO, 'scripts', 'config.js');

function tempRoot(prefix) {
  return fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
}

function fixture() {
  const base = tempRoot('ecc config init 空 ');
  const home = path.join(base, 'home 空');
  const project = path.join(base, 'project 空');
  const xdg = path.join(base, 'xdg 空');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  return {
    base,
    home,
    project,
    xdg,
    env: { XDG_CONFIG_HOME: xdg },
    cleanup() { fs.rmSync(base, { recursive: true, force: true }); },
  };
}

function readConfig(file) {
  return JSON.parse(stripJsonc(fs.readFileSync(file, 'utf8')));
}

function resolvedSchema(file) {
  const config = readConfig(file);
  assert.equal(typeof config.$schema, 'string');
  return path.resolve(path.dirname(file), config.$schema);
}

test('project init creates a canonical config with a resolvable local schema', () => {
  const f = fixture();
  try {
    const result = initializeAgentConfig({
      scope: 'project', runtime: 'opencode', projectRoot: f.project, homeDir: f.home, env: f.env,
    });
    assert.equal(result.status, 'created');
    assert.equal(result.changed, true);
    assert.equal(result.runtime, 'opencode');
    assert.equal(result.configPath, path.join(f.project, '.ecc-opl', 'config.jsonc'));

    const config = readConfig(result.configPath);
    assert.equal(config.$schema, './schemas/agent-config.schema.json');
    assert.equal(config.version, 1);
    assert.equal(config.defaults.runtime, 'opencode');
    assert.equal(config.defaults.model, null);
    assert.equal(config.defaults.variant, null);
    assert.equal(config.defaults.delegation, 'native');
    assert.deepEqual(config.roles, {});

    const localSchema = resolvedSchema(result.configPath);
    assert.equal(fs.existsSync(localSchema), true, 'canonical config must resolve its $schema');
    assert.deepEqual(fs.readFileSync(localSchema), fs.readFileSync(SCHEMA));

    const loaded = loadAgentConfig({ projectRoot: f.project, homeDir: f.home, env: f.env });
    assert.equal(loaded.warnings.includes('no unified configuration'), false);
    assert.equal(validateEffectiveConfig({ ...loaded, currentRuntime: 'opencode' }).valid, true);
  } finally {
    f.cleanup();
  }
});

test('global init honours an absolute XDG path, spaces and unicode', () => {
  const f = fixture();
  try {
    const result = initializeAgentConfig({
      scope: 'global', runtime: 'antigravity-cli', projectRoot: f.project, homeDir: f.home, env: f.env,
    });
    assert.equal(result.status, 'created');
    assert.equal(result.configPath, path.join(f.xdg, 'ecc-opl', 'config.jsonc'));
    assert.equal(readConfig(result.configPath).defaults.runtime, 'antigravity-cli');
    assert.deepEqual(fs.readFileSync(resolvedSchema(result.configPath)), fs.readFileSync(SCHEMA));

    const loaded = loadAgentConfig({ projectRoot: f.project, homeDir: f.home, env: f.env });
    assert.equal(loaded.warnings.includes('no unified configuration'), false);
  } finally {
    f.cleanup();
  }
});

test('an existing owner config is preserved byte-for-byte and no schema is written beside it', () => {
  const f = fixture();
  try {
    const ownerRoot = path.join(f.project, '.ecc-opl');
    fs.mkdirSync(ownerRoot, { recursive: true });
    const ownerConfig = path.join(ownerRoot, 'config.jsonc');
    const sentinel = '{ "version": 1, "defaults": { "model": "owner/custom" } }\n';
    fs.writeFileSync(ownerConfig, sentinel);

    const result = initializeAgentConfig({
      scope: 'project', runtime: 'opencode', projectRoot: f.project, homeDir: f.home, env: f.env,
    });
    assert.equal(result.status, 'preserved');
    assert.equal(result.changed, false);
    assert.equal(fs.readFileSync(ownerConfig, 'utf8'), sentinel);
    assert.equal(fs.existsSync(path.join(ownerRoot, 'schemas', 'agent-config.schema.json')), false);
    assert.deepEqual(fs.readdirSync(ownerRoot), ['config.jsonc']);
  } finally {
    f.cleanup();
  }
});

test('dry-run reports the plan without creating the config or schema', () => {
  const f = fixture();
  try {
    const result = initializeAgentConfig({
      scope: 'project', runtime: 'current', projectRoot: f.project, homeDir: f.home, env: f.env,
      dryRun: true,
    });
    assert.equal(result.status, 'planned');
    assert.equal(result.changed, false);
    assert.equal(result.dryRun, true);
    assert.equal(fs.existsSync(path.join(f.project, '.ecc-opl')), false);
  } finally {
    f.cleanup();
  }
});

test('project schema symlink escape is refused without outside writes', () => {
  const f = fixture();
  try {
    const outside = path.join(f.base, 'outside');
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(f.project, '.ecc-opl'), 'dir');
    assert.throws(() => initializeAgentConfig({ scope: 'project', projectRoot: f.project,
      homeDir: f.home, env: f.env }), /outside the install root/);
    assert.deepEqual(fs.readdirSync(outside), []);
  } finally { f.cleanup(); }
});

test('invalid scope, runtime and relative XDG fail closed without writes', () => {
  const f = fixture();
  try {
    assert.throws(
      () => initializeAgentConfig({ scope: 'machine', projectRoot: f.project, homeDir: f.home, env: f.env }),
      error => error.code === 'CONFIG_SCOPE_UNKNOWN',
    );
    assert.throws(
      () => initializeAgentConfig({ scope: 'project', runtime: 'bogus', projectRoot: f.project, homeDir: f.home, env: f.env }),
      error => error.code === 'CONFIG_RUNTIME_UNKNOWN',
    );
    assert.throws(
      () => initializeAgentConfig({ scope: 'global', projectRoot: f.project, homeDir: f.home,
        env: { XDG_CONFIG_HOME: 'relative' } }),
      error => error.code === 'CONFIG_HOME_INVALID',
    );
    assert.equal(fs.existsSync(path.join(f.project, '.ecc-opl')), false);
    assert.equal(fs.existsSync(path.join(f.home, '.config')), false);
  } finally {
    f.cleanup();
  }
});

test('an existing conflicting local schema is preserved with an explicit warning', () => {
  const f = fixture();
  try {
    const ownerRoot = path.join(f.project, '.ecc-opl');
    fs.mkdirSync(path.join(ownerRoot, 'schemas'), { recursive: true });
    const schemaPath = path.join(ownerRoot, 'schemas', 'agent-config.schema.json');
    const sentinel = '{ "owner": "schema" }\n';
    fs.writeFileSync(schemaPath, sentinel);

    const result = initializeAgentConfig({
      scope: 'project', runtime: 'opencode', projectRoot: f.project, homeDir: f.home, env: f.env,
    });
    assert.equal(result.status, 'created');
    assert.equal(result.schemaStatus, 'preserved');
    assert.equal(fs.readFileSync(schemaPath, 'utf8'), sentinel);
    assert.ok(result.warnings.some(warning => warning.code === 'CONFIG_SCHEMA_PRESERVED'));
    assert.equal(readConfig(result.configPath).version, 1);
  } finally {
    f.cleanup();
  }
});

test('shared diagnostics cover both runtime contexts after one canonical scaffold', () => {
  const f = fixture();
  try {
    initializeAgentConfig({
      scope: 'project', runtime: 'current', projectRoot: f.project, homeDir: f.home, env: f.env,
    });
    const run = runtime => spawnSync(process.execPath,
      [CLI, 'validate', '--runtime', runtime, '--json'], {
        cwd: f.project, encoding: 'utf8', timeout: 30000,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: f.home,
          XDG_CONFIG_HOME: f.xdg },
      });
    for (const runtime of ['opencode', 'antigravity-cli']) {
      const result = run(runtime);
      assert.equal(result.status, 0, `${runtime}: ${result.stderr || result.stdout}`);
      assert.equal(JSON.parse(result.stdout).valid, true);
    }
    const invalid = run('bogus');
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /--runtime/);
  } finally {
    f.cleanup();
  }
});

test('the CLI initializes globally and preserves an existing config on rerun', () => {
  const f = fixture();
  try {
    const run = extra => spawnSync(process.execPath, [CLI, ...extra], {
      cwd: f.project,
      encoding: 'utf8',
      timeout: 30000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOME: f.home,
        XDG_CONFIG_HOME: f.xdg },
    });
    const first = run(['init', '--scope', 'global', '--runtime', 'opencode', '--json']);
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const created = JSON.parse(first.stdout);
    assert.equal(created.status, 'created');
    assert.equal(created.configPath, path.join(f.xdg, 'ecc-opl', 'config.jsonc'));

    const before = fs.readFileSync(created.configPath, 'utf8');
    const second = run(['init', '--scope', 'global', '--runtime', 'antigravity-cli', '--json']);
    assert.equal(second.status, 0, second.stderr || second.stdout);
    assert.equal(JSON.parse(second.stdout).status, 'preserved');
    assert.equal(fs.readFileSync(created.configPath, 'utf8'), before);

    const invalid = run(['init', '--runtime', 'opencode', '--json']);
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /--scope/);
  } finally {
    f.cleanup();
  }
});
