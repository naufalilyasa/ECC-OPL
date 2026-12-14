'use strict';
/**
 * ECC-CONFIG-CONSULT-001 stage 4: one bounded fallback attempt.
 *
 * Consumer contract: a single same-runtime attempt is executed only for a
 * provider/model availability failure, only with a catalogue-valid fallback
 * model and variant, never twice, never after partial work, and never for a
 * permission, workflow, TCC, safety, reviewer-rejection or ambiguous outcome.
 * The record never hides an account, runtime or billing change.
 */
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = nodeTest;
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
  'native-fallback': {
    runtime: 'opencode',
    delegation: 'native',
    model: 'p/primary',
    variant: 'high',
    modelPolicy: 'fallback',
    fallback: { model: 'p/backup', variant: 'low' },
  },
  'native-fallback-cross-provider': {
    runtime: 'opencode',
    delegation: 'native',
    model: 'p/primary',
    modelPolicy: 'fallback',
    fallback: { model: 'q/backup', variant: 'low' },
  },
  'native-fallback-unavailable': {
    runtime: 'opencode',
    delegation: 'native',
    model: 'p/primary',
    modelPolicy: 'fallback',
    fallback: { model: 'p/missing' },
  },
  'native-fallback-variant-only': {
    runtime: 'opencode',
    delegation: 'native',
    model: 'p/primary',
    modelPolicy: 'fallback',
    fallback: { variant: 'low' },
  },
  'native-strict': {
    runtime: 'opencode',
    delegation: 'native',
    model: 'p/primary',
    modelPolicy: 'strict',
    fallback: { model: 'p/backup' },
  },
  'native-no-fallback': {
    runtime: 'opencode',
    delegation: 'native',
    model: 'p/primary',
  },
  'native-inherit': { runtime: 'opencode', delegation: 'native' },
  'external-fallback': {
    runtime: 'antigravity-cli',
    delegation: 'herdr',
    model: 'p/primary',
    modelPolicy: 'fallback',
    fallback: { model: 'p/backup' },
  },
};
function isolated(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stage4-fallback-'));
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
const FULL = { opencode: { models: ['p/main', 'p/primary', 'p/backup', 'q/backup'], variants: ['high', 'low'] } };
const NO_PRIMARY = { opencode: { models: ['p/main', 'p/backup', 'q/backup'], variants: ['high', 'low'] } };
const NO_VARIANT = { opencode: { models: ['p/main', 'p/primary', 'p/backup', 'q/backup'], variants: ['low'] } };
const AGY = { opencode: { models: ['p/main', 'p/primary', 'p/backup', 'q/backup'], variants: ['high', 'low'] }, 'antigravity-cli': { models: ['p/main', 'p/backup'], variants: ['low'] } };
function plan(project, role, runtimeCatalog, extra = {}) {
  return mod().planNativeApplication({
    role,
    args: {},
    currentRuntime: 'opencode',
    runtimeCatalog,
    projectRoot: project,
    fallbackAttempted: false,
    partialWork: false,
    ...extra,
  });
}
test('S4.1 an unavailable primary plans a catalogue-valid fallback without claiming execution', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback', NO_PRIMARY);
  assert.equal(result.ok, true);
  assert.equal(result.reference, 'p/backup#low');
  assert.equal(result.args.model, 'p/backup#low');
  assert.deepEqual(result.selection.requested, { model: 'p/primary', variant: 'high' });
  assert.deepEqual(result.selection.selected, { model: 'p/backup', variant: 'low' });
  const fallback = result.selection.fallback;
  assert.equal(fallback.configured, true);
  assert.equal(fallback.executed, false);
  assert.equal(fallback.planned, true);
  assert.equal(fallback.attempt, 1);
  assert.equal(fallback.trigger, 'ROUTING_MODEL_UNAVAILABLE');
  assert.equal(fallback.sameRuntime, true);
  assert.equal(fallback.runtimeChange, false);
  assert.equal(fallback.accountChange, 'unknown');
});
test('S4.2 an unavailable variant is the only other trigger', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback', NO_VARIANT);
  assert.equal(result.ok, true);
  assert.equal(result.reference, 'p/backup#low');
  assert.equal(result.selection.fallback.trigger, 'ROUTING_VARIANT_UNAVAILABLE');
});
test('S4.3 a strict policy never falls back', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-strict', NO_PRIMARY);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ROUTING_MODEL_UNAVAILABLE');
  assert.equal(result.selection.fallback.executed, false);
  assert.equal(result.selection.fallback.blocked, 'ROUTING_FALLBACK_DISABLED');
});
test('S4.4 a role without a configured fallback keeps the original refusal', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-no-fallback', NO_PRIMARY);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ROUTING_MODEL_UNAVAILABLE');
  assert.equal(result.selection.fallback.executed, false);
});
test('S4.5 an unavailable fallback model is refused, never dispatched', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback-unavailable', NO_PRIMARY);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ROUTING_FALLBACK_UNAVAILABLE');
  assert.equal(result.selection.fallback.executed, false);
  assert.equal(result.args, undefined);
});
test('S4.6 a fallback variant without a model is invalid', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback-variant-only', NO_PRIMARY);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ROUTING_FALLBACK_INVALID');
  assert.equal(result.selection.fallback.executed, false);
});
test('S4.7 one attempt only: a second attempt or partial work never re-dispatches', t => {
  const { project } = isolated(t);
  const second = plan(project, 'native-fallback', NO_PRIMARY, { fallbackAttempted: true });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'ROUTING_FALLBACK_EXHAUSTED');
  assert.equal(second.selection.fallback.executed, false);
  const partial = plan(project, 'native-fallback', NO_PRIMARY, { partialWork: true });
  assert.equal(partial.ok, false);
  assert.equal(partial.code, 'ROUTING_FALLBACK_EXHAUSTED');
  assert.equal(partial.selection.fallback.executed, false);
});
test('S4.8 a non-availability failure never triggers the fallback', t => {
  const { project } = isolated(t);
  const contradiction = plan(project, 'native-fallback', FULL, { args: { model: 'p/other' } });
  assert.equal(contradiction.ok, false);
  assert.equal(contradiction.code, 'ROUTING_MODEL_MISMATCH');
  assert.equal(contradiction.selection.fallback.executed, false);
  assert.equal(contradiction.selection.fallback.trigger, null);
});
test('S4.9 AGY/Herdr stays verification-only: no fallback is ever executed', t => {
  const { project } = isolated(t);
  const result = plan(project, 'external-fallback', AGY);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ROUTING_FALLBACK_VERIFICATION_ONLY');
  assert.equal(result.selection.fallback.executed, false);
  assert.equal(result.selection.runtime, 'antigravity-cli');
});
test('S4.10 a provider change is recorded, never silent', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback-cross-provider', NO_PRIMARY);
  assert.equal(result.ok, true);
  assert.equal(result.selection.fallback.providerChange, true);
  assert.equal(result.selection.fallback.billingImpact, 'unknown');
  assert.equal(result.selection.fallback.runtimeChange, false);
  assert.equal(result.selection.fallback.accountChange, 'unknown');
});
test('S4.11 an inherited selection has no primary to lose, so no fallback runs', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-inherit', { opencode: { models: [], variants: [] } });
  assert.equal(result.ok, true);
  assert.equal(result.reference, null);
  assert.equal(result.selection.fallback.executed, false);
  assert.equal(result.selection.fallback.trigger, null);
});
test('S4.12 the record keeps effective evidence strict after a fallback', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback', NO_PRIMARY);
  assert.equal(result.ok, true);
  const record = mod().buildModelRecord({ selection: result.selection, effective: null });
  assert.deepEqual(record.requested, { model: 'p/primary', variant: 'high' });
  assert.deepEqual(record.selected, { model: 'p/backup', variant: 'low' });
  assert.equal(record.effective.verified, false);
  assert.equal(record.effective.source, 'unverified');
  assert.equal(record.differences.selectedVsEffective.model, null);
  assert.equal(record.fallback.executed, false);
  assert.equal(record.fallback.trigger, 'ROUTING_MODEL_UNAVAILABLE');
});
test('S4.13 an out-of-scope failure code is refused, never a fallback trigger', t => {
  const { project } = isolated(t);
  const attempt = mod().attemptFallback({
    selection: mod().selectRoleModel({ role: 'native-fallback', currentRuntime: 'opencode', projectRoot: project, runtimeCatalog: NO_PRIMARY }),
    triggerCode: 'ROUTING_SAFETY_REFUSED',
    runtimeCatalog: NO_PRIMARY,
  });
  assert.equal(attempt.applied, false);
  assert.equal(attempt.code, 'ROUTING_FALLBACK_OUT_OF_SCOPE');
});
test('S4.14 a caller-observed availability failure is the only accepted external trigger', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback', FULL, { triggerCode: 'ROUTING_MODEL_UNAVAILABLE' });
  assert.equal(result.ok, true);
  assert.equal(result.reference, 'p/backup#low');
  assert.equal(result.selection.fallback.trigger, 'ROUTING_MODEL_UNAVAILABLE');
  const permission = plan(project, 'native-fallback', FULL, { triggerCode: 'ROUTING_PERMISSION_DENIED' });
  assert.equal(permission.ok, false);
  assert.equal(permission.code, 'ROUTING_FALLBACK_OUT_OF_SCOPE');
});

test('S4.R01 a refused fallback plan never claims dispatch execution', t => {
  const { project } = isolated(t);
  const result = plan(project, 'native-fallback', NO_PRIMARY, {
    args: { model: 'p/primary#high' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.selection.fallback.executed, false);
});

test('S4.R02 fallback planning never asserts unchanged billing or account without evidence', t => {
  const { project } = isolated(t);
  for (const role of ['native-fallback', 'native-fallback-cross-provider']) {
    const result = plan(project, role, NO_PRIMARY);
    assert.notEqual(result.selection.fallback.billingImpact, 'none');
    assert.notEqual(result.selection.fallback.accountChange, false);
  }
});

test('S4.R03 unknown or malformed dispatch safety state fails closed', t => {
  const { project } = isolated(t);
  for (const extra of [{ fallbackAttempted: undefined, partialWork: undefined }, { fallbackAttempted: 1 }, { partialWork: 'false' }]) {
    const result = plan(project, 'native-fallback', NO_PRIMARY, extra);
    assert.equal(result.ok, false);
    assert.equal(result.selection.fallback.executed, false);
  }
});

test('S4.R04 map catalogues resolve availability for the actual selected model', t => {
  const { project } = isolated(t);
  const catalog = { opencode: { models: {
    'p/primary': { available: false, variants: ['high'] },
    'p/backup': { available: true, variants: ['low'] },
  } } };
  const selection = mod().selectRoleModel({
    role: 'native-fallback', currentRuntime: 'opencode', projectRoot: project,
    runtimeCatalog: catalog,
  });
  assert.equal(selection.availability.model, 'unavailable');
});

test('S4.R05 variant availability is tied to the primary model, not the runtime list', t => {
  const { project } = isolated(t);
  const selection = mod().selectRoleModel({
    role: 'native-fallback', currentRuntime: 'opencode', projectRoot: project,
    runtimeCatalog: { opencode: { models: {
      'p/primary': { available: true, variants: ['low'] },
      'p/backup': { available: true, variants: ['high'] },
    }, variants: ['high', 'low'] } },
  });
  assert.equal(selection.availability.model, 'available');
  assert.equal(selection.availability.variant, 'unavailable');
});
