'use strict';
/**
 * Schema validators that follow the schema file on disk.
 *
 * The ECC resolver used to `require()` + `ajv.compile()` its schemas once at
 * module init. A long-lived host process therefore kept validating against the
 * enum vocabulary it compiled at startup: a runtime added to the schema later
 * was rejected with `[enum] must be equal to one of the allowed values` until
 * the process restarted. The host reloads plugin *entry* files, but not the
 * modules a plugin `require()`s, so the validator must treat the schema as data.
 *
 * Contract:
 *   - the schema is stat'ed on every lookup; it is re-read and recompiled only
 *     when mtime or size changed;
 *   - a schema that cannot be read or compiled is an explicit error, never a
 *     silent reuse of the previous validator (stale validation must not reject
 *     a value the current schema accepts);
 *   - an unchanged schema returns the same validator instance, so the common
 *     path costs one stat and no compile.
 */
const fs = require('node:fs');

const Ajv = require('ajv');

/** One compiled validator per schema path, invalidated by mtime+size. */
const cache = new Map();
let compileCount = 0;

class SchemaReloadError extends Error {
  constructor(schemaPath, reason, cause) {
    super(`Cannot load schema ${schemaPath}: ${reason}`);
    this.name = 'SchemaReloadError';
    this.code = 'SCHEMA_RELOAD_FAILED';
    this.schemaPath = schemaPath;
    this.reason = reason;
    this.cause = cause || null;
  }
}

function statOf(schemaPath) {
  try {
    return fs.statSync(schemaPath);
  } catch (error) {
    throw new SchemaReloadError(schemaPath, `stat failed (${error.code || error.message})`, error);
  }
}

/**
 * Return a compiled validator for `schemaPath`, recompiling only when the file
 * changed. Throws SchemaReloadError when the current schema cannot be used.
 */
function getValidator(schemaPath, { ajvOptions = { allErrors: true, strict: false } } = {}) {
  const stat = statOf(schemaPath);
  const signature = `${stat.mtimeMs}:${stat.size}`;
  const entry = cache.get(schemaPath);
  if (entry && entry.signature === signature) return entry.validate;

  let schema;
  try {
    schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  } catch (error) {
    // Drop the stale entry: keeping it would let an old vocabulary decide.
    cache.delete(schemaPath);
    throw new SchemaReloadError(schemaPath, `read/parse failed (${error.code || error.message})`, error);
  }
  let validate;
  try {
    validate = new Ajv(ajvOptions).compile(schema);
  } catch (error) {
    cache.delete(schemaPath);
    throw new SchemaReloadError(schemaPath, `compile failed (${error.message})`, error);
  }
  compileCount += 1;
  cache.set(schemaPath, { signature, validate });
  return validate;
}

/** Diagnostics for tests and for the doctor: how often compilation happened. */
function cacheStats() {
  return {
    compileCount,
    entries: [...cache.entries()].map(([schemaPath, entry]) => ({ schemaPath, signature: entry.signature })),
  };
}

/** Test hook: forget every compiled validator. */
function resetSchemaCache() {
  cache.clear();
  compileCount = 0;
}

module.exports = {
  SchemaReloadError,
  cacheStats,
  getValidator,
  resetSchemaCache,
};
