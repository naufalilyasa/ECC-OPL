'use strict';

/**
 * Canonical agent configuration v2 (slice 001).
 *
 * Owner surface per role: runtime, model, variant only. `model: null` and
 * `variant: null` inherit host/native values. Centralized OpenCode fallback is
 * `fallbacks.opencode` keyed by the actual OpenCode-selected primary model.
 * Legacy v1 is readable only through ./legacy-v1.js.
 *
 * This module is pure for resolution: no writes, no runtime dispatch, no
 * provider/auth reads. Capability states are explicit so schema validity is
 * never confused with supported execution or verified effective values.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const schemaCache = require('./schema-cache');
const { stripJsonc } = require('../jsonc');
const {
  CANONICAL_ROLES,
  validateRoleCatalogue,
} = require('./role-catalogue');
const {
  LegacyConfigError,
  convertLegacyV1,
  readRawConfigFile,
} = require('./legacy-v1');

const V2_SCHEMA_PATH = path.join(__dirname, '..', '..', '..', 'schemas', 'agent-config-v2.schema.json');

const BUILTIN_ROLE = Object.freeze({ runtime: 'current', model: null, variant: null });
const CANONICAL_RUNTIMES = Object.freeze(['current', 'opencode', 'antigravity-cli', 'codebuddy-cli', 'freepi-cli']);
const HOST_CURRENT_RUNTIMES = Object.freeze(['opencode', 'antigravity-cli']);
const ROLE_PATTERN = /^[a-z][a-z0-9-]*$/;

const RUNTIME_CAPABILITY = Object.freeze({
  opencode: Object.freeze({
    recognized: true,
    schemaValid: true,
    supported: true,
    availability: 'host-or-fixture',
    executionKind: 'native',
    liveRuntime: 'host available; slice fixture does not invoke a model or paid runtime',
    modelApplication: 'existing selection apply path preserved; fixture receipt does not claim application',
  }),
  'antigravity-cli': Object.freeze({
    recognized: true,
    schemaValid: true,
    supported: 'fixture-only',
    availability: 'fixture-only',
    executionKind: 'external-fixture',
    liveRuntime: 'NOT RUN / HOLD',
    modelApplication: 'verification-only/unverified; explicit model/variant application is not established',
  }),
  'codebuddy-cli': Object.freeze({
    recognized: true,
    schemaValid: true,
    supported: true,
    availability: 'installed-adapter',
    executionKind: 'external-adapter',
    liveRuntime: 'narrow headless CodeBuddy adapter installed globally; explicit agent definitions under ~/.codebuddy/agents',
    modelApplication: 'explicit --model passed via adapter allowlist; observed model reported from stream-json',
  }),
  'freepi-cli': Object.freeze({
    recognized: true,
    schemaValid: true,
    supported: true,
    availability: 'installed-adapter',
    executionKind: 'external-interactive-adapter',
    liveRuntime: 'free-pi-cli 0.6.40 interactive TUI only (no headless mode); adapter drives a dedicated Herdr workspace and reads result files',
    modelApplication: 'model and thinking level persisted in an adapter-owned per-run HOME default-model.json; observed thinking level read back from the session record',
  }),
});

class AgentConfigV2Error extends Error {
  constructor(code, message, { file = null, path: location = '', details = null } = {}) {
    super(message);
    this.name = 'AgentConfigV2Error';
    this.code = code;
    this.file = file;
    this.path = location;
    this.details = details;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateConfigV2(value, { source = null } = {}) {
  // The schema is read through the reloading cache: a runtime added to the file
  // is accepted by an already-running host process, and a broken schema raises
  // instead of silently validating with the previous vocabulary.
  let validateV2Schema;
  try {
    validateV2Schema = schemaCache.getValidator(V2_SCHEMA_PATH);
  } catch (error) {
    return {
      valid: false,
      errors: [{
        code: 'CONFIG_SCHEMA_UNAVAILABLE',
        severity: 'error',
        file: source,
        path: '/',
        keyword: 'schema',
        property: null,
        message: error.message,
      }],
    };
  }
  const valid = validateV2Schema(value);
  if (valid) return { valid: true, errors: [] };
  const errors = (validateV2Schema.errors || []).map(issue => {
    const location = typeof issue.instancePath === 'string' ? issue.instancePath : '';
    const property = issue.params && (issue.params.additionalProperty || issue.params.propertyName || issue.params.missingProperty);
    const isVersion = location === '/version' || (issue.keyword === 'required' && property === 'version');
    return {
      code: isVersion ? 'CONFIG_VERSION_UNSUPPORTED' : 'CONFIG_SCHEMA_INVALID',
      severity: 'error',
      file: source,
      path: location,
      keyword: issue.keyword,
      property: property || null,
      message: `Invalid canonical v2 configuration${source ? ` in ${source}` : ''} at ${location || '/'}: [${issue.keyword}]${property ? ` property "${property}"` : ''} ${issue.message}`,
    };
  });
  return { valid: false, errors };
}

function agentConfigPaths({ homeDir = os.homedir(), projectRoot = process.cwd(), env = process.env } = {}) {
  if (env.XDG_CONFIG_HOME && !path.isAbsolute(env.XDG_CONFIG_HOME)) {
    throw new AgentConfigV2Error('CONFIG_HOME_INVALID', 'XDG_CONFIG_HOME must be an absolute path.', { path: '/XDG_CONFIG_HOME' });
  }
  const globalRoot = path.join(env.XDG_CONFIG_HOME || path.join(homeDir, '.config'), 'ecc-opl');
  const projectDir = path.join(projectRoot, '.ecc-opl');
  return {
    globalRoot,
    globalPath: path.join(globalRoot, 'config.jsonc'),
    projectRoot: projectDir,
    projectPath: path.join(projectDir, 'config.jsonc'),
  };
}

function readLayer(file, layer) {
  if (!fs.existsSync(file)) return null;
  const raw = readRawConfigFile(file);
  if (!raw) return null;
  const version = raw.value.version;
  if (version === 2) {
    const validation = validateConfigV2(raw.value, { source: file });
    if (!validation.valid) {
      const first = validation.errors[0];
      throw new AgentConfigV2Error(first.code, first.message, { file, path: first.path, details: first });
    }
    return { layer, file, version: 2, config: raw.value, diagnostics: [], counts: null };
  }
  if (version === 1) {
    let converted;
    try {
      converted = convertLegacyV1(raw.value, { file, layer });
    } catch (error) {
      if (error instanceof LegacyConfigError) {
        throw new AgentConfigV2Error(error.code, error.message, { file: error.file, path: error.path });
      }
      throw error;
    }
    const validation = validateConfigV2(converted.config, { source: file });
    if (!validation.valid) {
      const first = validation.errors[0];
      throw new AgentConfigV2Error(first.code, first.message, { file, path: first.path, details: first });
    }
    return {
      layer,
      file,
      version: 1,
      config: converted.config,
      diagnostics: converted.diagnostics,
      counts: converted.counts,
      fieldPresence: converted.fieldPresence,
    };
  }
  throw new AgentConfigV2Error('CONFIG_VERSION_UNSUPPORTED', `Unsupported configuration version ${JSON.stringify(version)} in ${file}.`, { file, path: '/version' });
}

function applyRoleFields(target, source, layer, file, sources, role = null, presence = null) {
  if (!isPlainObject(source)) return;
  for (const field of ['runtime', 'model', 'variant']) {
    if (presence && presence[field] !== true) continue;
    if (!Object.prototype.hasOwnProperty.call(source, field)) continue;
    target[field] = source[field];
    sources.push({ layer, path: file, field, ...(role ? { role } : {}) });
  }
}

function loadConfigV2({ homeDir = os.homedir(), projectRoot = process.cwd(), env = process.env } = {}) {
  const paths = agentConfigPaths({ homeDir, projectRoot, env });
  const globalLayer = readLayer(paths.globalPath, 'global');
  const projectLayer = readLayer(paths.projectPath, 'project');
  const warnings = [];
  if (!globalLayer && !projectLayer) warnings.push('no unified configuration');

  const sources = ['runtime', 'model', 'variant'].map(field => ({ layer: 'builtin', path: null, field }));
  const defaults = { ...BUILTIN_ROLE };
  const globalPresence = globalLayer && globalLayer.version === 1 ? globalLayer.fieldPresence : null;
  const projectPresence = projectLayer && projectLayer.version === 1 ? projectLayer.fieldPresence : null;
  applyRoleFields(defaults, globalLayer && globalLayer.config.defaults, 'global-defaults', paths.globalPath, sources, null, globalPresence && globalPresence.defaults);
  applyRoleFields(defaults, projectLayer && projectLayer.config.defaults, 'project-defaults', paths.projectPath, sources, null, projectPresence && projectPresence.defaults);

  const roleNames = new Set([
    ...Object.keys((globalLayer && globalLayer.config.roles) || {}),
    ...Object.keys((projectLayer && projectLayer.config.roles) || {}),
  ]);
  const roles = {};
  for (const role of roleNames) {
    const resolved = { ...defaults };
    applyRoleFields(resolved, globalLayer && globalLayer.config.roles && globalLayer.config.roles[role], 'global-role', paths.globalPath, sources, role, globalPresence && globalPresence.roles && globalPresence.roles[role]);
    applyRoleFields(resolved, projectLayer && projectLayer.config.roles && projectLayer.config.roles[role], 'project-role', paths.projectPath, sources, role, projectPresence && projectPresence.roles && projectPresence.roles[role]);
    roles[role] = resolved;
  }

  const fallbackMap = {};
  for (const layer of [globalLayer, projectLayer]) {
    if (!layer || !layer.config.fallbacks || !isPlainObject(layer.config.fallbacks.opencode)) continue;
    for (const [primaryModel, target] of Object.entries(layer.config.fallbacks.opencode)) {
      fallbackMap[primaryModel] = target;
      sources.push({ layer: `${layer.layer}-fallback`, path: layer.file, field: 'fallbacks.opencode', primaryModel });
    }
  }

  const config = { version: 2 };
  if (globalLayer && typeof globalLayer.config.$schema === 'string') config.$schema = globalLayer.config.$schema;
  if (projectLayer && typeof projectLayer.config.$schema === 'string') config.$schema = projectLayer.config.$schema;
  if (globalLayer && globalLayer.config.defaults || projectLayer && projectLayer.config.defaults) {
    config.defaults = defaults;
  }
  config.roles = roles;
  config.fallbacks = { opencode: fallbackMap };

  const validation = validateConfigV2(config);
  if (!validation.valid) {
    const first = validation.errors[0];
    throw new AgentConfigV2Error(first.code, first.message, { path: first.path, details: first });
  }
  const legacyDiagnostics = [
    ...((globalLayer && globalLayer.diagnostics) || []).map(entry => ({ ...entry, layer: 'global' })),
    ...((projectLayer && projectLayer.diagnostics) || []).map(entry => ({ ...entry, layer: 'project' })),
  ];
  const legacyErrors = legacyDiagnostics.filter(entry => entry && entry.severity === 'error');
  return {
    config,
    sources,
    warnings,
    legacyDiagnostics,
    canonicalUsable: legacyErrors.length === 0,
    legacyAmbiguity: {
      errorCount: legacyErrors.length,
      codes: [...new Set(legacyErrors.map(entry => entry.code).filter(Boolean))],
    },
    layers: {
      global: globalLayer ? { version: globalLayer.version, file: globalLayer.file, counts: globalLayer.counts } : null,
      project: projectLayer ? { version: projectLayer.version, file: projectLayer.file, counts: projectLayer.counts } : null,
    },
    paths,
  };
}

function providerOf(model) {
  if (typeof model !== 'string' || model.trim() === '') return null;
  const slash = model.indexOf('/');
  return slash === -1 ? null : model.slice(0, slash);
}

function catalogueFor(runtimeCatalog, runtime) {
  if (!runtimeCatalog || typeof runtimeCatalog !== 'object') return null;
  const entry = runtimeCatalog[runtime];
  return entry && typeof entry === 'object' ? entry : null;
}

function catalogueHasModel(catalogue, model) {
  if (!catalogue || catalogue.models === undefined) return null;
  if (Array.isArray(catalogue.models)) return catalogue.models.includes(model);
  if (isPlainObject(catalogue.models)) return Object.prototype.hasOwnProperty.call(catalogue.models, model);
  return false;
}

function catalogueModelEntry(catalogue, model) {
  if (!catalogue || catalogue.models === undefined) return null;
  if (Array.isArray(catalogue.models)) return { variants: Array.isArray(catalogue.variants) ? catalogue.variants : null };
  if (isPlainObject(catalogue.models)) return isPlainObject(catalogue.models[model]) ? catalogue.models[model] : null;
  return null;
}

function resolveOpenCodeFallback({ runtime, model, primaryModel = undefined, fallbacks = {}, runtimeCatalog = null } = {}) {
  if (runtime !== 'opencode') {
    return {
      configured: false,
      excluded: true,
      runtime,
      status: 'EXCLUDED_EXTERNAL_RUNTIME',
      message: 'Centralized fallback applies only to OpenCode; external runtimes are excluded.',
    };
  }
  const actualPrimary = primaryModel === undefined ? model : primaryModel;
  if (typeof actualPrimary !== 'string' || actualPrimary.trim() === '') {
    return {
      configured: false,
      excluded: false,
      status: 'PRIMARY_MODEL_INHERITED',
      message: 'Primary model is inherited/null; caller must supply the actual OpenCode-selected primary model to consult fallbacks.opencode.',
    };
  }
  const key = actualPrimary.trim();
  const map = fallbacks && isPlainObject(fallbacks.opencode) ? fallbacks.opencode : {};
  const target = Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null;
  if (!target) {
    return {
      configured: false,
      excluded: false,
      key,
      status: 'MISSING',
      message: `No centralized fallback is configured for primary model "${key}"; no switch.`,
    };
  }
  const targetModel = typeof target.model === 'string' ? target.model.trim() : '';
  const targetVariant = target.variant === undefined ? null : target.variant;
  const primaryProvider = providerOf(key);
  const targetProvider = providerOf(targetModel);
  if (primaryProvider === null || targetProvider === null || primaryProvider !== targetProvider) {
    return {
      configured: true,
      excluded: false,
      key,
      target: { model: targetModel, variant: targetVariant },
      status: 'REFUSED',
      code: 'ROUTING_FALLBACK_CROSS_PROVIDER',
      message: `Fallback candidate "${targetModel}" is not provably the same provider as primary "${key}"; refused.`,
    };
  }
  const catalogue = catalogueFor(runtimeCatalog, 'opencode');
  const known = catalogueHasModel(catalogue, targetModel);
  if (known === false) {
    return {
      configured: true,
      excluded: false,
      key,
      target: { model: targetModel, variant: targetVariant },
      status: 'REFUSED',
      code: 'ROUTING_FALLBACK_INVALID',
      message: `Fallback model "${targetModel}" is absent from the supplied OpenCode catalogue; no switch.`,
    };
  }
  if (known === true && targetVariant !== null) {
    const entry = catalogueModelEntry(catalogue, targetModel);
    const variants = entry && Array.isArray(entry.variants) ? entry.variants : (Array.isArray(catalogue.variants) ? catalogue.variants : null);
    if (variants && !variants.includes(targetVariant)) {
      return {
        configured: true,
        excluded: false,
        key,
        target: { model: targetModel, variant: targetVariant },
        status: 'REFUSED',
        code: 'ROUTING_FALLBACK_INVALID',
        message: `Fallback variant "${targetVariant}" is absent for "${targetModel}"; no switch.`,
      };
    }
  }
  if (known === true) {
    const entry = catalogueModelEntry(catalogue, targetModel);
    if (entry && entry.available === false) {
      return {
        configured: true,
        excluded: false,
        key,
        target: { model: targetModel, variant: targetVariant },
        status: 'REFUSED',
        code: 'ROUTING_FALLBACK_UNAVAILABLE',
        message: `Fallback model "${targetModel}" is marked unavailable in the catalogue; no switch.`,
      };
    }
  }
  return {
    configured: true,
    excluded: false,
    key,
    target: { model: targetModel, variant: targetVariant },
    status: known === true ? 'VALID' : 'VALID_SEMANTIC_ONLY',
    sameProvider: true,
    maxAttempts: 1,
    message: known === true
      ? 'Same-provider fallback candidate is structurally and catalogue valid.'
      : 'Same-provider fallback candidate is structurally valid; model existence is not proven without a runtime catalogue.',
  };
}

function resolveRole({
  role,
  currentRuntime = 'opencode',
  knownRoles = CANONICAL_ROLES,
  homeDir = os.homedir(),
  projectRoot = process.cwd(),
  env = process.env,
  runtimeCatalog = null,
  config = null,
  sources = null,
  warnings = null,
  legacyDiagnostics = null,
  primaryModel = undefined,
} = {}) {
  if (!HOST_CURRENT_RUNTIMES.includes(currentRuntime)) {
    throw new AgentConfigV2Error('RUNTIME_UNKNOWN', `Unsupported current runtime "${currentRuntime}" (expected ${HOST_CURRENT_RUNTIMES.join(' or ')}).`);
  }
  if (typeof role !== 'string' || !ROLE_PATTERN.test(role)) {
    throw new AgentConfigV2Error('ROLE_UNKNOWN', `Invalid agent role id "${role}".`, { path: '/role' });
  }
  const vocabulary = Array.isArray(knownRoles) && knownRoles.length > 0 ? knownRoles : CANONICAL_ROLES;
  if (!vocabulary.includes(role)) {
    throw new AgentConfigV2Error('ROLE_UNKNOWN', `Unknown agent role "${role}".`, { path: '/role' });
  }
  let loaded;
  if (config) {
    const validation = validateConfigV2(config);
    if (!validation.valid) {
      const first = validation.errors[0];
      throw new AgentConfigV2Error(first.code, first.message, { path: first.path, details: first });
    }
    loaded = {
      config,
      sources: Array.isArray(sources) ? sources : [],
      warnings: Array.isArray(warnings) ? warnings : [],
      legacyDiagnostics: Array.isArray(legacyDiagnostics) ? legacyDiagnostics : [],
    };
  } else {
    loaded = loadConfigV2({ homeDir, projectRoot, env });
  }
  const entry = (loaded.config.roles && loaded.config.roles[role]) || loaded.config.defaults || BUILTIN_ROLE;
  const runtimeRaw = entry.runtime === undefined ? 'current' : entry.runtime;
  const runtime = runtimeRaw === 'current' ? currentRuntime : runtimeRaw;
  const model = entry.model === undefined ? null : entry.model;
  const variant = entry.variant === undefined ? null : entry.variant;
  const diagnostics = [];
  const applicableLegacyErrors = (loaded.legacyDiagnostics || [])
    .filter(entry => entry && entry.severity === 'error' && (entry.role === role || entry.role === 'defaults'))
    .map(entry => ({
      code: entry.code || 'LEGACY_CONFIG_AMBIGUOUS',
      severity: 'error',
      message: `Legacy v1 configuration for role "${entry.role}" field "${entry.field}" remains unresolved and is not silently reinterpreted: ${entry.disposition || 'ambiguous legacy semantics'}`,
      legacy: {
        role: entry.role,
        field: entry.field,
        legacyValue: entry.legacyValue,
        layer: entry.layer ?? null,
      },
    }));
  diagnostics.push(...applicableLegacyErrors);

  const capabilityEntry = RUNTIME_CAPABILITY[runtime] || null;
  if (!capabilityEntry) {
    diagnostics.push({
      code: 'ROUTING_RUNTIME_UNKNOWN',
      severity: 'error',
      message: `Resolved runtime "${runtime}" is not recognized.`,
    });
  }

  if (variant !== null && model === null) {
    diagnostics.push({
      code: 'ROUTING_VARIANT_WITHOUT_MODEL',
      severity: 'error',
      message: `Role "${role}" requests variant "${variant}" without a model; explicit variant is not silently dropped.`,
    });
  }
  if (runtime === 'antigravity-cli' && variant !== null) {
    diagnostics.push({
      code: 'ROUTING_VARIANT_UNKNOWN',
      severity: 'error',
      message: `Role "${role}" requests variant "${variant}", but antigravity-cli encodes the reasoning tier in the model id; variant must be null.`,
    });
  }

  const catalogue = catalogueFor(runtimeCatalog, runtime);
  const knownModel = model === null ? null : catalogueHasModel(catalogue, model);
  if (model !== null) {
    if (knownModel === false) {
      diagnostics.push({
        code: 'ROUTING_MODEL_UNKNOWN',
        severity: 'error',
        message: `Configured model "${model}" is absent from the supplied "${runtime}" catalogue; only model:null inherits.`,
      });
    } else if (knownModel === true) {
      const entryMeta = catalogueModelEntry(catalogue, model);
      if (entryMeta && entryMeta.available === false) {
        diagnostics.push({
          code: 'ROUTING_MODEL_UNAVAILABLE',
          severity: 'error',
          message: `Configured model "${model}" is marked unavailable in the supplied "${runtime}" catalogue.`,
        });
      }
      if (variant !== null && runtime !== 'antigravity-cli') {
        const variants = entryMeta && Array.isArray(entryMeta.variants)
          ? entryMeta.variants
          : (Array.isArray(catalogue.variants) ? catalogue.variants : null);
        if (variants && !variants.includes(variant)) {
          diagnostics.push({
            code: 'ROUTING_VARIANT_UNKNOWN',
            severity: 'error',
            message: `Configured variant "${variant}" is absent from the supplied catalogue for "${model}".`,
          });
        } else if (!variants) {
          diagnostics.push({
            code: 'ROUTING_VARIANT_CATALOGUE_MISSING',
            severity: 'warning',
            message: `Variant capability for "${model}" is unverified; no variant catalogue was supplied.`,
          });
        }
      }
    } else {
      diagnostics.push({
        code: 'ROUTING_MODEL_CATALOGUE_MISSING',
        severity: 'warning',
        message: `Model/provider availability for "${model}" is unverified; no "${runtime}" catalogue was supplied.`,
      });
    }
  } else if (variant === null && catalogue === null) {
    diagnostics.push({
      code: 'ROUTING_CATALOGUE_MISSING',
      severity: 'warning',
      message: `No "${runtime}" runtime catalogue was supplied; effective model/variant stay unverified.`,
    });
  }
  if (variant !== null && runtime !== 'antigravity-cli' && knownModel !== true && catalogue !== null) {
    const topVariants = Array.isArray(catalogue.variants) ? catalogue.variants : null;
    if (topVariants && !topVariants.includes(variant)
        && !diagnostics.some(entry => entry.code === 'ROUTING_VARIANT_UNKNOWN')) {
      diagnostics.push({
        code: 'ROUTING_VARIANT_UNKNOWN',
        severity: 'error',
        message: `Configured variant "${variant}" is absent from the supplied "${runtime}" catalogue.`,
      });
    }
  }

  if (runtime === 'antigravity-cli' && (model !== null || variant !== null)) {
    diagnostics.push({
      code: 'ROUTING_MODEL_APPLICATION_UNVERIFIED',
      severity: 'warning',
      message: 'Explicit model/variant application for antigravity-cli is not established in this slice; effective values stay unverified.',
    });
  }

  const fallback = resolveOpenCodeFallback({
    runtime,
    model,
    primaryModel,
    fallbacks: loaded.config.fallbacks,
    runtimeCatalog,
  });

  let modelApplication = 'inherit';
  if (model !== null || variant !== null) {
    if (runtime === 'opencode') modelApplication = 'not-applied-by-fixture';
    else if (runtime === 'antigravity-cli') modelApplication = 'UNVERIFIED_NOT_ESTABLISHED';
    else if (runtime === 'codebuddy-cli') modelApplication = 'APPLIED_VIA_ADAPTER';
    else if (runtime === 'freepi-cli') modelApplication = 'APPLIED_VIA_ADAPTER';
    else modelApplication = 'NOT_IMPLEMENTED';
  }

  return {
    role,
    runtime,
    runtimeRaw,
    model,
    variant,
    inherit: model === null && variant === null,
    requested: { model, variant },
    actualPrimaryModel: runtime === 'opencode' ? (primaryModel === undefined ? model : primaryModel) : null,
    capability: {
      configured: { runtime: runtimeRaw, model, variant },
      schemaValid: true,
      runtimeRecognized: Boolean(capabilityEntry),
      supported: capabilityEntry ? capabilityEntry.supported : false,
      availability: capabilityEntry ? capabilityEntry.availability : 'unknown',
      executionKind: capabilityEntry ? capabilityEntry.executionKind : 'unsupported',
      effective: 'unverified',
      modelApplication,
      unverifiedFields: ['effectiveModel', 'effectiveVariant', 'effectiveSession'],
    },
    fallback,
    diagnostics,
    sources: loaded.sources || [],
    warnings: loaded.warnings || [],
    legacyDiagnostics: loaded.legacyDiagnostics || [],
  };
}

function runtimeCapabilityReport(resolution) {
  if (!resolution || typeof resolution !== 'object') {
    throw new TypeError('runtimeCapabilityReport requires a resolved role');
  }
  return {
    role: resolution.role,
    configured: resolution.capability.configured,
    schemaValid: resolution.capability.schemaValid,
    supported: resolution.capability.supported,
    available: resolution.capability.availability,
    effective: resolution.capability.effective,
    unverifiedFields: [...resolution.capability.unverifiedFields],
    executionKind: resolution.capability.executionKind,
  };
}

function validateCanonicalConfig(config, { knownRoles = CANONICAL_ROLES } = {}) {
  const syntax = validateConfigV2(config);
  const catalogue = validateRoleCatalogue(config && config.roles, { knownRoles });
  const diagnostics = [...syntax.errors, ...catalogue.diagnostics];
  return {
    valid: syntax.valid && catalogue.valid,
    errors: syntax.errors,
    diagnostics,
    catalogue,
  };
}

module.exports = {
  AgentConfigV2Error,
  BUILTIN_ROLE,
  CANONICAL_RUNTIMES,
  HOST_CURRENT_RUNTIMES,
  RUNTIME_CAPABILITY,
  V2_SCHEMA_PATH,
  agentConfigPaths,
  loadConfigV2,
  providerOf,
  resolveOpenCodeFallback,
  resolveRole,
  runtimeCapabilityReport,
  validateCanonicalConfig,
  validateConfigV2,
};
