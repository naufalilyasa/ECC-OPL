'use strict';

const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { adaptAntigravityCommandToSkill, rewriteAntigravityStatePaths } = require('../../scripts/lib/install/antigravity-agent');
const { buildCommandDiscovery } = require('../../scripts/lib/resolve-ecc-root');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');

const repo = path.resolve(__dirname, '../..');
const modulePath = 'scripts/lib/resolve-ecc-root.js';
const read = name => fs.readFileSync(path.join(repo, name), 'utf8');
const surfaces = {
  commands: ['design-build', 'plan-prd', 'plan', 'refactor-clean', 'typography', 'update-docs'],
  '.opencode/commands': ['code-review-quick', 'deep-research', 'design-build', 'e2e', 'performance-audit',
    'plan-prd', 'plan', 'refactor-clean', 'security-audit', 'tdd', 'typography', 'update-docs', 'verify'],
};
const files = Object.entries(surfaces).flatMap(([dir, names]) => names.map(name => `${dir}/${name}.md`));
files.push('skills/design-build/SKILL.md');
const blockPattern = /^\s*# ecc-discovery: (\w+) ([\w./-]+)\n([^\n]+)$/gm;
const blocks = text => [...text.matchAll(blockPattern)].map(([, variable, capability, code]) => ({ variable, capability, code: code.trim() }));
const agyPaths = {
  'resources/e2e-journey-mapper.md': 'ecc-opl/e2e/e2e-journey-mapper.md',
  'skills/frontend-design-direction/scripts/check-evidence.js': 'skills/opl-frontend-design-direction/scripts/check-evidence.js',
  'skills/humanizer-lint/scripts/analyze.mjs': 'skills/opl-humanizer-lint/scripts/analyze.mjs',
};

const eccCapPath = path.join(repo, 'scripts/ecc-cap.js');
const expectedEccCap = (variable, capability) =>
  `${variable}=$(node "\${ECC_CAP:-$HOME/.config/opencode/scripts/ecc-cap.js}" opencode ${capability})`;

function discover({ code, variable }, cwd, env) {
  const result = spawnSync('bash', ['-ec', `${code}\nprintf '%s' "$${variable}"`], {
    cwd,
    env: { ...env, ECC_CAP: eccCapPath },
    encoding: 'utf8',
    timeout: 5000,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  return result.stdout;
}

function provision(dir, name, bytes) {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}

function probe(t, scenario) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ecc command probe ')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const cwd = path.join(tmp, 'project');
  const home = path.join(tmp, 'home');
  const global = path.join(home, 'xdg', 'opencode');
  const local = path.join(cwd, '.opencode');
  const agy = path.join(cwd, '.agents');
  const selected = { global, 'project-local': local, 'AGY-main': agy }[scenario];
  fs.mkdirSync(cwd);
  const discovered = files.flatMap(file => blocks(read(file)));
  for (const dir of [global, local, agy]) {
    provision(dir, modulePath, read(modulePath));
    for (const { capability } of discovered) {
      const relative = dir === agy ? agyPaths[capability] || capability : capability;
      provision(dir, relative, `fixture: ${dir}\n`);
    }
  }
  const env = { PATH: process.env.PATH, HOME: home, XDG_CONFIG_HOME: path.dirname(global) };
  if (scenario === 'project-local') env.ECC_COMMAND_ROOT = local;
  for (const file of files) {
    const source = read(file);
    const text = scenario !== 'AGY-main' ? source : file.startsWith('skills/')
      ? rewriteAntigravityStatePaths(source, file)
      : adaptAntigravityCommandToSkill(source, `${agy}/skills/opl-fixture/SKILL.md`);
    const entries = blocks(text);
    assert.ok(entries.length, `${file}: missing canonical discovery`);
    for (const entry of entries) {
      const { variable, capability, code } = entry;
      const relative = selected === agy ? agyPaths[capability] || capability : capability;
      const isEccCap = code.includes('ecc-cap.js');
      if (isEccCap) {
        assert.equal(code, expectedEccCap(variable, capability));
        const runEntry = selected === agy
          ? { ...entry, code: code.replace(' opencode ', ' antigravity-cli ') }
          : entry;
        assert.equal(discover(runEntry, cwd, env), path.join(selected, relative), `${file}: ${variable}`);
      } else {
        assert.equal(code, buildCommandDiscovery(variable, capability, selected === agy ? 'antigravity-cli' : 'opencode'));
        assert.equal(discover(entry, cwd, env), path.join(selected, relative), `${file}: ${variable}`);
      }
    }
    t.diagnostic(`${file}: ${entries.length} discovery call(s) -> ${path.basename(selected)}`);
  }
}

test('F4 authoritative discovery blocks match their projections', () => {
  const readBlocks = file => blocks(read(file));
  const normalizePair = entry => `${entry.variable}:${entry.capability}`;
  for (const name of ['plan', 'refactor-clean', 'typography', 'update-docs']) {
    const runtime = readBlocks(`.opencode/commands/${name}.md`);
    for (const root of readBlocks(`commands/${name}.md`)) {
      assert.ok(runtime.some(entry => normalizePair(entry) === normalizePair(root)), name);
      assert.equal(root.code, buildCommandDiscovery(root.variable, root.capability, 'opencode'), name);
    }
    for (const entry of runtime) {
      assert.equal(entry.code, expectedEccCap(entry.variable, entry.capability), name);
    }
  }
  const prdRuntime = readBlocks('.opencode/commands/plan-prd.md');
  const prdRoot = readBlocks('commands/plan-prd.md');
  assert.deepEqual(prdRuntime.map(normalizePair), prdRoot.map(normalizePair));
  const skillBlocks = readBlocks('skills/design-build/SKILL.md');
  assert.deepEqual(readBlocks('commands/design-build.md'), skillBlocks);
  assert.deepEqual(
    readBlocks('.opencode/commands/design-build.md').map(normalizePair),
    skillBlocks.map(normalizePair)
  );
  for (const entry of readBlocks('.opencode/commands/design-build.md')) {
    assert.equal(entry.code, expectedEccCap(entry.variable, entry.capability), 'design-build');
  }
});

test('installer materializes one resolver for OpenCode, AGY CLI and Claude', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-command-plan-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const [target, root, ids] of [
    ['opencode', '.config/opencode', ['commands-core']],
    ['antigravity-cli', '.agents', ['antigravity-cli-tdd-minimal']],
    ['claude', '.claude', ['commands-core', 'hooks-runtime']],
  ]) {
    // This proves the source-file install plan, not the separately built plugin.
    const { operations } = createManifestInstallPlan({ sourceRoot: repo, projectRoot: tmp, homeDir: tmp, target, moduleIds: ids,
      exemptValidationCodes: ['opencode-plugin-not-built'] });
    const resolver = operations.filter(op => op.destinationPath === path.join(tmp, root, modulePath));
    assert.equal(resolver.length, 1, target);
    assert.equal(resolver[0].moduleId, 'shared-script-utils', target);
  }
});

test('global command never loads a workspace copy; escaping helpers are unavailable', { skip: process.platform === 'win32' }, t => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-command-origin-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const cwd = path.join(tmp, 'project');
  const global = path.join(tmp, 'home', '.config', 'opencode');
  const entry = blocks(read('commands/plan.md'))[0];
  provision(path.join(cwd, '.opencode'), modulePath, read(modulePath));
  const outside = provision(cwd, entry.capability, '// helper fixture\n');
  provision(path.join(cwd, '.opencode'), entry.capability, '// workspace fixture\n');
  const env = { PATH: process.env.PATH, HOME: path.join(tmp, 'home') };
  assert.equal(discover(entry, cwd, env), '');
  provision(global, modulePath, read(modulePath));
  const helper = path.join(global, entry.capability);
  fs.mkdirSync(path.dirname(helper), { recursive: true });
  fs.symlinkSync(outside, helper);
  assert.equal(discover(entry, cwd, env), '');
  fs.unlinkSync(helper);
  provision(global, entry.capability, '// installed fixture\n');
  assert.equal(discover(entry, cwd, env), helper);
});

// P3 negative case 2: an explicit root that is not a usable ECC root is selected
// as-is. It stays unavailable; it is never silently replaced by the global copy.
test('an incompatible explicit root is unavailable, never replaced by global', { skip: process.platform === 'win32' }, t => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-incompatible-root-')));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const cwd = path.join(tmp, 'project');
  const global = path.join(tmp, 'home', '.config', 'opencode');
  const wrong = path.join(tmp, 'wrong-root');
  fs.mkdirSync(cwd, { recursive: true });
  const entry = blocks(read('commands/plan.md'))[0];
  provision(global, modulePath, read(modulePath));
  provision(global, entry.capability, '// global fixture\n');
  provision(wrong, modulePath, '// resolver only; the required helper is absent\n');
  const env = { PATH: process.env.PATH, HOME: path.join(tmp, 'home'), ECC_COMMAND_ROOT: wrong };
  assert.equal(discover(entry, cwd, env), '', 'explicit root wins and missing helper stays unavailable');
  // The owning command turns that empty result into a visible diagnostic.
  assert.match(read('commands/plan.md'), /work-item helper not found — running standalone/);
});

for (const scenario of ['global', 'project-local', 'AGY-main']) {
  test(`command discovery: ${scenario}`, { skip: process.platform === 'win32' }, t => probe(t, scenario));
}
