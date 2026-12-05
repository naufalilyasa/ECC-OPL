'use strict';

// D2 — explicit, optional config initialization. This writes only a canonical
// version-1 scaffold plus a local copy of the schema it references. Existing
// owner configuration is never inspected for overwrite, modified or migrated,
// and native provider/auth/model configuration is never imported.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { assertWithinTrustedRoot } = require('../path-safety');

const { AgentConfigError, agentConfigPaths, RUNTIMES } = require('./resolver');

const SCOPES = Object.freeze(['global', 'project']);
const INIT_RUNTIMES = Object.freeze(['current', ...RUNTIMES]);
const SCHEMA_SOURCE = path.join(__dirname, '..', '..', '..', 'schemas', 'agent-config.schema.json');
const RELATIVE_SCHEMA = './schemas/agent-config.schema.json';

function scaffold(runtime) {
  return `${JSON.stringify({
    $schema: RELATIVE_SCHEMA,
    version: 1,
    defaults: { runtime, model: null, variant: null, delegation: 'native' },
    roles: {},
  }, null, 2)}\n`;
}

function writeExclusive(file, content) {
  try {
    fs.writeFileSync(file, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    return 'created';
  } catch (error) {
    if (error.code === 'EEXIST') return 'preserved';
    throw new AgentConfigError('CONFIG_IO_ERROR', `Cannot write ${file}: ${error.message}`, { file });
  }
}

function initializeAgentConfig({
  scope,
  runtime = 'current',
  homeDir = os.homedir(),
  projectRoot = process.cwd(),
  env = process.env,
  dryRun = false,
} = {}) {
  if (!SCOPES.includes(scope)) {
    throw new AgentConfigError('CONFIG_SCOPE_UNKNOWN', 'Supply a supported scope (global or project).', { path: '/scope' });
  }
  if (!INIT_RUNTIMES.includes(runtime)) {
    throw new AgentConfigError('CONFIG_RUNTIME_UNKNOWN', 'Supply a supported current runtime.', { path: '/runtime' });
  }

  const paths = agentConfigPaths({ homeDir, projectRoot, env });
  const configPath = scope === 'global' ? paths.globalPath : paths.projectPath;
  const root = path.dirname(configPath);
  const schemaPath = path.join(root, 'schemas', 'agent-config.schema.json');
  const base = { scope, runtime, configPath, schemaPath, dryRun: Boolean(dryRun), warnings: [] };
  const trustedRoot = scope === 'project' ? projectRoot : (env.XDG_CONFIG_HOME || path.join(homeDir, '.config'));
  assertWithinTrustedRoot(configPath, trustedRoot, 'initialize canonical config');
  assertWithinTrustedRoot(schemaPath, trustedRoot, 'initialize canonical schema');

  if (fs.existsSync(configPath)) {
    return { ...base, status: 'preserved', changed: false, schemaStatus: 'not-modified' };
  }
  if (dryRun) {
    return { ...base, status: 'planned', changed: false, schemaStatus: 'planned' };
  }

  fs.mkdirSync(path.dirname(schemaPath), { recursive: true });
  assertWithinTrustedRoot(schemaPath, trustedRoot, 'initialize canonical schema');
  let schemaStatus = 'reused';
  if (!fs.existsSync(schemaPath)) {
    const source = fs.readFileSync(SCHEMA_SOURCE, 'utf8');
    schemaStatus = writeExclusive(schemaPath, source);
  } else if (!fs.readFileSync(schemaPath).equals(fs.readFileSync(SCHEMA_SOURCE))) {
    schemaStatus = 'preserved';
    base.warnings.push({
      code: 'CONFIG_SCHEMA_PRESERVED',
      severity: 'warning',
      file: schemaPath,
      message: 'A different local schema already exists at the referenced path; it was preserved.',
    });
  }

  // Preserve a created schema on failure: another writer may now own its path.
  assertWithinTrustedRoot(configPath, trustedRoot, 'initialize canonical config');
  const status = writeExclusive(configPath, scaffold(runtime));
  if (status === 'preserved') {
    return { ...base, status: 'preserved', changed: false, schemaStatus: 'not-modified' };
  }

  return { ...base, status: 'created', changed: true, schemaStatus };
}

module.exports = { initializeAgentConfig, SCOPES, INIT_RUNTIMES, RELATIVE_SCHEMA };
