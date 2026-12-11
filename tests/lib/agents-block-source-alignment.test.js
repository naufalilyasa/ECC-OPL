/**
 * Cross-harness source alignment for the managed OpenCode AGENTS.md block.
 *
 * Pins the two /plan command surfaces (delegated OpenCode macro vs generic
 * inline), that the block references only policy the same install actually
 * delivers, and that exactly one block operation is planned.
 *
 * Run with: node tests/lib/agents-block-source-alignment.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { isManagedBlockOperation } = require('../../scripts/lib/install/agents-block');
const { createInstallPlanFromRequest } = require('../../scripts/lib/install/runtime');

const REPO_ROOT = path.join(__dirname, '..', '..');
const TEMPLATE_PATH = path.join(REPO_ROOT, 'manifests', 'install-assets', 'opencode-agents-discovery-block.md');
const ECC_COMMON_PATH = path.join(REPO_ROOT, '.opencode', 'instructions', 'ECC-COMMON.md');
const OPENCODE_PLAN_COMMAND = path.join(REPO_ROOT, '.opencode', 'commands', 'plan.md');
const GENERIC_PLAN_COMMAND = path.join(REPO_ROOT, 'commands', 'plan.md');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  ✗ ${name}`);
    console.log(`     ${error.message}`);
  }
}

function read(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

const tempDirs = [];

function tempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-block-alignment-'));
  tempDirs.push(dir);
  return dir;
}

function homePlan(root) {
  return createInstallPlanFromRequest(
    { mode: 'manifest', target: 'opencode', moduleIds: ['platform-configs'] },
    {
      sourceRoot: REPO_ROOT,
      homeDir: root,
      projectRoot: root,
      env: { OPENCODE_CONFIG_DIR: root },
      exemptValidationCodes: ['opencode-plugin-not-built'],
    }
  );
}

test('OpenCode /plan delegates to the planner; the generic /plan runs inline', () => {
  const opencode = read(OPENCODE_PLAN_COMMAND);
  const frontmatter = opencode.split('---')[1] || '';
  assert.match(frontmatter, /delegating to the planner subagent/i,
    '`.opencode/commands/plan.md` frontmatter declares the delegation');
  assert.match(opencode, /subagent\(agent="planner"/,
    '`.opencode/commands/plan.md` dispatches the planner');
  assert.match(read(GENERIC_PLAN_COMMAND), /Run inline by default/,
    '`commands/plan.md` stays the inline surface');
});

test('each /plan surface carries the scoped clarification line', () => {
  assert.match(read(OPENCODE_PLAN_COMMAND), /macro delegated planner/,
    '`.opencode/commands/plan.md` names the macro delegated surface');
  assert.match(read(GENERIC_PLAN_COMMAND), /generic\s+inline surface/,
    '`commands/plan.md` names the generic inline surface');
});

test('the block references only policy the same install delivers', () => {
  const template = read(TEMPLATE_PATH);
  const reference = 'instructions/ECC-COMMON.md';
  assert.ok(template.includes(reference), 'the block references the canonical policy file');
  const root = tempHome();
  const plan = homePlan(root);
  const destinations = plan.operations.map(operation => (
    String(operation.destinationPath).split(path.sep).join('/')
  ));
  assert.ok(destinations.some(destination => destination.endsWith(`/${reference}`)),
    `the install plans ${reference}`);
  assert.ok(!template.includes('INSTRUCTIONS.md'),
    'the legacy INSTRUCTIONS.md is deliberately not referenced');
});

test('the block contains no policy canary and no ECC-COMMON section heading', () => {
  const template = read(TEMPLATE_PATH);
  assert.ok(!template.includes('ECC-COMMON/1 canary'));
  const headings = (read(ECC_COMMON_PATH).match(/^## .+$/gm) || []);
  assert.ok(headings.length > 0, 'the canonical policy has section headings');
  for (const heading of headings) {
    assert.ok(!template.includes(heading), `template must not duplicate the heading "${heading}"`);
  }
});

test('exactly one AGENTS.md block operation is planned', () => {
  const root = tempHome();
  const plan = homePlan(root);
  const blocks = plan.operations.filter(isManagedBlockOperation);
  assert.strictEqual(blocks.length, 1);
  assert.strictEqual(blocks[0].destinationPath, path.join(root, 'AGENTS.md'));
});

for (const dir of tempDirs) {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) {
  process.exitCode = 1;
}
