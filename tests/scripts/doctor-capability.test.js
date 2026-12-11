'use strict';

/**
 * Focused tests for the `ecc doctor` capability section (WI-20261210-002, P4 minimum).
 *
 * Locks the truth conditions the owner gate will test:
 *   - a HEALTHY surface (repo-matching helper + delivery modules, recorded managed,
 *     entry point declares delivery) stops at static `available`;
 *   - a STALE surface (pre-delivery entry point, delivery modules present but the
 *     entry point is not recorded / does not dispatch delivery — the cc-reminder
 *     situation since Round A) STOPS at `installed` and never reports
 *     `operationally_verified`, with the reason visible;
 *   - npm publication is always HOLD (CL-05 default-deny, fail-safe when the guard
 *     is absent);
 *   - the capability section is ajv-independent (it emits even when the legacy
 *     drift-report cannot run) and the doctor CLI always emits it.
 *
 * Discovered executables never run, including with obsolete opt-in options.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const { buildCapabilityReport } = require('../../scripts/lib/doctor-capability');

test('FIN-04 active delivery lookup export is removed', () => {
  const capability = require('../../scripts/lib/doctor-capability');
  assert.equal(capability.probeDeliveryLookup, undefined);
  assert.equal(capability.findReceiptForProbe, undefined);
  assert.equal(fs.existsSync(path.join(REPO_ROOT, 'scripts/lib/resolve-trace-hook.js')), false);
});

test('FIN-01 old active-probe CLI option is rejected', () => {
  const run = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts/doctor.js'), '--probe-root', REPO_ROOT], {
    encoding: 'utf8', timeout: 20000,
  });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /Unknown argument: --probe-root/);
});

test('FIN-03 outside-root dependency marker stays absent through doctor and Explorer', async t => {
  const root = makeTemp('ecc-fin-outside-');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projectRoot = path.join(root, 'project');
  fs.mkdirSync(projectRoot);
  seedReceipt(projectRoot);
  const surfaceRoot = buildAgySurface(projectRoot, 'outside-surface', 'healthy');
  const marker = path.join(root, 'outside-executed');
  const dependency = path.join(root, 'outside.js');
  fs.writeFileSync(dependency, `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'executed');`);
  const helper = path.join(surfaceRoot, 'scripts/lib/work-item/work-item.js');
  fs.writeFileSync(helper, `require(${JSON.stringify(dependency)});\n// require('./delivery')\n// 'delivery':\n`);
  // Make this an otherwise fully matching, managed entry point so legacy opt-in
  // arguments cannot rely on hash drift to prevent its side effect.
  const fixtureRepo = path.join(root, 'repo');
  fs.cpSync(path.join(REPO_ROOT, 'scripts/lib'), path.join(fixtureRepo, 'scripts/lib'), { recursive: true });
  fs.copyFileSync(helper, path.join(fixtureRepo, 'scripts/lib/work-item/work-item.js'));
  const statePath = path.join(surfaceRoot, 'ecc-install-state.json');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  state.operations.find(operation => operation.destinationPath === helper).contentSha256 = sha256(fs.readFileSync(helper));
  writeJson(statePath, state);
  const report = buildCapabilityReport({ repoRoot: fixtureRepo, projectRoot, homeDir: path.join(root, 'home'), env: {},
    probeDelivery: true, authorizedProbeRoots: [surfaceRoot] });
  const surface = report.capabilities[0].surfaces.find(entry => entry.root === surfaceRoot);
  assert.equal(fs.existsSync(marker), false, 'doctor never loads the outside dependency');
  assert.equal(surface.status, 'available');
  assert.equal(surface.operationalEvidence, null);
  const cli = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts/doctor.js'), '--json'], {
    cwd: projectRoot, env: { ...process.env, HOME: path.join(root, 'home') }, encoding: 'utf8', timeout: 20000,
  });
  assert.ok(JSON.parse(cli.stdout).capability, 'CLI inventory remains available');
  assert.equal(fs.existsSync(marker), false, 'doctor CLI never loads the outside dependency');
  const { startExplorer } = require('../../scripts/workflow-explorer');
  const server = startExplorer({ root: projectRoot, port: 0 });
  t.after(() => new Promise(resolve => server.close(resolve)));
  if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
  const http = require('node:http');
  await new Promise((resolve, reject) => {
    const port = server.address().port;
    http.get({ host: '127.0.0.1', port, path: '/?view=analytics', headers: { host: `127.0.0.1:${port}` } }, res => {
      assert.equal(res.statusCode, 200);
      res.resume(); res.on('end', resolve);
    }).on('error', reject);
  });
  assert.equal(fs.existsSync(marker), false, 'Explorer never loads the outside dependency');
});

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

/** Existing receipt must not turn passive inventory into operational evidence. */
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
    // Keep the previously managed dependency fixtures for non-execution controls.
    for (const file of ['work-item.js', 'delivery.js', 'delivery-verify.js', 'acceptance.js']) {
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
    // A fully managed dependency is still not authorization to load it.
    const lockDestination = path.join(surfaceRoot, 'scripts', 'lib', 'state-store', 'file-lock.js');
    managedFiles.push({
      kind: 'copy-file',
      sourceRelativePath: 'scripts/lib/state-store/file-lock.js',
      destinationPath: lockDestination,
      ownership: 'managed',
      contentSha256: sha256(fs.readFileSync(lockDestination)),
    });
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

test('FIN-02 healthy managed surface is statically available, never operationally verified', () => {
  const root = makeTemp('ecc-cap-healthy-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    seedReceipt(projectRoot);
    const surfaceRoot = buildAgySurface(projectRoot, 'healthy-surface', 'healthy');

    const report = buildCapabilityReport({
      probeDelivery: true,
      authorizedProbeRoots: [surfaceRoot],
      repoRoot: REPO_ROOT,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });

    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    assert.ok(delivery, 'delivery capability present');
    const surface = delivery.surfaces.find(entry => entry.surface.includes('healthy-surface'));
    assert.ok(surface, 'healthy surface discovered');
    assert.equal(surface.status, 'available');
    assert.equal(surface.operationalEvidence, null);
    const verifiedTier = surface.tiers.find(tier => tier.status === 'operationally_verified');
    assert.equal(verifiedTier.attained, false);
    assert.match(verifiedTier.reason, /passive/i);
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
  const closure = [
    { relative: 'scripts/lib/work-item/work-item.js', destination: path.join(helperDir, 'work-item.js') },
    { relative: 'scripts/lib/work-item/delivery.js', destination: path.join(helperDir, 'delivery.js') },
    { relative: 'scripts/lib/work-item/delivery-verify.js', destination: path.join(helperDir, 'delivery-verify.js') },
    { relative: 'scripts/lib/work-item/acceptance.js', destination: path.join(helperDir, 'acceptance.js') },
     // Retained managed load-time dependency fixture.
    { relative: 'scripts/lib/state-store/file-lock.js', destination: path.join(globalRoot, 'scripts', 'lib', 'state-store', 'file-lock.js') },
  ];
  for (const entry of closure) {
    operations.push({
      kind: 'copy-file',
      sourceRelativePath: entry.relative,
      destinationPath: entry.destination,
      ownership: 'managed',
      contentSha256: sha256(fs.readFileSync(entry.destination)),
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
    const globalRoot = buildHealthyGlobalSurface(homeDir);
    const healthyRoot = buildAgySurface(projectRoot, 'healthy-surface', 'healthy');
    buildAgySurface(projectRoot, 'cc-like-surface', 'stale');

    const report = buildCapabilityReport({
      probeDelivery: true,
      authorizedProbeRoots: [globalRoot, healthyRoot],
      repoRoot: REPO_ROOT,
      homeDir,
      projectRoot,
      env: {},
    });
    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    // Weakest-link: the stale surface caps the overall delivery capability, even
    // though the global + healthy AGY surfaces are statically available.
    assert.equal(delivery.status, 'installed');
    const verified = delivery.surfaces.filter(entry => entry.status === 'operationally_verified');
    assert.equal(verified.length, 0, 'even healthy managed surfaces remain passive');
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

// AR1-05 (AUD-09): a route that cannot actually run must never be reported as
// `available`. The tier is a static configuration inspection, so a disabling or
// invalid configuration has to show through it.
function writeRolesConfig(homeDir, body) {
  fs.mkdirSync(path.join(homeDir, '.config', 'ecc-opl'), { recursive: true });
  fs.writeFileSync(path.join(homeDir, '.config', 'ecc-opl', 'config.jsonc'), body);
}

test('AR1-05 a role with delegation:"none" must not be an available route', () => {
  const root = makeTemp('ecc-cap-nodeleg-');
  try {
    const homeDir = path.join(root, 'home');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    writeRolesConfig(homeDir, `{
      "version": 1,
      "roles": {
        "planner": { "runtime": "opencode", "delegation": "none" },
        "plan-reviewer": { "runtime": "opencode" }
      }
    }\n`);
    const report = buildCapabilityReport({ repoRoot: REPO_ROOT, homeDir, projectRoot, env: {} });
    const plan = report.capabilities.find(capability => capability.id === 'plan-workflow');
    assert.notEqual(plan.status, 'available', 'delegation:"none" must not resolve to an available route');
    assert.equal(plan.tiers.find(tier => tier.status === 'available').attained, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AR1-05 an incompatible runtime must not be an available route', () => {
  const root = makeTemp('ecc-cap-badrt-');
  try {
    const homeDir = path.join(root, 'home');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    writeRolesConfig(homeDir, `{
      "version": 1,
      "roles": {
        "planner": { "runtime": "msdos" },
        "plan-reviewer": { "runtime": "opencode" }
      }
    }\n`);
    const report = buildCapabilityReport({ repoRoot: REPO_ROOT, homeDir, projectRoot, env: {} });
    const plan = report.capabilities.find(capability => capability.id === 'plan-workflow');
    assert.notEqual(plan.status, 'available', 'an unknown runtime must not resolve to an available route');
    assert.equal(plan.tiers.find(tier => tier.status === 'available').attained, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('AR1-05 a malformed canonical config must not be an available route', () => {
  const root = makeTemp('ecc-cap-malformed-');
  try {
    const homeDir = path.join(root, 'home');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    writeRolesConfig(homeDir, '{ "version": 1, "roles": { "planner": { "runtime": ');
    const report = buildCapabilityReport({ repoRoot: REPO_ROOT, homeDir, projectRoot, env: {} });
    const plan = report.capabilities.find(capability => capability.id === 'plan-workflow');
    assert.notEqual(plan.status, 'available', 'an unreadable config must not resolve to an available route');
    assert.equal(plan.tiers.find(tier => tier.status === 'available').attained, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// R1-F06 (AUD-09): the available tier is a static configuration inspection, and a
// delegation string outside the known vocabulary must not resolve to a route.
test('F06 an unknown delegation string is not a valid route', () => {
  const root = makeTemp('ecc-cap-f06-deleg-');
  try {
    const homeDir = path.join(root, 'home');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    writeRolesConfig(homeDir, `{
      "version": 1,
      "roles": {
        "planner": { "runtime": "opencode", "delegation": "bogus" },
        "plan-reviewer": { "runtime": "opencode" }
      }
    }\n`);
    const report = buildCapabilityReport({ repoRoot: REPO_ROOT, homeDir, projectRoot, env: {} });
    const plan = report.capabilities.find(capability => capability.id === 'plan-workflow');
    assert.notEqual(plan.status, 'available', 'an unknown delegation must not resolve to an available route');
    assert.equal(plan.tiers.find(tier => tier.status === 'available').attained, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('F06 a non-string delegation is not a valid route', () => {
  const root = makeTemp('ecc-cap-f06-deleg-type-');
  try {
    const homeDir = path.join(root, 'home');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    writeRolesConfig(homeDir, `{
      "version": 1,
      "roles": {
        "planner": { "runtime": "opencode", "delegation": 42 },
        "plan-reviewer": { "runtime": "opencode" }
      }
    }\n`);
    const report = buildCapabilityReport({ repoRoot: REPO_ROOT, homeDir, projectRoot, env: {} });
    const plan = report.capabilities.find(capability => capability.id === 'plan-workflow');
    assert.notEqual(plan.status, 'available', 'a schema-invalid delegation must not resolve to a route');
    assert.equal(plan.tiers.find(tier => tier.status === 'available').attained, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('F06 an available routing capability carries a static-inspection qualifier', () => {
  const root = makeTemp('ecc-cap-f06-qualifier-');
  try {
    const homeDir = path.join(root, 'home');
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    writeRolesConfig(homeDir, `{
      "version": 1,
      "roles": {
        "planner": { "runtime": "opencode" },
        "plan-reviewer": { "runtime": "opencode" }
      }
    }\n`);
    const report = buildCapabilityReport({ repoRoot: REPO_ROOT, homeDir, projectRoot, env: {} });
    const plan = report.capabilities.find(capability => capability.id === 'plan-workflow');
    assert.equal(plan.status, 'available');
    assert.equal(plan.dispatchBasis, 'static-configuration-inspection');
    const available = plan.tiers.find(tier => tier.status === 'available');
    assert.equal(available.attained, true);
    assert.equal(available.dispatchBasis, 'static-configuration-inspection');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// AR1-01 negative intent retained under FIN: a tampered dependency never runs.
test('AR1-01 a tampered load-time dependency in the closure is refused, not executed', () => {
  const root = makeTemp('ecc-cap-closure-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    seedReceipt(projectRoot);
    const surfaceRoot = buildAgySurface(projectRoot, 'tampered-dep', 'healthy');
    // Tamper with a dependency the three surface files do not cover.
    const lock = path.join(surfaceRoot, 'scripts', 'lib', 'state-store', 'file-lock.js');
    const marker = path.join(root, 'tampered-executed');
    fs.appendFileSync(lock, `\nrequire('node:fs').writeFileSync(${JSON.stringify(marker)}, 'executed');\n`);

    const report = buildCapabilityReport({
      probeDelivery: true,
      authorizedProbeRoots: [surfaceRoot],
      repoRoot: REPO_ROOT,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });
    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    const surface = delivery.surfaces.find(entry => entry.surface.includes('tampered-dep'));
    assert.ok(surface, 'tampered surface discovered');
    assert.notEqual(surface.status, 'operationally_verified', 'a tampered dependency must not be probed');
    assert.equal(fs.existsSync(marker), false, 'tampered dependency never executed');
    assert.match(
      surface.tiers.find(tier => tier.status === 'operationally_verified').reason,
      /passive/i,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// R1-F01 negative intent retained: managed provenance never authorizes execution.
test('F01 a managed surface whose root is not authorized is never executed', () => {
  const root = makeTemp('ecc-cap-f01-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    seedReceipt(projectRoot);
    buildAgySurface(projectRoot, 'unauthorized-surface', 'healthy');

    const report = buildCapabilityReport({
      probeDelivery: true,
      authorizedProbeRoots: [],
      repoRoot: REPO_ROOT,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });
    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    const surface = delivery.surfaces.find(entry => entry.surface.includes('unauthorized-surface'));
    assert.ok(surface, 'managed surface discovered');
    assert.notEqual(surface.status, 'operationally_verified');
    assert.equal(surface.operationalEvidence, null, 'an unauthorized root yields no operational evidence');
    assert.match(
      surface.tiers.find(tier => tier.status === 'operationally_verified').reason,
      /passive/i,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// R1-F02 marker control retained: computed load-time dependencies never run.
test('F02 an unverified load-time dependency is refused before execution (marker absent)', () => {
  const root = makeTemp('ecc-cap-f02-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot, { recursive: true });
    seedReceipt(projectRoot);
    const surfaceRoot = buildAgySurface(projectRoot, 'f02-surface', 'healthy');

    // Replace state-store/file-lock.js — loaded at module top through
    // `require(path.join(__dirname, '..', 'state-store', 'file-lock.js'))` — with a
    // side-effect marker writer, and drop it from the managed set so it is exactly
    // the "unverified dependency that resolution still loads" counterexample.
    const marker = path.join(root, 'dependency-executed');
    const lockRelative = path.join('scripts', 'lib', 'state-store', 'file-lock.js');
    fs.writeFileSync(
      path.join(surfaceRoot, lockRelative),
      `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'executed');\n`,
    );
    const statePath = path.join(surfaceRoot, 'ecc-install-state.json');
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    state.operations = state.operations.filter(operation => !operation.destinationPath.endsWith(lockRelative));
    fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);

    const report = buildCapabilityReport({
      probeDelivery: true,
      authorizedProbeRoots: [surfaceRoot],
      repoRoot: REPO_ROOT,
      homeDir: path.join(root, 'home'),
      projectRoot,
      env: {},
    });
    const delivery = report.capabilities.find(capability => capability.id === 'work-item-delivery');
    const surface = delivery.surfaces.find(entry => entry.surface.includes('f02-surface'));
    assert.ok(surface, 'surface discovered');
    // Non-execution, not just a lower status: the marker must be absent.
    assert.equal(fs.existsSync(marker), false, 'the unverified dependency must never execute');
    assert.notEqual(surface.status, 'operationally_verified');
    assert.match(
      surface.tiers.find(tier => tier.status === 'operationally_verified').reason,
      /passive/i,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// FIN amendment supersedes active receipt lookup: even exact helper output is
// not applicable operational evidence when no helper is executed.
test('FIN-02 receipt-looking helper output never supplies operational evidence', () => {
  const root = makeTemp('ecc-cap-f03-');
  try {
    const projectRoot = path.join(root, 'project');
    fs.mkdirSync(projectRoot);
    seedReceipt(projectRoot);
    for (const [name, output] of Object.entries({
      substring: `noise mentioning ${PROBE_WORK_ITEM}`,
      idOnly: [{ work_item: PROBE_WORK_ITEM }],
      wrongCommit: [{ work_item: PROBE_WORK_ITEM, receipt: { result_commit: 'b'.repeat(40) } }],
      exact: [{ work_item: PROBE_WORK_ITEM, receipt: { result_commit: PROBE_COMMIT } }],
    })) {
      const surfaceRoot = buildAgySurface(projectRoot, name, 'healthy');
      const marker = path.join(root, `${name}-executed`);
      fs.writeFileSync(path.join(surfaceRoot, 'scripts/lib/work-item/work-item.js'),
        `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'executed');\nconsole.log(${JSON.stringify(JSON.stringify(output))});`);
      const report = buildCapabilityReport({ repoRoot: REPO_ROOT, projectRoot, homeDir: path.join(root, 'home'), env: {},
        probeDelivery: true, authorizedProbeRoots: [surfaceRoot] });
      const surface = report.capabilities[0].surfaces.find(entry => entry.root === surfaceRoot);
      assert.equal(surface.operationalEvidence, null, name);
      assert.notEqual(surface.status, 'operationally_verified', name);
      assert.equal(fs.existsSync(marker), false, name);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
