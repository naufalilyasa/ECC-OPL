'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInstallPlanFromRequest } = require('../../scripts/lib/install/runtime');
const { applyInstallPlan } = require('../../scripts/lib/install/apply');

test('isolated OpenCode candidate refuses unmanaged preflight migration', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-install-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, '.config/opencode');
  const destination = path.join(root, 'scripts/preflight-plan.js');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, 'owner-owned\n');
  const request = { mode: 'manifest', target: 'opencode', profileId: null, moduleIds: ['shared-script-utils'], includeComponentIds: [], excludeComponentIds: [], hookConsent: 'declined' };
  const options = { sourceRoot: path.resolve(__dirname, '../..'), homeDir: home, projectRoot: home, env: {} };
  const plan = () => createInstallPlanFromRequest(request, options);
  assert.throws(() => applyInstallPlan(plan()), /unowned or edited/i);
  assert.equal(fs.readFileSync(destination, 'utf8'), 'owner-owned\n');
});

test('isolated OpenCode candidate installs and reinstalls managed helpers', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'approval-install-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const request = { mode: 'manifest', target: 'opencode', profileId: null, moduleIds: ['shared-script-utils'], includeComponentIds: [], excludeComponentIds: [], hookConsent: 'declined' };
  const options = { sourceRoot: path.resolve(__dirname, '../..'), homeDir: home, projectRoot: home, env: {} };
  const plan = () => createInstallPlanFromRequest(request, options);
  applyInstallPlan(plan()); applyInstallPlan(plan());
  const root = path.join(home, '.config/opencode/scripts');
  assert.equal(require(path.join(root, 'lib/approval-handoff.js')).recordApproval instanceof Function, true);
  assert.equal(require(path.join(root, 'preflight-plan.js')).transitionToTdd instanceof Function, true);
  const inventory = JSON.parse(fs.readFileSync(path.join(home, '.config/opencode/ecc-install-state.json')));
  for (const file of ['scripts/preflight-plan.js', 'scripts/lib/approval-handoff.js', 'scripts/lib/native-confirmation.js', 'scripts/lib/workflow-state.js']) {
    assert.ok(inventory.operations.some(operation => operation.destinationPath === path.join(home, '.config/opencode', file) && operation.ownership === 'managed'));
  }
});
