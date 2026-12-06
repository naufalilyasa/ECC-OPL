'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadAgentConfig, resolveAgentConfig, validateEffectiveConfig } = require('../../scripts/lib/agent-config/resolver');

test('XDG path and fieldwise role precedence retain provenance and custom models', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc config 空 '));
  try {
    const xdg = path.join(root, 'xdg');
    const project = path.join(root, 'project');
    fs.mkdirSync(path.join(xdg, 'ecc-opl'), { recursive: true });
    fs.mkdirSync(path.join(project, '.ecc-opl'), { recursive: true });
    fs.writeFileSync(path.join(xdg, 'ecc-opl/config.jsonc'), JSON.stringify({ version: 1,
      defaults: { model: 'custom/global' }, roles: { planner: { model: 'custom/role' } } }));
    fs.writeFileSync(path.join(project, '.ecc-opl/config.jsonc'), JSON.stringify({ version: 1,
      defaults: { model: 'custom/project' } }));
    const options = { homeDir: root, projectRoot: project, env: { XDG_CONFIG_HOME: xdg } };
    const loaded = loadAgentConfig(options);
    assert.equal(loaded.config.roles.planner.model, 'custom/role');
    const resolved = resolveAgentConfig({ ...options, role: 'planner', currentRuntime: 'opencode' });
    assert.equal(resolved.model, 'custom/role');
    assert.equal(resolved.authorizedToDispatch, false);
    assert.equal(resolved.sources.filter(s => s.field === 'model').at(-1).layer, 'global-role');
    const report = validateEffectiveConfig({ ...loaded, currentRuntime: 'opencode' });
    assert.equal(report.valid, true);
    assert.ok(report.diagnostics.some(d => d.code === 'CONFIG_CATALOGUE_MISSING'));
    const { resolveRoutingDecision } = require('../../scripts/agent-routing');
    const routed = resolveRoutingDecision({ ...options, role: 'planner', currentRuntime: 'opencode',
      runtimeCatalog: { opencode: { models: ['custom/role'], variants: [] } } });
    assert.equal(routed.requested.model, 'custom/role');
    assert.equal(routed.resolver.authorizedToDispatch, false);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('catalogue distinguishes unknown models, variants and unavailable providers', () => {
  const config = { version: 1, defaults: { runtime: 'current', model: 'p/m', variant: 'high' }, roles: {} };
  const runtimeCatalog = { opencode: { models: { 'p/m': { variants: ['low'], available: false } } } };
  const report = validateEffectiveConfig({ config, currentRuntime: 'opencode', runtimeCatalog });
  assert.equal(report.valid, false);
  assert.ok(report.diagnostics.some(d => d.code === 'CONFIG_VARIANT_UNKNOWN'));
  assert.ok(report.diagnostics.some(d => d.code === 'CONFIG_PROVIDER_UNAVAILABLE'));
  const malformed = validateEffectiveConfig({ config, currentRuntime: 'opencode',
    runtimeCatalog: { opencode: { models: { 'p/m': null } } } });
  assert.equal(malformed.valid, false);
  assert.equal(malformed.diagnostics[0].code, 'CONFIG_CATALOGUE_INVALID');
});

test('relative XDG cannot redirect configuration into the consumer cwd', () => {
  assert.throws(() => loadAgentConfig({ env: { XDG_CONFIG_HOME: 'relative' } }),
    { code: 'CONFIG_HOME_INVALID' });
});
