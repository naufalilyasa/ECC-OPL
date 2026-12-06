'use strict';

// A comment-preserving JSONC edit: only the exact value span for a model
// reference is replaced. Everything outside it must stay byte-identical, and
// the result is verified by parsing the comment-stripped text.

const test = require('node:test');
const assert = require('node:assert/strict');

const { setModelInJsonc } = require('../../scripts/lib/agent-config/jsonc-model-edit');
const { stripJsonc } = require('../../scripts/lib/jsonc');
const parse = (text) => JSON.parse(stripJsonc(text));

const BOLD_HEADER = `// owner header
{
  // providers stay untouched
  "provider": { "p": { "models": { "m": {} }, "apiKey": "KEEP" } },
  "agents": {
    // the reviewer keeps its prompt
    "code-reviewer": {
      "system": "review",
      "model": "owner/old-model#low", // owner comment on the model line
      "temperature": 0.2
    },
    "other": { "model": "other/model" }
  }
}
`;

test('an existing model value is replaced and every other byte is preserved', () => {
  const result = setModelInJsonc(BOLD_HEADER, 'code-reviewer', 'new/model#high');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  const expected = BOLD_HEADER.replace('"model": "owner/old-model#low"', '"model": "new/model#high"');
  assert.equal(result.text, expected);
  assert.ok(result.text.includes('// owner comment on the model line'));
  assert.ok(result.text.includes('"apiKey": "KEEP"'));
});

test('a missing model property is inserted into the existing role object', () => {
  const source = '{\n  "agents": {\n    "code-reviewer": { "system": "x" }\n  }\n}\n';
  const result = setModelInJsonc(source, 'code-reviewer', 'p/m');
  assert.equal(result.ok, true);
  assert.deepEqual(parse(result.text), { agents: { 'code-reviewer': { system: 'x', model: 'p/m' } } });
});

test('a missing role is inserted into the existing agents map', () => {
  const source = '{\n  // keep\n  "agents": { "other": { "model": "o/m" } }\n}\n';
  const result = setModelInJsonc(source, 'code-reviewer', 'p/m');
  assert.equal(result.ok, true);
  assert.equal(parse(result.text).agents['code-reviewer'].model, 'p/m');
  assert.equal(parse(result.text).agents.other.model, 'o/m');
  assert.ok(result.text.includes('// keep'));
});

test('the legacy singular agent map is used when it is the one present', () => {
  const source = '{ "agent": { "code-reviewer": { "model": "old/m" } } }';
  const result = setModelInJsonc(source, 'code-reviewer', 'new/m');
  assert.equal(result.ok, true);
  assert.equal(parse(result.text).agent['code-reviewer'].model, 'new/m');
});

test('a missing agents map is created without dropping owner keys', () => {
  const source = '{ "model": "top/m" /* owner */ }';
  const result = setModelInJsonc(source, 'code-reviewer', 'p/m');
  assert.equal(result.ok, true);
  const parsed = parse(result.text);
  assert.equal(parsed.model, 'top/m');
  assert.equal(parsed.agents['code-reviewer'].model, 'p/m');
  assert.ok(result.text.includes('/* owner */'));
});

test('the edit is idempotent', () => {
  const once = setModelInJsonc(BOLD_HEADER, 'code-reviewer', 'new/model#high');
  const twice = setModelInJsonc(once.text, 'code-reviewer', 'new/model#high');
  assert.equal(twice.ok, true);
  assert.equal(twice.changed, false);
  assert.equal(twice.text, once.text);
});

test('unparseable JSONC is refused, never rewritten', () => {
  const source = '{ "agents": { "code-reviewer": { "model": } } }';
  const result = setModelInJsonc(source, 'code-reviewer', 'p/m');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'JSONC_INVALID');
  assert.equal(result.text, source);
});

test('a value that is not a string model is refused', () => {
  const source = '{ "agents": { "code-reviewer": { "model": { "providerID": "p" } } } }';
  const result = setModelInJsonc(source, 'code-reviewer', 'p/m');
  assert.equal(result.ok, false);
  assert.equal(result.code, 'MODEL_NOT_STRING');
  assert.equal(result.text, source);
});

test('the quoted model string is escaped correctly', () => {
  const source = '{ "agents": { "code-reviewer": {} } }';
  const result = setModelInJsonc(source, 'code-reviewer', 'p/m#"odd"');
  assert.equal(result.ok, true);
  assert.equal(parse(result.text).agents['code-reviewer'].model, 'p/m#"odd"');
});

test('duplicate keys follow JSON.parse last-wins semantics', () => {
  const text = `{
  "agents": { "code-reviewer": { "model": "first/model" } },
  "agents": { "code-reviewer": { "model": "second/model" } }
}
`;
  const result = setModelInJsonc(text, 'code-reviewer', 'new/model');
  assert.equal(result.ok, true);
  assert.equal(parse(result.text).agents['code-reviewer'].model, 'new/model');
  assert.ok(result.text.includes('"model": "first/model"'), 'the shadowed member is untouched');
});

test('an unchanged model is not reported ok on an invalid document', () => {
  const text = '{ "agents": { "code-reviewer": { "model": "same/model", "n": 01 } } }\n';
  const result = setModelInJsonc(text, 'code-reviewer', 'same/model');
  assert.equal(result.ok, false, 'the scanner accepted a literal JSON.parse rejects');
});

// --- AGY review blockers (WI-20261206-002) ----------------------------------

test('BLOCKER 1a: insertion after a trailing line comment keeps the comment intact', () => {
  const text = '{\n  "agents": {\n    "a": { "model": "a/m" } // owner note\n  }\n}\n';
  const result = setModelInJsonc(text, 'b', 'b/m');
  assert.equal(result.ok, true);
  assert.ok(result.text.includes('// owner note\n'), 'the owner comment is not swallowed or rewritten');
  assert.equal(parse(result.text).agents.a.model, 'a/m');
  assert.equal(parse(result.text).agents.b.model, 'b/m');
});

test('BLOCKER 1b: insertion after a trailing block comment keeps it intact', () => {
  const text = '{ "agents": { "a": {} /* keep */ } }';
  const result = setModelInJsonc(text, 'b', 'b/m');
  assert.equal(result.ok, true);
  assert.ok(result.text.includes('/* keep */'));
  assert.equal(parse(result.text).agents.b.model, 'b/m');
});

test('BLOCKER 1c: a comment-only object receives a member without touching the comment', () => {
  const text = '{\n  "agents": {\n    // reserved\n  }\n}\n';
  const result = setModelInJsonc(text, 'b', 'b/m');
  assert.equal(result.ok, true);
  assert.ok(result.text.includes('// reserved\n'), 'the comment line is byte-identical');
  assert.equal(parse(result.text).agents.b.model, 'b/m');
});

test('BLOCKER 2a: a line comment directly after a literal is not consumed into it', () => {
  const text = '{\n  "agents": {\n    "a": { "temperature": 0.2// cold\n    }\n  }\n}\n';
  const result = setModelInJsonc(text, 'a', 'a/m');
  assert.equal(result.ok, true);
  assert.ok(result.text.includes('// cold'));
  assert.equal(parse(result.text).agents.a.model, 'a/m');
});

test('BLOCKER 2b: a block comment directly after a literal is not consumed into it', () => {
  const text = '{ "agents": { "a": { "flag": true/* keep */ } } }';
  const result = setModelInJsonc(text, 'a', 'a/m');
  assert.equal(result.ok, true);
  assert.ok(result.text.includes('/* keep */'));
  assert.equal(parse(result.text).agents.a.model, 'a/m');
});

test('BLOCKER 3: a __proto__ role is an own property and never pollutes Object.prototype', () => {
  try {
    const text = '{\n  "agents": { "other": {} }\n}\n';
    const result = setModelInJsonc(text, '__proto__', 'x/model');
    assert.equal(Object.prototype.model, undefined, 'Object.prototype must not be polluted');
    assert.equal(result.ok, true);
    const parsed = parse(result.text);
    assert.ok(Object.hasOwn(parsed.agents, '__proto__'));
    assert.equal(Object.getOwnPropertyDescriptor(parsed.agents, '__proto__').value.model, 'x/model');
  } finally {
    delete Object.prototype.model;
  }
});

test('BLOCKER 3 (characterization): the missing-agents insertion produces an own __proto__ member', () => {
  try {
    const text = '{\n  "provider": {}\n}\n';
    const result = setModelInJsonc(text, '__proto__', 'x/model');
    assert.equal(Object.prototype.model, undefined);
    assert.equal(result.ok, true);
    const parsed = parse(result.text);
    assert.ok(Object.hasOwn(parsed.agents, '__proto__'));
    assert.equal(Object.getOwnPropertyDescriptor(parsed.agents, '__proto__').value.model, 'x/model');
  } finally {
    delete Object.prototype.model;
  }
});
