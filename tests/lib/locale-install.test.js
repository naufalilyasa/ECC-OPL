/**
 * Tests for --locale translated docs installs.
 *
 * Reduced core scope: only English (root docs) and Simplified Chinese
 * (docs/zh-CN) ship in the core package. The other twelve locales were
 * extracted to optional-packs/ecc-docs-locales and are opt-in. These tests
 * keep the core install path covered and assert the extracted locales stay
 * retired from the default core catalog.
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const {
  listInstallComponents,
  resolveInstallPlan,
} = require('../../scripts/lib/install-manifests');

const MOVED_LOCALES = [
  { component: 'locale:ja', module: 'docs-ja-jp', dir: 'ja-JP' },
  { component: 'locale:ko-kr', module: 'docs-ko-kr', dir: 'ko-KR' },
  { component: 'locale:pt-br', module: 'docs-pt-br', dir: 'pt-BR' },
  { component: 'locale:ru', module: 'docs-ru', dir: 'ru' },
  { component: 'locale:tr', module: 'docs-tr', dir: 'tr' },
  { component: 'locale:vi-vn', module: 'docs-vi-vn', dir: 'vi-VN' },
  { component: 'locale:zh-tw', module: 'docs-zh-tw', dir: 'zh-TW' },
  { component: 'locale:bn', module: 'docs-bn', dir: 'bn' },
  { component: 'locale:de-de', module: 'docs-de-de', dir: 'de-DE' },
  { component: 'locale:uk-ua', module: 'docs-uk-ua', dir: 'uk-UA' },
  { component: 'locale:pl', module: 'docs-pl', dir: 'pl' },
  { component: 'locale:ar', module: 'docs-ar', dir: 'ar' },
];

function normalizePlanPath(value) {
  return String(value || '').replace(/\\/g, '/');
}

function runInstallApply(args, options = {}) {
  const scriptPath = path.join(__dirname, '..', '..', 'scripts', 'install-apply.js');
  return execFileSync('node', [scriptPath, ...args], {
    cwd: options.cwd || process.cwd(),
    env: { ...process.env, ...(options.env || {}) },
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function test(name, fn) {
  try {
    fn();
    console.log(`  \u2713 ${name}`);
    return true;
  } catch (error) {
    console.log(`  \u2717 ${name}`);
    console.log(`    Error: ${error.message}`);
    return false;
  }
}

function runTests() {
  console.log('\n=== Testing --locale translated docs installs (reduced core) ===\n');

  let passed = 0;
  let failed = 0;
  const pass = () => passed++;
  const fail = () => failed++;

  if (test('core component catalog keeps locale:zh-cn and retires the extracted locales', () => {
    const components = listInstallComponents({ family: 'locale' });
    assert.ok(components.some(component => component.id === 'locale:zh-cn'));
    assert.ok(components.every(component => component.family === 'locale'));
    for (const locale of MOVED_LOCALES) {
      assert.ok(
        !components.some(component => component.id === locale.component),
        `${locale.component} must not remain in the core catalog`
      );
    }
  })) pass(); else fail();

  if (test('core install modules no longer declare extracted docs modules', () => {
    const modules = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifests/install-modules.json'), 'utf8')).modules;
    const ids = new Set(modules.map(module => module.id));
    assert.ok(ids.has('docs-zh-cn'));
    for (const locale of MOVED_LOCALES) {
      assert.ok(!ids.has(locale.module), `${locale.module} must be retired from core`);
    }
  })) pass(); else fail();

  if (test('locale:zh-cn resolves to the Simplified Chinese docs module', () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-plan-zh-'));
    try {
      const plan = resolveInstallPlan({
        includeComponentIds: ['locale:zh-cn'],
        target: 'claude',
        homeDir,
      });

      assert.deepStrictEqual(plan.selectedModuleIds, ['docs-zh-cn']);
      assert.ok(
        plan.operations.some(operation => (
          normalizePlanPath(operation.sourceRelativePath) === 'docs/zh-CN'
          && normalizePlanPath(operation.destinationPath).endsWith('/.claude/docs/zh-CN')
        )),
        'Should map docs/zh-CN to ~/.claude/docs/zh-CN'
      );
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  })) pass(); else fail();

  if (test('end-to-end: --locale zh-CN dry-run includes docs-zh-cn operations', () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-dry-run-zh-'));
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-dry-run-zh-project-'));

    try {
      const output = runInstallApply([
        '--locale', 'zh-CN',
        '--dry-run',
        '--json',
      ], {
        cwd: projectDir,
        env: { HOME: homeDir },
      });
      const json = JSON.parse(output);

      assert.strictEqual(json.plan.mode, 'manifest');
      assert.deepStrictEqual(json.plan.includedComponentIds, ['locale:zh-cn']);
      assert.deepStrictEqual(json.plan.selectedModuleIds, ['docs-zh-cn']);
      assert.ok(
        json.plan.operations.some(operation => (
          normalizePlanPath(operation.sourceRelativePath) === 'docs/zh-CN/README.md'
          && normalizePlanPath(operation.destinationPath).endsWith('/.claude/docs/zh-CN/README.md')
        )),
        'Should copy translated README into ~/.claude/docs/zh-CN'
      );
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  })) pass(); else fail();

  if (test('end-to-end: --locale zh-CN installs translated docs side-by-side', () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-install-zh-'));
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'locale-install-zh-project-'));

    try {
      runInstallApply([
        '--locale', 'zh-CN',
      ], {
        cwd: projectDir,
        env: { HOME: homeDir },
      });

      const claudeRoot = path.join(homeDir, '.claude');
      assert.ok(
        fs.existsSync(path.join(claudeRoot, 'docs', 'zh-CN', 'README.md')),
        'Should install Simplified Chinese README under docs/zh-CN'
      );
      assert.ok(
        !fs.existsSync(path.join(claudeRoot, 'skills', 'configure-ecc', 'SKILL.md')),
        'Locale-only install should not install English skills'
      );

      const statePath = path.join(claudeRoot, 'ecc', 'install-state.json');
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      assert.deepStrictEqual(state.request.includeComponents, ['locale:zh-cn']);
      assert.deepStrictEqual(state.resolution.selectedModules, ['docs-zh-cn']);
    } finally {
      fs.rmSync(homeDir, { recursive: true, force: true });
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  })) pass(); else fail();

  if (test('optional locale pack declares every extracted locale and preserves docs/<locale> destinations', () => {
    const packPath = path.join(ROOT, 'optional-packs/ecc-docs-locales/manifest.json');
    assert.ok(fs.existsSync(packPath), 'optional locale pack manifest must exist');
    const pack = JSON.parse(fs.readFileSync(packPath, 'utf8'));
    const ids = new Set(pack.modules.map(module => module.id));

    for (const locale of MOVED_LOCALES) {
      assert.ok(ids.has(locale.module), `${locale.module} must live in the optional pack`);
      const module = pack.modules.find(candidate => candidate.id === locale.module);
      assert.deepStrictEqual(module.paths, [`docs/${locale.dir}`]);
      assert.strictEqual(module.installTo, `docs/${locale.dir}`);
      assert.strictEqual(module.defaultInstall, false);
      assert.ok(fs.existsSync(path.join(ROOT, 'optional-packs/ecc-docs-locales', module.paths[0])));
    }
  })) pass(); else fail();

  if (test('core package files exclude the extracted locales and keep docs/zh-CN', () => {
    const files = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).files;
    assert.ok(files.includes('docs/zh-CN/'));
    for (const locale of MOVED_LOCALES) {
      assert.ok(!files.includes(`docs/${locale.dir}/`), `docs/${locale.dir}/ must be excluded from the core tarball`);
    }
  })) pass(); else fail();

  console.log(`\nResults: Passed: ${passed}, Failed: ${failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests();
