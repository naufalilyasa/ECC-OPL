'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const { resolveInstallPlan } = require('../../scripts/lib/install-manifests');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');
const { applyInstallPlan } = require('../../scripts/lib/install/apply');
const { adaptAntigravityRule } = require('../../scripts/lib/install/antigravity-rule');

const CANONICAL = path.join(REPO, '.opencode', 'instructions', 'ECC-COMMON.md');
const PROJECTION = path.join(REPO, 'policy', 'ecc-policy', 'ECC-COMMON.md');
const POLICY_MODULE = 'antigravity-cli-ecc-policy';
const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function read(file) {
  return fs.readFileSync(file);
}

function normalize(value) {
  return String(value || '').replace(/\\/g, '/');
}

function runNpm(args, options = {}) {
  let binary = 'npm';
  let commandArgs = args;
  if (process.platform === 'win32') {
    const dirs = [path.dirname(process.execPath), ...(process.env.PATH || '').split(path.delimiter)];
    const candidates = [process.env.npm_execpath,
      ...dirs.filter(Boolean).map(dir => path.join(dir, 'node_modules/npm/bin/npm-cli.js'))];
    const cli = candidates.find(file => file && path.basename(file) === 'npm-cli.js' && fs.existsSync(file));
    if (!cli) throw new Error('npm-cli.js not found; use a Node installation with npm');
    binary = process.execPath;
    commandArgs = [cli, ...args];
  }
  return spawnSync(binary, commandArgs, {
    encoding: 'utf8',
    timeout: 120000,
    maxBuffer: 16 * 1024 * 1024,
    shell: false,
    ...options,
  });
}

function splitProjection(text) {
  const match = FRONTMATTER.exec(text);
  assert.ok(match, 'projection must carry YAML frontmatter');
  return { frontmatter: match[1], body: text.slice(match[0].length) };
}

function assertPolicyPair(canonicalText, projectionText) {
  const { frontmatter, body } = splitProjection(projectionText);
  assert.match(frontmatter, /^trigger:\s*always_on\s*$/m);
  assert.equal(body, canonicalText, 'projection body must equal the canonical policy byte-for-byte');
  assert.equal(adaptAntigravityRule(projectionText), projectionText, 'native trigger must pass through');
}

function planFor(options) {
  return resolveInstallPlan({
    repoRoot: REPO,
    projectRoot: options.projectRoot || tempDir('ecc-p2-project-'),
    homeDir: options.homeDir || tempDir('ecc-p2-home-'),
    target: options.target,
    moduleIds: options.moduleIds || [],
    profileId: options.profileId || null,
    env: options.env || {},
  });
}

function policyOperations(plan) {
  return plan.operations.filter(operation =>
    String(operation.sourceRelativePath).replace(/\\/g, '/').startsWith('policy/')
    || path.basename(String(operation.destinationPath)) === 'ECC-COMMON.md');
}

test('canonical policy carries the portable R4 restrictions and the projection matches it', () => {
  const canonical = read(CANONICAL).toString('utf8');
  for (const phrase of [
    /mandatory workflow specialists/i,
    /supplemental only/i,
    /explicit owner opt-in/i,
    /advisory evidence/i,
    /command-level gates/i,
  ]) {
    assert.match(canonical, phrase);
  }
  assertPolicyPair(canonical, read(PROJECTION).toString('utf8'));
  assert.equal(sha256(read(PROJECTION)), sha256(`---\ntrigger: always_on\n---\n${canonical}`));
});

test('drift guard rejects a one-byte change on either side', () => {
  const canonical = read(CANONICAL).toString('utf8');
  const projection = read(PROJECTION).toString('utf8');
  assertPolicyPair(canonical, projection);
  assert.throws(() => assertPolicyPair(`${canonical}x`, projection), /byte-for-byte/);
  assert.throws(() => assertPolicyPair(canonical, `${projection}x`), /byte-for-byte/);
});

test('AGY workflow plan selects the policy module and one flat destination', () => {
  const projectRoot = tempDir('ecc-p2-agy-');
  const plan = planFor({
    projectRoot,
    target: 'antigravity-cli',
    moduleIds: ['antigravity-cli-workflows-full'],
  });
  assert.ok(plan.selectedModuleIds.includes(POLICY_MODULE));
  const destination = path.join(projectRoot, '.agents', 'rules', 'ECC-COMMON.md');
  const operations = plan.operations.filter(operation => operation.destinationPath === destination);
  assert.equal(operations.length, 1);
  assert.equal(normalize(operations[0].sourceRelativePath), 'policy/ecc-policy/ECC-COMMON.md');
  assert.equal(operations[0].contentTransform, 'antigravity-rule-frontmatter');
  assert.equal(plan.operations.filter(operation => (
    normalize(operation.sourceRelativePath) === 'policy/ecc-policy/ECC-COMMON.md'
  )).length, 1);
});

test('full profile selects the policy module without a rules-core duplicate', () => {
  const projectRoot = tempDir('ecc-p2-full-');
  const plan = planFor({ projectRoot, target: 'antigravity-cli', profileId: 'full' });
  assert.ok(plan.selectedModuleIds.includes(POLICY_MODULE));
  const destination = path.join(projectRoot, '.agents', 'rules', 'ECC-COMMON.md');
  assert.equal(plan.operations.filter(operation => operation.destinationPath === destination).length, 1);
  assert.ok(plan.operations.every(operation => (
    !String(operation.sourceRelativePath).replace(/\\/g, '/').startsWith('rules/ecc-policy')
  )));
  assert.ok(plan.operations.every(operation => (
    !String(operation.destinationPath).includes('ecc-policy-ECC-COMMON')
  )));
});

test('policy module is isolated to antigravity-cli', () => {
  for (const target of ['claude', 'cursor', 'opencode', 'antigravity']) {
    const plan = planFor({ target, moduleIds: [POLICY_MODULE] });
    assert.equal(plan.operations.length, 0, `${target} must not plan the policy`);
    assert.equal(policyOperations(plan).length, 0, `${target} must not expose a policy operation`);
  }
});

test('policy plan contains no provider, auth, permission, dispatch, or resolver operation', () => {
  const plan = planFor({ target: 'antigravity-cli', moduleIds: [POLICY_MODULE] });
  assert.ok(plan.operations.length > 0);
  for (const operation of plan.operations) {
    const text = `${operation.sourceRelativePath} ${operation.destinationPath}`;
    assert.ok(!/provider|auth|permission|dispatch|herdr|agent-config|jsonc/i.test(text), text);
  }
});

test('disposable AGY install writes the flat rule and is idempotent', () => {
  const projectRoot = tempDir('ecc-p2-agy-install-');
  const homeDir = tempDir('ecc-p2-agy-home-');
  const destination = path.join(projectRoot, '.agents', 'rules', 'ECC-COMMON.md');
  const options = {
    sourceRoot: REPO,
    projectRoot,
    homeDir,
    target: 'antigravity-cli',
    moduleIds: [POLICY_MODULE],
  };
  const first = applyInstallPlan(createManifestInstallPlan(options));
  assert.equal(first.applied, true);
  assert.equal(fs.existsSync(destination), true);
  assertPolicyPair(read(CANONICAL).toString('utf8'), read(destination).toString('utf8'));
  const digest = sha256(read(destination));

  const second = applyInstallPlan(createManifestInstallPlan(options));
  assert.equal(second.applied, true);
  assert.equal(sha256(read(destination)), digest);
  const state = JSON.parse(fs.readFileSync(path.join(projectRoot, '.agents', 'ecc-install-state.json'), 'utf8'));
  const records = (state.operations || []).filter(operation => operation.destinationPath === destination);
  assert.equal(records.length, 1);
});

test('existing user-owned policy file is preserved', () => {
  const projectRoot = tempDir('ecc-p2-agy-owned-');
  const destination = path.join(projectRoot, '.agents', 'rules', 'ECC-COMMON.md');
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, 'owner policy\n');
  const result = applyInstallPlan(createManifestInstallPlan({
    sourceRoot: REPO,
    projectRoot,
    homeDir: tempDir('ecc-p2-agy-owned-home-'),
    target: 'antigravity-cli',
    moduleIds: [POLICY_MODULE],
  }));
  assert.equal(read(destination).toString('utf8'), 'owner policy\n');
  assert.ok(result.skippedOperations.some(operation => operation.destinationPath === destination));
  assert.ok(result.warnings.some(warning => /user-owned file/i.test(warning)));
});

test('OpenCode installs canonical bytes and one resolved instruction reference', () => {
  const projectRoot = tempDir('ecc-p2-oc-project-');
  const homeDir = tempDir('ecc-p2-oc-home-');
  const configRoot = path.join(homeDir, '.config', 'opencode');
  const env = { ...process.env, OPENCODE_CONFIG_DIR: configRoot };
  const options = {
    sourceRoot: REPO,
    projectRoot,
    homeDir,
    env,
    target: 'opencode',
    moduleIds: ['platform-configs'],
  };
  const rawPlan = planFor({ projectRoot, homeDir, env, target: 'opencode', moduleIds: ['platform-configs'] });
  assert.ok(rawPlan.operations.some(operation => (
    operation.kind === 'copy-path'
    && operation.sourceRelativePath === '.opencode'
    && operation.destinationPath === configRoot
  )));
  const plan = createManifestInstallPlan(options);
  const installed = path.join(configRoot, 'instructions', 'ECC-COMMON.md');
  assert.ok(plan.operations.some(operation => (
    normalize(operation.sourceRelativePath) === '.opencode/instructions/ECC-COMMON.md'
    && operation.destinationPath === installed
  )));
  const merge = plan.operations.find(operation => (
    operation.destinationPath === path.join(configRoot, 'opencode.json')
    && ['opencode-home-config-merge', 'opencode-disable-ecc-hooks'].includes(operation.contentTransform)
  ));
  assert.ok(merge);
  applyInstallPlan(plan);

  assert.equal(sha256(read(installed)), sha256(read(CANONICAL)));
  const config = JSON.parse(fs.readFileSync(path.join(configRoot, 'opencode.json'), 'utf8'));
  const reference = path.join(configRoot, 'instructions', 'ECC-COMMON.md');
  assert.equal((config.instructions || []).filter(entry => entry === reference).length, 1);

  const second = applyInstallPlan(createManifestInstallPlan(options));
  assert.equal(second.applied, true);
  const after = JSON.parse(fs.readFileSync(path.join(configRoot, 'opencode.json'), 'utf8'));
  assert.equal((after.instructions || []).filter(entry => entry === reference).length, 1);
  assert.equal(sha256(read(installed)), sha256(read(CANONICAL)));
});

test('npm tarball includes the policy and plans the flat AGY destination', () => {
  const packRoot = tempDir('ecc-p2-pack-');
  const pack = runNpm(['pack', '--json', '--ignore-scripts', '--pack-destination', packRoot], {
    cwd: REPO,
  });
  assert.equal(pack.status, 0, pack.stderr);
  const packed = JSON.parse(pack.stdout);
  const tarball = path.join(packRoot, packed[0].filename);
  assert.equal(fs.existsSync(tarball), true);

  const extractRoot = tempDir('ecc-p2-pack-extract-');
  const extract = spawnSync('tar', ['-xzf', tarball, '-C', extractRoot], { encoding: 'utf8' });
  assert.equal(extract.status, 0, extract.stderr);
  const packageRoot = path.join(extractRoot, 'package');
  assert.equal(fs.existsSync(path.join(packageRoot, 'policy', 'ecc-policy', 'ECC-COMMON.md')), true);

  const projectRoot = tempDir('ecc-p2-pack-project-');
  const plan = createManifestInstallPlan({
    sourceRoot: packageRoot,
    projectRoot,
    homeDir: tempDir('ecc-p2-pack-home-'),
    target: 'antigravity-cli',
    moduleIds: [POLICY_MODULE],
  });
  assert.ok(plan.operations.some(operation => (
    normalize(operation.sourceRelativePath) === 'policy/ecc-policy/ECC-COMMON.md'
    && operation.destinationPath === path.join(projectRoot, '.agents', 'rules', 'ECC-COMMON.md')
  )));
});

test('canonical policy carries the narrow P4b exception without an unconditional advisory-evidence bullet', () => {
  const canonical = read(CANONICAL).toString('utf8');
  assert.match(canonical, /mandatory external review path/i);
  assert.match(canonical, /only that step/i);
  assert.match(canonical, /advisory external assignment is advisory evidence/i);
  assert.doesNotMatch(canonical, /^- An external assignment is advisory evidence\./m);
  assertPolicyPair(canonical, read(PROJECTION).toString('utf8'));
});
