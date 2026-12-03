'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
let jsonc = null;
try {
  jsonc = require('../../scripts/lib/jsonc');
} catch (error) {
  jsonc = null;
}
const stripJsonc = jsonc && jsonc.stripJsonc;
const parseJsoncConfig = jsonc && jsonc.parseJsoncConfig;

test('jsonc module is implemented', () => {
  assert.ok(jsonc, 'jsonc module must exist');
});

test('stripJsonc removes line and block comments', () => {
  const input = '{ // line\n "a": 1, /* block */ "b": 2\n}';
  assert.deepEqual(JSON.parse(stripJsonc(input)), { a: 1, b: 2 });
});

test('stripJsonc preserves comment-like characters inside strings', () => {
  const input = '{"url":"https://example.test/a//b","text":"/* not a comment */"}';
  assert.deepEqual(JSON.parse(stripJsonc(input)), {
    url: 'https://example.test/a//b',
    text: '/* not a comment */',
  });
});

test('stripJsonc removes trailing commas but not commas inside strings', () => {
  const input = '{"a":[1,2,],"b":"x,y,"}';
  assert.deepEqual(JSON.parse(stripJsonc(input)), { a: [1, 2], b: 'x,y,' });
});

test('stripJsonc strips a UTF-8 BOM', () => {
  const input = '\uFEFF{"a":1}';
  assert.deepEqual(JSON.parse(stripJsonc(input)), { a: 1 });
});

test('stripJsonc rejects an unterminated block comment', () => {
  assert.throws(() => stripJsonc('{"a":1} /* unfinished'), /Unterminated block comment/);
});

test('parseJsoncConfig rejects BOM-only content', () => {
  assert.throws(() => parseJsoncConfig('\uFEFF', 'opencode.json'), /Failed to parse opencode\.json/);
});

test('parseJsoncConfig parses comments and trailing commas', () => {
  const parsed = parseJsoncConfig('{"plugin":["user", /* note */],}', 'opencode.json');
  assert.deepEqual(parsed, { plugin: ['user'] });
});

test('parseJsoncConfig rejects a non-object root', () => {
  assert.throws(() => parseJsoncConfig('[]', 'opencode.json'), /expected a JSON object/);
});

test('parseJsoncConfig rejects malformed JSON with source context', () => {
  assert.throws(() => parseJsoncConfig('{"a":}', 'opencode.json'), /Failed to parse opencode\.json/);
});
