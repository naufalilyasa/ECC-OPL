'use strict';
// Home-layout canonical role identity: an OpenCode home install keeps the shipped
// agent prompts under <root>/prompts/agents because the native-root prefix is
// stripped on install. Role identity must read that catalog too, while a native
// OpenCode agent definition still never grants canonicity.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { diagnoseAgentConfig } = require('../../scripts/lib/agent-config/doctor');

const HOME_ROLES = Object.freeze([
  'architect',
  'code-simplifier',
  'database-reviewer',
  'docs-lookup',
  'security-hunter',
  'security-reviewer',
]);

function homeFixture(t) {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-identity-home-'));
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  const homeDir = path.join(projectRoot, 'home');
  const configHome = path.join(homeDir, '.config');
  const opencodeRoot = path.join(configHome, 'opencode');
  const env = { HOME: homeDir, XDG_CONFIG_HOME: configHome, PATH: process.env.PATH };
  fs.mkdirSync(path.join(configHome, 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(opencodeRoot, 'prompts', 'agents'), { recursive: true });
  const roles = {};
  for (const role of [...HOME_ROLES, 'adversarial-review']) roles[role] = {};
  fs.writeFileSync(path.join(configHome, 'ecc-opl', 'config.jsonc'), JSON.stringify({ version: 1, roles }));
  for (const role of HOME_ROLES) {
    fs.writeFileSync(path.join(opencodeRoot, 'prompts', 'agents', `${role}.txt`), `role ${role}\n`);
  }
  // A native agent exists for a role ECC ships no definition for.
  fs.writeFileSync(
    path.join(opencodeRoot, 'opencode.json'),
    JSON.stringify({ agent: { 'adversarial-review': { model: 'p/native' } } }),
  );
  return { homeDir, projectRoot, env, opencodeRoot };
}

function unknownRoles(fixture) {
  const report = diagnoseAgentConfig({
    ...fixture,
    currentRuntime: 'opencode',
    repoRoot: fixture.opencodeRoot,
  });
  return {
    drift: report.drift.filter(entry => entry.kind === 'role-unknown').map(entry => entry.role).sort(),
    roleErrors: Object.entries(report.roles)
      .filter(([, value]) => value && value.error)
      .map(([role]) => role)
      .sort(),
  };
}

test('home-layout prompts/agents roles are canonical identity', t => {
  const { drift, roleErrors } = unknownRoles(homeFixture(t));
  for (const role of HOME_ROLES) {
    assert.ok(!drift.includes(role), `${role} must be known from the installed prompts/agents catalog`);
    assert.ok(!roleErrors.includes(role), `${role} must resolve without ROLE_UNKNOWN`);
  }
});

test('a native agent definition never grants canonicity in the home layout', t => {
  const { drift, roleErrors } = unknownRoles(homeFixture(t));
  assert.ok(drift.includes('adversarial-review'), 'native-only role stays role-unknown');
  assert.ok(roleErrors.includes('adversarial-review'), 'native-only role stays ROLE_UNKNOWN');
});
