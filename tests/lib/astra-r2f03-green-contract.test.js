'use strict';

/**
 * ECC-ASTRA-FIX-R2-COR / AR2-F03.
 *
 * Counterexample: the /tdd GREEN append had no stable --event-id and no explicit
 * --outcome pass, the validation step had no pinned --id WI, and no actual
 * round-trip existed. This test reads the documented commands literally, fills
 * only their placeholders with a disposable work item's real identity and
 * digests, and runs them.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const repoRoot = path.join(__dirname, '..', '..');
const helper = path.join(repoRoot, 'scripts', 'lib', 'work-item', 'work-item.js');
const TDD = path.join(repoRoot, '.opencode', 'commands', 'tdd.md');
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function documented(pattern) {
  const text = fs.readFileSync(TDD, 'utf8');
  const match = pattern.exec(text);
  assert.ok(match, `the /tdd instructions must document ${pattern}`);
  // The template is written inside a markdown code span: drop its closing `.
  return match[0].replace(/`\.$/, '');
}

const appendLine = () => documented(/node "\$WI" append .*/);
const validateLine = () => documented(/node "\$WI" validate .*/);

function fill(line, replacements) {
  for (const [from, to] of replacements) assert.ok(line.includes(from), `the documented command must contain ${from}`);
  return replacements.reduce((text, [from, to]) => text.replace(from, to), line);
}

nodeTest('AR2-F03.1 the /tdd GREEN append and validate instructions pin identity and outcome', () => {
  const append = appendLine();
  assert.match(append, /--event-id/, 'the GREEN append pins a stable event id');
  assert.match(append, /--outcome/, 'the GREEN append states its outcome');
  const validate = validateLine();
  assert.match(validate, /--id "\$ITEM"/, 'validation is pinned to the bound work item');
});

nodeTest('AR2-F03.2 a disposable WI round-trips GREEN with real identity and digests', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-f03-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = (...args) => spawnSync(process.execPath, [helper, ...args], { cwd: root, encoding: 'utf8' });
  const bound = run('bind', '--slug', 'green-roundtrip');
  assert.equal(bound.status, 0, bound.stderr);
  const id = bound.stdout.trim();

  // A real plan with one criterion, and the identity generated from its bytes.
  const plan = path.join(root, 'roundtrip.plan.md');
  fs.writeFileSync(plan, '# Plan: roundtrip\n\n### Task 1: do it\n- **Acceptance**: the check passes [REQ:F03-1]\n');
  const generated = run('requirements', '--id', id, '--plan', plan, '--write');
  assert.equal(generated.status, 0, generated.stderr);
  const identity = JSON.parse(generated.stdout);
  const requirement = identity.requirements.find(entry => entry.id === 'F03-1');
  assert.ok(requirement, 'the criterion identity is generated from the plan bytes');

  const record = path.join(root, '.ecc-opl', 'work-items', id, 'implementation', 'roundtrip.tdd.md');
  fs.mkdirSync(path.dirname(record), { recursive: true });
  fs.writeFileSync(record, '# TDD record\n');
  const testFile = path.join(root, 'sample.test.js');
  fs.writeFileSync(testFile, "const test = require('node:test');\ntest('ok', () => {});\n");
  const implementation = path.join(root, 'sample.js');
  fs.writeFileSync(implementation, 'module.exports = 1;\n');

  const eventId = `${id}-green-r1`;
  const appendArgv = fill(appendLine(), [
    ['node "$WI"', ''],
    ['--id "$ITEM"', `--id ${id}`],
    ['--workflow tdd --artifact red|green|refactor', '--workflow tdd --artifact green'],
    ['--event-id <task>-<artifact>-r<revision>', `--event-id ${eventId}`],
    ['--outcome <fail|pass>', '--outcome pass'],
    ['--path <record>', `--path ${path.relative(root, record)}`],
    ['[--requirement-id <id>]', `--requirement-id ${requirement.id}`],
    ['[--requirement-sha256 <digest>]', `--requirement-sha256 ${requirement.contentSha256}`],
    ['[--test-sha256 <digest>]', `--test-sha256 ${sha(fs.readFileSync(testFile))}`],
    ['[--implementation-sha256 <digest>]', `--implementation-sha256 ${sha(fs.readFileSync(implementation))}`],
    ['[--note "<command + result>"]', ''],
  ]).trim().split(/\s+/);

  const appended = spawnSync(process.execPath, [helper, ...appendArgv], { cwd: root, encoding: 'utf8' });
  assert.equal(appended.status, 0, appended.stderr);

  // The event id is stable: the same GREEN event cannot be recorded twice.
  const duplicate = spawnSync(process.execPath, [helper, ...appendArgv], { cwd: root, encoding: 'utf8' });
  assert.notEqual(duplicate.status, 0, 'a stable event id makes the append idempotent');
  assert.match(duplicate.stderr, /already exists/);

  const validateArgv = fill(validateLine(), [
    ['node "$WI"', ''],
    ['--id "$ITEM"', `--id ${id}`],
    ['--event-id <green event id>', `--event-id ${eventId}`],
    ['--requirement <requirements.json>', `--requirement ${identity.storedAt}`],
    ['--test <test file>', `--test ${testFile}`],
    ['--implementation <implementation file>', `--implementation ${implementation}`],
  ]).trim().split(/\s+/);

  const validated = spawnSync(process.execPath, [helper, ...validateArgv], { cwd: root, encoding: 'utf8' });
  assert.equal(validated.status, 0, validated.stderr);
  const result = JSON.parse(validated.stdout);
  assert.equal(result.verificationStatus, 'PASS_VERIFIED', JSON.stringify(result));
});
