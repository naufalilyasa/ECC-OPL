'use strict';

/**
 * Explicit legacy v1 compatibility boundary (slice 001).
 *
 * Canonical v2 schema/validation never accepts legacy fields. Version-1 files
 * are readable only here for diagnosis and dry-run migration: runtime/model/
 * variant are preserved, legacy delegation/modelPolicy/fallback are removed and
 * diagnosed, and no centralized fallback is invented from legacy data.
 */

const fs = require('node:fs');
const path = require('node:path');
const schemaCache = require('./schema-cache');
const { stripJsonc } = require('../jsonc');

const LEGACY_SCHEMA_PATH = path.join(__dirname, '..', '..', '..', 'schemas', 'agent-config.schema.json');
// Read through the reloading cache so a schema edit applies to a host process
// that is already running (see ./schema-cache.js).
function legacyValidator() {
  return schemaCache.getValidator(LEGACY_SCHEMA_PATH);
}

const BUILTIN_ROLE = Object.freeze({ runtime: 'current', model: null, variant: null });

class LegacyConfigError extends Error {
  constructor(code, message, { file = null, path: location = '' } = {}) {
    super(message);
    this.name = 'LegacyConfigError';
    this.code = code;
    this.file = file;
    this.path = location;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateLegacyV1(value, { source = null } = {}) {
  let validateLegacySchema;
  try {
    validateLegacySchema = legacyValidator();
  } catch (error) {
    return {
      valid: false,
      errors: [{ code: 'LEGACY_CONFIG_SCHEMA_UNAVAILABLE', severity: 'error', file: source, path: '/', keyword: 'schema', message: error.message }],
    };
  }
  const valid = validateLegacySchema(value);
  if (valid) return { valid: true, errors: [] };
  const errors = (validateLegacySchema.errors || []).map(issue => ({
    code: 'LEGACY_CONFIG_SCHEMA_INVALID',
    severity: 'error',
    file: source,
    path: typeof issue.instancePath === 'string' ? issue.instancePath : '',
    keyword: issue.keyword,
    message: issue.message,
  }));
  return { valid: false, errors };
}

function legacyDelegationDisposition({ delegation, runtime }) {
  if (delegation === 'herdr' && runtime === 'antigravity-cli') {
    return { consistent: true, internalTransport: 'herdr', disposition: 'removed_from_canonical_v2; internal transport mapping: herdr (runtime antigravity-cli external specialist); no owner field' };
  }
  if ((delegation === 'none' || delegation === 'native') && runtime === 'opencode') {
    return { consistent: true, internalTransport: 'native', disposition: 'removed_from_canonical_v2; internal transport mapping: native (OpenCode); no owner field' };
  }
  return {
    consistent: false,
    internalTransport: null,
    code: 'UNSUPPORTED_LEGACY_COMBO_AMBIGUOUS',
    disposition: `removed_from_canonical_v2; legacy combo delegation="${delegation}" with runtime="${runtime}" is ambiguous and is not guessed`,
  };
}

function fieldPresenceOf(rawRole) {
  const source = isPlainObject(rawRole) ? rawRole : {};
  const has = key => Object.prototype.hasOwnProperty.call(source, key);
  return { runtime: has('runtime'), model: has('model'), variant: has('variant') };
}

function convertRole(rawRole, defaults, roleName, diagnostics, counts) {
  const has = key => Object.prototype.hasOwnProperty.call(rawRole || {}, key);
  const source = isPlainObject(rawRole) ? rawRole : {};
  const runtime = has('runtime') ? source.runtime : defaults.runtime;
  const model = has('model') ? source.model : defaults.model;
  const variant = has('variant') ? source.variant : defaults.variant;

  if (has('delegation')) {
    counts.legacyDelegationDiagnosed += 1;
    const disposition = legacyDelegationDisposition({ delegation: source.delegation, runtime });
    diagnostics.push({
      role: roleName,
      field: 'delegation',
      legacyValue: source.delegation,
      code: disposition.code || null,
      severity: disposition.consistent ? 'info' : 'error',
      disposition: disposition.disposition,
      ambiguous: !disposition.consistent,
    });
    if (!disposition.consistent) counts.ambiguousLegacyCombos += 1;
  }
  if (has('modelPolicy')) {
    counts.legacyModelPolicyDiagnosed += 1;
    counts.ambiguousLegacyCombos += 1;
    diagnostics.push({
      role: roleName,
      field: 'modelPolicy',
      legacyValue: source.modelPolicy,
      code: 'LEGACY_MODEL_POLICY_AMBIGUOUS',
      severity: 'error',
      disposition: 'removed_from_canonical_v2; legacy modelPolicy is not auto-converted; owner sets centralized fallbacks.opencode explicitly if desired',
      ambiguous: true,
    });
  }
  if (has('fallback')) {
    counts.legacyFallbackDiagnosed += 1;
    counts.ambiguousLegacyCombos += 1;
    diagnostics.push({
      role: roleName,
      field: 'fallback',
      legacyValue: source.fallback,
      code: 'LEGACY_PER_ROLE_FALLBACK_AMBIGUOUS',
      severity: 'error',
      disposition: 'removed_from_canonical_v2; per-role fallback is not auto-converted because the actual primary-model key is not recoverable safely; owner sets fallbacks.opencode explicitly',
      ambiguous: true,
    });
  }
  if (roleName !== 'defaults') {
    if (has('runtime') && runtime === source.runtime) counts.runtimePreserved += 1;
    if (has('model') && model === source.model) counts.modelPreserved += 1;
    if (has('variant') && variant === source.variant) counts.variantPreserved += 1;
  }
  return { runtime, model, variant };
}

/**
 * Convert one validated v1 config object into canonical v2 shape plus
 * diagnostics. Pure: never writes and never returns legacy fields in roles.
 */
function convertLegacyV1(rawConfig, { file = null, layer = 'legacy' } = {}) {
  if (!isPlainObject(rawConfig)) {
    throw new LegacyConfigError('LEGACY_CONFIG_NOT_OBJECT', 'Legacy configuration must be a JSON object.', { file });
  }
  if (rawConfig.version !== 1) {
    throw new LegacyConfigError('LEGACY_VERSION_UNSUPPORTED', `Legacy reader requires version 1, got ${JSON.stringify(rawConfig.version)}.`, { file, path: '/version' });
  }
  const validation = validateLegacyV1(rawConfig, { source: file });
  if (!validation.valid) {
    const first = validation.errors[0];
    throw new LegacyConfigError('LEGACY_CONFIG_SCHEMA_INVALID', `Invalid legacy v1 configuration${file ? ` in ${file}` : ''}: ${first.message}`, { file, path: first.path });
  }

  const diagnostics = [];
  const counts = {
    sourceRoles: 0,
    targetRoles: 0,
    runtimePreserved: 0,
    modelPreserved: 0,
    variantPreserved: 0,
    migratedDelegation: 0,
    migratedModelPolicy: 0,
    migratedFallback: 0,
    legacyDelegationDiagnosed: 0,
    legacyModelPolicyDiagnosed: 0,
    legacyFallbackDiagnosed: 0,
    ambiguousLegacyCombos: 0,
  };

  const fieldPresence = {
    defaults: isPlainObject(rawConfig.defaults)
      ? fieldPresenceOf(rawConfig.defaults)
      : { runtime: false, model: false, variant: false },
    roles: {},
  };
  let convertedDefaults = null;
  if (isPlainObject(rawConfig.defaults)) {
    convertedDefaults = convertRole(rawConfig.defaults, BUILTIN_ROLE, 'defaults', diagnostics, counts);
  }
  const effectiveDefaults = convertedDefaults || BUILTIN_ROLE;
  const roles = {};
  for (const [role, rawRole] of Object.entries(rawConfig.roles || {})) {
    counts.sourceRoles += 1;
    fieldPresence.roles[role] = fieldPresenceOf(rawRole);
    roles[role] = convertRole(rawRole, effectiveDefaults, role, diagnostics, counts);
    counts.targetRoles += 1;
  }

  const target = { version: 2 };
  if (typeof rawConfig.$schema === 'string') target.$schema = rawConfig.$schema;
  if (convertedDefaults) target.defaults = convertedDefaults;
  target.roles = roles;
  target.fallbacks = {};

  return {
    config: target,
    diagnostics,
    counts,
    fieldPresence,
    layer,
    file,
    legacyFieldsRemoved: true,
  };
}

function readRawConfigFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new LegacyConfigError('CONFIG_IO_ERROR', `Cannot read ${file}: ${error.message}`, { file });
  }
  let value;
  try {
    value = JSON.parse(stripJsonc(text));
  } catch (error) {
    throw new LegacyConfigError('CONFIG_JSONC_INVALID', `Invalid JSONC in ${file}: ${error.message}`, { file });
  }
  if (!isPlainObject(value)) {
    throw new LegacyConfigError('CONFIG_NOT_OBJECT', `Invalid ${file}: expected a JSON object`, { file });
  }
  return { value, text, file };
}

module.exports = {
  BUILTIN_ROLE,
  LEGACY_SCHEMA_PATH,
  LegacyConfigError,
  convertLegacyV1,
  legacyDelegationDisposition,
  readRawConfigFile,
  validateLegacyV1,
};
