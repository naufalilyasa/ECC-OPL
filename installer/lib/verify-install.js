#!/usr/bin/env node
/**
 * installer/lib/verify-install.js
 *
 * Shared post-install proof step for the ECC-OPL bootstrap wrappers
 * (installer/install.sh and installer/install.ps1). Pure orchestration over the
 * engine modules shipped INSIDE the acquired package — no install logic is
 * duplicated here.
 *
 * For each requested target it:
 *   1. resolves the install-state path via the package's own target adapter,
 *   2. reads ecc-install-state.json and asserts schema + adapter id,
 *   3. tolerates a missing recorded version (warn) but hard-fails a mismatch,
 *   4. runs a resolver smoke check resolving `code-reviewer` to a valid runtime.
 *
 * Exit codes: 0 = all verified, 6 = verification failure.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROLE = 'code-reviewer';
const EXPECTED_SCHEMA = 'ecc.install.v1';

function parseArgs(argv) {
  const opts = {
    pkg: null,
    home: null,
    project: null,
    targets: [],
    version: null,
    expectRoleRuntime: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      if (i >= argv.length || argv[i].startsWith('--')) {
        throw new Error(`${arg} requires a value`);
      }
      return argv[i];
    };
    if (arg === '--package') opts.pkg = next();
    else if (arg === '--home') opts.home = next();
    else if (arg === '--project') opts.project = next();
    else if (arg === '--targets') opts.targets = next().split(',').filter(Boolean);
    else if (arg === '--version') opts.version = next();
    else if (arg === '--expect-role-runtime') opts.expectRoleRuntime = next();
    else if (arg === '--help' || arg === '-h') {
      /* printed by caller */
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  for (const key of ['pkg', 'home', 'version']) {
    if (!opts[key]) throw new Error(`--${key === 'pkg' ? 'package' : key} is required`);
  }
  if (!opts.targets.length) throw new Error('--targets requires at least one target');
  return opts;
}

function readPackageVersion(pkg) {
  try {
    const json = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
    return json.version || null;
  } catch (_error) {
    return null;
  }
}

/**
 * Recorded package version, read from the engine's own state shape
 * (state.source.repoVersion || state.source.manifestVersion). Absence is a
 * warning, not a failure; a present-but-different value is a failure.
 */
function checkRecordedVersion(state, expectedVersion, warnings) {
  const source = state.source || {};
  const recorded = source.repoVersion || source.manifestVersion || null;
  if (!recorded) {
    warnings.push(`install state records no version (expected ${expectedVersion})`);
    return true; // tolerate
  }
  if (String(recorded) !== String(expectedVersion)) {
    return false; // mismatch is fatal
  }
  return true;
}

function verifyTarget({ pkg, home, project, target, expectedVersion }) {
  const registry = require(path.join(pkg, 'scripts', 'lib', 'install-targets', 'registry.js'));
  const warnings = [];

  const adapter = registry.getInstallTargetAdapter(target);
  const isProject = adapter.kind === 'project';
  const input = isProject
    ? { projectRoot: project, env: process.env }
    : { homeDir: home, env: process.env };

  if (isProject && !project) {
    return {
      target,
      adapterId: adapter.id,
      verified: false,
      error: `target "${target}" is a project target but no --project path was supplied`,
    };
  }

  const statePath = adapter.getInstallStatePath(input);
  const targetRoot = adapter.resolveRoot(input);

  if (!fs.existsSync(statePath)) {
    return {
      target,
      adapterId: adapter.id,
      root: targetRoot,
      statePath,
      verified: false,
      error: `install state not found at ${statePath}`,
    };
  }

  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch (error) {
    return {
      target,
      adapterId: adapter.id,
      root: targetRoot,
      statePath,
      verified: false,
      error: `install state is not valid JSON: ${error.message}`,
    };
  }

  if (state.schemaVersion !== EXPECTED_SCHEMA) {
    return {
      target,
      adapterId: adapter.id,
      root: targetRoot,
      statePath,
      verified: false,
      error: `unexpected schemaVersion "${state.schemaVersion}" (expected ${EXPECTED_SCHEMA})`,
    };
  }

  if (state.target && state.target.id && state.target.id !== adapter.id) {
    return {
      target,
      adapterId: adapter.id,
      root: targetRoot,
      statePath,
      verified: false,
      error: `state target id "${state.target.id}" does not match adapter id "${adapter.id}"`,
    };
  }

  if (!checkRecordedVersion(state, expectedVersion, warnings)) {
    return {
      target,
      adapterId: adapter.id,
      root: targetRoot,
      statePath,
      verified: false,
      error: `recorded version does not match expected ${expectedVersion}`,
    };
  }

  return {
    target,
    adapterId: adapter.id,
    root: targetRoot,
    statePath,
    verified: true,
    warnings,
  };
}

function smokeResolveRole({ pkg, home, project, role }) {
  const resolver = require(path.join(pkg, 'scripts', 'lib', 'agent-config', 'resolver.js'));
  // The resolver requires `knownRoles` when no config is present (resolver.js
  // defaults knownRoles to []), otherwise it throws ROLE_UNKNOWN for a clean
  // guest. We assert the resolved runtime is a valid runtime regardless.
  const result = resolver.resolveAgentConfig({
    role,
    currentRuntime: 'opencode',
    knownRoles: [role],
    homeDir: home,
    projectRoot: project || home,
  });
  return result;
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`verify-install: ${error.message}\n`);
    return 2;
  }

  const packageVersion = readPackageVersion(opts.pkg) || opts.version;
  const targets = [];
  for (const target of opts.targets) {
    try {
      targets.push(verifyTarget({ ...opts, target, expectedVersion: opts.version }));
    } catch (error) {
      targets.push({ target, verified: false, error: error.message });
    }
  }

  let resolver = { role: ROLE, runtime: null };
  try {
    const resolved = smokeResolveRole({ ...opts, role: ROLE });
    resolver = { role: ROLE, runtime: resolved.runtime || null };
  } catch (error) {
    targets.push({
      target: '(resolver smoke check)',
      verified: false,
      error: `resolver failed to resolve ${ROLE}: ${error.message}`,
    });
  }

  const allTargetsVerified = targets.every((entry) => entry.verified);
  const runtimeValid = resolver.runtime !== null
    && ['opencode', 'antigravity-cli'].includes(resolver.runtime);
  const runtimeMatches = opts.expectRoleRuntime
    ? resolver.runtime === opts.expectRoleRuntime
    : true;

  const ok = allTargetsVerified && runtimeValid && runtimeMatches;
  const exitCode = ok ? 0 : 6;

  const output = {
    ok,
    packageVersion,
    targets,
    resolver,
    exitCode,
  };

  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  return exitCode;
}

process.exitCode = main(process.argv.slice(2));
