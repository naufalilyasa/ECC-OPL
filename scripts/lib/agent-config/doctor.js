'use strict';

/**
 * R6.1 doctor diagnostics for the canonical agent configuration.
 *
 * Read-only by construction: it resolves configuration, consults the routing
 * decision layer (which never dispatches), probes binary availability on PATH,
 * computes the native model projection without writing it, and reads version
 * surfaces. It never prints credentials, provider options or session content.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadAgentConfig, resolveAgentConfig, validateEffectiveConfig } = require('./resolver');
const { KNOWN_ROLES, MANAGED_DELEGATIONS } = require('../../agent-routing/decision');
const { planNativeProjection } = require('./native-projection');

const VERSION_SURFACES = Object.freeze([
  'VERSION',
  'package.json',
  'package-lock.json',
  '.opencode/package.json',
  '.claude-plugin/plugin.json',
  'plugins/ecc/.codex-plugin/plugin.json',
]);

function binaryOnPath(name, env = process.env) {
  const raw = typeof env.PATH === 'string' ? env.PATH : '';
  for (const dir of raw.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // not here; keep looking
    }
  }
  return null;
}

function dispatchBypassCandidates(repoRoot) {
  const dir = path.join(repoRoot, '.opencode', 'commands');
  if (!fs.existsSync(dir)) return [];
  const candidates = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.endsWith('.md')) continue;
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, 'utf8');
    if (!/subagent(?:\(|\(\s*"|\s+agent=)/.test(text)) continue;
    const consultsResolver = text.includes('workflow-bridge.js')
      && /resolve\s+--command/.test(text);
    if (!consultsResolver) candidates.push({ command: name.replace(/\.md$/, ''), file: path.relative(repoRoot, file) });
  }
  return candidates;
}

function routingDecisions({ currentRuntime, homeDir, projectRoot, env, repoRoot }) {
  let resolveManagedDispatch = null;
  try {
    ({ resolveManagedDispatch } = require('../../agent-routing/workflow-bridge'));
  } catch {
    return { available: false, reason: 'agent-routing is not installed in this target', decisions: [] };
  }
  const bypass = dispatchBypassCandidates(repoRoot);
  const bypassCommands = new Set(bypass.map(entry => entry.command));
  const decisions = [];
  for (const entry of MANAGED_DELEGATIONS) {
    const result = resolveManagedDispatch({
      command: entry.command,
      role: entry.role,
      capability: entry.capability,
      currentRuntime,
      repositoryRoot: projectRoot,
      homeDir,
      projectRoot,
      env,
    });
    decisions.push({
      command: entry.command,
      role: entry.role,
      ...(result.ok
        ? {
          ok: true,
          mode: result.mode,
          runtime: result.runtime,
          model: result.model,
          variant: result.variant,
          delegation: result.delegation,
          authorizationRequired: result.authorizationRequired,
          dispatchBypass: bypassCommands.has(entry.command),
        }
        : { ok: false, code: result.code, reason: result.reason, dispatchBypass: bypassCommands.has(entry.command) }),
    });
  }
  return { available: true, bypassCandidates: bypass, decisions };
}

function resolvedRoles({ loaded, currentRuntime, homeDir, projectRoot, env, knownRoles }) {
  const roles = {};
  for (const role of Object.keys(loaded.config.roles)) {
    try {
      const resolved = resolveAgentConfig({ role, currentRuntime, knownRoles, homeDir, projectRoot, env });
      roles[role] = {
        runtime: resolved.runtime,
        model: resolved.model,
        variant: resolved.variant,
        delegation: resolved.delegation,
        requiresOwnerOptIn: resolved.requiresOwnerOptIn,
      };
    } catch (error) {
      roles[role] = { error: error.code || 'ROLE_RESOLUTION_FAILED', message: error.message };
    }
  }
  return roles;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The native agent map this harness actually projects. */
function nativeAgentMap({ homeDir, projectRoot, env }) {
  const configHome = env && typeof env.XDG_CONFIG_HOME === 'string'
    ? env.XDG_CONFIG_HOME
    : path.join(homeDir, '.config');
  const files = [
    path.join(configHome, 'opencode', 'opencode.json'),
    path.join(projectRoot, 'opencode.json'),
    path.join(projectRoot, '.opencode', 'opencode.json'),
  ];
  const agents = {};
  for (const file of files) {
    const parsed = readJson(file);
    if (!parsed) continue;
    const map = parsed.agent || parsed.agents;
    if (map && typeof map === 'object') Object.assign(agents, map);
  }
  return agents;
}

/**
 * ECC-owned canonical role identity: the routing vocabulary plus the agent
 * definitions ECC ships. A role a runtime projects natively is not canonical
 * because of that projection; native-only agents stay native/custom.
 */
function canonicalRoleIdentity({ repoRoot }) {
  const roles = new Set(KNOWN_ROLES);
  const collect = dir => {
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch {
      return; // an absent catalog directory contributes nothing
    }
    for (const name of names) {
      const match = /^(.+)\.(md|txt)$/.exec(name);
      if (match) roles.add(match[1]);
    }
  };
  collect(path.join(repoRoot, 'agents'));
  collect(path.join(repoRoot, '.opencode', 'prompts', 'agents'));
  // Home installs strip the native-root prefix, so the shipped prompts land at
  // <root>/prompts/agents instead of <root>/.opencode/prompts/agents.
  collect(path.join(repoRoot, 'prompts', 'agents'));
  return [...roles].sort();
}

const ROUTE_BY_ROLE = (() => {
  const routes = {};
  for (const entry of MANAGED_DELEGATIONS) {
    routes[entry.role] = routes[entry.role] ? `${routes[entry.role]}+${entry.command}` : entry.command;
  }
  return routes;
})();

/**
 * Stage 1 effective matrix plus drift between the canonical configuration and
 * the native projection. Read-only: it compares values and never writes.
 */
function effectiveMatrix({ loaded, roles, nativeAgents, projection, knownRoles }) {
  const matrix = [];
  const drift = [];
  const canonical = loaded.config.roles;
  const changeByRole = new Map();
  if (projection && projection.ok) {
    for (const change of projection.changes) {
      if (change && change.role && !changeByRole.has(change.role)) changeByRole.set(change.role, change);
    }
  }
  const eligibilityOf = delegation =>
    delegation === 'herdr' ? 'external' : delegation === 'native' ? 'native' : delegation === 'none' ? 'none' : null;
  // Canonical identity, independent of what a runtime projects and of whether
  // the role may be delegated externally.
  const isKnownRole = role => knownRoles.includes(role);
  for (const role of Object.keys(canonical).sort()) {
    const resolved = roles[role] || {};
    const agent = Object.hasOwn(nativeAgents, role) ? nativeAgents[role] : null;
    const change = changeByRole.get(role) || null;
    matrix.push({
      role,
      route: ROUTE_BY_ROLE[role] || null,
      runtime: resolved.runtime ?? null,
      model: resolved.model ?? null,
      variant: resolved.variant ?? null,
      delegation: resolved.delegation ?? null,
      // Native projection and external eligibility are separate facts.
      eligibility: isKnownRole(role) ? eligibilityOf(resolved.delegation) : null,
      requiresOwnerOptIn: resolved.requiresOwnerOptIn === true,
      projection: {
        present: agent !== null,
        mode: agent ? agent.mode || null : null,
        model: agent ? agent.model ?? null : null,
        variant: agent ? agent.variant ?? null : null,
        action: change ? change.action : null,
      },
    });
    if (agent === null) {
      drift.push({ kind: 'role-not-projected', role, severity: 'info', detail: 'canonical role has no native agent entry' });
    } else {
      if (resolved.model !== null && (agent.model ?? null) !== resolved.model) {
        // A null canonical model inherits the native model: that is not drift.
        drift.push({
          kind: 'model-mismatch',
          role,
          severity: 'warning',
          detail: `canonical model ${resolved.model} != native model ${agent.model ?? 'inherited'}${change ? ` (projection ${change.action})` : ''}`,
        });
      }
      if (resolved.variant !== null && (agent.variant ?? null) !== resolved.variant) {
        drift.push({
          kind: 'variant-mismatch',
          role,
          severity: 'warning',
          detail: `canonical variant ${resolved.variant} != native variant ${agent.variant ?? 'inherited'}${change ? ` (projection ${change.action})` : ''}`,
        });
      }
    }
    if (!isKnownRole(role)) {
      drift.push({ kind: 'role-unknown', role, severity: 'error', detail: 'role is absent from the canonical role identity set' });
    }
  }
  for (const agent of Object.keys(nativeAgents).sort()) {
    if (Object.hasOwn(canonical, agent)) continue;
    drift.push({ kind: 'undeclared-agent', role: agent, severity: 'info', detail: 'native agent has no canonical role' });
  }
  return { matrix, drift };
}

function versionSurfaces(repoRoot) {
  const values = [];
  for (const relative of VERSION_SURFACES) {
    const file = path.join(repoRoot, relative);
    if (!fs.existsSync(file)) continue;
    if (relative === 'VERSION') {
      values.push({ file: relative, version: fs.readFileSync(file, 'utf8').trim() });
      continue;
    }
    const parsed = readJson(file);
    if (parsed && typeof parsed.version === 'string') values.push({ file: relative, version: parsed.version });
  }
  const distinct = [...new Set(values.map(entry => entry.version))];
  return { values, consistent: distinct.length <= 1, distinct };
}

function canvasSurface() {
  try {
    const { DEFAULT_HOST, DEFAULT_PORT } = require('../plan-canvas/server');
    return {
      previewOrigin: `http://${DEFAULT_HOST}:${DEFAULT_PORT}`,
      sdkAdapter: 'vite (transformIndexHtml) or blade partial (published include)',
      sdkHandshake: {
        status: 'NOT_RUN',
        reason: 'A handshake needs a live Canvas browser session; static diagnostics cannot prove it.',
      },
    };
  } catch {
    return { previewOrigin: null, sdkAdapter: null, sdkHandshake: { status: 'UNAVAILABLE' } };
  }
}

function diagnoseAgentConfig(options = {}) {
  const homeDir = options.homeDir || os.homedir();
  const projectRoot = options.projectRoot || process.cwd();
  const env = options.env || process.env;
  const currentRuntime = options.currentRuntime || 'opencode';
  try {
    const loaded = loadAgentConfig({ homeDir, projectRoot, env });
    // The routing layer and the doctor verify model availability against the
    // same canonical catalogue; an explicit caller catalogue still wins.
    let runtimeCatalog = options.runtimeCatalog;
    if (!runtimeCatalog) {
      try {
        const { buildRuntimeCatalog } = require('../../agent-routing/workflow-bridge');
        runtimeCatalog = buildRuntimeCatalog({ repositoryRoot: projectRoot, homeDir, env });
      } catch {
        runtimeCatalog = undefined;
      }
    }
    const validation = validateEffectiveConfig({ ...loaded,
      currentRuntime, runtimeCatalog });
    const repoRoot = options.repoRoot || path.join(__dirname, '..', '..', '..');
    const projection = planNativeProjection({ homeDir, projectRoot, env });
    const overrides = projection.ok
      ? projection.changes.filter(change => ['conflict', 'update', 'skip'].includes(change.action))
      : [];
    // One identity set for resolution and unknown diagnostics: the ECC role
    // catalog. A native definition is installation evidence, never canonicity,
    // and external eligibility never redefines a role.
    const nativeAgents = nativeAgentMap({ homeDir, projectRoot, env });
    const knownRoles = canonicalRoleIdentity({ repoRoot });
    const roles = resolvedRoles({ loaded, currentRuntime, homeDir, projectRoot, env, knownRoles });
    const { matrix, drift } = effectiveMatrix({
      loaded,
      roles,
      nativeAgents,
      projection,
      knownRoles,
    });
    return {
      ...validation,
      valid: validation.valid && !drift.some(entry => entry.severity === 'error'),
      effective: loaded.config,
      roles,
      matrix,
      drift,
      routing: routingDecisions({ currentRuntime, homeDir, projectRoot, env, repoRoot }),
      availability: {
        herdr: binaryOnPath('herdr', env),
        agy: binaryOnPath('agy', env),
        opencode: binaryOnPath('opencode', env),
      },
      nativeProjection: projection.ok
        ? { ok: true, stateFile: projection.stateFile, changes: projection.changes }
        : { ok: false, code: projection.code, message: projection.message },
      ownerOverrides: overrides,
      canvas: canvasSurface(),
      versions: versionSurfaces(repoRoot),
      sources: loaded.sources,
      warnings: loaded.warnings,
    };
  } catch (error) {
    return { valid: false, authorizedToDispatch: false, diagnostics: [{
      severity: 'error', code: error.code || 'CONFIG_IO_ERROR', file: error.file || null,
      path: error.path || '', message: error.message,
    }], sources: [], warnings: [] };
  }
}

module.exports = { diagnoseAgentConfig, binaryOnPath, versionSurfaces };
