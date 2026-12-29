'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { validateDesignContract } = require('./validate-design-contract');
const { validateRulesFile } = require('./validate-rules');
const {
  TABLE_CHECK_REGISTRY,
  GENERIC_CHECK_REGISTRY,
  STATIC_CHECK_REGISTRY,
  KNOWN_CHECKS,
  extractTablesFromPage,
  extractPageAuditSnapshot,
} = require('./checks');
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

function computeVerdictAndCoverage(counts, { requireCoverage = false } = {}) {
  const {
    blockFailed = 0,
    warnFailed = 0,
    passed = 0,
    skipped = 0,
    judgmentDeferred = 0,
    deterministicTotal = 0,
    totalRules = 0,
  } = counts;
  const deterministicExecuted = passed + blockFailed + warnFailed;
  const enforcedPct = totalRules > 0
    ? Number(((deterministicExecuted / totalRules) * 100).toFixed(1))
    : 0;

  let verdict;
  let exitCode;
  if (blockFailed > 0) {
    verdict = 'BLOCK';
    exitCode = 1;
  } else if (warnFailed > 0) {
    verdict = 'WARN';
    exitCode = 3;
  } else if (deterministicExecuted === 0 && (judgmentDeferred > 0 || totalRules === 0)) {
    verdict = 'UNENFORCED';
    exitCode = requireCoverage ? 3 : 0;
  } else if (deterministicExecuted === 0 && skipped > 0) {
    verdict = 'SKIPPED';
    exitCode = 0;
  } else if (passed > 0 && judgmentDeferred > 0) {
    verdict = 'PASS_PARTIAL';
    exitCode = 0;
  } else {
    verdict = 'PASS';
    exitCode = 0;
  }

  return {
    verdict,
    exitCode,
    coverage: {
      deterministicTotal,
      deterministicExecuted,
      deterministicPassed: passed,
      skipped,
      judgmentDeferred,
      totalRules,
      enforcedPct,
      enforcedRatio: `${deterministicExecuted}/${totalRules} (${enforcedPct}%)`,
    },
  };
}

function aggregateGateReports(reports = [], options = {}) {
  const totals = {
    blockFailed: 0,
    warnFailed: 0,
    passed: 0,
    skipped: 0,
    judgmentDeferred: 0,
    deterministicTotal: 0,
    totalRules: 0,
  };
  for (const r of reports) {
    const c = r.counts || {};
    const cov = r.coverage || {};
    totals.blockFailed += c.blockFailed || 0;
    totals.warnFailed += c.warnFailed || 0;
    totals.passed += c.passed || 0;
    totals.skipped += c.skipped || 0;
    totals.judgmentDeferred += c.judgmentDeferred || 0;
    totals.deterministicTotal += cov.deterministicTotal ?? ((c.passed || 0) + (c.blockFailed || 0) + (c.warnFailed || 0) + (c.skipped || 0));
    totals.totalRules += c.totalRules || 0;
  }
  const { verdict, exitCode, coverage } = computeVerdictAndCoverage(totals, options);
  return {
    multiSkill: reports.length > 1,
    skillsEvaluated: reports.map(r => r.skill),
    verdict,
    exitCode,
    coverage,
    counts: {
      blockFailed: totals.blockFailed,
      warnFailed: totals.warnFailed,
      passed: totals.passed,
      skipped: totals.skipped,
      judgmentDeferred: totals.judgmentDeferred,
      totalRules: totals.totalRules,
    },
    reports,
  };
}

function formatMultiReportText(agg) {
  const lines = [];
  lines.push(`DESIGN GATE MULTI-SKILL REPORT — ${agg.skillsEvaluated.length} skill(s): ${agg.skillsEvaluated.join(', ') || 'none'}`);
  lines.push(`Verdict:  ${agg.verdict} (exit=${agg.exitCode}, block=${agg.counts.blockFailed}, warn=${agg.counts.warnFailed}, pass=${agg.counts.passed}, skip=${agg.counts.skipped}, judgment=${agg.counts.judgmentDeferred})`);
  lines.push(`Coverage: ${agg.coverage.enforcedRatio} deterministic executed; ${agg.coverage.judgmentDeferred} deferred to canvas/human judgment`);
  if (agg.verdict === 'UNENFORCED') {
    lines.push('WARNING:  0 deterministic checks executed across mapped skills — NOT a verified PASS; canvas/human review required.');
  }
  lines.push('');
  for (const r of agg.reports) {
    lines.push(formatReportText(r));
    lines.push('---');
  }
  return lines.join('\n');
}

async function evaluateGate(options) {
  const {
    target,
    rulesPath,
    designContractPath = null,
    sourceDir = null,
    mode = 'full',
    sectionSelector = null,
    sectionId = null,
    projectRoot = null,
    viewport = { width: 1280, height: 800 },
    waitAfterLoadMs = 300,
    browser: externalBrowser = null,
    requireCoverage = false,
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

  const effectiveSourceDir = sourceDir
    ? path.resolve(sourceDir)
    : (designContractPath ? path.dirname(path.resolve(designContractPath)) : null);

  const targetUrl = resolveTargetUrl(target);
  const detRules = ruleset.rules.filter(r => r.evaluation === 'deterministic');
  const needsTables = detRules.some(r => Boolean(TABLE_CHECK_REGISTRY[r.check]));
  const needsPageSnap = detRules.some(r => Boolean(GENERIC_CHECK_REGISTRY[r.check]));
  const needsBrowser = needsTables || needsPageSnap;
  const ownedBrowser = needsBrowser && !externalBrowser;
  const browser = needsBrowser ? (externalBrowser || (await launchBrowser())) : null;

  let tables = [];
  let pageSnapshot = null;
  let pageTitle = '';
  let finalUrl = targetUrl;
  const isFileUrl = /^file:\/\//i.test(targetUrl);
  if (needsBrowser && browser) {
    try {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      if (isFileUrl) {
        await page.goto(targetUrl, { waitUntil: 'load', timeout: 15000 });
      } else {
        await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 15000 }).catch(async () => {
          await page.goto(targetUrl, { waitUntil: 'load', timeout: 15000 });
        });
      }
      if (waitAfterLoadMs > 0) await page.waitForTimeout(waitAfterLoadMs);
      pageTitle = await page.title().catch(() => '');
      finalUrl = page.url() || targetUrl;
      if (needsTables) {
        tables = await extractTablesFromPage(page, {
          sectionSelector: mode === 'section' ? sectionSelector : null,
        });
      }
      if (needsPageSnap) {
        const rulePool = typeof allDetRules !== 'undefined' ? allDetRules : detRules;
        const exemptSelectors = rulePool.flatMap(r => Array.isArray(r.params?.exemptSelectors) ? r.params.exemptSelectors : []);
        pageSnapshot = await extractPageAuditSnapshot(page, {
          sectionSelector: mode === 'section' ? sectionSelector : null,
          exemptSelectors,
        });
      }
      await context.close();
    } finally {
      if (ownedBrowser) await browser.close();
    }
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

    const tableCheckFn = TABLE_CHECK_REGISTRY[rule.check];
    const genericCheckFn = GENERIC_CHECK_REGISTRY[rule.check];
    const staticCheckFn = STATIC_CHECK_REGISTRY[rule.check];
    if (!tableCheckFn && !genericCheckFn && !staticCheckFn) {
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

    if (staticCheckFn) {
      const res = staticCheckFn(effectiveSourceDir, rule, designTokens);
      ruleResults.push({
        id: rule.id,
        decision: rule.decision,
        evaluation: 'deterministic',
        check: rule.check,
        severity: rule.severity,
        status: res.status,
        reason: res.status === 'SKIP' ? (res.reason || 'not applicable') : (res.status === 'PASS' ? (res.checked || 'ok') : null),
        message: rule.message,
        skillRef: rule.skillRef,
        findings: res.status === 'FAIL' && Array.isArray(res.violations) ? res.violations : [],
      });
      continue;
    }

    if (genericCheckFn) {
      const res = genericCheckFn(pageSnapshot, rule, designTokens);
      ruleResults.push({
        id: rule.id,
        decision: rule.decision,
        evaluation: 'deterministic',
        check: rule.check,
        severity: rule.severity,
        status: res.status,
        reason: res.status === 'SKIP' ? (res.reason || 'not applicable') : (res.status === 'PASS' ? (res.checked || 'ok') : null),
        message: rule.message,
        skillRef: rule.skillRef,
        findings: res.status === 'FAIL' && Array.isArray(res.violations) ? res.violations : [],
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
      const res = tableCheckFn(tbl, rule, designTokens);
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
  const deterministicTotal = ruleResults.filter(r => r.evaluation === 'deterministic').length;
  const { verdict, exitCode, coverage } = computeVerdictAndCoverage(
    {
      blockFailed,
      warnFailed,
      passed,
      skipped,
      judgmentDeferred,
      deterministicTotal,
      totalRules: ruleResults.length,
    },
    { requireCoverage }
  );

  const report = {
    mode,
    sectionSelector: mode === 'section' ? sectionSelector : null,
    sectionId: sectionId || null,
    target,
    targetUrl,
    finalUrl,
    redirected: finalUrl !== targetUrl,
    pageTitle,
    skill: ruleset.skill,
    rulesVersion: ruleset.version,
    designContract: designContractPath ? path.resolve(designContractPath) : null,
    designTokensUsed: designTokens ? {
      densityRowHeightsPx: designTokens.densityRowHeightsPx,
      tableCellMinPx: designTokens.tableCellMinPx,
      surfaceProfile: designTokens.surfaceProfile,
      minFontSizePx: designTokens.minFontSizePx,
      bodyMinPx: designTokens.bodyMinPx,
    } : null,
    tablesFound: tables.length,
    verdict,
    exitCode,
    coverage,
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
  if (report.redirected && report.finalUrl) {
    lines.push(`Final:   ${report.finalUrl} (redirected)`);
  }
  if (report.designContract) lines.push(`Design:  ${report.designContract}`);
  lines.push(`Tables:  ${report.tablesFound}`);
  lines.push(`Verdict:  ${report.verdict} (exit=${report.exitCode ?? (report.verdict === 'BLOCK' ? 1 : 0)}, block=${report.counts.blockFailed}, warn=${report.counts.warnFailed}, pass=${report.counts.passed}, skip=${report.counts.skipped}, judgment=${report.counts.judgmentDeferred})`);
  if (report.coverage) {
    lines.push(`Coverage: ${report.coverage.enforcedRatio} deterministic executed; ${report.coverage.judgmentDeferred} deferred to canvas/human judgment`);
  }
  if (report.verdict === 'UNENFORCED') {
    lines.push('WARNING:  0 deterministic checks executed for this skill — NOT a verified PASS; canvas/human review required.');
  }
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

function evaluateRulesetOnSnapshot(ruleset, ctx) {
  const {
    target,
    targetUrl,
    finalUrl,
    pageTitle,
    designContractPath,
    designTokens,
    sourceDir: effectiveSourceDir = null,
    mode,
    sectionSelector,
    sectionId,
    tables,
    pageSnapshot,
    requireCoverage,
  } = ctx;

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

    const tableCheckFn = TABLE_CHECK_REGISTRY[rule.check];
    const genericCheckFn = GENERIC_CHECK_REGISTRY[rule.check];
    const staticCheckFn = STATIC_CHECK_REGISTRY[rule.check];
    if (!tableCheckFn && !genericCheckFn && !staticCheckFn) {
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

    if (staticCheckFn) {
      const res = staticCheckFn(effectiveSourceDir, rule, designTokens);
      ruleResults.push({
        id: rule.id,
        decision: rule.decision,
        evaluation: 'deterministic',
        check: rule.check,
        severity: rule.severity,
        status: res.status,
        reason: res.status === 'SKIP' ? (res.reason || 'not applicable') : (res.status === 'PASS' ? (res.checked || 'ok') : null),
        message: rule.message,
        skillRef: rule.skillRef,
        findings: res.status === 'FAIL' && Array.isArray(res.violations) ? res.violations : [],
      });
      continue;
    }

    if (genericCheckFn) {
      const res = genericCheckFn(pageSnapshot, rule, designTokens);
      ruleResults.push({
        id: rule.id,
        decision: rule.decision,
        evaluation: 'deterministic',
        check: rule.check,
        severity: rule.severity,
        status: res.status,
        reason: res.status === 'SKIP' ? (res.reason || 'not applicable') : (res.status === 'PASS' ? (res.checked || 'ok') : null),
        message: rule.message,
        skillRef: rule.skillRef,
        findings: res.status === 'FAIL' && Array.isArray(res.violations) ? res.violations : [],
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
      const res = tableCheckFn(tbl, rule, designTokens);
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
  const deterministicTotal = ruleResults.filter(r => r.evaluation === 'deterministic').length;
  const { verdict, exitCode, coverage } = computeVerdictAndCoverage(
    {
      blockFailed,
      warnFailed,
      passed,
      skipped,
      judgmentDeferred,
      deterministicTotal,
      totalRules: ruleResults.length,
    },
    { requireCoverage }
  );

  return {
    mode,
    sectionSelector: mode === 'section' ? sectionSelector : null,
    sectionId: sectionId || null,
    target,
    targetUrl,
    finalUrl,
    redirected: finalUrl !== targetUrl,
    pageTitle,
    skill: ruleset.skill,
    rulesVersion: ruleset.version,
    designContract: designContractPath ? path.resolve(designContractPath) : null,
    designTokensUsed: designTokens ? {
      densityRowHeightsPx: designTokens.densityRowHeightsPx,
      tableCellMinPx: designTokens.tableCellMinPx,
      surfaceProfile: designTokens.surfaceProfile,
      minFontSizePx: designTokens.minFontSizePx,
      bodyMinPx: designTokens.bodyMinPx,
    } : null,
    tablesFound: tables.length,
    verdict,
    exitCode,
    coverage,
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
}

async function evaluateGateMulti(options) {
  const {
    target,
    rulesPaths = [],
    designContractPath = null,
    sourceDir = null,
    mode = 'full',
    sectionSelector = null,
    sectionId = null,
    projectRoot = null,
    viewport = { width: 1280, height: 800 },
    waitAfterLoadMs = 300,
    browser: externalBrowser = null,
    requireCoverage = false,
  } = options;

  const validatedSets = [];
  for (const rp of rulesPaths) {
    const rv = validateRulesFile(rp, { knownChecks: KNOWN_CHECKS });
    if (!rv.valid) {
      const detail = rv.errors.map(e => `${e.code}: ${e.message}`).join('; ');
      throw new Error(`Invalid rules.json (${rp}): ${detail}`);
    }
    validatedSets.push(rv.data);
  }

  let designTokens = null;
  if (designContractPath) {
    const dv = validateDesignContract(designContractPath);
    if (!dv.valid) {
      const detail = dv.errors.map(e => `${e.code}: ${e.message}`).join('; ');
      throw new Error(`Invalid DESIGN.md (${designContractPath}): ${detail}`);
    }
    designTokens = dv.tokens;
  }

  const effectiveSourceDir = sourceDir
    ? path.resolve(sourceDir)
    : (designContractPath ? path.dirname(path.resolve(designContractPath)) : null);

  const allDetRules = validatedSets.flatMap(rs => rs.rules.filter(r => r.evaluation === 'deterministic'));
  const needsTables = allDetRules.some(r => Boolean(TABLE_CHECK_REGISTRY[r.check]));
  const needsPageSnap = allDetRules.some(r => Boolean(GENERIC_CHECK_REGISTRY[r.check]));
  const needsBrowser = needsTables || needsPageSnap;

  const targetUrl = resolveTargetUrl(target);
  const ownedBrowser = needsBrowser && !externalBrowser;
  const browser = needsBrowser ? (externalBrowser || (await launchBrowser())) : null;

  let tables = [];
  let pageSnapshot = null;
  let pageTitle = '';
  let finalUrl = targetUrl;
  const isFileUrl = /^file:\/\//i.test(targetUrl);
  if (needsBrowser && browser) {
    try {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      if (isFileUrl) {
        await page.goto(targetUrl, { waitUntil: 'load', timeout: 15000 });
      } else {
        await page.goto(targetUrl, { waitUntil: 'networkidle', timeout: 15000 }).catch(async () => {
          await page.goto(targetUrl, { waitUntil: 'load', timeout: 15000 });
        });
      }
      if (waitAfterLoadMs > 0) await page.waitForTimeout(waitAfterLoadMs);
      pageTitle = await page.title().catch(() => '');
      finalUrl = page.url() || targetUrl;
      if (needsTables) {
        tables = await extractTablesFromPage(page, {
          sectionSelector: mode === 'section' ? sectionSelector : null,
        });
      }
      if (needsPageSnap) {
        const rulePool = typeof allDetRules !== 'undefined' ? allDetRules : detRules;
        const exemptSelectors = rulePool.flatMap(r => Array.isArray(r.params?.exemptSelectors) ? r.params.exemptSelectors : []);
        pageSnapshot = await extractPageAuditSnapshot(page, {
          sectionSelector: mode === 'section' ? sectionSelector : null,
          exemptSelectors,
        });
      }
      await context.close();
    } finally {
      if (ownedBrowser) await browser.close();
    }
  }

  const reports = validatedSets.map(rs => evaluateRulesetOnSnapshot(rs, {
    target,
    targetUrl,
    finalUrl,
    pageTitle,
    designContractPath,
    designTokens,
    sourceDir: effectiveSourceDir,
    mode,
    sectionSelector,
    sectionId,
    tables,
    pageSnapshot,
    requireCoverage,
  }));

  const aggregated = aggregateGateReports(reports, { requireCoverage });
  aggregated.target = target;
  aggregated.targetUrl = targetUrl;
  aggregated.finalUrl = finalUrl;
  aggregated.redirected = finalUrl !== targetUrl;
  aggregated.pageTitle = pageTitle;

  if (projectRoot) {
    const absProject = path.resolve(projectRoot);
    const reportsDir = path.join(absProject, '.ecc-opl', 'design-gate', 'reports');
    fs.mkdirSync(reportsDir, { recursive: true });
    const slug = (sectionId || path.basename(String(target)).replace(/[^a-zA-Z0-9_-]/g, '-')) + `-${mode}`;
    const reportPath = path.join(reportsDir, `${slug}.json`);
    fs.writeFileSync(reportPath, JSON.stringify(aggregated, null, 2) + '\n', 'utf8');
    aggregated.reportPath = reportPath;
  }

  return aggregated;
}

module.exports = {
  launchBrowser,
  evaluateGate,
  evaluateGateMulti,
  computeVerdictAndCoverage,
  aggregateGateReports,
  formatReportText,
  formatMultiReportText,
};
