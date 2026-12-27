#!/usr/bin/env node
'use strict';

const path = require('node:path');
const { validateRulesFile } = require('./validate-rules');
const { KNOWN_CHECKS } = require('./checks/data-table-checks');
const { launchBrowser, evaluateGate, formatReportText } = require('./gate-engine');

const REPO_ROOT = path.resolve(__dirname, '../..');
const SKILL_DIR = path.join(REPO_ROOT, 'resources/design-patterns/data-table-ux');
const RULES_PATH = path.join(SKILL_DIR, 'rules.json');
const DESIGN_PATH = path.join(REPO_ROOT, 'scripts/design-gate/examples/ledger-lite/DESIGN.md');

async function runBenchmark({ realTargetUrl = 'http://127.0.0.1:55920/' } = {}) {
  const rv = validateRulesFile(RULES_PATH, { knownChecks: KNOWN_CHECKS, verifyFixtures: true });
  if (!rv.valid) {
    throw new Error(`rules.json invalid: ${JSON.stringify(rv.errors)}`);
  }

  const browser = await launchBrowser();
  try {
    const detRules = rv.data.rules.filter(r => r.evaluation === 'deterministic');

    // 1. Golden & edge-case PASS fixtures (checks ALL 18 rules together for cross-rule false positives)
    const goldenPass = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/golden-pass.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_PATH,
      browser,
      waitAfterLoadMs: 100,
    });
    const edgePass = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/edge-cases.pass.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_PATH,
      browser,
      waitAfterLoadMs: 100,
    });
    const monoPass = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/dtu-02-numeric-tabular-nums.monospace.pass.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_PATH,
      browser,
      waitAfterLoadMs: 80,
    });
    const propFail = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/dtu-02-numeric-tabular-nums.proportional.fail.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_PATH,
      browser,
      waitAfterLoadMs: 80,
    });

    // 2. Per-rule paired PASS + FAIL matrix (18 x 2 = 36 runs)
    const perRule = [];
    let totalPassRuleEvaluations = 0;
    let totalFalsePositives = 0;
    let totalBlockFalsePositives = 0;
    let totalTruePositives = 0;
    let totalFalseNegatives = 0;

    for (const rule of detRules) {
      const passRep = await evaluateGate({
        target: path.join(SKILL_DIR, rule.fixtures.pass),
        rulesPath: RULES_PATH,
        designContractPath: DESIGN_PATH,
        browser,
        waitAfterLoadMs: 60,
      });
      const failRep = await evaluateGate({
        target: path.join(SKILL_DIR, rule.fixtures.fail),
        rulesPath: RULES_PATH,
        designContractPath: DESIGN_PATH,
        browser,
        waitAfterLoadMs: 60,
      });

      const passRuleRes = passRep.rules.find(r => r.id === rule.id);
      const failRuleRes = failRep.rules.find(r => r.id === rule.id);

      const otherFailsOnPass = passRep.rules.filter(r => r.status === 'FAIL');
      const fpOnSelfPass = passRuleRes.status === 'FAIL' ? 1 : 0;
      const tpOnSelfFail = failRuleRes.status === 'FAIL' ? 1 : 0;

      totalPassRuleEvaluations += passRep.rules.filter(r => r.evaluation === 'deterministic' && r.status !== 'SKIP').length;
      totalFalsePositives += otherFailsOnPass.length;
      totalBlockFalsePositives += otherFailsOnPass.filter(r => r.severity === 'block').length;
      if (tpOnSelfFail) totalTruePositives += 1;
      else totalFalseNegatives += 1;

      perRule.push({
        id: rule.id,
        severity: rule.severity,
        passStatus: passRuleRes.status,
        failStatus: failRuleRes.status,
        unexpectedFailsOnPassFixture: otherFailsOnPass.map(f => ({ id: f.id, severity: f.severity, findings: f.findings })),
        failFindings: failRuleRes.findings,
        ok: fpOnSelfPass === 0 && tpOnSelfFail === 1 && otherFailsOnPass.length === 0,
      });
    }

    // Add golden, edge-case, and monospace PASS evaluations to FP tally
    for (const gp of [goldenPass, edgePass, monoPass]) {
      const activeDet = gp.rules.filter(r => r.evaluation === 'deterministic' && r.status !== 'SKIP');
      const fails = activeDet.filter(r => r.status === 'FAIL');
      totalPassRuleEvaluations += activeDet.length;
      totalFalsePositives += fails.length;
      totalBlockFalsePositives += fails.filter(r => r.severity === 'block').length;
    }
    const propDtu02 = propFail.rules.find(r => r.id === 'dtu-02-numeric-tabular-nums');
    if (propFail.verdict === 'BLOCK' && propDtu02?.status === 'FAIL') totalTruePositives += 1;
    else totalFalseNegatives += 1;

    // 3. Real local table run (without credentials)
    let realTarget = null;
    if (realTargetUrl) {
      try {
        const rep = await evaluateGate({
          target: realTargetUrl,
          rulesPath: RULES_PATH,
          designContractPath: DESIGN_PATH,
          browser,
          waitAfterLoadMs: 800,
        });
        realTarget = {
          reachable: true,
          report: rep,
          textReport: formatReportText(rep),
        };
      } catch (err) {
        realTarget = {
          reachable: false,
          url: realTargetUrl,
          error: err.message,
        };
      }
    }

    return {
      summary: {
        deterministicRules: detRules.length,
        judgmentRules: rv.data.rules.filter(r => r.evaluation === 'judgment').length,
        goldenPassVerdict: goldenPass.verdict,
        goldenPassFails: goldenPass.rules.filter(r => r.status === 'FAIL').map(r => r.id),
        edgePassVerdict: edgePass.verdict,
        edgePassFails: edgePass.rules.filter(r => r.status === 'FAIL').map(r => r.id),
        monospacePassVerdict: monoPass.verdict,
        monospacePassDtu02: monoPass.rules.find(r => r.id === 'dtu-02-numeric-tabular-nums')?.reason || null,
        proportionalFailVerdict: propFail.verdict,
        proportionalFailDtu02Status: propDtu02?.status || null,
        perRuleAllOk: perRule.every(r => r.ok),
        truePositives: totalTruePositives,
        falseNegatives: totalFalseNegatives,
        totalPassRuleEvaluations,
        totalFalsePositives,
        totalBlockFalsePositives,
        falsePositiveRate: totalPassRuleEvaluations > 0 ? Number((totalFalsePositives / totalPassRuleEvaluations).toFixed(4)) : 0,
      },
      perRule,
      realTarget,
    };
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  runBenchmark()
    .then(res => {
      console.log(JSON.stringify({
        summary: res.summary,
        failedPerRule: res.perRule.filter(r => !r.ok),
        realTargetSummary: res.realTarget?.reachable ? {
          url: res.realTarget.report.target,
          pageTitle: res.realTarget.report.pageTitle,
          tablesFound: res.realTarget.report.tablesFound,
          verdict: res.realTarget.report.verdict,
          counts: res.realTarget.report.counts,
          violations: res.realTarget.report.rules.filter(r => r.status === 'FAIL').map(r => ({
            id: r.id,
            severity: r.severity,
            findings: r.findings,
          })),
        } : res.realTarget,
      }, null, 2));
      if (res.realTarget?.textReport) {
        console.log('\n--- REAL TARGET HUMAN REPORT ---\n' + res.realTarget.textReport);
      }
      if (!res.summary.perRuleAllOk || res.summary.totalFalsePositives > 0) {
        process.exit(1);
      }
    })
    .catch(err => {
      console.error('BENCHMARK_ERR:', err.message);
      process.exit(2);
    });
}

module.exports = { runBenchmark };
