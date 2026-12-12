'use strict';

/**
 * ECC-ASTRA-FIX-001 / F3: the plan template and the plan parser must agree, and
 * the validation block must be an executable contract rather than a placeholder.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const preflight = require('../../scripts/preflight-plan');

const TEMPLATE = fs.readFileSync(path.join(__dirname, '..', '..', 'commands', 'plan.md'), 'utf8');

nodeTest('F3.1 the handoff checklist only claims fields the parser actually reads', () => {
  const line = TEMPLATE.split('\n').find(candidate => candidate.includes('Header parses:'));
  assert.ok(line, 'the handoff checklist must state what the parser reads');

  const header = preflight.parsePlanHeader(
    '**Status**: READY_FOR_REVIEW\n**Revision**: r1\n**Readiness**: READY_FOR_EXECUTION\n**Scope**: demo\n',
  );
  for (const field of ['Status', 'Revision', 'Readiness', 'Scope']) {
    assert.ok(field.toLowerCase() in header, `the parser must expose ${field}`);
    assert.match(line, new RegExp(field), `the checklist must claim ${field}`);
  }
  // Upstream/Prerequisites are informational header prose; the parser reads the
  // machine prerequisites from the workflow state, never from the plan text.
  assert.doesNotMatch(line, /Upstream, Prerequisites/);
});

nodeTest('F3.2 the validation section is an executable contract, not a placeholder', () => {
  assert.doesNotMatch(TEMPLATE, /\{project-specific validation commands\}/);
  const section = TEMPLATE.split('## Validation')[1]?.split('## Risks')[0] ?? '';
  assert.match(section, /node --test/);
  assert.match(section, /expected: exit 0/);
  assert.match(section, /evidence/);
});
