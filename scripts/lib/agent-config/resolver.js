'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Ajv = require('ajv');

const { stripJsonc } = require('../jsonc');
const { RUNTIMES } = require('../../agent-routing/runtime-vocabulary');

const SCHEMA_PATH = path.join(__dirname, '..', '..', '..', 'schemas', 'agent-config.schema.json');
const schema = require(SCHEMA_PATH);
const ajv = new Ajv({ allErrors: true, strict: false });
const validateSchema = ajv.compile(schema);

const FIELDS = Object.freeze(['runtime', 'model', 'variant', 'delegation', 'modelPolicy', 'fallback']);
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
  const valid = validateSchema(value);
  if (valid) return { valid: true, errors: [] };
  const errors = (validateSchema.errors || []).map(issue => errorForAjv(issue, source));
  return { valid: false, errors };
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
  const result = validateAgentConfig(value, { source: file });
  if (!result.valid) throw result.errors[0];
  return { value, file };
}

function applyFields(target, fields, layer, file, sources, role = null) {
  if (!isPlainObject(fields)) return;
  for (const field of FIELDS) {
    if (!Object.hasOwn(fields, field)) continue;
    target[field] = fields[field];
    sources.push({ layer, path: file, field, ...(role ? { role } : {}) });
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
  const sources = FIELDS.map(field => ({ layer: 'builtin', path: null, field }));
  const warnings = [];
  if (!globalConfig && !projectConfig) warnings.push('no unified configuration');

  const defaults = { ...BUILTIN_DEFAULTS };
  applyFields(defaults, globalConfig && globalConfig.value.defaults, 'global-defaults', globalPath, sources);
  applyFields(defaults, projectConfig && projectConfig.value.defaults, 'project-defaults', projectPath, sources);

  const roleNames = new Set([
    ...Object.keys((globalConfig && globalConfig.value.roles) || {}),
    ...Object.keys((projectConfig && projectConfig.value.roles) || {}),
  ]);
  const roles = {};
  for (const role of roleNames) {
    const resolved = { ...BUILTIN_DEFAULTS };
    applyFields(resolved, globalConfig && globalConfig.value.defaults, 'global-defaults', globalPath, sources, role);
    applyFields(resolved, projectConfig && projectConfig.value.defaults, 'project-defaults', projectPath, sources, role);
    applyFields(
      resolved,
      globalConfig && globalConfig.value.roles && globalConfig.value.roles[role],
      'global-role',
      globalPath,
      sources,
      role,
    );
    applyFields(
      resolved,
      projectConfig && projectConfig.value.roles && projectConfig.value.roles[role],
      'project-role',
      projectPath,
      sources,
      role,
    );
    roles[role] = resolved;
  }

  return {
    config: { version: 1, defaults, roles },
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
  const resolved = declared ? { ...loaded.config.roles[role] } : { ...loaded.config.defaults };
  const runtime = resolved.runtime === 'current' ? currentRuntime : resolved.runtime;
  const sources = loaded.sources.filter(entry => entry.role === undefined || entry.role === role);
  return {
    role,
    runtime,
    model: resolved.model === undefined ? null : resolved.model,
    variant: resolved.variant === undefined ? null : resolved.variant,
    delegation: resolved.delegation === undefined ? 'native' : resolved.delegation,
    modelPolicy: resolved.modelPolicy === undefined ? 'inherit' : resolved.modelPolicy,
    fallback: resolved.fallback === undefined ? null : resolved.fallback,
    requiresOwnerOptIn: resolved.delegation === 'herdr',
    authorizedToDispatch: false,
    sources,
    warnings: loaded.warnings,
  };
}

module.exports = {
  AgentConfigError,
  RUNTIMES,
  agentConfigPaths,
  loadAgentConfig,
  resolveAgentConfig,
  validateAgentConfig,
  validateEffectiveConfig,
};

// Optional caller-owned catalogue: no native configuration/auth reads or dispatch authority.
function validateEffectiveConfig({ config, sources = [], currentRuntime, runtimeCatalog = null } = {}) {
  const syntax = validateAgentConfig(config);
  const diagnostics = syntax.errors.map(error => ({ code: error.code, severity: 'error',
    file: error.file, path: error.path, message: error.message }));
  if (!syntax.valid) return { valid: false, diagnostics, authorizedToDispatch: false };
  const entries = [['defaults', config.defaults || {}], ...Object.entries(config.roles || {})];
  for (const [role, value] of entries) {
    const runtime = value.runtime === 'current' || !value.runtime ? currentRuntime : value.runtime;
    const location = role === 'defaults' ? '/defaults' : `/roles/${role}`;
    const add = (code, severity, message) => diagnostics.push({ code, severity, path: location,
      file: sources.filter(s => s.role === role || (!s.role && role === 'defaults')).at(-1)?.path || null, message });
    if (!RUNTIMES.includes(runtime)) {
      add('CONFIG_RUNTIME_UNKNOWN', 'error', 'Supply a supported current runtime.');
      continue;
    }
    if (!value.model) continue; // null explicitly inherits the host model, not a lower ECC layer.
    const catalog = runtimeCatalog && runtimeCatalog[runtime];
    if (!catalog || !catalog.models) {
      add('CONFIG_CATALOGUE_MISSING', 'warning', 'Model/provider availability is unverified; supply a runtime catalogue.');
      continue;
    }
    const hasModel = id => (Array.isArray(catalog.models) ? catalog.models.includes(id) : Object.hasOwn(catalog.models, id));
    const present = hasModel(value.model);
    if (!present) {
      // Only model:null inherits the host model. An explicit model that is
      // unavailable is never a silent inheritance: it is an error unless a
      // complete, validated fallback is declared, and even then the fallback is
      // only a reported candidate, never applied by this diagnostic.
      const policy = value.modelPolicy || 'inherit';
      if (policy !== 'fallback') {
        add('CONFIG_MODEL_UNAVAILABLE', 'error',
          policy === 'strict'
            ? 'Configured model is absent from the supplied runtime catalogue (modelPolicy "strict").'
            : 'Configured model is absent from the supplied runtime catalogue; only model:null inherits the host model.');
      } else {
        const fallback = isPlainObject(value.fallback) ? value.fallback : null;
        const fallbackModel = fallback && typeof fallback.model === 'string' && fallback.model ? fallback.model : null;
        const fallbackVariant = fallback && typeof fallback.variant === 'string' && fallback.variant ? fallback.variant : null;
        if (!fallbackModel || !fallbackVariant) {
          add('CONFIG_FALLBACK_INCOMPLETE', 'error', 'modelPolicy "fallback" requires both fallback.model and fallback.variant.');
        } else if (!hasModel(fallbackModel)) {
          add('CONFIG_MODEL_FALLBACK_UNKNOWN', 'error', `Fallback model "${fallbackModel}" is absent from the runtime catalogue.`);
        } else {
          const fallbackEntry = Array.isArray(catalog.models) ? { variants: catalog.variants } : catalog.models[fallbackModel];
          const knownVariants = fallbackEntry && Array.isArray(fallbackEntry.variants) ? fallbackEntry.variants : null;
          if (knownVariants && !knownVariants.includes(fallbackVariant)) {
            add('CONFIG_VARIANT_FALLBACK_UNKNOWN', 'error', `Fallback variant "${fallbackVariant}" is absent from the catalogue for "${fallbackModel}".`);
          } else {
            add('CONFIG_MODEL_FALLBACK', 'warning', `Configured model "${value.model}" is unavailable; the declared fallback "${fallbackModel}" (variant "${fallbackVariant}") would be used. This diagnostic does not apply it.`);
          }
        }
      }
      continue;
    }
    const model = Array.isArray(catalog.models) ? { variants: catalog.variants } : catalog.models[value.model];
    if (!model || typeof model !== 'object') {
      add('CONFIG_CATALOGUE_INVALID', 'error', 'Supplied model catalogue metadata must be an object.');
      continue;
    }
    if (model.available === false) add('CONFIG_PROVIDER_UNAVAILABLE', 'warning', 'Configured model provider is unavailable.');
    if (value.variant && Array.isArray(model.variants) && !model.variants.includes(value.variant)) {
      add('CONFIG_VARIANT_UNKNOWN', 'error', 'Configured variant is absent from the supplied model catalogue.');
    }
  }
  return { valid: !diagnostics.some(d => d.severity === 'error'), diagnostics, authorizedToDispatch: false };
}
