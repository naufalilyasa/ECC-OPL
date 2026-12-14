'use strict';

/**
 * Owner decision (option 1): the workflow-gate hook refuses a native `task`
 * dispatch for a role the canonical agent configuration delegates externally
 * (delegation: "herdr").
 *
 * The configuration is the only source of truth: no role name and no runtime is
 * hardcoded, and a role configured for native delegation still passes.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

const ROLES = {
  'code-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' },
  'plan-reviewer': { runtime: 'antigravity-cli', delegation: 'herdr' },
  'advisory-review': { runtime: 'antigravity-cli', delegation: 'herdr' },
  general: { runtime: 'opencode', delegation: 'native' },
  'agy-native': { runtime: 'antigravity-cli', delegation: 'none' },
};

/** Isolate the canonical configuration: a temp home and a temp project. */
function isolated(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'routing-dispatch-'));
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
  fs.mkdirSync(path.join(project, '.ecc-opl'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.config', 'ecc-opl', 'config.jsonc'),
    `${JSON.stringify({ version: 1, roles: ROLES }, null, 2)}\n`,
  );
  const saved = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  process.env.HOME = home;
  process.env.XDG_CONFIG_HOME = path.join(home, '.config');
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { project };
}

async function runBefore(project, tool, args) {
  const { WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');
  const hooks = await WorkflowGatePlugin({ worktree: project });
  return hooks['tool.execute.before']({ tool, args, sessionID: 'ses-routing-dispatch' }, {});
}

test('a native task dispatch is refused for every externally delegated review role', async t => {
  const { project } = isolated(t);
  for (const role of ['code-reviewer', 'plan-reviewer', 'advisory-review']) {
    await assert.rejects(
      () => runBefore(project, 'task', { agent: role }),
      error => /Herdr|AGY/.test(error.message) && error.message.includes(role),
      `native dispatch of ${role} must be refused with a Herdr/AGY direction`,
    );
  }
});

test('a role configured for opencode-native delegation still passes', async t => {
  const { project } = isolated(t);
  await assert.doesNotReject(() => runBefore(project, 'task', { agent: 'general' }));
});

test('an antigravity role without external delegation still passes', async t => {
  const { project } = isolated(t);
  await assert.doesNotReject(() => runBefore(project, 'task', { agent: 'agy-native' }));
});

test('an undeclared role falls back to the builtin native default and passes', async t => {
  const { project } = isolated(t);
  await assert.doesNotReject(() => runBefore(project, 'task', { agent: 'explore' }));
});

test('the legacy subagent_type argument is read as the role identity', async t => {
  const { project } = isolated(t);
  await assert.rejects(() => runBefore(project, 'task', { subagent_type: 'plan-reviewer' }), /Herdr|AGY/);
});

test('a non-dispatch tool is untouched by the routing guard', async t => {
  const { project } = isolated(t);
  await assert.doesNotReject(() => runBefore(project, 'read', { agent: 'code-reviewer' }));
});
test('malformed configuration refuses dispatch rather than bypassing routing', async t => {
  const { project } = isolated(t);
  fs.writeFileSync(path.join(project, '.ecc-opl', 'config.jsonc'), '{ malformed');
  await assert.rejects(() => runBefore(project, 'task', { agent: 'general' }), /could not be validated/);
});
