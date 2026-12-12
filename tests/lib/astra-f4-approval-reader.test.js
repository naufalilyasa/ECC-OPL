'use strict';

/**
 * ECC-ASTRA-FIX-001 / F4: the gate and the approval recorder read an approval
 * binding through one shared logic instead of two drifting copies.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const handoff = require('../../scripts/lib/approval-handoff');

const SHA = 'a'.repeat(64);

nodeTest('F4.1 one reader decides what a valid approval binding is', () => {
  assert.equal(typeof handoff.approvalBindingProblems, 'function');
  assert.deepEqual(
    handoff.approvalBindingProblems(
      { status: 'APPROVED', record_type: 'IMPLEMENTATION_PLAN', approved_plan_sha256: SHA },
      SHA,
    ),
    [],
  );
  assert.match(
    handoff.approvalBindingProblems({ status: 'REVOKED', record_type: 'IMPLEMENTATION_PLAN', approved_plan_sha256: SHA }, SHA).join(' '),
    /status/,
  );
  assert.match(
    handoff.approvalBindingProblems({ status: 'APPROVED', record_type: 'OTHER', approved_plan_sha256: SHA }, SHA).join(' '),
    /record_type/,
  );
  assert.match(
    handoff.approvalBindingProblems({ status: 'APPROVED', record_type: 'IMPLEMENTATION_PLAN', approved_plan_sha256: 'b'.repeat(64) }, SHA).join(' '),
    /digest/,
  );
  assert.match(handoff.approvalBindingProblems(null, SHA).join(' '), /missing/);
});

nodeTest('F4.2 the workflow gate reads that logic instead of its own copy', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '.opencode', 'plugins', 'workflow-gate.ts'), 'utf8');
  assert.match(source, /approvalBindingProblems/);
  assert.doesNotMatch(source, /pr\.approval\.record_type !== "IMPLEMENTATION_PLAN"/);
});
