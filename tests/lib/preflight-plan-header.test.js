'use strict';

/**
 * Freeze-time plan header validation.
 *
 * `parsePlanHeader` is lenient for legacy artifacts; `validatePlanHeader` is the
 * gate used before a plan digest is frozen into workflow state. These tests pin
 * the field-by-field errors and the CLI exit contract.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const { validatePlanHeader } = require('../../scripts/preflight-plan');

const VALID = [
  '# Plan: example',
  '',
  '**Status**: READY_FOR_REVIEW',
  '**Revision**: r1',
  '**Readiness**: READY_FOR_EXECUTION',
  '**Scope**: change one module only',
  '**Upstream**: none',
  '**Prerequisites**: none',
  '',
  '## Summary',
  'body',
].join('\n');

nodeTest('accepts an executable header', () => {
  const result = validatePlanHeader(VALID);
  assert.equal(result.ok, true, result.errors.join('; '));
  assert.equal(result.header.revision, 'r1');
  assert.equal(result.header.readiness, 'READY_FOR_EXECUTION');
  assert.equal(result.header.scope, 'change one module only');
});

nodeTest('names every missing header field', () => {
  const result = validatePlanHeader('# Plan: example\n\nbody\n');
  assert.equal(result.ok, false);
  const text = result.errors.join('\n');
  for (const field of ['Status', 'Revision', 'Scope', 'Readiness']) {
    assert.match(text, new RegExp(field));
  }
  assert.match(text, /first 50 lines/);
});

nodeTest('rejects non-executable readiness with the found value', () => {
  const result = validatePlanHeader(VALID.replace('READY_FOR_EXECUTION', 'NOT_READY'));
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /"NOT_READY"/);
  assert.match(result.errors.join('\n'), /READY_FOR_EXECUTION/);
});

nodeTest('rejects a draft status at freeze time', () => {
  const result = validatePlanHeader(VALID.replace('READY_FOR_REVIEW', 'DRAFT'));
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /Status.*DRAFT/);
});

nodeTest('lists unresolved blocker tags in the header', () => {
  const result = validatePlanHeader(VALID.replace('**Prerequisites**: none', '**Prerequisites**: none\n[BLK-01: OPEN]'));
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /BLK-01 \(OPEN\)/);
});

nodeTest('treats empty content as unparsable', () => {
  const result = validatePlanHeader('   \n');
  assert.equal(result.ok, false);
  assert.match(result.errors.join('\n'), /empty/);
});

nodeTest('CLI exits 0 for a freezable plan and 1 for a broken one', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-header-'));
  try {
    const good = path.join(root, 'good.plan.md');
    const bad = path.join(root, 'bad.plan.md');
    fs.writeFileSync(good, VALID);
    fs.writeFileSync(bad, '# Plan: example\n**Status**: READY_FOR_REVIEW\n');
    const script = path.join(__dirname, '..', '..', 'scripts', 'preflight-plan.js');

    const pass = spawnSync(process.execPath, [script, '--validate-header', '--plan', good], { encoding: 'utf8' });
    assert.equal(pass.status, 0, pass.stderr);
    assert.match(pass.stdout, /PASS: Plan header is executable/);

    const fail = spawnSync(process.execPath, [script, '--validate-header', '--plan', bad], { encoding: 'utf8' });
    assert.equal(fail.status, 1);
    assert.match(fail.stderr, /not freezable/);
    assert.match(fail.stderr, /Revision/);
    assert.match(fail.stderr, /Scope/);
    assert.match(fail.stderr, /Readiness/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
