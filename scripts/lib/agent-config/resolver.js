'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const schemaCache = require('./schema-cache');
const { stripJsonc } = require('../jsonc');
const { RUNTIMES } = require('../../agent-routing/runtime-vocabulary');

const SCHEMA_PATH = path.join(__dirname, '..', '..', '..', 'schemas', 'agent-config.schema.json');
const V2_SCHEMA_PATH = path.join(__dirname, '..', '..', '..', 'schemas', 'agent-config-v2.schema.json');

/**
 * Validators follow the schema files on disk (see ./schema-cache.js): a runtime
 * added to the schema is accepted without restarting the host process, and a
 * broken schema raises instead of silently reusing the previous vocabulary.
 */
function validatorFor(schemaPath) {
  try {
    return { ok: true, validate: schemaCache.getValidator(schemaPath) };
  } catch (error) {
    return { ok: false, error };
  }
}

const FIELDS = Object.freeze(['runtime', 'model', 'variant', 'delegation', 'modelPolicy', 'fallback']);
const V2_FIELDS = Object.freeze(['runtime', 'model', 'variant']);
const V2_RUNTIMES = Object.freeze(['opencode', 'antigravity-cli', 'codebuddy-cli', 'freepi-cli']);
const ROLE_PATTERN = /^[a-z][a-z0-9-]*$/;
const BUILTIN_DEFAULTS = Object.freeze({
  runtime: 'current',
  model: null,
  variant: null,
  delegation: 'native',
  modelPolicy: 'inherit',
  fallback: null,
});

class AgentConfigError extends Error {
  constructor(code, message, { file = null, path: location = '' } = {}) {
    super(message);
    this.name = 'AgentConfigError';
    this.code = code;
    this.file = file;
    this.path = location;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function errorForAjv(issue, file) {
  const location = typeof issue.instancePath === 'string' ? issue.instancePath : '';
  let code = 'CONFIG_SCHEMA_INVALID';
  if (
    (issue.keyword === 'required' && issue.params && issue.params.missingProperty === 'version')
    || location === '/version'
  ) {
    code = 'CONFIG_VERSION_UNSUPPORTED';
  }
  const property = issue.params && (issue.params.additionalProperty
    || issue.params.propertyName
    || issue.params.missingProperty);
  const detail = property ? ` property "${property}"` : '';
  return new AgentConfigError(
    code,
    `Invalid agent configuration${file ? ` in ${file}` : ''} at ${location || '/'}: `
      + `[${issue.keyword}]${detail} ${issue.message}`,
    { file, path: location },
  );
}

function validateAgentConfig(value, { source = null } = {}) {
  const loaded = validatorFor(SCHEMA_PATH);
  if (!loaded.ok) {
    return { valid: false, errors: [new AgentConfigError('CONFIG_SCHEMA_UNAVAILABLE', loaded.error.message, { file: source, path: '/' })] };
  }
  const valid = loaded.validate(value);
  if (valid) return { valid: true, errors: [] };
  const errors = (loaded.validate.errors || []).map(issue => errorForAjv(issue, source));
  return { valid: false, errors };
}

/**
 * Strict canonical v2 validation. v1 remains validated by the untouched v1
 * schema/validator above; this never accepts legacy role fields in a v2 file.
 */
function validateAgentConfigV2(value, { source = null } = {}) {
  const loaded = validatorFor(V2_SCHEMA_PATH);
  if (!loaded.ok) {
    return {
      valid: false,
      errors: [new AgentConfigError('CONFIG_SCHEMA_UNAVAILABLE', loaded.error.message, { file: source, path: '/' })],
    };
  }
  const valid = loaded.validate(value);
  if (valid) return { valid: true, errors: [] };
  const errors = (loaded.validate.errors || []).map(issue => errorForAjv(issue, source));
  return { valid: false, errors };
}

function validateConfigForVersion(value, version, options = {}) {
  return version === 2 ? validateAgentConfigV2(value, options) : validateAgentConfig(value, options);
}

function readConfigFile(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new AgentConfigError('CONFIG_IO_ERROR', `Cannot read ${file}: ${error.message}`, { file });
  }
  let value;
  try {
    value = JSON.parse(stripJsonc(text));
  } catch (error) {
    throw new AgentConfigError('CONFIG_JSONC_INVALID', `Invalid JSONC in ${file}: ${error.message}`, { file });
  }
  if (!isPlainObject(value)) {
    throw new AgentConfigError('CONFIG_NOT_OBJECT', `Invalid ${file}: expected a JSON object`, { file });
  }
  const version = value.version === 2 ? 2 : 1;
  const result = validateConfigForVersion(value, version, { source: file });
  if (!result.valid) throw result.errors[0];
  return { value, file, version };
}

function applyFields(target, fields, layer, file, sources, role = null, allowed = FIELDS) {
  if (!isPlainObject(fields)) return;
  for (const field of allowed) {
    if (!Object.hasOwn(fields, field)) continue;
    target[field] = fields[field];
    sources.push({ layer, path: file, field, ...(role ? { role } : {}) });
  }
}

function v2DelegationFor(runtime) {
  if (runtime === 'antigravity-cli') return 'herdr';
  if (runtime === 'opencode') return 'native';
  return 'none';
}

function mergeFallbacks(target, source, layer, file, sources) {
  if (!isPlainObject(source) || !isPlainObject(source.opencode)) return;
  target.opencode = isPlainObject(target.opencode) ? target.opencode : {};
  for (const [primaryModel, targetEntry] of Object.entries(source.opencode)) {
    target.opencode[primaryModel] = targetEntry;
    sources.push({ layer, path: file, field: 'fallbacks.opencode', primaryModel });
  }
}

function agentConfigPaths({ homeDir = os.homedir(), projectRoot = process.cwd(), env = process.env } = {}) {
  if (env.XDG_CONFIG_HOME && !path.isAbsolute(env.XDG_CONFIG_HOME)) {
    throw new AgentConfigError('CONFIG_HOME_INVALID', 'XDG_CONFIG_HOME must be an absolute path.', { path: '/XDG_CONFIG_HOME' });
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

function loadAgentConfig({ homeDir = os.homedir(), projectRoot = process.cwd(), env = process.env } = {}) {
  const paths = agentConfigPaths({ homeDir, projectRoot, env });
  const globalPath = paths.globalPath;
  const projectPath = paths.projectPath;
  const globalConfig = readConfigFile(globalPath);
  const projectConfig = readConfigFile(projectPath);
  const hasV2 = Boolean((globalConfig && globalConfig.version === 2) || (projectConfig && projectConfig.version === 2));
  const sources = (hasV2 ? V2_FIELDS : FIELDS).map(field => ({ layer: 'builtin', path: null, field }));
  if (hasV2) sources.push({ layer: 'builtin', path: null, field: 'fallbacks.opencode' });
  const warnings = [];
  if (!globalConfig && !projectConfig) warnings.push('no unified configuration');

  const fieldsFor = layer => (layer && layer.version === 2 ? V2_FIELDS : FIELDS);
  const defaults = { ...BUILTIN_DEFAULTS };
  applyFields(defaults, globalConfig && globalConfig.value.defaults, 'global-defaults', globalPath, sources, null, fieldsFor(globalConfig));
  applyFields(defaults, projectConfig && projectConfig.value.defaults, 'project-defaults', projectPath, sources, null, fieldsFor(projectConfig));

  const roleNames = new Set([
    ...Object.keys((globalConfig && globalConfig.value.roles) || {}),
    ...Object.keys((projectConfig && projectConfig.value.roles) || {}),
  ]);
  const roles = {};
  for (const role of roleNames) {
    const resolved = { ...BUILTIN_DEFAULTS };
    applyFields(resolved, globalConfig && globalConfig.value.defaults, 'global-defaults', globalPath, sources, role, fieldsFor(globalConfig));
    applyFields(resolved, projectConfig && projectConfig.value.defaults, 'project-defaults', projectPath, sources, role, fieldsFor(projectConfig));
    applyFields(
      resolved,
      globalConfig && globalConfig.value.roles && globalConfig.value.roles[role],
      'global-role',
      globalPath,
      sources,
      role,
      fieldsFor(globalConfig),
    );
    applyFields(
      resolved,
      projectConfig && projectConfig.value.roles && projectConfig.value.roles[role],
      'project-role',
      projectPath,
      sources,
      role,
      fieldsFor(projectConfig),
    );
    roles[role] = resolved;
  }

  if (!hasV2) {
    return {
      config: { version: 1, defaults, roles },
      sources,
      warnings,
    };
  }

  const fallbacks = { opencode: {} };
  for (const layer of [globalConfig, projectConfig]) {
    if (!layer || layer.version !== 2) continue;
    mergeFallbacks(fallbacks, layer.value.fallbacks, layer === globalConfig ? 'global' : 'project', layer.file, sources);
  }
  const v2Defaults = {
    runtime: defaults.runtime,
    model: defaults.model,
    variant: defaults.variant,
  };
  const v2Roles = {};
  for (const [role, value] of Object.entries(roles)) {
    v2Roles[role] = { runtime: value.runtime, model: value.model, variant: value.variant };
  }
  const hasDefaults = [globalConfig, projectConfig].some(layer => layer && isPlainObject(layer.value.defaults));
  return {
    config: {
      version: 2,
      ...(hasDefaults ? { defaults: v2Defaults } : {}),
      roles: v2Roles,
      fallbacks,
    },
    sources,
    warnings,
  };
}

function resolveAgentConfig({
  role,
  currentRuntime,
  knownRoles = [],
  homeDir = os.homedir(),
  projectRoot = process.cwd(),
  env = process.env,
} = {}) {
  if (!RUNTIMES.includes(currentRuntime)) {
    throw new AgentConfigError(
      'RUNTIME_UNKNOWN',
      `Unsupported current runtime "${currentRuntime}" (expected ${RUNTIMES.join(' or ')}).`,
    );
  }
  if (typeof role !== 'string' || !ROLE_PATTERN.test(role)) {
    throw new AgentConfigError('ROLE_UNKNOWN', `Invalid agent role id "${role}".`, { path: '/role' });
  }
  const loaded = loadAgentConfig({ homeDir, projectRoot, env });
  const declared = Object.hasOwn(loaded.config.roles, role);
  const known = Array.isArray(knownRoles) && knownRoles.includes(role);
  // A supplied vocabulary is authoritative: being declared in a config file is
  // not proof that the role exists in the caller's role set.
  const vocabularySupplied = Array.isArray(knownRoles) && knownRoles.length > 0;
  if (vocabularySupplied ? !known : !declared && !known) {
    throw new AgentConfigError('ROLE_UNKNOWN', `Unknown agent role "${role}".`, { path: '/role' });
  }
  const fallbackRole = declared ? loaded.config.roles[role] : loaded.config.defaults;
  const resolved = fallbackRole ? { ...fallbackRole } : { runtime: 'current', model: null, variant: null };
  const runtime = resolved.runtime === 'current' ? currentRuntime : resolved.runtime;
  const delegation = loaded.config.version === 2
    ? v2DelegationFor(runtime)
    : (resolved.delegation === undefined ? 'native' : resolved.delegation);
  const sources = loaded.sources.filter(entry => entry.role === undefined || entry.role === role);
  return {
    role,
    runtime,
    model: resolved.model === undefined ? null : resolved.model,
    variant: resolved.variant === undefined ? null : resolved.variant,
    delegation,
    modelPolicy: resolved.modelPolicy === undefined ? 'inherit' : resolved.modelPolicy,
    fallback: resolved.fallback === undefined ? null : resolved.fallback,
    requiresOwnerOptIn: delegation === 'herdr',
    authorizedToDispatch: false,
    sources,
    warnings: loaded.warnings,
  };
}

module.exports = {
  AgentConfigError,
  RUNTIMES,
  schemaCache,
  agentConfigPaths,
  loadAgentConfig,
  resolveAgentConfig,
  validateAgentConfig,
  validateAgentConfigV2,
  validateEffectiveConfig,
};

function providerOfModel(model) {
  if (typeof model !== 'string' || model.trim() === '') return null;
  const slash = model.indexOf('/');
  return slash === -1 ? null : model.slice(0, slash);
}

// Optional caller-owned catalogue: no native configuration/auth reads or dispatch authority.
function validateEffectiveConfig({ config, sources = [], currentRuntime, runtimeCatalog = null } = {}) {
  const isV2 = config && config.version === 2;
  const syntax = validateConfigForVersion(config, isV2 ? 2 : 1);
  const diagnostics = syntax.errors.map(error => ({ code: error.code, severity: 'error',
    file: error.file, path: error.path, message: error.message }));
  if (!syntax.valid) return { valid: false, diagnostics, authorizedToDispatch: false };
  const entries = [['defaults', config.defaults || {}], ...Object.entries(config.roles || {})];
  for (const [role, value] of entries) {
    const runtime = value.runtime === 'current' || !value.runtime ? currentRuntime : value.runtime;
    const location = role === 'defaults' ? '/defaults' : `/roles/${role}`;
    const add = (code, severity, message) => diagnostics.push({ code, severity, path: location,
      file: sources.filter(s => s.role === role || (!s.role && role === 'defaults')).at(-1)?.path || null, message });
    const runtimeAllowed = isV2 ? V2_RUNTIMES.includes(runtime) : RUNTIMES.includes(runtime);
    if (!runtimeAllowed) {
      add('CONFIG_RUNTIME_UNKNOWN', 'error', 'Supply a supported current runtime.');
      continue;
    }
    if (runtime === 'antigravity-cli' && value.variant !== null && value.variant !== undefined) {
      add('CONFIG_VARIANT_UNKNOWN', 'error', 'antigravity-cli encodes the reasoning tier in the model id; variant must be null.');
    }
    const catalog = runtimeCatalog && runtimeCatalog[runtime];
    const catalogueKnown = Boolean(catalog && catalog.models);
    if (!catalogueKnown) {
      add('CONFIG_CATALOGUE_MISSING', 'warning', 'Model/provider availability is unverified; supply a runtime catalogue.');
    }
    const hasModel = id => catalogueKnown
      && (Array.isArray(catalog.models) ? catalog.models.includes(id) : Object.hasOwn(catalog.models, id));
    const entryFor = id => (Array.isArray(catalog.models) ? { variants: catalog.variants } : catalog.models[id]);
    // A declared fallback is validated on its own terms, whether or not the
    // primary model is available. A null variant is legal (the model's default);
    // a declared one must exist.
    if (value.fallback) {
      const fallback = isPlainObject(value.fallback) ? value.fallback : {};
      const fallbackModel = typeof fallback.model === 'string' && fallback.model ? fallback.model : null;
      const fallbackVariant = typeof fallback.variant === 'string' && fallback.variant ? fallback.variant : null;
      if (!fallbackModel) {
        add('CONFIG_FALLBACK_INCOMPLETE', 'error', 'fallback.model is required.');
      } else if (!catalogueKnown) {
        // The fallback structure is checked on its own; only availability needs
        // the catalogue, and the missing-catalogue warning already says so.
      } else if (!hasModel(fallbackModel)) {
        add('CONFIG_MODEL_FALLBACK_UNKNOWN', 'error', `Fallback model "${fallbackModel}" is absent from the runtime catalogue.`);
      } else {
        const fallbackEntry = entryFor(fallbackModel);
        if (fallbackEntry && fallbackEntry.available === false) {
          add('CONFIG_PROVIDER_FALLBACK_UNAVAILABLE', 'warning', 'Fallback model "' + fallbackModel + '" provider is unavailable.');
        }
        const fallbackVariants = fallbackEntry && Array.isArray(fallbackEntry.variants) ? fallbackEntry.variants : null;
        if (fallbackVariant !== null && fallbackVariants && !fallbackVariants.includes(fallbackVariant)) {
          add('CONFIG_VARIANT_FALLBACK_UNKNOWN', 'error', `Fallback variant "${fallbackVariant}" is absent from the catalogue for "${fallbackModel}".`);
        }
      }
    }
    if (!value.model || !catalogueKnown) continue; // null inherits; without a catalogue only structure was checkable.
    if (!hasModel(value.model)) {
      // Only model:null inherits. An explicit unavailable model is an error, not
      // a candidate for any declared fallback.
      add('CONFIG_MODEL_UNAVAILABLE', 'error',
        'Configured model is absent from the supplied runtime catalogue; only model:null inherits the host model.');
      continue;
    }
    const model = entryFor(value.model);
    if (!model || typeof model !== 'object') {
      add('CONFIG_CATALOGUE_INVALID', 'error', 'Supplied model catalogue metadata must be an object.');
      continue;
    }
    if (model.available === false) add('CONFIG_PROVIDER_UNAVAILABLE', 'warning', 'Configured model provider is unavailable.');
    if (value.variant && runtime !== 'antigravity-cli' && Array.isArray(model.variants) && !model.variants.includes(value.variant)) {
      add('CONFIG_VARIANT_UNKNOWN', 'error', 'Configured variant is absent from the supplied model catalogue.');
    }
  }
  if (isV2) validateCentralFallbacks({ config, sources, runtimeCatalog, diagnostics, addDiagnostic: (code, severity, message) => diagnostics.push({
    code, severity, path: '/fallbacks/opencode', file: sources.filter(s => s.field === 'fallbacks.opencode').at(-1)?.path || null, message,
  }), hasModel: (id) => {
    const catalog = runtimeCatalog && runtimeCatalog.opencode;
    if (!catalog || !catalog.models) return null;
    return Array.isArray(catalog.models) ? catalog.models.includes(id) : Object.hasOwn(catalog.models, id);
  }, entryFor: (id) => {
    const catalog = runtimeCatalog && runtimeCatalog.opencode;
    if (!catalog || !catalog.models) return null;
    return Array.isArray(catalog.models) ? { variants: catalog.variants } : catalog.models[id];
  }, catalogueKnown: Boolean(runtimeCatalog && runtimeCatalog.opencode && runtimeCatalog.opencode.models) });
  return { valid: !diagnostics.some(d => d.severity === 'error'), diagnostics, authorizedToDispatch: false };
}

function validateCentralFallbacks({ config, addDiagnostic, hasModel, entryFor, catalogueKnown }) {
  const map = config.fallbacks && isPlainObject(config.fallbacks.opencode) ? config.fallbacks.opencode : {};
  for (const [primaryModel, target] of Object.entries(map)) {
    if (!isPlainObject(target) || typeof target.model !== 'string' || target.model.trim() === '') {
      addDiagnostic('CONFIG_FALLBACK_INCOMPLETE', 'error', `Central fallback for "${primaryModel}" requires fallback.model.`);
      continue;
    }
    const targetModel = target.model.trim();
    const targetVariant = target.variant === undefined || target.variant === null ? null : target.variant;
    const primaryProvider = providerOfModel(primaryModel);
    const targetProvider = providerOfModel(targetModel);
    if (primaryProvider === null || targetProvider === null || primaryProvider !== targetProvider) {
      addDiagnostic('CONFIG_FALLBACK_CROSS_PROVIDER', 'error', `Central fallback target "${targetModel}" is not provably same-provider as primary "${primaryModel}".`);
      continue;
    }
    const known = hasModel(targetModel);
    if (known === false) {
      addDiagnostic('CONFIG_MODEL_FALLBACK_UNKNOWN', 'error', `Fallback model "${targetModel}" is absent from the OpenCode runtime catalogue.`);
      continue;
    }
    if (known === true) {
      const entry = entryFor(targetModel);
      if (entry && entry.available === false) {
        addDiagnostic('CONFIG_PROVIDER_FALLBACK_UNAVAILABLE', 'warning', `Fallback model "${targetModel}" provider is unavailable.`);
      }
      const variants = entry && Array.isArray(entry.variants) ? entry.variants : null;
      if (targetVariant !== null && variants && !variants.includes(targetVariant)) {
        addDiagnostic('CONFIG_VARIANT_FALLBACK_UNKNOWN', 'error', `Fallback variant "${targetVariant}" is absent from the catalogue for "${targetModel}".`);
      }
    }
  }
}
