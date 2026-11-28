/**
 * Tests for the OpenCode home config merge transform.
 *
 * Run with: node tests/lib/opencode-home-config-merge.test.js
 */

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  transformInstallContent,
  inspectOpenCodeHomeConfigMerge,
} = require('../../scripts/lib/install/content-transform');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'opencode-home-merge-'));

const TEMPLATE = {
  $schema: './schema.json',
  agent: {
    build: {
      description: 'Primary coding agent',
      mode: 'primary',
      tools: { write: true, edit: true, bash: true, read: true },
      prompt: '{file:prompts/agents/build.txt}',
    },
    'code-reviewer': {
      description: 'Review specialist',
      mode: 'subagent',
      tools: { read: true, bash: true, write: false, edit: false },
      prompt: '{file:prompts/agents/code-reviewer.txt}',
    },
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
  assert.ok(merged.agent.build.prompt, 'ECC registration is written');
  assert.strictEqual(merged.permission['*'], 'allow');
});

test('fresh install adds the portable instruction file once', () => {
  const root = path.join(tmpRoot, 'missing-instructions');
  const merged = run(path.join(root, 'opencode.json'));
  assert.deepStrictEqual(merged.instructions, [
    'AGENTS.md',
    path.join(root, 'instructions', 'ECC-COMMON.md'),
  ]);
  assert.ok(path.isAbsolute(merged.instructions[1]), 'OpenCode resolves only absolute entries');
});

test('owner-managed top-level keys survive the merge', () => {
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
  assert.deepStrictEqual(merged.instructions, [
    'AGENTS.md',
    'OWNER-NOTES.md',
    path.join(tmpRoot, 'instructions', 'ECC-COMMON.md'),
  ]);
  assert.deepStrictEqual(merged.skills.paths, ['./skills', './extra-skills']);
});

test('a matching agent name does not take ownership of its model or variant', () => {
  const destinationPath = writeDestination('agent-overrides.json', {
    agent: {
      build: { model: 'anthropic/claude-opus', variant: 'high', permission: { edit: 'ask' } },
      'code-reviewer': { model: 'anthropic/claude-haiku', permission: { bash: 'deny' } },
    },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);

  assert.strictEqual(merged.agent.build.model, 'anthropic/claude-opus');
  assert.strictEqual(merged.agent.build.variant, 'high');
  assert.deepStrictEqual(merged.agent.build.permission, { edit: 'ask' });
  assert.strictEqual(merged.agent['code-reviewer'].model, 'anthropic/claude-haiku');
  assert.deepStrictEqual(merged.agent['code-reviewer'].permission, { bash: 'deny' });
  // ECC still owns the registration fields the template ships.
  assert.strictEqual(merged.agent.build.prompt, '{file:prompts/agents/build.txt}');
  assert.deepStrictEqual(merged.agent.build.tools, TEMPLATE.agent.build.tools);
});

test('ECC-managed registrations are synchronized from the template', () => {
  const destinationPath = writeDestination('stale.json', {
    agent: { build: { description: 'old', mode: 'subagent' } },
    command: { plan: { template: '{file:commands/plan.md}' } },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);
  assert.strictEqual(merged.agent.build.description, 'Primary coding agent');
  assert.strictEqual(merged.agent.build.mode, 'primary');
  assert.deepStrictEqual(merged.agent['code-reviewer'], TEMPLATE.agent['code-reviewer']);
  assert.deepStrictEqual(merged.command.plan, { template: '{file:commands/plan.md}' });
  assert.deepStrictEqual(merged.command.tdd, { template: '{file:commands/tdd.md}' });
});

test('a customized command body is preserved', () => {
  const destinationPath = writeDestination('custom-command.json', {
    command: { plan: { template: 'owner rewrote this\n$ARGUMENTS', description: 'mine' } },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);
  assert.strictEqual(merged.command.plan.template, 'owner rewrote this\n$ARGUMENTS');
  assert.strictEqual(merged.command.plan.description, 'mine');
  assert.deepStrictEqual(merged.command.tdd, { template: '{file:commands/tdd.md}' });
});

test('confirmed retired ECC registrations are removed, owner entries are not', () => {
  const destinationPath = writeDestination('retired.json', {
    agent: {
      'intent-gate': { prompt: '{file:prompts/agents/intent-gate.txt}' },
      custom: { prompt: '{file:prompts/agents/custom.txt}' },
    },
    command: {
      aside: { template: '{file:commands/aside.md}' },
      'my-command': { template: 'do the thing' },
    },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);

  assert.ok(!Object.hasOwn(merged.agent, 'intent-gate'));
  assert.ok(!Object.hasOwn(merged.command, 'aside'));
  assert.ok(Object.hasOwn(merged.agent, 'custom'), 'owner agent preserved');
  assert.ok(Object.hasOwn(merged.command, 'my-command'), 'owner command preserved');
  assert.ok(merged.agent.build, 'ECC registrations are synchronized');
});

test('preflight reports retired removals and preserved unowned registrations', () => {
  const destinationPath = writeDestination('inspect.json', {
    agent: { 'intent-gate': { prompt: '{file:prompts/agents/intent-gate.txt}' } },
    command: {
      aside: { template: '{file:commands/aside.md}' },
      'custom-ecc': { template: '{file:commands/custom-ecc.md}' },
    },
  });
  const inspection = inspectOpenCodeHomeConfigMerge(templateJson, destinationPath);
  assert.strictEqual(inspection.skip, null);
  assert.deepStrictEqual(inspection.removed.sort(), ['agent:intent-gate', 'command:aside']);
  assert.deepStrictEqual(inspection.preserved, ['command:custom-ecc']);
});

test('a retired name pointing outside the managed root belongs to the owner', () => {
  const destinationPath = writeDestination('retired-owner.json', {
    command: {
      aside: { template: '{file:/owner/commands/aside.md}' },
      plan: { template: '{file:commands/plan.md}' },
    },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);

  assert.deepStrictEqual(merged.command.aside, { template: '{file:/owner/commands/aside.md}' });
  const inspection = inspectOpenCodeHomeConfigMerge(templateJson, destinationPath);
  assert.deepStrictEqual(inspection.removed, []);
  assert.deepStrictEqual(inspection.preserved, ['command:aside']);
});

test('owner tool restrictions survive even when the template defines tools', () => {
  const destinationPath = writeDestination('agent-tools.json', {
    agent: {
      build: {
        model: 'anthropic/claude-opus',
        variant: 'high',
        temperature: 0.1,
        permission: { edit: 'ask' },
        tools: { bash: false, write: true },
      },
    },
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);

  assert.deepStrictEqual(merged.agent.build.tools, { bash: false, write: true });
  assert.strictEqual(merged.agent.build.model, 'anthropic/claude-opus');
  assert.strictEqual(merged.agent.build.variant, 'high');
  assert.strictEqual(merged.agent.build.temperature, 0.1);
  assert.deepStrictEqual(merged.agent.build.permission, { edit: 'ask' });
  assert.strictEqual(merged.agent.build.prompt, '{file:prompts/agents/build.txt}');
});

test('an owner instruction sharing the portable basename is preserved', () => {
  const destinationPath = writeDestination('owner-instruction.json', {
    instructions: ['AGENTS.md', '/owner/rules/ECC-COMMON.md'],
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);

  assert.deepStrictEqual(merged.instructions, [
    'AGENTS.md',
    '/owner/rules/ECC-COMMON.md',
    path.join(tmpRoot, 'instructions', 'ECC-COMMON.md'),
  ]);
});

test('the managed portable instruction is deduplicated on reinstall', () => {
  const destinationPath = writeDestination('portable-idempotent.json', {
    instructions: ['AGENTS.md'],
    skills: { paths: ['./skills'] },
  });
  const first = run(destinationPath);
  fs.writeFileSync(destinationPath, JSON.stringify(first));
  const second = run(destinationPath);

  const managed = path.join(tmpRoot, 'instructions', 'ECC-COMMON.md');
  assert.strictEqual(second.instructions.filter(entry => entry === managed).length, 1);
  assert.deepStrictEqual(second, first);
});

test('an earlier relative managed reference is replaced, not duplicated', () => {
  const destinationPath = writeDestination('portable-relative.json', {
    instructions: ['AGENTS.md', 'instructions/ECC-COMMON.md'],
    skills: { paths: ['./skills'] },
  });
  const merged = run(destinationPath);

  assert.deepStrictEqual(merged.instructions, [
    'AGENTS.md',
    path.join(tmpRoot, 'instructions', 'ECC-COMMON.md'),
  ]);
});

test('preflight reports a JSONC destination as an explicit synchronisation skip', () => {
  const jsonc = '{\n  // owner note\n  "plugin": ["user-plugin"],\n}\n';
  const destinationPath = writeDestination('inspect-jsonc.json', jsonc);
  const inspection = inspectOpenCodeHomeConfigMerge(templateJson, destinationPath);
  assert.strictEqual(inspection.skip, 'jsonc');
  assert.deepStrictEqual(inspection.removed, []);
});

test('merge is idempotent', () => {
  const destinationPath = writeDestination('idempotent.json', {
    provider: { keep: true },
    agent: { build: { model: 'keep-me' } },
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
