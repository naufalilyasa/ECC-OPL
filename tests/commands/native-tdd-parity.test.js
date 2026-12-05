'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
test('native dispatched TDD prompt carries semantic acceptance and fencing cases', () => {
  const prompt = fs.readFileSync(path.join(root, '.opencode/prompts/agents/tdd-guide.txt'), 'utf8');
  for (const term of ['PASS', 'FAIL', 'PARTIAL', 'NOT_RUN', 'UNSUPPORTED', 'protected action',
    'unexpired', 'outbox', 'negative control']) assert.ok(prompt.includes(term), term);
  const command = fs.readFileSync(path.join(root, '.opencode/commands/tdd.md'), 'utf8');
  const brief = command.slice(command.indexOf('subagent(agent='), command.indexOf('### 3. Report'));
  assert.ok(brief.includes('protected action'));
});
