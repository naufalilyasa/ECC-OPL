'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AF-03.
 *
 * Acceptance is the verdict's wording: the canonical and OpenCode plan
 * projections agree, criterion markers and BOTH QA scenarios are identified,
 * a validation line pins its GREEN event identity, and the actual parser
 * round-trips the documented template.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parsePlanHeader, validatePlanHeader } = require('../../scripts/preflight-plan');
const { parsePlanRequirements } = require('../../scripts/lib/work-item/work-item');

const repoRoot = path.join(__dirname, '..', '..');
const FILES = Object.freeze({
  canonical: path.join(repoRoot, 'commands', 'plan.md'),
  projection: path.join(repoRoot, '.opencode', 'commands', 'plan.md'),
});
const HEADER_FIELDS = Object.freeze(['Status', 'Revision', 'Readiness', 'Scope', 'Upstream', 'Prerequisites']);

function read(kind) {
  return fs.readFileSync(FILES[kind], 'utf8');
}

/** Read the documented header template as written, field by field. */
function headerTemplate(text) {
  const fields = {};
  for (const name of HEADER_FIELDS) {
    const match = new RegExp(`^\\*\\*${name}\\*\\*:\\s*(.+)$`, 'm').exec(text);
    assert.ok(match, `the documented template must declare ${name}`);
    fields[name] = match[1].trim();
  }
  return fields;
}

function renderHeader(fields) {
  return ['# Plan: round-trip', '', ...Object.entries(fields).map(([name, value]) => `**${name}**: ${value}`), ''].join('\n');
}

function fillForFreeze(header) {
  return header
    .replace('**Status**: DRAFT', '**Status**: READY_FOR_REVIEW')
    .replace('**Readiness**: NOT_READY', '**Readiness**: READY_FOR_EXECUTION');
}

function qaTemplate(text) {
  const match = /^-\s*\*\*QA[^*]*\*\*:\s*(.+)$/m.exec(text);
  assert.ok(match, 'the documented task template must declare QA');
  return match[1];
}

nodeTest('AF-03.1 the canonical and OpenCode projections document the same header', () => {
  const canonical = headerTemplate(read('canonical'));
  const projection = headerTemplate(read('projection'));
  assert.deepEqual(Object.keys(canonical), HEADER_FIELDS);
  assert.deepEqual(projection, canonical);
});

nodeTest('AF-03.2 the documented header round-trips through the actual parser', () => {
  for (const kind of Object.keys(FILES)) {
    const fields = headerTemplate(read(kind));
    const parsed = parsePlanHeader(renderHeader(fields));
    assert.equal(parsed.status, 'DRAFT', kind);
    assert.equal(parsed.revision, 'r1', kind);
    assert.equal(parsed.readiness, 'NOT_READY', kind);
    assert.equal(parsed.scope, fields.Scope, kind);

    const frozen = validatePlanHeader(fillForFreeze(renderHeader(fields)));
    assert.equal(frozen.ok, true, `${kind}: ${frozen.errors.join('; ')}`);

    const blocked = validatePlanHeader(`${fillForFreeze(renderHeader(fields))}[BLK-1: OPEN]\n`);
    assert.equal(blocked.ok, false, kind);
    assert.match(blocked.errors.join(' '), /BLK-1/);
    const reconciled = validatePlanHeader(`${fillForFreeze(renderHeader(fields))}[BLK-1: RESOLVED]\n`);
    assert.equal(reconciled.ok, true, kind);
  }
});

nodeTest('AF-03.3 both QA scenarios are identified from the documented bullet', () => {
  const samples = {
    canonical: qaTemplate(read('canonical'))
      .replace('{tool + steps + expected result + evidence path}', 'run the suite, expect exit 0, evidence green.txt')
      .replace('{same for the failure path}', 'break the input, expect exit 1, evidence red.txt'),
    projection: qaTemplate(read('projection'))
      .replace('<tool + steps + expected result + evidence path>', 'run the suite, expect exit 0, evidence green.txt')
      .replace('<same>', 'break the input, expect exit 1, evidence red.txt'),
  };
  for (const [kind, qa] of Object.entries(samples)) {
    const plan = `# Plan: qa\n\n### Task 1: do it\n- **Acceptance**: the check passes [REQ:AF-03-QA]\n- **QA**: ${qa}\n`;
    const requirements = parsePlanRequirements(plan);
    const marker = requirements.find(entry => entry.id === 'AF-03-QA');
    assert.ok(marker, `${kind}: the [REQ:<id>] marker overrides the derived id`);
    const qaEntry = requirements.find(entry => entry.kind === 'qa');
    assert.ok(qaEntry.scenarios, `${kind}: QA scenarios must be identified`);
    assert.deepEqual(Object.keys(qaEntry.scenarios).sort(), ['failure', 'happy'], kind);
    assert.notEqual(qaEntry.scenarios.happy, qaEntry.scenarios.failure);
    assert.match(qaEntry.scenarios.happy, /exit 0/);
    assert.match(qaEntry.scenarios.failure, /exit 1/);
  }
});

nodeTest('AF-03.4 every projection pins the GREEN event identity', () => {
  for (const kind of Object.keys(FILES)) {
    const text = read(kind);
    assert.match(text, /\[REQ:<id>\]/, `${kind}: criterion markers`);
    const paragraph = text.split(/\n\s*\n/).find(part => part.includes('GREEN event identity'));
    assert.ok(paragraph, `${kind}: the template must pin the GREEN event identity`);
    for (const field of ['task_id', 'test_ids', 'at', 'sha256']) {
      assert.ok(paragraph.includes(field), `${kind}: GREEN identity must include ${field}`);
    }
  }
});

nodeTest('AF-03.5 requirement identity is pinned to the exact plan bytes', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-af03-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const plan = path.join(root, 'roundtrip.plan.md');
  const header = fillForFreeze(renderHeader(headerTemplate(read('canonical'))));
  fs.writeFileSync(plan, `${header}### Task 1: do it\n- **Acceptance**: the check passes [REQ:AF-03-1]\n- **QA**: happy - ok; failure - not ok\n`);

  const run = () => JSON.parse(execFileSync(
    process.execPath,
    [path.join(repoRoot, 'scripts', 'lib', 'work-item', 'work-item.js'), 'requirements', '--plan', plan],
    { cwd: repoRoot, encoding: 'utf8' },
  ));
  const first = run();
  assert.deepEqual(run(), first, 'the same bytes always produce the same identity');
  assert.equal(first.requirements.find(entry => entry.id === 'AF-03-1').source.sha256, first.planSha256);

  fs.appendFileSync(plan, '\nchanged\n');
  const second = run();
  assert.notEqual(second.planSha256, first.planSha256, 'changed bytes are a different pinned identity');
});
