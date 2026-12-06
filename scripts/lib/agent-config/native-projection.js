'use strict';

/**
 * R1.4 native model projection.
 *
 * The canonical ECC configuration is authoritative for the managed role's model
 * and variant; the native runtime configuration carries provider availability.
 * This module projects the ECC selection into the native agent map so the owner
 * does not configure the same managed model twice.
 *
 * Boundaries:
 * - Only ECC-owned values are written. An owner-set model is preserved and
 *   reported as a conflict, never overwritten.
 * - A JSONC native config is refused, never reformatted.
 * - Dry-run is the default; only applyNativeProjection writes.
 * - No live runtime is touched by tests; every path is caller-supplied.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { loadAgentConfig } = require('./resolver');
const { setModelInJsonc } = require('./jsonc-model-edit');
const { stripJsonc } = require('../jsonc');

const STATE_VERSION = 1;
const AGENTS_KEY_V2 = 'agents';
const AGENTS_KEY_V1 = 'agent';

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nativeConfigHome({ homeDir, env }) {
  const home = path.resolve(homeDir || os.homedir());
  const configHome = env && typeof env.XDG_CONFIG_HOME === 'string' && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(home, '.config');
  return path.join(configHome, 'opencode');
}

/**
 * Pick the native config file for one scope. A JSONC file is supported through
 * a comment-preserving span edit: it is never reformatted.
 */
function nativeTarget({ scope, homeDir, projectRoot, env }) {
  const root = scope === 'project'
    ? path.resolve(projectRoot || process.cwd())
    : nativeConfigHome({ homeDir, env });
  const dirs = scope === 'project' ? [root, path.join(root, '.opencode')] : [root];
  for (const dir of dirs) {
    const json = path.join(dir, 'opencode.json');
    if (fs.existsSync(json)) return { scope, path: json, exists: true };
  }
  for (const dir of dirs) {
    const jsonc = path.join(dir, 'opencode.jsonc');
    if (fs.existsSync(jsonc)) return { scope, path: jsonc, exists: true, jsonc: true };
  }
  return { scope, path: path.join(dirs[0], 'opencode.json'), exists: false };
}

function readNative(target) {
  if (!target.exists) return { config: null, text: null };
  const text = fs.readFileSync(target.path, 'utf8');
  if (target.jsonc) {
    try {
      const config = JSON.parse(stripJsonc(text));
      return { config: isPlainObject(config) ? config : null, text, jsonc: true };
    } catch {
      return { config: null, text, jsonc: true, invalid: true };
    }
  }
  try {
    const config = JSON.parse(text);
    return { config: isPlainObject(config) ? config : null, text };
  } catch {
    return { config: null, text, invalid: true };
  }
}

function statePath({ homeDir, env }) {
  const home = path.resolve(homeDir || os.homedir());
  const configHome = env && typeof env.XDG_CONFIG_HOME === 'string' && path.isAbsolute(env.XDG_CONFIG_HOME)
    ? env.XDG_CONFIG_HOME
    : path.join(home, '.config');
  return path.join(configHome, 'ecc-opl', 'native-projection.json');
}

function readState(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (isPlainObject(parsed) && parsed.version === STATE_VERSION && isPlainObject(parsed.entries)) return parsed;
  } catch {
    // A missing or unreadable state file means nothing was projected yet; an
    // existing native value is then treated as owner-owned, never overwritten.
  }
  return { version: STATE_VERSION, entries: {} };
}

function modelReference({ model, variant, v2 }) {
  if (!model) return null;
  return v2 && variant ? `${model}#${variant}` : model;
}

function agentsMapOf(config) {
  if (!isPlainObject(config)) return { key: AGENTS_KEY_V2, map: {}, v2: true };
  if (isPlainObject(config[AGENTS_KEY_V2])) return { key: AGENTS_KEY_V2, map: config[AGENTS_KEY_V2], v2: true };
  if (isPlainObject(config[AGENTS_KEY_V1])) return { key: AGENTS_KEY_V1, map: config[AGENTS_KEY_V1], v2: false };
  return { key: AGENTS_KEY_V2, map: {}, v2: true };
}

function winningLayer(sources, role, field) {
  const entries = sources.filter(source => source.role === role && source.field === field);
  return entries.length === 0 ? null : entries[entries.length - 1].layer;
}

function scopeForRole(sources, role) {
  const layer = winningLayer(sources, role, 'model') || winningLayer(sources, role, 'variant');
  if (!layer) return null;
  return layer.startsWith('project') ? 'project' : 'global';
}

/**
 * Compute the projection without writing anything.
 */
function planNativeProjection({ homeDir = os.homedir(), projectRoot = process.cwd(), env = process.env } = {}) {
  const loaded = loadAgentConfig({ homeDir, projectRoot, env });
  const stateFile = statePath({ homeDir, env });
  const state = readState(stateFile);
  const targets = [];
  const changes = [];
  const byScope = new Map();

  for (const [role, resolved] of Object.entries(loaded.config.roles)) {
    const model = typeof resolved.model === 'string' && resolved.model.trim() !== '' ? resolved.model.trim() : null;
    const variant = typeof resolved.variant === 'string' && resolved.variant.trim() !== '' ? resolved.variant.trim() : null;
    if (!model) {
      if (variant) changes.push({ role, action: 'skip', reason: 'variant-without-model' });
      continue;
    }
    const scope = scopeForRole(loaded.sources, role);
    if (!scope) continue;
    if (!byScope.has(scope)) {
      const target = nativeTarget({ scope, homeDir, projectRoot, env });
      targets.push(target);
      byScope.set(scope, { target, native: readNative(target) });
    }
    const { target, native } = byScope.get(scope);
    if (native.invalid) {
      changes.push({ role, scope, action: 'skip', reason: 'unparseable-native-config', file: target.path });
      continue;
    }
    const config = native.config || {};
    const { key, map, v2 } = agentsMapOf(config);
    const entry = isPlainObject(map[role]) ? map[role] : null;
    const desired = modelReference({ model, variant, v2 });
    const current = entry ? (v2 ? entry.model : entry.model) : undefined;
    const previous = state.entries[target.path] && state.entries[target.path][role]
      ? state.entries[target.path][role].value
      : undefined;

    if (!entry) {
      changes.push({ role, scope, action: 'skip', reason: 'agent-missing', file: target.path });
    } else if (current === undefined || current === null || current === '') {
      changes.push({ role, scope, action: 'set', from: null, to: desired, file: target.path, key });
    } else if (current === desired) {
      changes.push({ role, scope, action: 'unchanged', from: current, to: desired, file: target.path, key });
    } else if (current === previous) {
      changes.push({ role, scope, action: 'update', from: current, to: desired, file: target.path, key });
    } else {
      changes.push({ role, scope, action: 'conflict', from: current, to: desired, file: target.path, key,
        reason: 'owner-value-preserved' });
    }
  }

  return { ok: true, dryRun: true, stateFile, targets, changes };
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/**
 * Apply the planned projection. Owner conflicts stay untouched and are
 * reported; the state file records only values ECC actually owns.
 */
function applyNativeProjection(options = {}) {
  const plan = planNativeProjection(options);
  if (!plan.ok) return plan;
  const state = readState(plan.stateFile);
  const byFile = new Map();
  for (const change of plan.changes) {
    if (!['set', 'update', 'unchanged'].includes(change.action)) continue;
    if (!byFile.has(change.file)) byFile.set(change.file, []);
    byFile.get(change.file).push(change);
  }
  for (const [file, changes] of byFile) {
    const isJsonc = file.endsWith('.jsonc');
    if (isJsonc) {
      let text = fs.readFileSync(file, 'utf8');
      for (const change of changes) {
        const edited = setModelInJsonc(text, change.role, change.to);
        if (!edited.ok) throw new Error(`Cannot project ${change.role} into ${file}: ${edited.code}`);
        text = edited.text;
        state.entries[file] = state.entries[file] || {};
        state.entries[file][change.role] = { value: change.to, field: 'model' };
      }
      writeTextAtomic(file, text);
      continue;
    }
    const config = JSON.parse(fs.readFileSync(file, 'utf8'));
    const { key, v2 } = agentsMapOf(config);
    if (!isPlainObject(config[key])) config[key] = {};
    for (const change of changes) {
      const entry = config[key][change.role] = isPlainObject(config[key][change.role]) ? config[key][change.role] : {};
      if (v2) {
        entry.model = change.to;
      } else {
        const [model, ...rest] = change.to.split('#');
        entry.model = model;
        if (rest.length > 0) entry.variant = rest.join('#');
        else delete entry.variant;
      }
      state.entries[file] = state.entries[file] || {};
      state.entries[file][change.role] = { value: change.to, field: 'model' };
    }
    writeJsonAtomic(file, config);
  }
  writeJsonAtomic(plan.stateFile, state);
  return { ...plan, dryRun: false, applied: [...byFile.values()].flat().length };
}

module.exports = { applyNativeProjection, planNativeProjection, STATE_VERSION };
