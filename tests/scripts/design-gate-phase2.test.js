'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const REPO_ROOT = path.resolve(__dirname, '../..');
const FIXTURES_DIR = path.join(REPO_ROOT, 'scripts/design-gate/examples/phase2-fixtures');
const PASS_HTML = path.join(FIXTURES_DIR, 'pass.html');
const FAIL_HTML = path.join(FIXTURES_DIR, 'fail.html');
const EDGE_HTML = path.join(FIXTURES_DIR, 'edge-pass.html');

const { launchBrowser, evaluateGate } = require('../../scripts/design-gate/gate-engine');
const { KNOWN_CHECKS, KNOWN_PHASE2_CHECKS } = require('../../scripts/design-gate/checks');

test('Fase 2 generic checkers pass clean + edge fixtures with 0 FP and catch all 8 planted violations on fail fixture', async () => {
  assert.equal(KNOWN_PHASE2_CHECKS.size, 8);
  assert.equal(KNOWN_CHECKS.size, 47);

  const phase2Skills = [
    'concentric-corners',
    'shadow-one-sun',
    'icon-set-selection',
    'animation-timing',
    'real-content-overflow',
  ];

  const browser = await launchBrowser();
  try {
    const caught = new Set();
    let passedClean = 0;

    for (const sk of phase2Skills) {
      const rulesPath = path.join(REPO_ROOT, 'resources/design-patterns', sk, 'rules.json');

      const passRep = await evaluateGate({ target: PASS_HTML, rulesPath, browser, waitAfterLoadMs: 40 });
      assert.equal(passRep.counts.blockFailed, 0, `${sk} blockFailed on pass.html`);
      assert.equal(passRep.counts.warnFailed, 0, `${sk} unexpected warnFailed on pass.html: ${JSON.stringify(passRep.rules.filter(r => r.status === 'FAIL'))}`);
      passedClean += passRep.counts.passed;

      const edgeRep = await evaluateGate({ target: EDGE_HTML, rulesPath, browser, waitAfterLoadMs: 40 });
      assert.equal(edgeRep.counts.blockFailed, 0, `${sk} blockFailed on edge-pass.html`);
      assert.equal(edgeRep.counts.warnFailed, 0, `${sk} false positive on edge-pass.html: ${JSON.stringify(edgeRep.rules.filter(r => r.status === 'FAIL'))}`);

      const failRep = await evaluateGate({ target: FAIL_HTML, rulesPath, browser, waitAfterLoadMs: 40 });
      for (const r of failRep.rules) {
        if (r.status === 'FAIL') caught.add(r.check);
      }
    }

    assert.ok(passedClean >= 8, `Expected >=8 deterministic passes on phase2 pass.html, got ${passedClean}`);
    for (const checkName of KNOWN_PHASE2_CHECKS) {
      assert.ok(caught.has(checkName), `Phase 2 check "${checkName}" did not catch planted failure in fail.html`);
    }
  } finally {
    await browser.close();
  }
});
