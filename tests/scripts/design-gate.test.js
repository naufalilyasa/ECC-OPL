'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const DESIGN_TEMPLATE = path.join(REPO_ROOT, 'skills/design-contract-system/templates/design-contract-v2.md');
const DESIGN_EXAMPLE = path.join(REPO_ROOT, 'scripts/design-gate/examples/ledger-lite/DESIGN.md');
const SKILL_DIR = path.join(REPO_ROOT, 'resources/design-patterns/data-table-ux');
const RULES_PATH = path.join(SKILL_DIR, 'rules.json');

const {
  validateDesignContract,
  validateDesignContractContent,
} = require('../../scripts/design-gate/validate-design-contract');
const {
  validateRulesFile,
  validateRulesObject,
} = require('../../scripts/design-gate/validate-rules');
const { KNOWN_CHECKS, isMonospaceFontFamily } = require('../../scripts/design-gate/checks/data-table-checks');
const { discoverPatternSkills } = require('../../scripts/design-gate/pattern-mapper');
const {
  launchBrowser,
  evaluateGate,
  formatReportText,
} = require('../../scripts/design-gate/gate-engine');

test('DESIGN.md validator accepts v2 template and ledger-lite example', () => {
  const tplRes = validateDesignContract(DESIGN_TEMPLATE);
  assert.equal(tplRes.valid, true, `Template errors: ${JSON.stringify(tplRes.errors)}`);
  assert.deepEqual(tplRes.tokens.densityRowHeightsPx, [40, 48, 56]);

  const exRes = validateDesignContract(DESIGN_EXAMPLE);
  assert.equal(exRes.valid, true, `Example errors: ${JSON.stringify(exRes.errors)}`);
  assert.equal(exRes.tokens.contractId, 'ledger-lite');
  assert.equal(exRes.tokens.tableCellMinPx, 13);
  assert.equal(exRes.tokens.gridBasePx, 4);
});

test('DESIGN.md validator rejects missing frontmatter, malformed YAML, missing states, broken & circular token refs, and dataViz collision', () => {
  const noFm = validateDesignContractContent('# No frontmatter here\n');
  assert.equal(noFm.valid, false);
  assert.ok(noFm.errors.some(e => e.code === 'MISSING_FRONTMATTER'));

  const badYaml = validateDesignContractContent('---\nname: [unclosed\n---\n# Bad\n');
  assert.equal(badYaml.valid, false);
  assert.ok(badYaml.errors.some(e => e.code === 'MALFORMED_YAML'));

  const validMd = fs.readFileSync(DESIGN_EXAMPLE, 'utf8');

  // Broken token reference
  const brokenRefMd = validMd.replace('$colors.surfaceSubdued', '$colors.doesNotExist');
  const brokenRef = validateDesignContractContent(brokenRefMd);
  assert.equal(brokenRef.valid, false);
  assert.ok(brokenRef.errors.some(e => e.code === 'BROKEN_TOKEN_REF'));

  // Circular token reference
  const circularMd = validMd.replace('  accent:\n    light: "#0369A1"\n    dark: "#38BDF8"', '  accent: "$colors.loopB"\n  loopB: "$colors.accent"');
  const circular = validateDesignContractContent(circularMd);
  assert.equal(circular.valid, false);
  assert.ok(circular.errors.some(e => e.code === 'CIRCULAR_TOKEN_REF'));

  // Missing mandatory state
  const missingStateMd = validMd.replace(/  sessionExpired:[\s\S]*?formValidation:/, '  formValidation:');
  const missingState = validateDesignContractContent(missingStateMd);
  assert.equal(missingState.valid, false);
  assert.ok(missingState.errors.some(e => e.code === 'MISSING_MANDATORY_STATE' && e.path === 'states.sessionExpired'));

  // dataViz namespace collision
  const collisionMd = validMd.replace('    scheduled: "#0891B2"', '    paid: "#0891B2"');
  const collision = validateDesignContractContent(collisionMd);
  assert.equal(collision.valid, false);
  assert.ok(collision.errors.some(e => e.code === 'DATAVIZ_NAMESPACE_COLLISION'));
});

test('rules.json validator accepts data-table-ux/rules.json with verified anchors & fixtures and rejects judgment-as-block', () => {
  const res = validateRulesFile(RULES_PATH, { knownChecks: KNOWN_CHECKS, verifyFixtures: true });
  assert.equal(res.valid, true, `rules.json errors: ${JSON.stringify(res.errors)}`);
  assert.equal(res.summary.deterministic, 18);
  assert.equal(res.summary.judgment, 20);
  assert.equal(res.summary.block, 9);
  assert.equal(res.summary.warn, 9);

  // Verify pattern-mapper discovers all 73 consolidated canonical pattern skills from resources/design-patterns
  const discovered = discoverPatternSkills(path.join(REPO_ROOT, 'resources/design-patterns'));
  assert.equal(discovered.length, 73, `Expected 73 canonical pattern skills, discovered ${discovered.length}`);
  assert.ok(discovered.some(s => s.skill === 'data-table-ux'));
  assert.ok(discovered.some(s => s.skill === 'typography-system'));
  assert.ok(discovered.some(s => s.skill === 'toast-seven-rules'));

  const badJudgment = validateRulesObject({
    schemaVersion: 1,
    skill: 'test-skill',
    version: '1.0.0',
    sourceSkill: 'SKILL.md',
    appliesTo: { component: 'table', selectors: ['table'] },
    rules: [
      {
        id: 'j-bad-block',
        decision: 'Test',
        evaluation: 'judgment',
        check: null,
        reviewSurface: 'canvas',
        appliesTo: 'table',
        severity: 'block',
        message: 'Should fail validation',
        skillRef: 'SKILL.md',
      },
    ],
  });
  assert.equal(badJudgment.valid, false);
  assert.ok(badJudgment.errors.some(e => e.code === 'JUDGMENT_RULE_CANNOT_BLOCK'));
});

test('isMonospaceFontFamily accepts verified monospace stacks and rejects proportional fonts (even with monospace fallback)', () => {
  assert.equal(isMonospaceFontFamily('ui-monospace, SFMono-Regular, monospace'), true);
  assert.equal(isMonospaceFontFamily('"JetBrains Mono", Menlo, monospace'), true);
  assert.equal(isMonospaceFontFamily('monospace'), true);
  assert.equal(isMonospaceFontFamily('Menlo, Consolas, monospace'), true);
  assert.equal(isMonospaceFontFamily('-apple-system, BlinkMacSystemFont, sans-serif'), false);
  assert.equal(isMonospaceFontFamily('"Helvetica Neue", Arial, sans-serif'), false);
  assert.equal(isMonospaceFontFamily('"Helvetica Neue", Arial, monospace'), false);
  assert.equal(isMonospaceFontFamily(''), false);
});

test('gate engine passes golden + edge-cases fixtures with zero false positives and verifies every deterministic rule PASS/FAIL pair', async () => {
  const rv = validateRulesFile(RULES_PATH, { knownChecks: KNOWN_CHECKS, verifyFixtures: true });
  assert.equal(rv.valid, true);
  const detRules = rv.data.rules.filter(r => r.evaluation === 'deterministic');

  const browser = await launchBrowser();
  try {
    // Golden pass (18 deterministic passed + 20 judgment deferred -> honest PASS_PARTIAL)
    const golden = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/golden-pass.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_EXAMPLE,
      browser,
      waitAfterLoadMs: 80,
    });
    assert.equal(golden.verdict, 'PASS_PARTIAL', `Golden fixture failed:\n${formatReportText(golden)}`);
    assert.equal(golden.exitCode, 0);
    assert.equal(golden.counts.blockFailed, 0);
    assert.equal(golden.counts.warnFailed, 0);
    assert.equal(golden.counts.judgmentDeferred, 20);
    assert.equal(golden.coverage.deterministicExecuted, 18);

    // Judgment-only skill must report UNENFORCED, never misleading PASS
    const microcopyUnenforced = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/golden-pass.html'),
      rulesPath: path.join(REPO_ROOT, 'resources/design-patterns/microcopy/rules.json'),
      browser,
      waitAfterLoadMs: 60,
    });
    assert.equal(microcopyUnenforced.verdict, 'UNENFORCED');
    assert.equal(microcopyUnenforced.coverage.deterministicExecuted, 0);

    // Legitimate edge cases pass (zero false positives)
    const edges = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/edge-cases.pass.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_EXAMPLE,
      browser,
      waitAfterLoadMs: 80,
    });
    assert.equal(edges.verdict, 'PASS_PARTIAL', `Edge-cases fixture had false positives:\n${formatReportText(edges)}`);
    assert.equal(edges.counts.blockFailed, 0);
    assert.equal(edges.counts.warnFailed, 0);

    // Monospace PASS vs Proportional FAIL for dtu-02-numeric-tabular-nums (severity remains block)
    const monoPass = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/dtu-02-numeric-tabular-nums.monospace.pass.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_EXAMPLE,
      browser,
      waitAfterLoadMs: 60,
    });
    assert.equal(monoPass.verdict, 'PASS_PARTIAL', `Monospace PASS fixture failed:\n${formatReportText(monoPass)}`);
    const monoDtu02 = monoPass.rules.find(r => r.id === 'dtu-02-numeric-tabular-nums');
    assert.equal(monoDtu02.status, 'PASS');
    assert.match(monoDtu02.reason, /via monospace/);

    const propFail = await evaluateGate({
      target: path.join(SKILL_DIR, 'fixtures/dtu-02-numeric-tabular-nums.proportional.fail.html'),
      rulesPath: RULES_PATH,
      designContractPath: DESIGN_EXAMPLE,
      browser,
      waitAfterLoadMs: 60,
    });
    assert.equal(propFail.verdict, 'BLOCK', `Proportional FAIL fixture must remain BLOCK:\n${formatReportText(propFail)}`);
    const propDtu02 = propFail.rules.find(r => r.id === 'dtu-02-numeric-tabular-nums');
    assert.equal(propDtu02.status, 'FAIL');
    assert.equal(propDtu02.severity, 'block');

    // Every deterministic rule PASS + FAIL fixture pair
    for (const rule of detRules) {
      const passRep = await evaluateGate({
        target: path.join(SKILL_DIR, rule.fixtures.pass),
        rulesPath: RULES_PATH,
        designContractPath: DESIGN_EXAMPLE,
        browser,
        waitAfterLoadMs: 50,
      });
      const passEntry = passRep.rules.find(r => r.id === rule.id);
      assert.notEqual(passEntry.status, 'FAIL', `False positive on ${rule.id} PASS fixture: ${JSON.stringify(passEntry.findings)}`);
      assert.equal(
        passRep.counts.blockFailed + passRep.counts.warnFailed,
        0,
        `Unexpected cross-rule false positive on ${rule.fixtures.pass}:\n${formatReportText(passRep)}`
      );

      const failRep = await evaluateGate({
        target: path.join(SKILL_DIR, rule.fixtures.fail),
        rulesPath: RULES_PATH,
        designContractPath: DESIGN_EXAMPLE,
        browser,
        waitAfterLoadMs: 50,
      });
      const failEntry = failRep.rules.find(r => r.id === rule.id);
      assert.equal(failEntry.status, 'FAIL', `False negative: ${rule.id} did not catch ${rule.fixtures.fail}`);
      assert.ok(failEntry.findings.length >= 1);
      assert.ok(failEntry.findings[0].element);
      assert.ok(failEntry.findings[0].actual);
      assert.ok(failEntry.findings[0].expected);
      if (rule.severity === 'block') {
        assert.equal(failRep.verdict, 'BLOCK');
      }
    }

    // DESIGN.md token integration test: override spacing.density to 64px -> golden 48px row triggers dtu-08 warn
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-design-gate-test-'));
    try {
      const customDesign = path.join(tmpDir, 'DESIGN.md');
      const customMd = fs.readFileSync(DESIGN_EXAMPLE, 'utf8')
        .replace('compact: "40px"', 'compact: "60px"')
        .replace('default: "48px"', 'default: "64px"')
        .replace('comfortable: "56px"', 'comfortable: "72px"');
      fs.writeFileSync(customDesign, customMd, 'utf8');

      const tokRep = await evaluateGate({
        target: path.join(SKILL_DIR, 'fixtures/golden-pass.html'),
        rulesPath: RULES_PATH,
        designContractPath: customDesign,
        browser,
        waitAfterLoadMs: 50,
      });
      const dtu08 = tokRep.rules.find(r => r.id === 'dtu-08-row-height-density-token');
      assert.equal(dtu08.status, 'FAIL');
      assert.match(dtu08.findings[0].expected, /60, 64, 72/);

      const formatted = formatReportText(tokRep);
      assert.match(formatted, /dtu-08-row-height-density-token/);
      assert.match(formatted, /Actual:/);
      assert.match(formatted, /Expected:/);
      assert.match(formatted, /Deferred to Canvas \/ Human Judgment \(20\)/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    await browser.close();
  }
});
