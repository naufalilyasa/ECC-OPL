/**
 * Tests for the OpenCode home config merge transform.
 *
 * Run with: node tests/lib/opencode-home-config-merge.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { transformInstallContent } = require('../../scripts/lib/install/content-transform');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-home-merge-'));

const TEMPLATE = {
  $schema: './schema.json',
  agent: {
    build: { model: 'template-model', prompt: '{file:./prompts/agents/build.txt}' },
    planner: { mode: 'subagent' },
  },
  command: {
    plan: { template: '{file:commands/plan.md}' },
    tdd: { template: '{file:commands/tdd.md}' },
  },
  instructions: ['AGENTS.md'],
  skills: { paths: ['../skills'] },
  permission: { '*': 'allow' },
};

const templateJson = JSON.stringify(TEMPLATE);

function run(destinationPath, content = templateJson) {
  return JSON.parse(transformInstallContent(
    { contentTransform: 'opencode-home-config-merge', destinationPath },
    content,
  ));
}

function writeDestination(name, value) {
  const destinationPath = path.join(tmpRoot, name);
  fs.writeFileSync(destinationPath, typeof value === 'string' ? value : JSON.stringify(value));
  return destinationPath;
}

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

test('fresh install writes the template with the home skills path', () => {
  const merged = run(path.join(tmpRoot, 'missing/opencode.json'));
  assert.deepStrictEqual(merged.skills.paths, ['./skills']);
  assert.deepStrictEqual(merged.instructions, ['AGENTS.md']);
  assert.ok(merged.agent.build);
  assert.strictEqual(merged.permission['*'], 'allow');
});

test('owner-managed keys survive the merge', () => {
  const destinationPath = writeDestination('owner.json', {
    $schema: './schema.json',
    provider: { 'my-gateway': { models: { foo: {} } } },
    model: 'my-gateway/foo',
    permission: { bash: 'ask' },
    plugin: ['./plugins/owner-plugin.ts'],
    mcp: { owner: { type: 'local', command: ['owner'] } },
    agent: { 'my-agent': { model: 'owner-model' } },
    command: { 'my-command': { template: 'do the thing' } },
    instructions: ['AGENTS.md', 'OWNER-NOTES.md'],
    skills: { paths: ['./skills', './extra-skills'] },
  });
  const merged = run(destinationPath);

  assert.deepStrictEqual(merged.provider, { 'my-gateway': { models: { foo: {} } } });
  assert.strictEqual(merged.model, 'my-gateway/foo');
  assert.deepStrictEqual(merged.permission, { bash: 'ask' });
  assert.deepStrictEqual(merged.plugin, ['./plugins/owner-plugin.ts']);
  assert.deepStrictEqual(merged.mcp, { owner: { type: 'local', command: ['owner'] } });
  assert.deepStrictEqual(merged.agent['my-agent'], { model: 'owner-model' });
  assert.deepStrictEqual(merged.command['my-command'], { template: 'do the thing' });
  assert.deepStrictEqual(merged.instructions, ['AGENTS.md', 'OWNER-NOTES.md']);
  assert.deepStrictEqual(merged.skills.paths, ['./skills', './extra-skills']);
});

test('ECC-managed registrations are synchronized from the template', () => {
  const destinationPath = writeDestination('stale.json', {
    agent: { build: { model: 'old-model' } },
    command: { plan: { template: 'old plan' } },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);
  assert.strictEqual(merged.agent.build.model, 'template-model');
  assert.deepStrictEqual(merged.agent.planner, { mode: 'subagent' });
  assert.deepStrictEqual(merged.command.plan, { template: '{file:commands/plan.md}' });
  assert.deepStrictEqual(merged.command.tdd, { template: '{file:commands/tdd.md}' });
});

test('retired definitions absent from the template are never restored', () => {
  const destinationPath = writeDestination('retired.json', {
    agent: {},
    command: { aside: { template: '{file:commands/aside.md}' } },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);
  assert.ok(!Object.hasOwn(merged.agent, 'intent-gate'));
  // Destination-only keys are preserved; the template never deletes them.
  assert.ok(Object.hasOwn(merged.command, 'aside'));
});

test('merge is idempotent', () => {
  const destinationPath = writeDestination('idempotent.json', {
    provider: { keep: true },
    agent: {},
    skills: { paths: ['./skills'] },
  });
  const first = run(destinationPath);
  fs.writeFileSync(destinationPath, JSON.stringify(first));
  const second = run(destinationPath);
  assert.deepStrictEqual(second, first);
});

test('malformed destination fails closed instead of being overwritten', () => {
  const destinationPath = writeDestination('broken.json', '{ not json');
  assert.throws(() => run(destinationPath), /Failed to parse broken\.json/);
  assert.strictEqual(fs.readFileSync(destinationPath, 'utf8'), '{ not json');
});

test('JSONC destination is left byte-identical', () => {
  const jsonc = '{\n  // owner note\n  "plugin": ["user-plugin"],\n}\n';
  const destinationPath = writeDestination('jsonc.json', jsonc);
  assert.strictEqual(
    transformInstallContent(
      { contentTransform: 'opencode-home-config-merge', destinationPath },
      JSON.stringify({ agent: { build: { prompt: 'x' } } }),
    ),
    jsonc,
  );
});

test('retired ECC agent registrations are not carried into the merge', () => {
  const destinationPath = writeDestination('retired.json', JSON.stringify({
    agent: {
      'intent-gate': { prompt: '{file:prompts/agents/intent-gate.txt}' },
      custom: { prompt: '{file:prompts/agents/custom.txt}' },
    },
  }));
  const merged = run(destinationPath);
  assert.ok(!('intent-gate' in merged.agent));
  assert.ok(merged.agent.custom, 'owner agents are preserved');
  assert.ok(merged.agent.build, 'ECC registrations are synchronized');
});

test('content without a managed surface is passed through untouched', () => {
  const input = '{"unrelated":true}\n';
  const output = transformInstallContent(
    { contentTransform: 'opencode-home-config-merge', destinationPath: path.join(tmpRoot, 'x.json') },
    input,
  );
  assert.strictEqual(output, input);
});

console.log(`Passed: ${passed}, Failed: ${failed}`);
process.exit(failed === 0 ? 0 : 1);
