'use strict';

/**
 * ECC-ASTRA-FIX-001 / P7 (pilot): the /tdd command must orchestrate, not
 * restate the workflow-state schema or the phase-editing rules that the
 * `workflow-state` skill owns.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const COMMAND = path.join(__dirname, '..', '..', '.opencode', 'commands', 'tdd.md');

nodeTest('P7 the /tdd prompt does not restate the workflow-state schema', () => {
  const text = fs.readFileSync(COMMAND, 'utf8');
  // The hand-written state template and the manual phase editing moved to the skill.
  assert.ok(!/"steps": \["context", "RED"/.test(text), 'the hand-written state template is still duplicated');
  assert.ok(!/Update `phase` to `green`/.test(text), 'manual phase editing is still instructed');
  assert.ok(!/It flips `redVerified`/.test(text), 'the outdated automatic-redVerified claim is still present');
  // The canonical surfaces are referenced instead.
  assert.match(text, /workflow-state` skill/);
  assert.match(text, /--merge --target opencode/);
});

nodeTest('P7 the /tdd prompt stays within the pilot budget', () => {
  const lines = fs.readFileSync(COMMAND, 'utf8').split('\n').length - 1;
  assert.ok(lines <= 180, `expected <= 180 lines, found ${lines}`);
});
