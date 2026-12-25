'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { validateDesignContract } = require('./validate-design-contract');
const { validateRulesFile } = require('./validate-rules');
const { CHECK_REGISTRY, KNOWN_CHECKS, extractTablesFromPage } = require('./checks/data-table-checks');
const { loadBuildState, saveBuildState } = require('./build-state');

function loadPlaywright() {
  const candidates = [
    process.env.PLAYWRIGHT_MODULE_PATH,
    'playwright',
    'playwright-core',
  ].filter(Boolean);
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch {
      try {
        const resolved = require.resolve(mod, { paths: [process.cwd(), __dirname] });
        return require(resolved);
      } catch {
        // try next candidate
      }
    }
  }
  throw new Error('Playwright module not found (install playwright in workspace or set PLAYWRIGHT_MODULE_PATH)');
}

const SYSTEM_CHROME_CANDIDATES = [
  process.env.PLAYWRIGHT_CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

async function launchBrowser() {
  const { chromium } = loadPlaywright();
  const pwExec = chromium.executablePath();
  if (pwExec && fs.existsSync(pwExec)) {
    return chromium.launch({ headless: true });
  }
  for (const candidate of SYSTEM_CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) {
      return chromium.launch({ executablePath: candidate, headless: true });
    }
  }
  return chromium.launch({ channel: 'chrome', headless: true });
}

function resolveTargetUrl(target) {
  if (/^https?:\/\//i.test(target) || /^file:\/\//i.test(target)) {
    return target;
  }
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) {
    throw new Error(`Target HTML file not found: ${abs}`);
  }
  return pathToFileURL(abs).href;
}

async function evaluateGate(options) {
  const {
    target,
    rulesPath,
    designContractPath = null,
    mode = 'full',
    sectionSelector = null,
    sectionId = null,
    projectRoot = null,
    viewport = { width: 1280, height: 800 },
    waitAfterLoadMs = 300,
    browser: externalBrowser = null,
  } = options;

  const rulesValidation = validateRulesFile(rulesPath, { knownChecks: KNOWN_CHECKS });
  if (!rulesValidation.valid) {
    const detail = rulesValidation.errors.map(e => `${e.code}: ${e.message}`).join('; ');
    throw new Error(`Invalid rules.json (${rulesPath}): ${detail}`);
  }
  const ruleset = rulesValidation.data;

  let designTokens = null;
  let designValidation = null;
  if (designContractPath) {
    designValidation = validateDesignContract(designContractPath);
    if (!designValidation.valid) {
      const detail = designValidation.errors.map(e => `${e.code}: ${e.message}`).join('; ');
      throw new Error(`Invalid DESIGN.md (${designContractPath}): ${detail}`);
    }
    designTokens = designValidation.tokens;
  }

  const targetUrl = resolveTargetUrl(target);
  const ownedBrowser = !externalBrowser;
  const browser = externalBrowser || (await launchBrowser());

  let tables = [];
  let pageTitle = '';
  try {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 15000 }).catch(async () => {
      await page.goto(targetUrl, { waitUntil: 'load', timeout: 15000 });
    });
    if (waitAfterLoadMs > 0) await page.waitForTimeout(waitAfterLoadMs);
    pageTitle = await page.title().catch(() => '');
    tables = await extractTablesFromPage(page, {
      sectionSelector: mode === 'section' ? sectionSelector : null,
    });
    await context.close();
  } finally {
    if (ownedBrowser) await browser.close();
  }

  const ruleResults = [];
  for (const rule of ruleset.rules) {
    if (rule.evaluation === 'judgment') {
      ruleResults.push({
        id: rule.id,
        decision: rule.decision,
        evaluation: 'judgment',
        reviewSurface: rule.reviewSurface,
        severity: rule.severity,
        status: 'JUDGMENT',
        message: rule.message,
        skillRef: rule.skillRef,
        findings: [],
      });
      continue;
    }

    const checkFn = CHECK_REGISTRY[rule.check];
    if (!checkFn) {
      ruleResults.push({
        id: rule.id,
        decision: rule.decision,
        evaluation: 'deterministic',
        severity: rule.severity,
        status: 'ERROR',
        message: `Unregistered check "${rule.check}"`,
        skillRef: rule.skillRef,
        findings: [],
      });
      continue;
    }

    if (tables.length === 0) {
      ruleResults.push({
        id: rule.id,
        decision: rule.decision,
        evaluation: 'deterministic',
        severity: rule.severity,
        status: 'SKIP',
        reason: 'No rendered <table> elements found on page',
        message: rule.message,
        skillRef: rule.skillRef,
        findings: [],
      });
      continue;
    }

    const allViolations = [];
    const checkedNotes = [];
    const skipReasons = [];
    for (const tbl of tables) {
      const res = checkFn(tbl, rule, designTokens);
      if (res.status === 'FAIL' && Array.isArray(res.violations)) {
        for (const v of res.violations) allViolations.push(v);
      } else if (res.status === 'PASS') {
        checkedNotes.push(res.checked || tbl.selector);
      } else if (res.status === 'SKIP') {
        skipReasons.push(res.reason || 'not applicable');
      }
    }

    let status = 'PASS';
    if (allViolations.length > 0) status = 'FAIL';
    else if (checkedNotes.length === 0 && skipReasons.length > 0) status = 'SKIP';

    ruleResults.push({
      id: rule.id,
      decision: rule.decision,
      evaluation: 'deterministic',
      check: rule.check,
      severity: rule.severity,
      status,
      reason: status === 'SKIP' ? skipReasons[0] : (status === 'PASS' ? checkedNotes.join('; ') : null),
      message: rule.message,
      skillRef: rule.skillRef,
      findings: allViolations,
    });
  }

  const blockFailed = ruleResults.filter(r => r.status === 'FAIL' && r.severity === 'block').length;
  const warnFailed = ruleResults.filter(r => r.status === 'FAIL' && r.severity === 'warn').length;
  const passed = ruleResults.filter(r => r.status === 'PASS').length;
  const skipped = ruleResults.filter(r => r.status === 'SKIP').length;
  const judgmentDeferred = ruleResults.filter(r => r.status === 'JUDGMENT').length;

  const verdict = blockFailed > 0 ? 'BLOCK' : (warnFailed > 0 ? 'WARN' : 'PASS');
  const exitCode = verdict === 'BLOCK' ? 1 : (verdict === 'WARN' ? 3 : 0);

  const report = {
    mode,
    sectionSelector: mode === 'section' ? sectionSelector : null,
    sectionId: sectionId || null,
    target,
    targetUrl,
    pageTitle,
    skill: ruleset.skill,
    rulesVersion: ruleset.version,
    designContract: designContractPath ? path.resolve(designContractPath) : null,
    designTokensUsed: designTokens ? {
      densityRowHeightsPx: designTokens.densityRowHeightsPx,
      tableCellMinPx: designTokens.tableCellMinPx,
    } : null,
    tablesFound: tables.length,
    verdict,
    exitCode,
    counts: {
      blockFailed,
      warnFailed,
      passed,
      skipped,
      judgmentDeferred,
      totalRules: ruleResults.length,
    },
    rules: ruleResults,
  };

  if (projectRoot) {
    const absProject = path.resolve(projectRoot);
    const reportsDir = path.join(absProject, '.ecc-opl', 'design-gate', 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    const slug = (sectionId || path.basename(String(target)).replace(/[^a-zA-Z0-9_-]/g, '-')) + `-${mode}`;
    const reportPath = path.join(reportsDir, `${slug}.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
    report.reportPath = reportPath;

    if (sectionId) {
      const state = loadBuildState(absProject);
      const cur = state.sections[sectionId] || { id: sectionId };
      saveBuildState(absProject, {
        ...state,
        sections: {
          ...state.sections,
          [sectionId]: {
            ...cur,
            id: sectionId,
            target: path.isAbsolute(target) && target.startsWith(absProject) ? path.relative(absProject, target) : target,
            sectionSelector: sectionSelector || cur.sectionSelector || null,
            status: verdict === 'BLOCK' ? 'BLOCKED' : 'FRESH',
            lastGateMode: mode,
            lastGateVerdict: verdict,
            lastGateReportPath: path.relative(absProject, reportPath),
            lastGateContractSha256: state.contract?.sha256 || null,
            lastGateAt: new Date().toISOString(),
          },
        },
      });
    }
  }

  return report;
}

function formatReportText(report) {
  const lines = [];
  lines.push(`DESIGN GATE REPORT — ${report.skill} (v${report.rulesVersion}) [mode=${report.mode || 'full'}${report.sectionSelector ? ` section=${report.sectionSelector}` : ''}]`);
  lines.push(`Target:  ${report.target}${report.pageTitle ? ` ("${report.pageTitle}")` : ''}`);
  if (report.designContract) lines.push(`Design:  ${report.designContract}`);
  lines.push(`Tables:  ${report.tablesFound}`);
  lines.push(`Verdict: ${report.verdict} (exit=${report.exitCode ?? (report.verdict === 'BLOCK' ? 1 : 0)}, block=${report.counts.blockFailed}, warn=${report.counts.warnFailed}, pass=${report.counts.passed}, skip=${report.counts.skipped}, judgment=${report.counts.judgmentDeferred})`);
  lines.push('');

  const failures = report.rules.filter(r => r.status === 'FAIL');
  if (failures.length === 0) {
    lines.push('Violations: none');
  } else {
    lines.push('Violations:');
    for (const r of failures) {
      lines.push(`  [${r.severity.toUpperCase()}] ${r.id} (${r.decision}) — ${r.message} [${r.skillRef}]`);
      for (const f of r.findings) {
        lines.push(`    Element:  ${f.element}`);
        lines.push(`    Actual:   ${f.actual}`);
        lines.push(`    Expected: ${f.expected}`);
      }
    }
  }

  lines.push('');
  lines.push('Deterministic Rule Summary:');
  for (const r of report.rules.filter(x => x.evaluation === 'deterministic')) {
    const detail = r.status === 'FAIL'
      ? `${r.findings.length} finding(s)`
      : (r.reason || '');
    lines.push(`  - ${r.status.padEnd(4)} | ${r.severity.padEnd(5)} | ${r.id} | ${detail}`);
  }

  const judgments = report.rules.filter(r => r.evaluation === 'judgment');
  if (judgments.length > 0) {
    lines.push('');
    lines.push(`Deferred to Canvas / Human Judgment (${judgments.length}):`);
    for (const j of judgments) {
      lines.push(`  - [${j.reviewSurface}] ${j.id}: ${j.message} (${j.skillRef})`);
    }
  }
  return lines.join('\n');
}

module.exports = {
  launchBrowser,
  evaluateGate,
  formatReportText,
};
