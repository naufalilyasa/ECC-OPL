'use strict';
/**
 * ECC-CONFIG-CONSULT-001 stage 3: explicit model application.
 *
 * The resolver selects the configured preference exactly; null inherits.
 * Stage 3 never executes a fallback (stage 4). The hook validates and applies
 * the selection to a native OpenCode dispatch, and every application keeps
 * requested/selected/effective distinct instead of collapsing them.
 */
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const typescriptSupported = Boolean(process.features?.typescript);
const test = typescriptSupported ? nodeTest : nodeTest.skip;

const selectionModule = (() => {
  try {
    return require('../../scripts/lib/agent-config/selection');
  } catch {
    return null;
  }
})();

function mod() {
  assert.ok(selectionModule, 'the selection module is not implemented');
  return selectionModule;
}

const ROLES = {
  'native-explicit': { runtime: 'opencode', delegation: 'native', model: 'p/main', variant: 'high' },
  'native-inherit': { runtime: 'opencode', delegation: 'native' },
  'native-variant-only': { runtime: 'opencode', delegation: 'native', variant: 'high' },
  'native-fallback': {
    runtime: 'opencode',
    delegation: 'native',
    model: 'p/primary',
    modelPolicy: 'fallback',
    fallback: { model: 'p/backup', variant: 'low' },
  },
  'external-explicit': { runtime: 'antigravity-cli', delegation: 'herdr', model: 'p/main' },
};

/** Isolate the canonical configuration: a temp home and a temp project. */
function isolated(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage3-model-'));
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
  return { home, project, env: { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), PATH: process.env.PATH } };
}

const CATALOGUE = { opencode: { models: ['p/main', 'p/primary', 'p/backup'], variants: ['high', 'low'] } };

function select(project, role, runtimeCatalog = CATALOGUE) {
  return mod().selectRoleModel({ role, currentRuntime: 'opencode', projectRoot: project, runtimeCatalog });
}

async function runBefore(project, tool, args) {
  const { WorkflowGatePlugin } = await import('../../.opencode/plugins/workflow-gate.ts');
  const hooks = await WorkflowGatePlugin({ worktree: project });
  const output = { args };
  await hooks['tool.execute.before']({ tool, args, sessionID: 'ses-stage3' }, output);
  return output.args;
}

test('S3.1 a null model and variant stay inherited', t => {
  const { project } = isolated(t);
  const selected = select(project, 'native-inherit');
  assert.deepEqual(selected.requested, { model: null, variant: null });
  assert.deepEqual(selected.selected, { model: null, variant: null });
  assert.equal(selected.inherit, true);
  assert.equal(selected.availability.model, 'inherited');
  assert.equal(selected.fallback.executed, false);
});

test('S3.2 an explicit preference is selected exactly', t => {
  const { project } = isolated(t);
  const selected = select(project, 'native-explicit');
  assert.deepEqual(selected.requested, { model: 'p/main', variant: 'high' });
  assert.deepEqual(selected.selected, { model: 'p/main', variant: 'high' });
  assert.equal(selected.inherit, false);
  assert.equal(selected.availability.model, 'available');
  assert.equal(selected.availability.variant, 'available');
});

test('S3.3 an explicit unavailable model is never silently inherited', t => {
  const { project } = isolated(t);
  const selected = select(project, 'native-explicit', { opencode: { models: ['p/other'], variants: [] } });
  assert.equal(selected.availability.model, 'unavailable');
  assert.equal(selected.selected.model, 'p/main');
  assert.notEqual(selected.selected.model, null);
});

test('S3.4 stage 3 never executes the fallback', t => {
  const { project } = isolated(t);
  const selected = select(project, 'native-fallback', { opencode: { models: ['p/backup'], variants: ['low'] } });
  assert.equal(selected.selected.model, 'p/primary');
  assert.equal(selected.fallback.configured, true);
  assert.equal(selected.fallback.executed, false);
});

test('S3.5 the native adapter applies the selected reference', t => {
  const { project } = isolated(t);
  const m = mod();
  assert.equal(m.nativeModelReference({ model: 'p/main', variant: 'high' }), 'p/main#high');
  assert.equal(m.nativeModelReference({ model: 'p/main', variant: null }), 'p/main');
  assert.equal(m.nativeModelReference({ model: null, variant: null }), null);
  const applied = m.planNativeApplication({ role: 'native-explicit', args: { agent: 'native-explicit' }, currentRuntime: 'opencode', projectRoot: project });
  assert.equal(applied.ok, true);
  assert.equal(applied.args.model, 'p/main#high');
  const inherited = m.planNativeApplication({ role: 'native-inherit', args: { agent: 'native-inherit' }, currentRuntime: 'opencode', projectRoot: project });
  assert.equal(inherited.args.model, undefined);
});

test('S3.6 the hook applies the model to a native dispatch', async t => {
  const { project } = isolated(t);
  const args = await runBefore(project, 'task', { agent: 'native-explicit' });
  assert.equal(args.model, 'p/main#high');
});

test('S3.7 the hook refuses a contradictory explicit model', async t => {
  const { project } = isolated(t);
  await assert.rejects(
    () => runBefore(project, 'task', { agent: 'native-explicit', model: 'p/other' }),
    /model/i,
  );
});

test('S3.8 the hook keeps the external delegation refusal', async t => {
  const { project } = isolated(t);
  await assert.rejects(() => runBefore(project, 'task', { agent: 'external-explicit' }), /Herdr|AGY/);
});

test('S3.9 the record keeps requested, selected and effective distinct', t => {
  const { project } = isolated(t);
  const selection = select(project, 'native-explicit');
  const record = mod().buildModelRecord({
    selection,
    effective: { model: 'p/other', variant: null, source: 'peer' },
  });
  assert.equal(record.requested.model, 'p/main');
  assert.equal(record.selected.model, 'p/main');
  assert.equal(record.effective.model, 'p/other');
  assert.equal(record.effective.source, 'peer');
  assert.equal(record.differences.requestedVsSelected.model, false);
  assert.equal(record.differences.selectedVsEffective.model, true);
  assert.equal(record.differences.selectedVsEffective.variant, true);
  assert.equal(record.policy, 'inherit');
  assert.equal(record.fallback.executed, false);
});

test('S3.R01a a variant without a model is explicitly rejected, never ignored', t => {
  const { project } = isolated(t);
  const plan = mod().planNativeApplication({
    role: 'native-variant-only',
    args: { agent: 'native-variant-only' },
    currentRuntime: 'opencode',
    projectRoot: project,
  });
  assert.equal(plan.ok, false);
  assert.equal(plan.code, 'ROUTING_VARIANT_WITHOUT_MODEL');
});

test('S3.R01b a managed projection is proof that the native agent carries the selection', t => {
  const { home, project, env } = isolated(t);
  const opencodeRoot = path.join(home, '.config', 'opencode');
  fs.mkdirSync(opencodeRoot, { recursive: true });
  fs.writeFileSync(
    path.join(opencodeRoot, 'opencode.json'),
    JSON.stringify({ agents: { 'native-explicit': { model: 'p/main#high' } } }),
  );
  const selection = select(project, 'native-explicit');
  const proof = mod().verifyNativeApplication({ selection, homeDir: home, projectRoot: project, env });
  assert.equal(proof.status, 'CONFIG_PARITY');
  assert.equal(proof.proof, 'config-parity');
  assert.equal(proof.runtimeVerified, false);
});

test('S3.R01c a native child session is the runtime proof of model and variant', t => {
  const { project } = isolated(t);
  const selection = select(project, 'native-explicit');
  const proven = mod().verifyNativeApplication({ selection, childSession: { model: 'p/main', variant: 'high' } });
  assert.equal(proven.status, 'VERIFIED');
  assert.equal(proven.source, 'child-session');
  assert.equal(proven.proof, 'runtime');
  assert.equal(proven.runtimeVerified, true);
  assert.deepEqual(proven.effective, { model: 'p/main', variant: 'high' });
  const mismatch = mod().verifyNativeApplication({ selection, childSession: { model: 'p/other', variant: 'high' } });
  assert.equal(mismatch.status, 'MISMATCH');
});

test('S3.R02 AGY/Herdr is verification-only and blocks when unverifiable', t => {
  const m = mod();
  assert.equal(m.applicationMode('opencode'), 'apply');
  assert.equal(m.applicationMode('antigravity-cli'), 'verification-only');
  const explicit = { requested: { model: 'p/main', variant: null } };
  assert.equal(m.applicationStatus({ runtime: 'antigravity-cli', selection: explicit, proof: null }), 'BLOCKED');
  assert.equal(
    m.applicationStatus({ runtime: 'antigravity-cli', selection: explicit, proof: { status: 'VERIFIED' } }),
    'VERIFIED',
  );
  assert.equal(
    m.applicationStatus({ runtime: 'antigravity-cli', selection: { requested: { model: null, variant: null } }, proof: null }),
    'NOT_REQUIRED',
  );
});

test('S3.R03 an effective value without runtime proof is UNVERIFIED, never the selected value', t => {
  const { project } = isolated(t);
  const record = mod().buildModelRecord({ selection: select(project, 'native-explicit') });
  assert.equal(record.effective.model, null);
  assert.equal(record.effective.source, 'unverified');
  assert.equal(record.effective.verified, false);
  assert.notEqual(record.effective.model, record.selected.model);
});

test('S3.F01b the hook-facing plan consumes a runtime observation', t => {
  const { project } = isolated(t);
  const base = { role: 'native-explicit', args: { agent: 'native-explicit' }, currentRuntime: 'opencode', projectRoot: project };
  const matching = mod().planNativeApplication({ ...base, childSession: { model: 'p/main', variant: 'high' } });
  assert.equal(matching.ok, true);
  assert.equal(matching.verification.runtimeVerified, true);
  assert.equal(matching.verification.proof, 'runtime');
  const contradicting = mod().planNativeApplication({ ...base, childSession: { model: 'p/other', variant: 'high' } });
  assert.equal(contradicting.ok, false);
  assert.equal(contradicting.code, 'ROUTING_MODEL_MISMATCH');
});

test('S3.F03 a variant without a valid model is never verified', t => {
  const { project } = isolated(t);
  const selection = select(project, 'native-explicit');
  const variantOnly = mod().buildModelRecord({ selection, effective: { model: null, variant: 'high' } });
  assert.equal(variantOnly.effective.verified, false);
  assert.equal(variantOnly.effective.source, 'unverified');
  assert.deepEqual(variantOnly.differences.selectedVsEffective, { model: null, variant: null });
  const noModel = mod().verifyNativeApplication({ selection, childSession: { model: null, variant: 'high' } });
  assert.equal(noModel.status, 'UNVERIFIED');
  assert.equal(noModel.runtimeVerified, false);
  const inherited = mod().verifyNativeApplication({
    selection: select(project, 'native-inherit'),
    childSession: { model: 'p/main', variant: 'high' },
  });
  assert.equal(inherited.status, 'UNVERIFIED');
  assert.equal(inherited.runtimeVerified, false);
  assert.deepEqual(inherited.effective, { model: 'p/main', variant: 'high' });
});

test('S3.F02 an empty or explicitly unverified observation never becomes verified', t => {
  const { project } = isolated(t);
  const selection = select(project, 'native-explicit');
  const empty = mod().buildModelRecord({ selection, effective: { model: null, variant: null } });
  assert.equal(empty.effective.verified, false);
  assert.equal(empty.effective.source, 'unverified');
  assert.equal(empty.effective.model, null);
  const refused = mod().buildModelRecord({ selection, effective: { model: 'p/main', variant: 'high', verified: false } });
  assert.equal(refused.effective.verified, false);
  assert.equal(refused.effective.model, 'p/main');
});
