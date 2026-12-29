'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '../..');
const FIXTURES_DIR = path.join(REPO_ROOT, 'scripts/design-gate/examples/phase1-fixtures');
const PASS_HTML = path.join(FIXTURES_DIR, 'pass.html');
const FAIL_HTML = path.join(FIXTURES_DIR, 'fail.html');
const EDGE_HTML = path.join(FIXTURES_DIR, 'edge-pass.html');
const CLI_PATH = path.join(REPO_ROOT, 'scripts/design-gate/cli.js');

const { launchBrowser, evaluateGate } = require('../../scripts/design-gate/gate-engine');
const { GENERIC_CHECK_REGISTRY, KNOWN_GENERIC_CHECKS, contrastRatio } = require('../../scripts/design-gate/checks/generic-dom-checks');

test('WCAG contrast math handles alpha compositing accurately', () => {
  const blackOnWhite = contrastRatio({ r: 0, g: 0, b: 0, a: 1 }, { r: 255, g: 255, b: 255, a: 1 });
  assert.ok(Math.abs(blackOnWhite - 21) < 0.05);
  const lowGray = contrastRatio({ r: 156, g: 163, b: 175, a: 1 }, { r: 255, g: 255, b: 255, a: 1 });
  assert.ok(lowGray < 3.0);
});

test('Fase 1 generic DOM+static checkers pass clean + edge fixtures with 0 FP and catch deliberate fail fixture violations', async () => {
  const promotedSkills = [
    'typography-system',
    'contrast-ratio',
    'dark-mode-system',
    'spacing-scale-8',
    'hover-trap',
    'button-anatomy',
    'form-field-states',
    'avatar-identity',
    'css-has-selector',
    'animation-timing',
    'shadow-one-sun',
    'number-formatting',
  ];

  const browser = await launchBrowser();
  try {
    let totalDetPassedOnClean = 0;
    let totalDetFailedOnBroken = 0;
    const caughtChecks = new Set();

    for (const sk of promotedSkills) {
      const rulesPath = path.join(REPO_ROOT, 'resources/design-patterns', sk, 'rules.json');

      const passRep = await evaluateGate({ target: PASS_HTML, rulesPath, browser, waitAfterLoadMs: 40 });
      assert.equal(passRep.counts.blockFailed, 0, `${sk} blockFailed on pass.html`);
      assert.equal(passRep.counts.warnFailed, 0, `${sk} unexpected warnFailed on pass.html: ${JSON.stringify(passRep.rules.filter(r => r.status === 'FAIL'))}`);
      totalDetPassedOnClean += passRep.counts.passed;

      const edgeRep = await evaluateGate({ target: EDGE_HTML, rulesPath, browser, waitAfterLoadMs: 40 });
      assert.equal(edgeRep.counts.blockFailed, 0, `${sk} blockFailed on edge-pass.html`);
      assert.equal(edgeRep.counts.warnFailed, 0, `${sk} false positive on edge-pass.html: ${JSON.stringify(edgeRep.rules.filter(r => r.status === 'FAIL'))}`);

      const failRep = await evaluateGate({ target: FAIL_HTML, rulesPath, browser, waitAfterLoadMs: 40 });
      for (const r of failRep.rules) {
        if (r.status === 'FAIL') {
          totalDetFailedOnBroken += 1;
          caughtChecks.add(r.check);
        }
      }
    }

    assert.ok(totalDetPassedOnClean >= 14, `Expected >=14 deterministic passes on clean fixture, got ${totalDetPassedOnClean}`);
    assert.ok(totalDetFailedOnBroken >= 12, `Expected >=12 deterministic violations on fail fixture, got ${totalDetFailedOnBroken}`);
    // Verify active checker domains caught real failures on fail.html
    // (a11y-interactive-accessible-name & a11y-no-clickable-non-semantic-div remain in registry
    //  after Round-3 un-wired mis-mapped button-anatomy-03 & disabled-buttons-01 back to judgment)
    for (const mustCatch of [
      'typo-body-measure',
      'typo-heading-body-leading',
      'typo-weight-discipline',
      'typo-numeric-tabular',
      'typo-distinct-size-cap',
      'color-wcag-body-contrast',
      'color-dark-no-pure-black',
      'spacing-interactive-hit-target',
      'spacing-grid-scale',
      'a11y-form-controls-labeled',
      'a11y-img-alt-text',
      'static-css-no-eager-invalid',
      'static-css-reduced-motion-guard',
      'static-css-zindex-discipline',
    ]) {
      assert.ok(caughtChecks.has(mustCatch), `Check "${mustCatch}" did not catch planted failure in fail.html`);
    }
    assert.equal(KNOWN_GENERIC_CHECKS.size, Object.keys(GENERIC_CHECK_REGISTRY).length);
  } finally {
    await browser.close();
  }
});

test('gate-engine records finalUrl & redirected=true on HTTP 307 redirect, and cli auto-refreshes stale build-state.json', async (t) => {
  // 1. Local HTTP redirect test
  const passContent = fs.readFileSync(PASS_HTML, 'utf8');
  const server = http.createServer((req, res) => {
    if (req.url === '/login') {
      res.writeHead(307, { Location: '/tasks' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(passContent);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();

  const rep = await evaluateGate({
    target: `http://127.0.0.1:${port}/login`,
    rulesPath: path.join(REPO_ROOT, 'resources/design-patterns/contrast-ratio/rules.json'),
    waitAfterLoadMs: 40,
  });
  assert.equal(rep.redirected, true);
  assert.equal(rep.finalUrl, `http://127.0.0.1:${port}/tasks`);

  // 2. Stale build-state.json auto-refresh test in temp project
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-dg-stale-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true });
  fs.mkdirSync(path.join(tmpDir, '.ecc-opl/design-gate'), { recursive: true });
  fs.writeFileSync(path.join(tmpDir, 'src/App.jsx'), 'export default function App() { return <button>Save</button>; }\n');
  fs.copyFileSync(
    path.join(REPO_ROOT, 'scripts/design-gate/examples/ledger-lite/DESIGN.md'),
    path.join(tmpDir, 'DESIGN.md')
  );
  // Plant stale rulesPath that does not exist
  fs.writeFileSync(
    path.join(tmpDir, '.ecc-opl/design-gate/build-state.json'),
    JSON.stringify({
      schemaVersion: 1,
      contract: { path: 'DESIGN.md' },
      patternMapping: {
        selectedRuleSets: [{ skill: 'deleted-old-skill', rulesPath: '/nonexistent/deleted-old-skill/rules.json' }],
      },
      sections: {},
    }, null, 2)
  );

  const cli = spawnSync('node', [
    CLI_PATH, 'ui-ux-gate', '--target', PASS_HTML, '--project', tmpDir, '--format', 'json',
  ], { encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.verdict, 'PASS_PARTIAL');
  assert.ok(parsed.coverage.deterministicExecuted >= 10, `Expected >=10 deterministic checks auto-executed via foundation+component, got ${parsed.coverage.deterministicExecuted}`);
});

test('Typography floor gate catches 10-11px & cramped prose (WARN), passes clean/edge fixtures (0 FP), honors DESIGN.md overrides, and preserves v2 backward compatibility', async (t) => {
  const { validateDesignContract } = require('../../scripts/design-gate/validate-design-contract');
  const templatePath = path.join(REPO_ROOT, 'skills/design-contract-system/templates/design-contract-v2.md');
  const ledgerPath = path.join(REPO_ROOT, 'scripts/design-gate/examples/ledger-lite/DESIGN.md');
  const templateVal = validateDesignContract(templatePath);
  const ledgerVal = validateDesignContract(ledgerPath);
  assert.equal(templateVal.valid, true, JSON.stringify(templateVal.errors));
  assert.equal(templateVal.tokens.surfaceProfile, 'app-dashboard');
  assert.equal(templateVal.tokens.minFontSizePx, 12);
  assert.equal(templateVal.tokens.bodyMinPx, 14);
  assert.equal(ledgerVal.valid, true, JSON.stringify(ledgerVal.errors));

  const typoFixturesDir = path.join(REPO_ROOT, 'scripts/design-gate/examples/typo-floor-fixtures');
  const typoRulesPath = path.join(REPO_ROOT, 'resources/design-patterns/typography-system/rules.json');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-typo-override-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const templateRaw = fs.readFileSync(templatePath, 'utf8');
  const editorialContract = path.join(tmpDir, 'DESIGN-editorial.md');
  fs.writeFileSync(
    editorialContract,
    templateRaw
      .replace('surfaceProfile: "app-dashboard"', 'surfaceProfile: "landing-editorial"')
      .replace('bodyMinPx: 14', 'bodyMinPx: 16'),
    'utf8',
  );
  const dashboardContract = path.join(tmpDir, 'DESIGN-dashboard.md');
  fs.writeFileSync(dashboardContract, templateRaw, 'utf8');

  const browser = await launchBrowser();
  try {
    // 1. Clean pass fixture (14px dashboard)
    const passRep = await evaluateGate({
      target: path.join(typoFixturesDir, 'pass.html'),
      rulesPath: typoRulesPath,
      designContractPath: dashboardContract,
      browser,
      waitAfterLoadMs: 40,
    });
    assert.equal(passRep.counts.blockFailed, 0);
    assert.equal(passRep.counts.warnFailed, 0, JSON.stringify(passRep.rules.filter(r => r.status === 'FAIL')));
    assert.equal(passRep.rules.find(r => r.id === 'typography-system-08').status, 'PASS');
    assert.equal(passRep.rules.find(r => r.id === 'type-scale-ratio-03').status, 'PASS');

    // 2. Fail fixture catches both typo-min-font-floor and typo-min-body-size as WARN (never PASS)
    const failRep = await evaluateGate({
      target: path.join(typoFixturesDir, 'fail.html'),
      rulesPath: typoRulesPath,
      designContractPath: dashboardContract,
      browser,
      waitAfterLoadMs: 40,
    });
    assert.equal(failRep.verdict, 'WARN');
    assert.equal(failRep.rules.find(r => r.id === 'typography-system-08').status, 'FAIL');
    assert.equal(failRep.rules.find(r => r.id === 'type-scale-ratio-03').status, 'FAIL');

    // 3. Edge-pass fixture with app-dashboard (14px) -> 0 FP (badge/th/sr-only/sub/sup/kbd/svg/hidden exempt)
    const edgeDashRep = await evaluateGate({
      target: path.join(typoFixturesDir, 'edge-pass.html'),
      rulesPath: typoRulesPath,
      designContractPath: dashboardContract,
      browser,
      waitAfterLoadMs: 40,
    });
    assert.equal(edgeDashRep.counts.blockFailed, 0);
    assert.equal(edgeDashRep.counts.warnFailed, 0, JSON.stringify(edgeDashRep.rules.filter(r => r.status === 'FAIL')));

    // 4. Same edge-pass fixture (14px paragraph) under landing-editorial (bodyMinPx: 16) -> WARN on typo-min-body-size only
    const edgeEditorialRep = await evaluateGate({
      target: path.join(typoFixturesDir, 'edge-pass.html'),
      rulesPath: typoRulesPath,
      designContractPath: editorialContract,
      browser,
      waitAfterLoadMs: 40,
    });
    assert.equal(edgeEditorialRep.verdict, 'WARN');
    assert.equal(edgeEditorialRep.rules.find(r => r.id === 'typography-system-08').status, 'PASS');
    assert.equal(edgeEditorialRep.rules.find(r => r.id === 'type-scale-ratio-03').status, 'FAIL');
  } finally {
    await browser.close();
  }
});

test('Static token-hygiene checks enforce 1-file token discipline with 0 FP and SKIP cleanly without sourceDir', async () => {
  const staticDir = path.join(REPO_ROOT, 'scripts/design-gate/examples/static-token-fixtures');
  const typoRulesPath = path.join(REPO_ROOT, 'resources/design-patterns/typography-system/rules.json');
  const colorRulesPath = path.join(REPO_ROOT, 'resources/design-patterns/contrast-ratio/rules.json');

  // 1. SKIP cleanly when neither sourceDir nor designContractPath is supplied
  const skipTypo = await evaluateGate({ target: PASS_HTML, rulesPath: typoRulesPath, waitAfterLoadMs: 40 });
  const skipColor = await evaluateGate({ target: PASS_HTML, rulesPath: colorRulesPath, waitAfterLoadMs: 40 });
  assert.equal(skipTypo.rules.find(r => r.id === 'typography-system-09').status, 'SKIP');
  assert.equal(skipColor.rules.find(r => r.id === 'contrast-ratio-09').status, 'SKIP');

  // 2. Pass fixture (tokens.css + var() / text-[length:var(...)]) -> 0 warnings
  const passTypo = await evaluateGate({
    target: PASS_HTML,
    rulesPath: typoRulesPath,
    sourceDir: path.join(staticDir, 'pass'),
    waitAfterLoadMs: 40,
  });
  const passColor = await evaluateGate({
    target: PASS_HTML,
    rulesPath: colorRulesPath,
    sourceDir: path.join(staticDir, 'pass'),
    waitAfterLoadMs: 40,
  });
  assert.equal(passTypo.rules.find(r => r.id === 'typography-system-09').status, 'PASS');
  assert.equal(passColor.rules.find(r => r.id === 'contrast-ratio-09').status, 'PASS');

  // 3. Fail fixture catches text-[11px], text-[13px], fontSize: '12px', and bg-[#1a1625] with file:line
  const failTypo = await evaluateGate({
    target: PASS_HTML,
    rulesPath: typoRulesPath,
    sourceDir: path.join(staticDir, 'fail'),
    waitAfterLoadMs: 40,
  });
  const failColor = await evaluateGate({
    target: PASS_HTML,
    rulesPath: colorRulesPath,
    sourceDir: path.join(staticDir, 'fail'),
    waitAfterLoadMs: 40,
  });
  assert.equal(failTypo.verdict, 'WARN');
  assert.equal(failColor.verdict, 'WARN');
  const fontRule = failTypo.rules.find(r => r.id === 'typography-system-09');
  const hexRule = failColor.rules.find(r => r.id === 'contrast-ratio-09');
  assert.equal(fontRule.status, 'FAIL');
  assert.equal(hexRule.status, 'FAIL');
  assert.ok(fontRule.findings.some(f => f.element === 'BrokenCard.tsx:3' && f.actual.includes('text-[11px]')));
  assert.ok(fontRule.findings.some(f => f.element === 'BrokenCard.tsx:4' && f.actual.includes('text-[13px]')));
  assert.ok(fontRule.findings.some(f => f.element === 'BrokenCard.tsx:5' && f.actual.includes("fontSize: '12px'")));
  assert.ok(hexRule.findings.some(f => f.element === 'BrokenCard.tsx:3' && f.actual.includes('bg-[#1a1625]')));

  // 4. Edge-pass fixture (:root/.dark/@theme in app.css, *.test.tsx, comments, inline <svg>, text-[var(...)]) -> 0 FP
  const edgeTypo = await evaluateGate({
    target: PASS_HTML,
    rulesPath: typoRulesPath,
    sourceDir: path.join(staticDir, 'edge-pass'),
    waitAfterLoadMs: 40,
  });
  const edgeColor = await evaluateGate({
    target: PASS_HTML,
    rulesPath: colorRulesPath,
    sourceDir: path.join(staticDir, 'edge-pass'),
    waitAfterLoadMs: 40,
  });
  assert.equal(edgeTypo.rules.find(r => r.id === 'typography-system-09').status, 'PASS');
  assert.equal(edgeColor.rules.find(r => r.id === 'contrast-ratio-09').status, 'PASS');

  // 5. CLI --source-dir smoke (returns exit 3 on WARN)
  const cliWarn = spawnSync('node', [
    CLI_PATH, 'ui-ux-gate',
    '--target', PASS_HTML,
    '--rules', typoRulesPath,
    '--source-dir', path.join(staticDir, 'fail'),
    '--format', 'json',
  ], { encoding: 'utf8' });
  assert.equal(cliWarn.status, 3, cliWarn.stderr || cliWarn.stdout);
  const parsed = JSON.parse(cliWarn.stdout);
  assert.equal(parsed.verdict, 'WARN');
  assert.equal(parsed.rules.find(r => r.id === 'typography-system-09').status, 'FAIL');
});
