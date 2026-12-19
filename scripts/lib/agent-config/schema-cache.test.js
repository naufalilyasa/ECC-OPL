'use strict';
/**
 * Unit test: schema validators follow the file on disk.
 *
 * Covers the regression this slice exists for — a long-lived host process kept
 * validating against the enum it compiled at startup, so a runtime added later
 * was rejected with `[enum] must be equal to one of the allowed values`.
 *
 * Run: node --test scripts/lib/agent-config/schema-cache.test.js
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const schemaCache = require('./schema-cache');
const { SchemaReloadError, cacheStats, getValidator, resetSchemaCache } = schemaCache;
const resolver = require('./resolver');

function writeSchema(file, runtimes) {
  fs.writeFileSync(file, JSON.stringify({
    $schema: 'http://json-schema.org/draft-07/schema#',
    type: 'object',
    properties: {
      version: { type: 'integer' },
      runtime: { type: 'string', enum: runtimes },
    },
    required: ['version', 'runtime'],
    additionalProperties: false,
  }, null, 2));
  // A same-millisecond rewrite would otherwise be invisible to an mtime check.
  const now = new Date();
  fs.utimesSync(file, now, now);
}

function tmpSchema(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-schema-cache-'));
  const file = path.join(dir, name);
  return { dir, file };
}

test('unchanged schema is not recompiled', () => {
  resetSchemaCache();
  const { file } = tmpSchema('stable.json');
  writeSchema(file, ['alpha']);
  const first = getValidator(file);
  assert.equal(first({ version: 1, runtime: 'alpha' }), true);
  const compilesAfterFirst = cacheStats().compileCount;

  for (let i = 0; i < 5; i += 1) {
    const again = getValidator(file);
    assert.equal(again({ version: 1, runtime: 'alpha' }), true);
  }
  assert.equal(cacheStats().compileCount, compilesAfterFirst, 'no recompile when mtime+size are unchanged');
  assert.equal(getValidator(file), first, 'the same validator instance is reused');
});

test('changed schema is recompiled and the new vocabulary applies', () => {
  resetSchemaCache();
  const { file } = tmpSchema('changing.json');
  writeSchema(file, ['alpha']);
  const before = getValidator(file);
  assert.equal(before({ version: 1, runtime: 'beta' }), false, 'new runtime rejected before the schema knows it');

  writeSchema(file, ['alpha', 'beta']);
  const after = getValidator(file);
  assert.notEqual(after, before, 'a changed file yields a new validator');
  assert.equal(after({ version: 1, runtime: 'beta' }), true, 'the new runtime is accepted after reload');
  assert.equal(after({ version: 1, runtime: 'gamma' }), false, 'unknown values are still rejected');
});

test('unreadable schema raises instead of reusing the stale validator', () => {
  resetSchemaCache();
  const { file } = tmpSchema('broken.json');
  writeSchema(file, ['alpha']);
  assert.equal(getValidator(file)({ version: 1, runtime: 'alpha' }), true);

  fs.writeFileSync(file, '{ this is not json');
  assert.throws(() => getValidator(file), (error) => error instanceof SchemaReloadError && error.code === 'SCHEMA_RELOAD_FAILED');
});

test('missing schema raises instead of reusing the stale validator', () => {
  resetSchemaCache();
  const { file } = tmpSchema('missing.json');
  writeSchema(file, ['alpha']);
  getValidator(file);
  fs.unlinkSync(file);
  assert.throws(() => getValidator(file), SchemaReloadError);
});

test('resolver delegates validation to the reloading cache, not to a compiled constant', () => {
  // Proves the resolver has no private compiled validator: every validation
  // goes through schemaCache.getValidator, which reloads on mtime+size change.
  // The real installed schema is never mutated by this test.
  resetSchemaCache();
  const calls = [];
  const original = schemaCache.getValidator;
  schemaCache.getValidator = (schemaPath, options) => {
    calls.push(schemaPath);
    return original(schemaPath, options);
  };
  try {
    const config = { version: 2, roles: { probe: { runtime: 'freepi-cli', model: 'deepseek-v4.1-flash', variant: 'low' } } };
    for (let i = 0; i < 3; i += 1) {
      assert.equal(resolver.validateAgentConfigV2(config, { source: 'unit' }).valid, true);
    }
    assert.equal(calls.length, 3, 'one cache lookup per validation');
    assert.ok(calls.every(entry => entry.endsWith('agent-config-v2.schema.json')));
    assert.equal(cacheStats().compileCount, 1, 'three validations, one compile');

    const bad = { version: 2, roles: { probe: { runtime: 'not-a-runtime', model: 'm', variant: null } } };
    const result = resolver.validateAgentConfigV2(bad, { source: 'unit' });
    assert.equal(result.valid, false);
    assert.match(result.errors[0].message, /\[enum\]/);
  } finally {
    schemaCache.getValidator = original;
    resetSchemaCache();
  }
});
