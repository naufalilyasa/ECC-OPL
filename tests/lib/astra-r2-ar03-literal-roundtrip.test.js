'use strict';

/**
 * ECC-ASTRA-FIX-R1 / AR2-03.
 *
 * Acceptance is the verdict's wording: the documented QA template and the
 * pinned GREEN event round-trip literally. The test feeds the template lines
 * exactly as written - no substitution, no rewriting - into the real parsers,
 * then proves the preflight CLI enforces the pin.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { parseValidationLines, validationLineProblems } = require('../../scripts/preflight-plan');
const { parsePlanRequirements } = require('../../scripts/lib/work-item/work-item');

const repoRoot = path.join(__dirname, '..', '..');
const FILES = Object.freeze({
  canonical: path.join(repoRoot, 'commands', 'plan.md'),
  projection: path.join(repoRoot, '.opencode', 'commands', 'plan.md'),
});
const HEADER_FIELDS = Object.freeze(['Status', 'Revision', 'Readiness', 'Scope', 'Upstream', 'Prerequisites']);
const PLACEHOLDER_RE = /[<{][^<>{}]+[>}]/g;

const read = kind => fs.readFileSync(FILES[kind], 'utf8');
const fenced = body => '## Validation\n```bash\n' + body + '\n```\n';

/** The literal QA bullet as documented, placeholders untouched. */
function qaTemplate(text) {
  const match = /^-\s*\*\*QA\*\*:.*$/m.exec(text);
  assert.ok(match, 'the documented task template must declare QA in the parser format');
  return match[0];
}

/** The literal validation line as documented, placeholders untouched. */
function validationTemplate(text) {
  const section = text.split(/^## Validation\b/m)[1];
  assert.ok(section, 'the documented template must declare a Validation section');
  const match = /^node --test .*$/m.exec(section);
  assert.ok(match, 'the Validation section must document a runnable line');
  return match[0];
}

function headerTemplate(text) {
  const fields = {};
  for (const name of HEADER_FIELDS) {
    const match = new RegExp(`^\\*\\*${name}\\*\\*:\\s*(.+)$`, 'm').exec(text);
    assert.ok(match, `the documented template must declare ${name}`);
    fields[name] = match[1].trim();
  }
  return ['# Plan: ar2-03', '', ...Object.entries(fields).map(([name, value]) => `**${name}**: ${value}`), ''].join('\n');
}

nodeTest('AR2-03.1 the literal QA template round-trips without normalization', () => {
  for (const kind of Object.keys(FILES)) {
    const bullet = qaTemplate(read(kind));
    const requirements = parsePlanRequirements(`# Plan: qa\n\n### Task 1: do it\n${bullet}\n`);
    const entry = requirements.find(item => item.kind === 'qa');
    assert.ok(entry, `${kind}: the literal template must parse as QA`);
    assert.ok(entry.scenarios, `${kind}: both scenarios must be identified`);
    assert.deepEqual(Object.keys(entry.scenarios).sort(), ['failure', 'happy'], kind);
    // No placeholder was substituted or rewritten on the way through.
    for (const placeholder of bullet.match(PLACEHOLDER_RE) || []) {
      const literal = placeholder.replace(/\s+/g, ' ');
      const survives = entry.scenarios.happy.includes(literal) || entry.scenarios.failure.includes(literal);
      assert.ok(survives, `${kind}: "${literal}" must round-trip literally`);
    }
  }
});

nodeTest('AR2-03.2 the literal validation template pins the GREEN event', () => {
  for (const kind of Object.keys(FILES)) {
    const line = validationTemplate(read(kind));
    const parsed = parseValidationLines(fenced(line));
    assert.equal(parsed.length, 1, kind);
    assert.equal(parsed[0].line, line, `${kind}: the raw line is not rewritten`);
    assert.equal(parsed[0].command, 'node --test tests/<path>.test.js', kind);
    assert.deepEqual(
      parsed[0].green,
      { task: '<task_id>', tests: '<test_ids>', at: '<ISO-8601>', sha256: '<64-hex>' },
      kind,
    );
    assert.deepEqual(validationLineProblems(parsed), [], kind);
  }
});

nodeTest('AR2-03.3 a filled pin passes; an unpinned or malformed line is refused', () => {
  const filled = `node --test tests/lib/x.test.js # expected: exit 0; green: task=T1 tests=a.test.js,b.test.js at=2026-12-12T10:00:00Z sha256=${'a'.repeat(64)}`;
  assert.deepEqual(validationLineProblems(parseValidationLines(fenced(filled))), []);

  const unpinned = parseValidationLines(fenced('node --test tests/lib/x.test.js'));
  assert.match(validationLineProblems(unpinned).join(' '), /no pinned GREEN event/);

  const malformed = parseValidationLines(fenced('node --test tests/lib/x.test.js # green: task=T1 tests=a at=yesterday sha256=abc'));
  const problems = validationLineProblems(malformed).join(' ');
  assert.match(problems, /"at" is not a timestamp/);
  assert.match(problems, /"sha256" is not a 64-hex digest/);
});

nodeTest('AR2-03.4 the preflight CLI enforces the pin on the literal template', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-ar203-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cli = path.join(repoRoot, 'scripts', 'preflight-plan.js');
  const header = headerTemplate(read('canonical'))
    .replace('**Status**: DRAFT', '**Status**: READY_FOR_REVIEW')
    .replace('**Readiness**: NOT_READY', '**Readiness**: READY_FOR_EXECUTION');
  const plan = path.join(root, 'plan.md');
  const run = () => {
    try {
      return {
        status: 0,
        stdout: execFileSync(
          process.execPath,
          [cli, '--validate-header', '--validate-validation', '--plan', plan, '--json'],
          { cwd: repoRoot, encoding: 'utf8' },
        ),
      };
    } catch (error) {
      return { status: error.status, stdout: String(error.stdout || '') };
    }
  };

  fs.writeFileSync(plan, `${header}\n${fenced(validationTemplate(read('canonical')))}`);
  const passed = run();
  assert.equal(passed.status, 0, passed.stdout);
  const parsed = JSON.parse(passed.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.validation.ok, true);
  assert.equal(parsed.validation.lines, 1);
  assert.equal(parsed.header.readiness, 'READY_FOR_EXECUTION');

  fs.writeFileSync(plan, `${header}\n${fenced('node --test tests/lib/x.test.js')}`);
  const refused = run();
  assert.equal(refused.status, 1, refused.stdout);
  const rejected = JSON.parse(refused.stdout);
  assert.equal(rejected.ok, false);
  assert.match(rejected.validation.errors.join(' '), /no pinned GREEN event/);
});
