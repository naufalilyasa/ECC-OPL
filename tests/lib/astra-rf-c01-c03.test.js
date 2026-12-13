'use strict';
// RF-C01..C03 consumer acceptance: the real CLI, doctor and routing entry
// points. Every fixture is temporary and both owner surfaces are asserted
// byte-identical after each read-only call.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { diagnoseAgentConfig } = require('../../scripts/lib/agent-config/doctor');
const { resolveCallerPane } = require('../../scripts/agent-routing/caller-pane');
const routing = require('../../scripts/agent-routing');
const { ensureWorker } = require('../../scripts/agent-routing/worker-provisioning');

function fixture(t, roles, native = {}) {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-rf-'));
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  const homeDir = path.join(projectRoot, 'home');
  const env = { HOME: homeDir, XDG_CONFIG_HOME: path.join(homeDir, '.config'), PATH: process.env.PATH };
  fs.mkdirSync(path.join(projectRoot, '.ecc-opl'));
  const files = [
    [path.join(projectRoot, '.ecc-opl', 'config.jsonc'), JSON.stringify({ version: 1, roles })],
    [path.join(projectRoot, 'opencode.json'), JSON.stringify(native)],
  ];
  for (const [file, bytes] of files) fs.writeFileSync(file, bytes);
  return {
    homeDir,
    projectRoot,
    env,
    unchanged() { for (const [file, bytes] of files) assert.equal(fs.readFileSync(file, 'utf8'), bytes); },
  };
}

function validate(f) {
  const result = spawnSync(
    process.execPath,
    [path.resolve(__dirname, '../../scripts/ecc.js'), 'config', 'validate', '--json'],
    { cwd: f.projectRoot, env: f.env, encoding: 'utf8' },
  );
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  f.unchanged();
  return { status: result.status, report: JSON.parse(result.stdout) };
}

test('RF-C01 config validate rejects an incomplete fallback without a model catalogue', t => {
  const { status, report } = validate(fixture(t, { planner: { fallback: { variant: 'high' } } }));
  assert.ok(report.diagnostics.some(d => d.code === 'CONFIG_CATALOGUE_MISSING' && d.path === '/roles/planner'));
  assert.ok(report.diagnostics.some(d => d.code === 'CONFIG_FALLBACK_INCOMPLETE' && d.severity === 'error' && d.path === '/roles/planner'));
  assert.equal(status, 1);
  assert.equal(report.authorizedToDispatch, false);
});

test('RF-C01 doctor diagnoses an unavailable fallback provider with a healthy primary', t => {
  const f = fixture(t, { planner: { model: 'p/main', fallback: { model: 'p/backup', variant: 'low' } } });
  const report = diagnoseAgentConfig({
    ...f,
    runtimeCatalog: { opencode: { models: { 'p/main': { available: true }, 'p/backup': { available: false, variants: ['low'] } } } },
  });
  f.unchanged();
  assert.ok(report.diagnostics.some(d => d.code === 'CONFIG_PROVIDER_FALLBACK_UNAVAILABLE' && d.severity === 'warning' && d.path === '/roles/planner'));
  assert.ok(!report.diagnostics.some(d => d.code === 'CONFIG_PROVIDER_UNAVAILABLE'));
  assert.equal(report.roles.planner.model, 'p/main');
  assert.equal(report.authorizedToDispatch, false);
});

test('RF-C02 a canonical managed role without a native projection stays known', t => {
  const { status, report } = validate(fixture(t, { planner: { delegation: 'none' } }));
  assert.ok(report.drift.some(d => d.role === 'planner' && d.kind === 'role-not-projected'));
  assert.ok(!report.drift.some(d => d.role === 'planner' && d.kind === 'role-unknown'));
  assert.equal(report.roles.planner.delegation, 'none');
  assert.equal(status, 0);
});

test('RF-C02 an unregistered role is unknown and never justified by external eligibility', t => {
  const { status, report } = validate(fixture(t, { 'ghost-role': { delegation: 'herdr' } }));
  assert.equal(report.roles['ghost-role'].error, 'ROLE_UNKNOWN');
  const row = report.matrix.find(entry => entry.role === 'ghost-role');
  assert.equal(row.projection.present, false);
  assert.equal(row.eligibility, null);
  assert.ok(report.drift.some(d => d.role === 'ghost-role' && d.kind === 'role-unknown' && d.severity === 'error'));
  assert.equal(status, 1);
});

test('RF-C03 the default transport keeps the verified endpoint environment', () => {
  const calls = [];
  const transport = routing.createHerdrTransport({
    env: { HERDR_SOCKET_PATH: '/verified/endpoint.sock', HERDR_PANE_ID: 'w1:pA' },
    run: (args, options) => {
      calls.push({ args, options });
      return { status: 0, stdout: JSON.stringify({ result: { agents: [] } }), stderr: '' };
    },
  });
  transport.listAgents();
  assert.equal(calls[0].options.env.HERDR_SOCKET_PATH, '/verified/endpoint.sock');
});

test('RF-C03 a real split names the verified origin pane, never the focused one', () => {
  const calls = [];
  const transport = routing.createHerdrTransport({
    run: args => {
      calls.push(args);
      return { status: 0, stdout: JSON.stringify({ result: { pane: { pane_id: 'w9:p1' } } }), stderr: '' };
    },
  });
  transport.splitPane({ cwd: '/repo', originPaneId: 'w1:proven' });
  assert.deepEqual(calls[0], ['pane', 'split', '--pane', 'w1:proven', '--direction', 'right', '--cwd', '/repo', '--no-focus']);
});

test('RF-C03 provisioning splits from the verified caller pane', t => {
  const f = fixture(t, { 'advisory-review': { runtime: 'opencode', delegation: 'herdr' } });
  const splits = [];
  const transport = {
    listAgents: () => [],
    getAgent: () => null,
    wait: () => ({ status: 'idle' }),
    prompt: () => ({ status: 'ok' }),
    closePane: () => true,
    splitPane: ({ cwd, originPaneId }) => { splits.push({ cwd, originPaneId }); return { paneId: 'w9:p1' }; },
    startAgent: () => ({}),
  };
  ensureWorker({
    role: 'advisory-review',
    command: 'plan',
    currentRuntime: 'opencode',
    repositoryRoot: f.projectRoot,
    homeDir: f.homeDir,
    projectRoot: f.projectRoot,
    provisionAuthorized: true,
    transport,
    callerPaneRun: () => ({
      status: 0,
      stderr: '',
      stdout: JSON.stringify({ result: { agents: [{ pane_id: 'w1:proven', cwd: f.projectRoot, agent_session: { value: 'ses_owner' } }] } }),
    }),
    env: { OPENCODE_SESSION_ID: 'ses_owner' },
  });
  assert.deepEqual(splits, [{ cwd: f.projectRoot, originPaneId: 'w1:proven' }]);
});

test('RF-C03 the caller binding publishes only the verified endpoint environment', t => {
  const f = fixture(t, {});
  const binding = resolveCallerPane({
    repositoryRoot: f.projectRoot,
    env: { OPENCODE_SESSION_ID: 'ses_owner', HERDR_PANE_ID: 'w1:proven', HERDR_SOCKET_PATH: '/verified/endpoint.sock' },
    run: () => ({
      status: 0,
      stderr: '',
      stdout: JSON.stringify({ result: { agents: [{ pane_id: 'w1:proven', cwd: f.projectRoot, agent_session: { value: 'ses_owner' } }] } }),
    }),
  });
  assert.equal(binding.paneId, 'w1:proven');
  assert.equal(binding.env.HERDR_SOCKET_PATH, '/verified/endpoint.sock');
  assert.equal(binding.env.HERDR_PANE_ID, undefined);
});

// RF-FINAL-01: canonical identity is ECC-owned; a native definition is
// installation evidence, never canonicity.
const REPO_ROOT = path.resolve(__dirname, '../..');
const CANONICAL_CONFIG_ROLES = [
  'advisory-review', 'architect', 'code-simplifier', 'code-reviewer',
  'database-reviewer', 'doc-updater', 'docs-lookup', 'e2e-runner',
  'evidence-only', 'plan-reviewer', 'planner', 'security-hunter',
  'security-reviewer', 'security-verifier', 'tdd-guide',
];

test('RF-FINAL-01 a native definition never makes a role canonical', t => {
  const f = fixture(t, { 'adversarial-review': { delegation: 'herdr' } }, { agent: { 'adversarial-review': { mode: 'subagent' } } });
  const report = diagnoseAgentConfig({ ...f, repoRoot: REPO_ROOT });
  f.unchanged();
  assert.equal(report.roles['adversarial-review'].error, 'ROLE_UNKNOWN');
  const row = report.matrix.find(entry => entry.role === 'adversarial-review');
  assert.equal(row.projection.present, true, 'the native definition is still visible');
  assert.equal(row.eligibility, null, 'a noncanonical role has no routing eligibility');
  assert.ok(report.drift.some(d => d.role === 'adversarial-review' && d.kind === 'role-unknown' && d.severity === 'error'));
});

test('RF-FINAL-01 the 15 canonical configuration roles stay known without native projection', t => {
  const roles = Object.fromEntries(CANONICAL_CONFIG_ROLES.map(role => [role, { delegation: 'none' }]));
  const report = diagnoseAgentConfig({ ...fixture(t, roles), repoRoot: REPO_ROOT });
  assert.deepEqual(report.drift.filter(d => d.kind === 'role-unknown').map(d => d.role), []);
  for (const role of CANONICAL_CONFIG_ROLES) assert.ok(!report.roles[role].error, `${role}: ${report.roles[role].error}`);
});

// RF-FINAL-02: probe and transport share one effective endpoint environment.
test('RF-FINAL-02 partial env keeps the ambient endpoint for probe and transport', t => {
  const f = fixture(t, {});
  const saved = process.env.HERDR_SOCKET_PATH;
  process.env.HERDR_SOCKET_PATH = '/ambient/endpoint.sock';
  t.after(() => {
    if (saved === undefined) delete process.env.HERDR_SOCKET_PATH;
    else process.env.HERDR_SOCKET_PATH = saved;
  });
  let probed = null;
  const binding = resolveCallerPane({
    repositoryRoot: f.projectRoot,
    env: { OPENCODE_SESSION_ID: 'ses_owner', HERDR_PANE_ID: 'w1:proven' },
    run: () => {
      return { status: 0, stderr: '', stdout: JSON.stringify({ result: { agents: [{ pane_id: 'w1:proven', cwd: f.projectRoot, agent_session: { value: 'ses_owner' } }] } }) };
    },
  });
  assert.equal(binding.env.HERDR_SOCKET_PATH, '/ambient/endpoint.sock', 'a partial env is completed from the host');
  assert.equal(binding.env.HERDR_PANE_ID, undefined, 'inherited identity is still removed');
  const calls = [];
  routing.createHerdrTransport({
    env: binding.env,
    run: (args, options) => {
      calls.push(options.env);
      return { status: 0, stdout: JSON.stringify({ result: { agents: [] } }), stderr: '' };
    },
  }).listAgents();
  assert.deepEqual(calls[0], binding.env, 'the transport default uses the same effective env as the probe');
});
