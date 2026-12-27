#!/usr/bin/env node
'use strict';

/**
 * Thin capability resolver CLI for ECC-OPL slash commands.
 * Replaces repeated 1.7 KB inline `node -e` boilerplate across `.opencode/commands/*.md`.
 *
 * Usage:
 *   node scripts/ecc-cap.js <runtime> <relative-path>
 *   Example: node scripts/ecc-cap.js opencode scripts/lib/work-item/work-item.js
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function resolveDir(value, home) {
  const s = String(value || '').trim();
  if (!s) return '';
  return path.resolve(s === '~' ? home : s.startsWith('~/') ? path.join(home, s.slice(2)) : s);
}

function commandLocations(env, home) {
  return {
    plugin: resolveDir(env.CLAUDE_PLUGIN_ROOT, home),
    explicit: resolveDir(env.ECC_COMMAND_ROOT, home),
    global: resolveDir(env.OPENCODE_CONFIG_DIR, home) || path.join(resolveDir(env.XDG_CONFIG_HOME, home) || path.join(home, '.config'), 'opencode'),
    claude: resolveDir(env.CLAUDE_CONFIG_DIR, home) || path.join(home, '.claude'),
    agy: path.resolve('.agents'),
  };
}

function commandCandidates(roots, runtime) {
  if (roots.plugin && runtime === 'opencode') return [['plugin', roots.plugin]];
  if (roots.explicit) {
    const kind = path.basename(roots.explicit) === '.agents' ? 'agy' : 'checkout';
    return [[kind, roots.explicit]];
  }
  if (runtime === 'antigravity-cli') return [['agy', roots.agy]];
  return [['global', roots.global], ['claude', roots.claude]];
}

function containedCommandFile(root, relative) {
  const file = path.join(root, relative);
  if (!fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()) return null;
  const resolved = fs.realpathSync(file);
  const offset = path.relative(fs.realpathSync(root), resolved);
  return offset && offset !== '..' && !offset.startsWith('..' + path.sep) && !path.isAbsolute(offset) ? resolved : null;
}

function resolveCapability(runtime, relPath, env = process.env, home = os.homedir()) {
  const roots = commandLocations(env, home);
  for (const [kind, root] of commandCandidates(roots, runtime)) {
    const m = containedCommandFile(root, 'scripts/lib/resolve-ecc-root.js');
    if (!m) continue;
    const resolve = require(m).resolveCommandCapability;
    if (typeof resolve !== 'function') continue;
    const result = resolve(relPath, runtime, root, kind);
    if (result) return result;
  }
  // Direct checkout fallback when invoked directly from repo root
  const selfRoot = path.resolve(__dirname, '..');
  const direct = containedCommandFile(selfRoot, relPath);
  return direct || '';
}

if (require.main === module) {
  const [, , runtime = 'opencode', relPath = ''] = process.argv;
  if (!relPath) {
    process.stderr.write('Usage: ecc-cap.js <runtime> <relative-path>\n');
    process.exit(2);
  }
  const out = resolveCapability(runtime, relPath);
  if (out) process.stdout.write(out);
}

module.exports = { resolveCapability };
