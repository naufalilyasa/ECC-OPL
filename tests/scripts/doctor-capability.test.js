'use strict';

/**
 * Focused tests for the `ecc doctor` capability section (WI-20261210-002, P4 minimum).
 *
 * Locks the truth conditions the owner gate will test:
 *   - a HEALTHY surface (repo-matching helper + delivery modules, recorded managed,
 *     entry point dispatches delivery) reaches `operationally_verified` via the
 *     read-only delivery lookup probe;
 *   - a STALE surface (pre-delivery entry point, delivery modules present but the
 *     entry point is not recorded / does not dispatch delivery — the cc-reminder
 *     situation since Round A) STOPS at `installed` and never reports
 *     `operationally_verified`, with the reason visible;
 *   - npm publication is always HOLD (CL-05 default-deny, fail-safe when the guard
 *     is absent);
 *   - the capability section is ajv-independent (it emits even when the legacy
 *     drift-report cannot run) and the doctor CLI always emits it.
 *
 * All probes here are read-only / non-mutating. No workflow is executed.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const { buildCapabilityReport, probeDeliveryLookup } = require('../../scripts/lib/doctor-capability');

const PROBE_COMMIT = 'a'.repeat(40);
const PROBE_WORK_ITEM = 'WI-20261210-999-capability-fixture';

test('AUD-01 default analytics inspection never executes a discovered sibling helper', t => {
  const root = makeTemp('audit-helper-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projectRoot = path.join(root, 'project');
  fs.mkdirSync(projectRoot);
  seedReceipt(projectRoot);
  const surface = buildAgySurface(projectRoot, 'untrusted', 'healthy');
  const marker = path.join(root, 'executed-marker');
  const helper = path.join(surface, 'scripts/lib/work-item/work-item.js');
  fs.writeFileSync(helper, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'executed');\n// require('./delivery')\n// 'delivery':\n`);
  buildCapabilityReport({ repoRoot: REPO_ROOT, projectRoot, homeDir: path.join(root, 'home'), env: {} });
  assert.equal(fs.existsSync(marker), false);
});

function makeTemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

/** Seed a delivery receipt the probe can look up under `<projectRoot>/.ecc-opl`. */
function seedReceipt(projectRoot) {
  const dir = path.join(projectRoot, '.ecc-opl', 'work-items', PROBE_WORK_ITEM);
  writeJson(path.join(dir, 'deliveries.json'), {
    version: 1,
    receipts: [{
      work_item: PROBE_WORK_ITEM,
      result_commit: PROBE_COMMIT,
      disposition: 'committed',
    }],
  });
}

/**
 * Build a sibling AGY (antigravity-cli) surface fixture next to `projectRoot`.
 * `mode`:
 *   - 'healthy'  — copies the REAL repo work-item helper + delivery modules and
 *                  records all of them as managed with their true digests.
 *   - 'stale'    — writes a PRE-DELIVERY entry point stub (no delivery dispatch)
 *                  that is NOT recorded, while the delivery modules are present
 *                  and recorded — the cc-reminder shape since Round A.
 */
function buildAgySurface(projectRoot, name, mode) {
  const surfaceRoot = path.join(path.dirname(projectRoot), name, '.agents');
  const helperDir = path.join(surfaceRoot, 'scripts', 'lib', 'work-item');
  fs.mkdirSync(helperDir, { recursive: true });

  const managedFiles = [];

  if (mode === 'healthy') {
    // The real helper loads sibling modules (e.g. ../state-store/file-lock.js) at
    // module top, so copy the whole scripts/lib subtree, then record the three
    // delivery-capability files as managed with their true digests.
    fs.cpSync(path.join(REPO_ROOT, 'scripts', 'lib'), path.join(surfaceRoot, 'scripts', 'lib'), {
      recursive: true,
    });
    for (const file of ['work-item.js', 'delivery.js', 'delivery-verify.js']) {
      const destination = path.join(helperDir, file);
      const bytes = fs.readFileSync(destination);
      managedFiles.push({
        kind: 'copy-file',
        sourceRelativePath: `scripts/lib/work-item/${file}`,
        destinationPath: destination,
        ownership: 'managed',
        contentSha256: sha256(bytes),
      });
    }
  } else {
    // Stale pre-delivery entry point: dispatches only the legacy subcommands.
    const staleEntryPoint = [
      '#!/usr/bin/env node',
      "'use strict';",
      "const command = process.argv[2];",
      "const LEGACY = ['bind','resolve','append','progress','close','reopen','archive'];",
      "if (!LEGACY.includes(command)) {",
      "  console.error(`unknown subcommand: ${command} — expected ${LEGACY.join('|')}`);",
      "  process.exit(1);",
      "}",
      "console.log('ok');",
      '',
    ].join('\n');
    const entryPath = path.join(helperDir, 'work-item.js');
    fs.writeFileSync(entryPath, staleEntryPoint);
    // Delivery modules are present and recorded, but the entry point is neither
    // recorded nor capable of dispatching delivery.
    for (const file of ['delivery.js', 'delivery-verify.js']) {
      const source = path.join(REPO_ROOT, 'scripts', 'lib', 'work-item', file);
      const bytes = fs.readFileSync(source);
      const destination = path.join(helperDir, file);
      fs.writeFileSync(destination, bytes);
      managedFiles.push({
        kind: 'copy-file',
        sourceRelativePath: `scripts/lib/work-item/${file}`,
        destinationPath: destination,
        ownership: 'managed',
        contentSha256: sha256(bytes),
      });
    }
  }

  writeJson(path.join(surfaceRoot, 'ecc-install-state.json'), {
    target: {
      id: 'antigravity-cli',
      target: 'antigravity-cli',
      kind: 'project',
      root: surfaceRoot,
      installStatePath: path.join(surfaceRoot, 'ecc-install-state.json'),
    },
    operations: managedFiles,
  });

  return surfaceRoot;
}

test('healthy surface (repo helper + delivery, recorded managed) is operationally verified', () => {
  const root = makeTemp('ecc-cap-healthy-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    seedReceipt(projectRoot);
    buildAgySurface(projectRoot, 'healthy-surface', 'healthy');

    const report = buildCapabilityReport({
      probeDelivery: true,
      repoRoot: REPO_ROOT,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });

    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    assert.ok(delivery, 'delivery capability present');
    const surface = delivery.surfaces.find(entry => entry.surface.includes('healthy-surface'));
    assert.ok(surface, 'healthy surface discovered');
    assert.equal(surface.status, 'operationally_verified');
    assert.ok(surface.operationalEvidence, 'probe evidence recorded');
    assert.equal(surface.operationalEvidence.receipt, PROBE_WORK_ITEM);
    const verifiedTier = surface.tiers.find(tier => tier.status === 'operationally_verified');
    assert.equal(verifiedTier.attained, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stale cc-reminder-like surface stops at installed and never reports verified', () => {
  const root = makeTemp('ecc-cap-stale-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    seedReceipt(projectRoot);
    buildAgySurface(projectRoot, 'cc-like-surface', 'stale');

    const report = buildCapabilityReport({
      repoRoot: REPO_ROOT,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });

    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    const surface = delivery.surfaces.find(entry => entry.surface.includes('cc-like-surface'));
    assert.ok(surface, 'stale surface discovered');
    // The lock: a stale entry point never reaches operationally_verified.
    assert.notEqual(surface.status, 'operationally_verified');
    assert.equal(surface.status, 'installed');
    assert.equal(surface.operationalEvidence, null);

    const tiers = Object.fromEntries(surface.tiers.map(tier => [tier.status, tier]));
    assert.equal(tiers.installed.attained, true, 'delivery modules are present (installed)');
    assert.equal(tiers.compatible.attained, false, 'entry point not compatible (unrecorded)');
    assert.equal(tiers.available.attained, false, 'entry point cannot dispatch delivery');
    assert.equal(tiers.operationally_verified.attained, false, 'never operationally verified');

    // The reason must be visible and name the entry-point problem.
    const reasons = surface.tiers.map(tier => tier.reason).join(' ');
    assert.match(reasons, /entry point/i);
    assert.match(reasons, /not recorded|unrecorded|pre-delivery|dispatch/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/**
 * Build a HEALTHY global surface under `<homeDir>/.config/opencode` so aggregate
 * (weakest-link) assertions reflect the real repo, where the global surface is
 * present and verified. Mirrors the AGY healthy fixture but with an `opencode`
 * install-state.
 */
function buildHealthyGlobalSurface(homeDir) {
  const globalRoot = path.join(homeDir, '.config', 'opencode');
  fs.cpSync(path.join(REPO_ROOT, 'scripts', 'lib'), path.join(globalRoot, 'scripts', 'lib'), {
    recursive: true,
  });
  const helperDir = path.join(globalRoot, 'scripts', 'lib', 'work-item');
  const operations = [];
  for (const file of ['work-item.js', 'delivery.js', 'delivery-verify.js']) {
    const destination = path.join(helperDir, file);
    operations.push({
      kind: 'copy-file',
      sourceRelativePath: `scripts/lib/work-item/${file}`,
      destinationPath: destination,
      ownership: 'managed',
      contentSha256: sha256(fs.readFileSync(destination)),
    });
  }
  writeJson(path.join(globalRoot, 'ecc-install-state.json'), {
    target: {
      id: 'opencode-home',
      target: 'opencode',
      kind: 'home',
      root: globalRoot,
      installStatePath: path.join(globalRoot, 'ecc-install-state.json'),
    },
    operations,
  });
  return globalRoot;
}

test('overall delivery capability is the weakest surface (stale drags it down)', () => {
  const root = makeTemp('ecc-cap-overall-');
  try {
    const projectRoot = path.join(root, 'project');
    const homeDir = path.join(root, 'home');
    fs.mkdirSync(projectRoot, { recursive: true });
    fs.mkdirSync(homeDir, { recursive: true });
    seedReceipt(projectRoot);
    buildHealthyGlobalSurface(homeDir);
    buildAgySurface(projectRoot, 'healthy-surface', 'healthy');
    buildAgySurface(projectRoot, 'cc-like-surface', 'stale');

    const report = buildCapabilityReport({
      probeDelivery: true,
      repoRoot: REPO_ROOT,
      homeDir,
      projectRoot,
      env: {},
    });
    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    // Weakest-link: the stale surface caps the overall delivery capability, even
    // though the global + healthy AGY surfaces are individually verified.
    assert.equal(delivery.status, 'installed');
    const verified = delivery.surfaces.filter(entry => entry.status === 'operationally_verified');
    assert.equal(verified.length, 2, 'global + healthy AGY are verified');
    const stale = delivery.surfaces.find(entry => entry.surface.includes('cc-like-surface'));
    assert.equal(stale.status, 'installed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AUD-09 capability report honours the project config.jsonc override', () => {
  const root = makeTemp('ecc-cap-project-config-');
  try {
    const projectRoot = path.join(root, 'project');
    const homeDir = path.join(root, 'home');
    fs.mkdirSync(path.join(homeDir, '.config', 'ecc-opl'), { recursive: true });
    fs.mkdirSync(path.join(projectRoot, '.ecc-opl'), { recursive: true });
    // Global layer: a role resolved on an unconfigured runtime, plus a role the
    // project layer never mentions.
    fs.writeFileSync(path.join(homeDir, '.config', 'ecc-opl', 'config.jsonc'), `{
      "version": 1,
      "roles": {
        "planner": { "runtime": "unconfigured-runtime" },
        "plan-reviewer": { "runtime": "opencode" }
      }
    }\n`);
    // Project override: repairs `planner` fieldwise and adds a project-only role.
    fs.writeFileSync(path.join(projectRoot, '.ecc-opl', 'config.jsonc'), `{
      "version": 1,
      "roles": {
        "planner": { "runtime": "opencode" },
        "tdd-guide": { "runtime": "opencode" }
      }
    }\n`);

    const report = buildCapabilityReport({ repoRoot: REPO_ROOT, homeDir, projectRoot, env: {} });
    const plan = report.capabilities.find(capability => capability.id === 'plan-workflow');
    const tdd = report.capabilities.find(capability => capability.id === 'tdd-gate');

    // With only the global layer the project-only role would be missing and the
    // repaired runtime would still read as unconfigured: both must show here.
    assert.equal(plan.status, 'available', 'project override repairs the planner runtime');
    const compatible = plan.tiers.find(tier => tier.status === 'compatible');
    assert.equal(compatible.attained, true, 'both plan roles resolve through the merged layers');
    const tddCompatible = tdd.tiers.find(tier => tier.status === 'compatible');
    assert.equal(tddCompatible.attained, true, 'a project-only role registration is visible');

    // The global layer is still honoured for roles it alone declares.
    const external = report.capabilities.find(capability => capability.id === 'external-agy-review-route');
    const externalCompatible = external.tiers.find(tier => tier.status === 'compatible');
    assert.equal(externalCompatible.attained, false, 'external route needs herdr delegation, not just a role');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('npm publication is HOLD by default (CL-05 guard present)', () => {
  const root = makeTemp('ecc-cap-npm-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    const report = buildCapabilityReport({
      repoRoot: REPO_ROOT,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });
    const npm = report.capabilities.find(capability => capability.id === 'npm-publication');
    assert.ok(npm, 'npm capability present');
    assert.equal(npm.hold, true);
    assert.equal(npm.status, 'installed');
    assert.match(npm.holdReason, /HOLD/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('npm publication fails safe to HOLD when the CL-05 guard is absent', () => {
  const root = makeTemp('ecc-cap-npm-noguard-');
  try {
    // A fixture repo with release workflows that do NOT carry the hold guard.
    const fixtureRepo = path.join(root, 'fixture-repo');
    fs.mkdirSync(path.join(fixtureRepo, '.github', 'workflows'), { recursive: true });
    fs.writeFileSync(
      path.join(fixtureRepo, '.github', 'workflows', 'release.yml'),
      'name: release\njobs:\n  publish:\n    steps:\n      - run: npm publish\n',
    );
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    const report = buildCapabilityReport({
      repoRoot: fixtureRepo,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });
    const npm = report.capabilities.find(capability => capability.id === 'npm-publication');
    assert.equal(npm.hold, true, 'missing guard fails safe to HOLD');
    assert.match(npm.holdReason, /fail-safe|HOLD/i);
    const installedTier = npm.tiers.find(tier => tier.status === 'installed');
    assert.equal(installedTier.attained, false, 'guard not found is reported honestly');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('delivery lookup probe reports verified only when the receipt comes back', () => {
  const root = makeTemp('ecc-cap-probe-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    seedReceipt(projectRoot);

    // A fake helper that mimics the delivery lookup read path (prints the receipt).
    const helper = path.join(root, 'fake-helper.js');
    fs.writeFileSync(helper, [
      '#!/usr/bin/env node',
      "const wanted = process.argv[process.argv.indexOf('--result-commit') + 1];",
      "if (wanted === '" + PROBE_COMMIT + "') {",
      "  console.log(JSON.stringify([{ work_item: '" + PROBE_WORK_ITEM + "' }]));",
      '} else {',
      "  console.log('[]');",
      '}',
      '',
    ].join('\n'));

    const hit = probeDeliveryLookup({
      helperPath: helper,
      projectRoot,
      receipt: { commit: PROBE_COMMIT, workItem: PROBE_WORK_ITEM },
    });
    assert.equal(hit.verified, true);
    assert.equal(hit.evidence.receipt, PROBE_WORK_ITEM);

    // A stale helper (unknown subcommand) must NOT verify.
    const staleHelper = path.join(root, 'stale-helper.js');
    fs.writeFileSync(staleHelper, [
      '#!/usr/bin/env node',
      "console.error('unknown subcommand: delivery');",
      'process.exit(1);',
      '',
    ].join('\n'));
    const miss = probeDeliveryLookup({
      helperPath: staleHelper,
      projectRoot,
      receipt: { commit: PROBE_COMMIT, workItem: PROBE_WORK_ITEM },
    });
    assert.equal(miss.verified, false);
    assert.equal(miss.evidence.receipt, undefined, 'no receipt matched for a stale helper');
    assert.match(miss.reason, /did not confirm|exit 1|unknown subcommand/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('capability section is ajv-independent (no ajv in its module graph)', () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'lib', 'doctor-capability.js'), 'utf8');
  assert.equal(source.includes("require('ajv')"), false, 'doctor-capability must not require ajv');
  assert.equal(source.includes('require("ajv")'), false);
  const jsonc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'lib', 'jsonc.js'), 'utf8');
  assert.equal(jsonc.includes('ajv'), false, 'jsonc helper must not require ajv');
});

test('doctor CLI always emits the capability section (legacy drift-report optional)', () => {
  const root = makeTemp('ecc-cap-cli-');
  try {
    const homeDir = path.join(root, 'home');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(homeDir, { recursive: true });
    fs.mkdirSync(projectRoot, { recursive: true });

    // Run without NODE_PATH so (in a checkout without node_modules) the legacy
    // drift-report cannot load ajv. The capability section must STILL emit.
    const env = { ...process.env, HOME: homeDir };
    delete env.NODE_PATH;
    const jsonRun = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'doctor.js'), '--json'], {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.ok(jsonRun.stdout.trim(), 'doctor produced stdout');
    const parsed = JSON.parse(jsonRun.stdout);
    assert.ok(parsed.capability, 'JSON includes the capability section');
    const ids = parsed.capability.capabilities.map(capability => capability.id);
    for (const expected of ['work-item-delivery', 'plan-workflow', 'tdd-gate', 'external-agy-review-route', 'npm-publication']) {
      assert.ok(ids.includes(expected), `capability ${expected} present`);
    }
    const npm = parsed.capability.capabilities.find(capability => capability.id === 'npm-publication');
    assert.equal(npm.hold, true, 'npm HOLD reported via CLI');

    const humanRun = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'doctor.js')], {
      cwd: projectRoot,
      env,
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.match(humanRun.stdout, /Capability report/);
    assert.match(humanRun.stdout, /HOLD/);
    assert.match(humanRun.stdout, /Work-item helper \+ delivery modules/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('design-build profile projection exposes entrypoint/helper/skill availability honestly', () => {
  const { probeDesignBuildProfiles } = require('../../scripts/lib/doctor-capability');
  const projection = probeDesignBuildProfiles(REPO_ROOT);
  assert.equal(projection.error, null, projection.error || '');
  const byName = Object.fromEntries(projection.profiles.map(row => [row.profile, row]));

  // The opencode profile ships the command shim and helpers but not the policy skill.
  assert.equal(byName.opencode.entrypoint, true, 'opencode ships the command entrypoint');
  assert.equal(byName.opencode.helper, true, 'opencode ships the helper scripts');
  assert.equal(byName.opencode.skill, false, 'opencode does not ship the policy skill');
  assert.equal(byName.opencode.complete, false, 'opencode design-build is incomplete');
  assert.ok(byName.opencode.missing.includes('policy skill'));

  // A profile that includes framework-language is complete.
  assert.equal(byName.full.complete, true, 'full profile ships all three design-build surfaces');

  // Every profile row reports all three keys explicitly; nothing is inferred.
  for (const row of projection.profiles) {
    for (const key of ['entrypoint', 'helper', 'skill']) {
      assert.equal(typeof row[key], 'boolean', `${row.profile}.${key} is boolean`);
    }
  }
  assert.match(projection.disposition, /skill-authoritative/);
});

test('doctor human output includes the design-build profile projection', () => {
  const root = makeTemp('ecc-doctor-design-build-');
  try {
    const env = { ...process.env };
    delete env.NODE_PATH;
    const run = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'doctor.js')], {
      cwd: root,
      env,
      encoding: 'utf8',
      timeout: 20000,
    });
    assert.match(run.stdout, /Design-build availability per profile/);
    assert.match(run.stdout, /opencode: entrypoint=yes helper=yes skill=no/);
    assert.match(run.stdout, /skill-authoritative/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
