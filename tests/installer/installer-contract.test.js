#!/usr/bin/env node
'use strict';

/**
 * tests/installer/installer-contract.test.js
 *
 * Black-box contract tests for installer/install.sh and installer/install.ps1.
 * The wrappers are shell / PowerShell, so the only regression net is a Node
 * test that drives them as subprocesses.
 *
 * These tests SKIP (exit 0) when the staged 2.2.5 release assets are absent, so
 * a machine without the assets does not fail the suite. Set ECC_INSTALLER_TEST_SOURCE
 * to point at a directory containing ecc-universal-2.2.5.tgz + SHA256SUMS.
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const repoRoot = path.resolve(__dirname, '..', '..');
const installerDir = path.join(repoRoot, 'installer');
const installSh = path.join(installerDir, 'install.sh');
const installPs1 = path.join(installerDir, 'install.ps1');
const checkPs1 = path.join(installerDir, 'test', 'matrix', 'check-ps1.ps1');
const nativeRegressionPs1 = path.join(repoRoot, 'tests', 'installer', 'native-stderr-regression.ps1');
const jsonStdoutRegressionPs1 = path.join(repoRoot, 'tests', 'installer', 'json-stdout-regression.ps1');
const readme = path.join(installerDir, 'README.md');

const TARBALL_SHA256 = 'ebc4bc05bf48d6f2758d35ee750254ddc62f7446df86baa9bea930231a8398e8';

function resolveSourceDir() {
  if (process.env.ECC_INSTALLER_TEST_SOURCE) return process.env.ECC_INSTALLER_TEST_SOURCE;
  const probe = path.join(os.homedir(), 'Downloads', 'ecc-release-v2.2.5');
  if (fs.existsSync(path.join(probe, 'ecc-universal-2.2.5.tgz'))
    && fs.existsSync(path.join(probe, 'SHA256SUMS'))) {
    return probe;
  }
  return null;
}

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    encoding: 'utf8',
    ...opts,
  });
}

function bash(script, args, opts = {}) {
  return run('bash', [script, ...args], opts);
}

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures += 1;
    console.error(`  FAIL ${name}`);
    console.error(`       ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
console.log('installer contract tests');

// Flag cross-check: every flag parsed by install.sh appears in the README.
const installShText = fs.readFileSync(installSh, 'utf8');
const readmeText = fs.readFileSync(readme, 'utf8');
const FLAGS = ['--source', '--package-version', '--sha256', '--project', '--target',
  '--profile', '--dry-run', '--json', '--skip-deps', '--version', '--help'];
check('every install.sh flag appears in README.md', () => {
  for (const flag of FLAGS) {
    assert.ok(installShText.includes(flag), `install.sh should parse ${flag}`);
    assert.ok(readmeText.includes(flag), `README.md should document ${flag}`);
  }
});

check('install.sh --version prints "installer <semver>"', () => {
  const r = bash(installSh, ['--version']);
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  assert.match(r.stdout.trim(), /^installer \d+\.\d+\.\d+$/);
});

check('install.sh --help lists usage and exits 0', () => {
  const r = bash(installSh, ['--help']);
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  assert.match(r.stdout, /USAGE/);
  for (const flag of FLAGS) assert.ok(r.stdout.includes(flag), `help should list ${flag}`);
});

check('install.sh unknown option exits 1 with usage', () => {
  const r = bash(installSh, ['--nope']);
  assert.strictEqual(r.status, 1, `exit ${r.status}`);
  assert.match(r.stderr, /unknown option: --nope/);
});

// ---------------------------------------------------------------------------
const sourceDir = resolveSourceDir();
if (!sourceDir) {
  console.log('  SKIP staged release assets not found (set ECC_INSTALLER_TEST_SOURCE)');
  process.exit(failures === 0 ? 0 : 1);
}

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-installer-test-'));
process.on('exit', () => {
  try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch (_) { /* best effort */ }
});

// Every behavioral case below runs in a redirected HOME so nothing touches the
// real user config.
function sandboxHome() {
  const home = path.join(tmpBase, `home-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(home, { recursive: true });
  return home;
}

check('install.sh --dry-run writes no target artifacts and emits valid JSON', () => {
  const home = sandboxHome();
  const r = bash(installSh, ['--dry-run', '--source', sourceDir, '--sha256', TARBALL_SHA256, '--json'], {
    env: { ...process.env, HOME: home },
  });
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  const result = JSON.parse(r.stdout);
  assert.strictEqual(result.dryRun, true, 'dry-run flag');
  assert.strictEqual(result.ok, true, 'dry-run json ok');
  assert.ok(Array.isArray(result.targets) && result.targets.length === 1, 'one default target planned');
  // Dependency prep legitimately uses the npm cache (~/.npm); the invariant is
  // that no install TARGET state was written into HOME.
  const opState = path.join(home, '.config', 'opencode', 'ecc-install-state.json');
  assert.ok(!fs.existsSync(opState), `dry-run wrote opencode state: ${opState}`);
  const opRoot = path.join(home, '.config', 'opencode');
  assert.ok(!fs.existsSync(opRoot), `dry-run created opencode target root: ${opRoot}`);
});

check('install.sh tampered tarball fails closed (exit 4)', () => {
  const home = sandboxHome();
  const tamper = path.join(tmpBase, 'tamper');
  fs.mkdirSync(tamper, { recursive: true });
  fs.copyFileSync(path.join(sourceDir, 'ecc-universal-2.2.5.tgz'), path.join(tamper, 'ecc-universal-2.2.5.tgz'));
  fs.copyFileSync(path.join(sourceDir, 'SHA256SUMS'), path.join(tamper, 'SHA256SUMS'));
  fs.appendFileSync(path.join(tamper, 'ecc-universal-2.2.5.tgz'), 'x');
  const r = bash(installSh, ['--source', tamper, '--dry-run', '--json'], {
    env: { ...process.env, HOME: home },
  });
  assert.strictEqual(r.status, 4, `exit ${r.status}`);
  assert.match(r.stderr, /checksum mismatch/);
  assert.strictEqual(fs.readdirSync(home).length, 0, 'tampered checksum must not write into HOME');
});

// Crafted-digest regression: a SHA256SUMS whose digest is a regex metacharacter
// (".*") used to match ANY hash through `grep -qiE "^${EXPECTED_HEX}$"`. The
// checksum gate must validate the digest is 64-hex and compare LITERALLY, so a
// crafted entry fails closed with exit 4.
check('install.sh crafted ".*" SHA256SUMS digest fails closed (exit 4)', () => {
  const home = sandboxHome();
  const craft = path.join(tmpBase, 'craft-dotstar');
  fs.mkdirSync(craft, { recursive: true });
  fs.copyFileSync(path.join(sourceDir, 'ecc-universal-2.2.5.tgz'), path.join(craft, 'ecc-universal-2.2.5.tgz'));
  fs.writeFileSync(path.join(craft, 'SHA256SUMS'),
    `.*  ecc-universal-2.2.5.tgz\n${TARBALL_SHA256}  decoy-universal-2.2.5.tgz\n`);
  const r = bash(installSh, ['--source', craft, '--dry-run', '--json'], {
    env: { ...process.env, HOME: home },
  });
  assert.strictEqual(r.status, 4, `exit ${r.status}`);
  assert.match(r.stderr, /not a SHA-256 hex digest|checksum mismatch/);
  assert.strictEqual(fs.readdirSync(home).length, 0, 'crafted digest must not write into HOME');
});

// A crafted --sha256 assertion value (".*") must likewise fail closed rather
// than match every hash.
check('install.sh crafted ".*" --sha256 assertion fails closed (exit 4)', () => {
  const home = sandboxHome();
  const r = bash(installSh, ['--source', sourceDir, '--sha256', '.*', '--dry-run', '--json'], {
    env: { ...process.env, HOME: home },
  });
  assert.strictEqual(r.status, 4, `exit ${r.status}`);
  assert.match(r.stderr, /not a SHA-256 hex digest/);
});

check('install.sh --sha256 assertion mismatch fails (exit 4)', () => {
  const home = sandboxHome();
  const r = bash(installSh, ['--source', sourceDir, '--sha256', '0'.repeat(64), '--dry-run', '--json'], {
    env: { ...process.env, HOME: home },
  });
  assert.strictEqual(r.status, 4, `exit ${r.status}`);
  assert.match(r.stderr, /--sha256 assertion failed/);
});

check('install.sh real sandbox install verifies (exit 0) and writes state', () => {
  const home = sandboxHome();
  const project = path.join(tmpBase, 'proj-real');
  fs.mkdirSync(project, { recursive: true });
  // Seed a copy of the canonical config so code-reviewer resolves to antigravity-cli.
  const canonical = path.join(os.homedir(), '.config', 'ecc-opl', 'config.jsonc');
  if (fs.existsSync(canonical)) {
    fs.mkdirSync(path.join(home, '.config', 'ecc-opl'), { recursive: true });
    fs.copyFileSync(canonical, path.join(home, '.config', 'ecc-opl', 'config.jsonc'));
  }
  const r = bash(installSh, ['--source', sourceDir, '--sha256', TARBALL_SHA256,
    '--project', project, '--json'], {
    env: { ...process.env, HOME: home, ECC_EXPECT_ROLE_RUNTIME: fs.existsSync(canonical) ? 'antigravity-cli' : 'opencode' },
    timeout: 300000,
  });
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  const result = JSON.parse(r.stdout);
  assert.strictEqual(result.ok, true, 'json ok');
  assert.strictEqual(result.targets.length, 2, 'two targets installed');
  for (const t of result.targets) assert.strictEqual(t.verified, true, `verified: ${t.target}`);
  assert.ok(fs.existsSync(path.join(home, '.config', 'opencode', 'ecc-install-state.json')), 'opencode state');
  assert.ok(fs.existsSync(path.join(project, '.agents', 'ecc-install-state.json')), 'antigravity-cli state');
});

// Seed a 2-target install (opencode home + antigravity-cli project) WITHOUT the
// canonical config, so the default target set is opencode-only and a multi-target
// run needs an explicit --project. Returns { home, project }.
function seedTwoTargets() {
  const home = sandboxHome();
  const project = path.join(tmpBase, `proj-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(project, { recursive: true });
  const r = bash(installSh, ['--source', sourceDir, '--sha256', TARBALL_SHA256,
    '--project', project, '--target', 'opencode', '--target', 'antigravity-cli', '--json'], {
    env: { ...process.env, HOME: home, ECC_EXPECT_ROLE_RUNTIME: 'opencode' },
    timeout: 300000,
  });
  assert.strictEqual(r.status, 0, `seed install exit ${r.status}: ${r.stderr}`);
  return { home, project };
}

// Blocker 1 regression: multi-target uninstall --json must aggregate ALL targets
// into exactly ONE JSON document (a results array), not one document per target.
check('install.sh multi-target uninstall --json emits ONE aggregate JSON document', () => {
  const { home, project } = seedTwoTargets();
  const r = bash(installSh, ['--source', sourceDir, '--project', project,
    'uninstall', '--json'], {
    env: { ...process.env, HOME: home },
    timeout: 300000,
  });
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  // Must be a SINGLE parseable JSON document covering both targets.
  let result;
  assert.doesNotThrow(() => { result = JSON.parse(r.stdout); }, 'multi-target --json stdout must be one JSON document');
  assert.strictEqual(result.action, 'uninstall', 'aggregate action');
  assert.ok(Array.isArray(result.targets) && result.targets.length === 2, `two targets aggregated (got ${result.targets && result.targets.length})`);
});

// Same contract for repair --json.
check('install.sh multi-target repair --json emits ONE aggregate JSON document', () => {
  const { home, project } = seedTwoTargets();
  const r = bash(installSh, ['--source', sourceDir, '--project', project,
    'repair', '--json'], {
    env: { ...process.env, HOME: home },
    timeout: 300000,
  });
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  let result;
  assert.doesNotThrow(() => { result = JSON.parse(r.stdout); }, 'multi-target --json stdout must be one JSON document');
  assert.strictEqual(result.action, 'repair', 'aggregate action');
  assert.ok(Array.isArray(result.targets) && result.targets.length === 2, `two targets aggregated (got ${result.targets && result.targets.length})`);
});

// Blocker 2 regression: update --json with ZERO discovered install-states must
// emit a JSON document on stdout (not empty stdout + stderr-only note).
check('install.sh update --json with empty state emits a JSON document', () => {
  const home = sandboxHome();
  const project = path.join(tmpBase, `proj-empty-${Math.random().toString(36).slice(2)}`);
  fs.mkdirSync(project, { recursive: true });
  const r = bash(installSh, ['--source', sourceDir, '--project', project,
    'update', '--json'], {
    env: { ...process.env, HOME: home },
    timeout: 300000,
  });
  assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stderr}`);
  assert.ok(r.stdout.trim().length > 0, 'update --json must not emit empty stdout on empty state');
  const result = JSON.parse(r.stdout);
  assert.strictEqual(result.action, 'update', 'aggregate action');
  assert.ok(Array.isArray(result.targets) && result.targets.length === 0, 'zero targets');
});

// ---------------------------------------------------------------------------
// PowerShell parse gate + macOS refusal (only when pwsh exists)
// ---------------------------------------------------------------------------
const pwsh = spawnSync('pwsh', ['--version'], { encoding: 'utf8' });
const hasPwsh = pwsh.status === 0;
if (hasPwsh) {
  check('install.ps1 parses clean (check-ps1.ps1)', () => {
    const r = run('pwsh', ['-NoProfile', '-File', checkPs1, installPs1]);
    assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stdout} ${r.stderr}`);
  });
  check('install.ps1 refuses on macOS with "run install.sh" (exit 2)', () => {
    const r = run('pwsh', ['-NoProfile', '-File', installPs1, '-DryRun', '-Json'], {
      env: { ...process.env, OS: 'Darwin' },
    });
    assert.strictEqual(r.status, 2, `exit ${r.status}: ${r.stdout} ${r.stderr}`);
    assert.match(`${r.stdout}${r.stderr}`, /install\.sh/);
  });
  check('install.ps1 native stderr does not abort wrapper (PS 5.1 NativeCommandError regression)', () => {
    const r = run('pwsh', ['-NoProfile', '-File', nativeRegressionPs1, installPs1]);
    assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stdout} ${r.stderr}`);
    assert.match(r.stdout, /native-stderr regression: PASS/);
  });
  check('install.ps1 -Json keeps stdout pure (no Write-Host; -DryRun -Json emits JSON)', () => {
    const r = run('pwsh', ['-NoProfile', '-File', jsonStdoutRegressionPs1, installPs1]);
    assert.strictEqual(r.status, 0, `exit ${r.status}: ${r.stdout} ${r.stderr}`);
    assert.match(r.stdout, /json-stdout regression: PASS/);
  });
} else {
  console.log('  SKIP pwsh not found: install.ps1 parse + refusal checks not run');
}

console.log(failures === 0 ? 'installer contract tests: PASS' : `installer contract tests: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
