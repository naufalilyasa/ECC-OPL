'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '../..');
const EXAMPLE_DIR = path.join(REPO_ROOT, 'scripts/design-gate/examples/ledger-lite');
const CLI_PATH = path.join(REPO_ROOT, 'scripts/design-gate/cli.js');
const DATA_TABLE_RULES = path.join(REPO_ROOT, 'resources/design-patterns/data-table-ux/rules.json');

const { validateDesignContract } = require('../../scripts/design-gate/validate-design-contract');
const { initDesignContract, freezeDesignContract } = require('../../scripts/design-gate/design-contract-workflow');
const { mapComponentsToPatterns, formatMappingReport } = require('../../scripts/design-gate/pattern-mapper');
const { prepareCanvasSession, classifyCanvasFeedback, recordCanvasApproval } = require('../../scripts/design-gate/canvas-bridge');
const { proposeAmend, applyAmend, regateStale } = require('../../scripts/design-gate/amend-contract');
const { generateComponentRegistry, REUSE_HIERARCHY } = require('../../scripts/design-gate/component-registry');
const { captureWebpBaseline, isValidWebpBuffer } = require('../../scripts/design-gate/baseline-webp');
const { launchBrowser, evaluateGate } = require('../../scripts/design-gate/gate-engine');
const { loadBuildState, saveBuildState } = require('../../scripts/design-gate/build-state');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

test('Tahap 2 E2E: /design-contract init+freeze, pattern mapping, /ui-ux-gate section/full, /plan-canvas bridge, versioned AMEND + stale-only re-gate, registry duplicate detection, and WebP baseline', async (t) => {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-design-gate-t2-'));
  t.after(() => fs.rmSync(workDir, { recursive: true, force: true }));

  // 1. /design-contract init on a clean project -> valid by Tahap 1 validator
  const initDir = path.join(workDir, 'fresh-init');
  fs.mkdirSync(initDir, { recursive: true });
  const initRes = initDesignContract({
    projectRoot: initDir,
    contractId: 'demo-app',
    name: 'Demo App',
  });
  assert.equal(initRes.ok, true);
  assert.equal(initRes.status, 'DRAFT');
  assert.equal(validateDesignContract(initRes.designPath).valid, true);

  // Freeze refuses without exact owner token, then succeeds with exact digest token
  const badFreeze = freezeDesignContract({
    projectRoot: initDir,
    ownerApprovalToken: 'APPROVE DESIGN-CONTRACT wrong-digest',
  });
  assert.equal(badFreeze.ok, false);
  assert.equal(badFreeze.code, 'OWNER_APPROVAL_REQUIRED');

  const okFreeze = freezeDesignContract({
    projectRoot: initDir,
    ownerApprovalToken: initRes.approvalTokenExpected,
  });
  assert.equal(okFreeze.ok, true);
  assert.equal(okFreeze.status, 'FROZEN');

  // 2. Copy ledger-lite example project for full E2E lifecycle
  const projDir = path.join(workDir, 'ledger-lite');
  copyDir(EXAMPLE_DIR, projDir);
  const designPath = path.join(projDir, 'DESIGN.md');
  assert.equal(validateDesignContract(designPath).valid, true);

  // Freeze ledger-lite DESIGN.md
  const preFreeze = freezeDesignContract({ projectRoot: projDir, ownerApprovalToken: '' });
  assert.equal(preFreeze.ok, false);
  const frozen = freezeDesignContract({ projectRoot: projDir, ownerApprovalToken: preFreeze.expectedToken });
  assert.equal(frozen.ok, true);
  assert.equal(frozen.status, 'FROZEN');

  // 3. Pattern mapping: selects data-table-ux for table/InvoiceTable, card-system for KpiSummaryCard, and reports an uncataloged component as unmatched
  fs.writeFileSync(
    path.join(projDir, 'src/pages/InvoicesPage.jsx'),
    fs.readFileSync(path.join(projDir, 'src/pages/InvoicesPage.jsx'), 'utf8')
      .replace('<main className="invoices-page">', '<main className="invoices-page">\n      <CustomFiscalBanner />'),
    'utf8'
  );
  const mapping = mapComponentsToPatterns({ projectRoot: projDir });
  assert.ok(mapping.selectedRuleSets.some(r => r.skill === 'data-table-ux'));
  assert.ok(mapping.selectedRuleSets.some(r => r.skill === 'card-system'));
  assert.match(mapping.ruleSetHash, /^[0-9a-f]{64}$/);
  assert.ok(mapping.matched.some(m => m.component === 'invoiceTable' && m.skill === 'data-table-ux'));
  assert.ok(mapping.matched.some(m => m.component === 'InvoiceTable' && m.skill === 'data-table-ux'));
  assert.ok(mapping.matched.some(m => m.component === 'KpiSummaryCard' && m.skill === 'card-system'));
  assert.ok(mapping.unmatched.some(u => u.component === 'CustomFiscalBanner'));
  const mapReport = formatMappingReport(mapping);
  assert.match(mapReport, /data-table-ux/);
  assert.match(mapReport, /card-system/);
  assert.match(mapReport, /CustomFiscalBanner/);
  assert.match(mapReport, /RuleSet Hash:/);

  // 4. /plan-canvas bridge: detects token edit -> requiresAmend: true; local copy tweak -> false; records digest-bound approval
  const passPage = path.join(projDir, 'pages/invoices-page.html');
  const failPage = path.join(projDir, 'pages/invoices-page-fail.html');
  const prep = prepareCanvasSession({ projectRoot: projDir, artifactPath: 'pages/invoices-page.html', runId: 'run-t2-01' });
  assert.ok(prep.command.includes('scripts/plan-canvas.js open'));
  assert.match(prep.artifactSha256, /^[0-9a-f]{64}$/);

  const tokenEditFeedback = classifyCanvasFeedback({
    projectRoot: projDir,
    feedbackText: 'Please change $spacing.density.default row height from 48px to 52px',
  });
  assert.equal(tokenEditFeedback.requiresAmend, true);
  assert.equal(tokenEditFeedback.action, 'PROPOSE_AMEND');

  const copyEditFeedback = classifyCanvasFeedback({
    projectRoot: projDir,
    feedbackText: 'Change the page heading copy to Invoice Ledger Overview',
  });
  assert.equal(copyEditFeedback.requiresAmend, false);
  assert.equal(copyEditFeedback.action, 'LOCAL_SECTION_EDIT');

  const badVerdict = recordCanvasApproval({
    projectRoot: projDir,
    sectionId: 'invoice-ledger-table',
    artifactPath: 'pages/invoices-page.html',
    verdict: {
      kind: 'verdict',
      verdict: 'approve',
      revisionDigest: '0'.repeat(64),
      workspace: projDir,
      session: 'ses-canvas-1',
      timestamp: new Date().toISOString(),
    },
    session: 'ses-canvas-1',
  });
  assert.equal(badVerdict.ok, false);
  assert.equal(badVerdict.code, 'STALE_REVISION');

  const okVerdict = recordCanvasApproval({
    projectRoot: projDir,
    sectionId: 'invoice-ledger-table',
    artifactPath: 'pages/invoices-page.html',
    verdict: {
      kind: 'verdict',
      verdict: 'approve',
      revisionDigest: prep.artifactSha256,
      workspace: projDir,
      session: 'ses-canvas-1',
      timestamp: new Date().toISOString(),
    },
    session: 'ses-canvas-1',
  });
  assert.equal(okVerdict.ok, true);
  assert.ok(fs.existsSync(okVerdict.receiptPath));

  // 5. /ui-ux-gate (section mode vs full mode) + CLI exit codes
  const browser = await launchBrowser();
  try {
    // Section mode on PASS page (#invoice-ledger-table) -> PASS & marks section FRESH in build-state
    const secPass = await evaluateGate({
      target: passPage,
      rulesPath: DATA_TABLE_RULES,
      designContractPath: designPath,
      mode: 'section',
      sectionSelector: '#invoice-ledger-table',
      sectionId: 'invoice-ledger-table',
      projectRoot: projDir,
      browser,
      waitAfterLoadMs: 60,
    });
    assert.equal(secPass.mode, 'section');
    assert.equal(secPass.verdict, 'PASS_PARTIAL');
    assert.equal(secPass.exitCode, 0);
    assert.ok(fs.existsSync(secPass.reportPath));

    // Mark unaffected KPI section as FRESH before AMEND so we verify stale-only re-gate
    const preAmendState = loadBuildState(projDir);
    preAmendState.sections['invoice-kpi-summary'] = {
      ...(preAmendState.sections['invoice-kpi-summary'] || {}),
      id: 'invoice-kpi-summary',
      status: 'FRESH',
      target: 'pages/invoices-page.html',
      sectionSelector: '#invoice-kpi-summary',
    };
    saveBuildState(projDir, preAmendState);

    // Full mode on FAIL page -> BLOCK (exitCode 1)
    const fullFail = await evaluateGate({
      target: failPage,
      rulesPath: DATA_TABLE_RULES,
      designContractPath: designPath,
      mode: 'full',
      browser,
      waitAfterLoadMs: 60,
    });
    assert.equal(fullFail.mode, 'full');
    assert.equal(fullFail.verdict, 'BLOCK');
    assert.equal(fullFail.exitCode, 1);
    assert.ok(fullFail.counts.blockFailed >= 3);

    // CLI exit code verification: PASS -> 0, BLOCK -> 1
    // Pass --source-dir src so static token checks scan project components rather than legacy inline-<style> HTML fixtures
    const cliPass = spawnSync('node', [
      CLI_PATH, 'ui-ux-gate', '--target', passPage, '--project', projDir, '--source-dir', path.join(projDir, 'src'), '--mode', 'section', '--section', '#invoice-ledger-table',
    ], { encoding: 'utf8' });
    assert.equal(cliPass.status, 0, cliPass.stderr || cliPass.stdout);

    const cliBlock = spawnSync('node', [
      CLI_PATH, 'ui-ux-gate', '--target', failPage, '--project', projDir, '--mode', 'full',
    ], { encoding: 'utf8' });
    assert.equal(cliBlock.status, 1, cliBlock.stdout);

    // 6. Versioned AMEND of $spacing.density.default (48px -> 52px): impact analysis + stale marking + re-gate ONLY stale
    const proposedPath = path.join(workDir, 'DESIGN.v2.1.md');
    const amendedMd = fs.readFileSync(designPath, 'utf8')
      .replace('version: "2.0.0"', 'version: "2.1.0"')
      .replace('default: "48px"', 'default: "52px"');
    fs.writeFileSync(proposedPath, amendedMd, 'utf8');

    const proposal = proposeAmend({
      projectRoot: projDir,
      proposedDesignPath: proposedPath,
      summary: 'Bump default table row density from 48px to 52px',
      amendId: 'AMEND-20261225-001',
    });
    assert.equal(proposal.ok, true);
    assert.ok(proposal.diff.changedTokens.some(c => c.token === '$spacing.density.default' && c.from === '48px' && c.to === '52px'));
    assert.ok(proposal.impact.impactedSections.some(s => s.sectionId === 'invoice-ledger-table'));
    assert.ok(proposal.impact.unaffectedSections.includes('invoice-kpi-summary'));
    assert.ok(proposal.impact.impactedFiles.some(f => f.file.includes('InvoiceTable.jsx')));
    assert.ok(proposal.impact.impactedFiles.some(f => f.file.includes('invoices-page.html')));

    // Apply fails closed without exact owner token
    const badApply = applyAmend({
      projectRoot: projDir,
      amendId: 'AMEND-20261225-001',
      ownerApprovalToken: 'APPROVE AMEND AMEND-20261225-001 wrong',
    });
    assert.equal(badApply.ok, false);
    assert.equal(badApply.code, 'OWNER_AMEND_APPROVAL_REQUIRED');

    // Apply with exact owner token -> bumps version+hash, appends AMENDMENTS.md, marks ONLY invoice-ledger-table STALE
    const okApply = applyAmend({
      projectRoot: projDir,
      amendId: 'AMEND-20261225-001',
      ownerApprovalToken: proposal.approvalTokenExpected,
    });
    assert.equal(okApply.ok, true);
    assert.equal(okApply.newVersion, '2.1.0');
    assert.deepEqual(okApply.markedStale, ['invoice-ledger-table']);
    assert.deepEqual(okApply.keptFresh, ['invoice-kpi-summary']);
    const amendLog = fs.readFileSync(okApply.amendmentsLogPath, 'utf8');
    assert.match(amendLog, /AMEND-20261225-001/);
    assert.match(amendLog, /2\.0\.0 -> 2\.1\.0/);
    assert.match(amendLog, /\$spacing\.density\.default/);

    // First re-gate stale BEFORE updating CSS (still 48px vs new 52px preset) -> catches dtu-08 WARN!
    // Update CSS to 52px, then verify regateStale runs ONLY on invoice-ledger-table and skips invoice-kpi-summary
    fs.writeFileSync(
      passPage,
      fs.readFileSync(passPage, 'utf8').replace('--spacing-density-default: 48px;', '--spacing-density-default: 52px;'),
      'utf8'
    );
    const regateRes = await regateStale({
      projectRoot: projDir,
      evaluateGateFn: evaluateGate,
      browser,
    });
    assert.equal(regateRes.ok, true);
    assert.deepEqual(regateRes.regatedSections, ['invoice-ledger-table']);
    assert.deepEqual(regateRes.skippedFreshSections, ['invoice-kpi-summary']);
    assert.equal(regateRes.results[0].verdict, 'PASS_PARTIAL');
    assert.equal(regateRes.results[0].newStatus, 'FRESH');

    // 7. Approved WebP baseline capture -> real RIFF....WEBP file under tracked docs/design/baselines/
    const webp = await captureWebpBaseline({
      projectRoot: projDir,
      sectionId: 'invoice-ledger-table',
      target: passPage,
      sectionSelector: '#invoice-ledger-table',
      browser,
    });
    assert.equal(webp.ok, true);
    assert.equal(webp.format, 'webp');
    assert.ok(isValidWebpBuffer(fs.readFileSync(webp.path)));
    assert.ok(webp.bytes > 100);
  } finally {
    await browser.close();
  }

  // 8. Component registry generation + planted duplicate detection (warn severity)
  const reg = generateComponentRegistry({ projectRoot: projDir, sourceDir: 'src' });
  assert.equal(reg.ok, true);
  assert.ok(fs.existsSync(reg.outputPath));
  assert.deepEqual(reg.manifest.reuseHierarchy, [...REUSE_HIERARCHY]);
  assert.equal(reg.manifest.componentCount, 4); // BillingGridDuplicate, InvoiceTable, InvoicesPage, KpiSummaryCard

  const invComp = reg.manifest.components.find(c => c.name === 'InvoiceTable');
  assert.ok(invComp.props.includes('rows'));
  assert.ok(invComp.props.includes('density'));
  assert.ok(invComp.usedBy.includes('src/pages/InvoicesPage.jsx'));

  assert.equal(reg.manifest.duplicates.length, 1);
  const dup = reg.manifest.duplicates[0];
  assert.equal(dup.severity, 'warn');
  assert.deepEqual(dup.pair, ['BillingGridDuplicate', 'InvoiceTable']);
  assert.ok(dup.signals.some(s => s.signal === 'structure'));
  assert.ok(dup.signals.some(s => s.signal === 'props'));
  assert.ok(dup.signals.some(s => s.signal === 'css'));
  assert.ok(dup.signals.some(s => s.signal === 'imports'));
});

test('Characterization: untouched legacy design-build/plan-canvas paths remain clean', () => {
  // skills/design-build/SKILL.md and .opencode/commands/design-build.md were intentionally updated
  // for 1-file token CSS binding (Static Token-Hygiene Gate brief, 2026-12-29).
  const diff = spawnSync('git', [
    'diff', '--name-only', '--',
    'scripts/design-build-v2',
    'skills/design-contract-system/SKILL.md',
    'skills/design-contract-system/templates/root-design.md',
    'scripts/plan-canvas.js',
    'scripts/lib/plan-canvas',
  ], { cwd: REPO_ROOT, encoding: 'utf8' });
  assert.equal(diff.status, 0);
  assert.equal(diff.stdout.trim(), '', `Unexpected edits to legacy design-build/plan-canvas: ${diff.stdout}`);
});
