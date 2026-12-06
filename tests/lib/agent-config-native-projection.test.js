'use strict';

// R1.4 native model projection: the canonical ECC configuration selects the
// model; the native runtime configuration carries availability. The projection
// writes only ECC-owned values, preserves owner overrides, refuses JSONC
// rewrites, and is idempotent. Every test uses a disposable HOME/project.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { planNativeProjection, applyNativeProjection } = require('../../scripts/lib/agent-config/native-projection');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function fixture({ ecc, native } = {}) {
  const home = tempDir('ecc-projection-home-');
  const project = tempDir('ecc-projection-project-');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(home, '.config', 'opencode'), { recursive: true });
  if (ecc) fs.writeFileSync(path.join(home, '.config', 'ecc-opl', 'config.jsonc'), ecc);
  if (native) fs.writeFileSync(path.join(home, '.config', 'opencode', 'opencode.json'), native);
  return { home, project };
}

const ECC_ROLE = JSON.stringify({
  version: 1,
  roles: { 'code-reviewer': { model: 'anthropic/claude-sonnet-4-5', variant: 'high' } },
});

test('a configured role is projected into the native agents map', () => {
  const f = fixture({ ecc: ECC_ROLE, native: JSON.stringify({ agents: { 'code-reviewer': { system: 'review' } } }) });
  const plan = planNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(plan.ok, true);
  const change = plan.changes.find(c => c.role === 'code-reviewer');
  assert.equal(change.action, 'set');
  assert.equal(change.to, 'anthropic/claude-sonnet-4-5#high');
  assert.equal(plan.dryRun, true);
});

test('apply writes the value, records ownership, and a re-plan is idempotent', () => {
  const f = fixture({ ecc: ECC_ROLE, native: JSON.stringify({ agents: { 'code-reviewer': { system: 'review' } } }) });
  const applied = applyNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(applied.ok, true);
  const nativePath = path.join(f.home, '.config', 'opencode', 'opencode.json');
  const written = JSON.parse(fs.readFileSync(nativePath, 'utf8'));
  assert.equal(written.agents['code-reviewer'].model, 'anthropic/claude-sonnet-4-5#high');
  assert.equal(written.agents['code-reviewer'].system, 'review');
  const replanned = planNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(replanned.changes.find(c => c.role === 'code-reviewer').action, 'unchanged');
});

test('an owner-set model is preserved and reported as a conflict', () => {
  const f = fixture({
    ecc: ECC_ROLE,
    native: JSON.stringify({ agents: { 'code-reviewer': { model: 'owner/own-model' } } }),
  });
  const plan = planNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  const change = plan.changes.find(c => c.role === 'code-reviewer');
  assert.equal(change.action, 'conflict');
  const applied = applyNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(applied.ok, true);
  const nativePath = path.join(f.home, '.config', 'opencode', 'opencode.json');
  assert.equal(JSON.parse(fs.readFileSync(nativePath, 'utf8')).agents['code-reviewer'].model, 'owner/own-model');
});

test('a previously projected value is updated when the configuration changes', () => {
  const f = fixture({ ecc: ECC_ROLE, native: JSON.stringify({ agents: { 'code-reviewer': {} } }) });
  applyNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  fs.writeFileSync(path.join(f.home, '.config', 'ecc-opl', 'config.jsonc'), JSON.stringify({
    version: 1,
    roles: { 'code-reviewer': { model: 'anthropic/claude-opus-4-5', variant: null } },
  }));
  const plan = planNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(plan.changes.find(c => c.role === 'code-reviewer').action, 'update');
});

test('a JSONC native config is edited without reformatting owner comments', () => {
  const f = fixture({ ecc: ECC_ROLE, native: null });
  const jsonc = `// owner header\n{\n  "agents": {\n    "code-reviewer": {\n      // keep this prompt\n      "system": "review"\n    }\n  }\n}\n`;
  fs.writeFileSync(path.join(f.home, '.config', 'opencode', 'opencode.jsonc'), jsonc);
  const plan = planNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(plan.ok, true);
  assert.equal(plan.changes.find(c => c.role === 'code-reviewer').action, 'set');
  const applied = applyNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(applied.ok, true);
  const after = fs.readFileSync(path.join(f.home, '.config', 'opencode', 'opencode.jsonc'), 'utf8');
  assert.ok(after.includes('// owner header'));
  assert.ok(after.includes('// keep this prompt'));
  const { stripJsonc } = require('../../scripts/lib/jsonc');
  assert.equal(JSON.parse(stripJsonc(after)).agents['code-reviewer'].model, 'anthropic/claude-sonnet-4-5#high');
  assert.equal(JSON.parse(stripJsonc(after)).agents['code-reviewer'].system, 'review');
});

test('a dry run never writes', () => {
  const f = fixture({ ecc: ECC_ROLE, native: JSON.stringify({ agents: { 'code-reviewer': {} } }) });
  const before = fs.readFileSync(path.join(f.home, '.config', 'opencode', 'opencode.json'), 'utf8');
  planNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(fs.readFileSync(path.join(f.home, '.config', 'opencode', 'opencode.json'), 'utf8'), before);
  assert.equal(fs.existsSync(path.join(f.home, '.config', 'ecc-opl', 'native-projection.json')), false);
});

test('a project-scoped role projects into the project native config', () => {
  const f = fixture({ native: JSON.stringify({ agents: { 'code-reviewer': {} } }) });
  fs.mkdirSync(path.join(f.project, '.ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(f.project, '.opencode'), { recursive: true });
  fs.writeFileSync(path.join(f.project, '.ecc-opl', 'config.jsonc'), ECC_ROLE);
  fs.writeFileSync(path.join(f.project, '.opencode', 'opencode.json'), JSON.stringify({ agents: { 'code-reviewer': {} } }));
  const plan = planNativeProjection({ homeDir: f.home, projectRoot: f.project, env: {} });
  assert.equal(plan.ok, true);
  assert.equal(plan.changes.find(c => c.role === 'code-reviewer').action, 'set');
  assert.ok(plan.targets.some(t => t.path.startsWith(f.project)));
});
