#!/usr/bin/env node
/**
 * installer/lib/update-runner.js
 *
 * Passthrough `update` helper for installer/install.sh.
 *
 * Replays the recorded install request from the engine's own install-state via
 * the engine's exported helpers:
 *   - require(<pkg>/scripts/lib/install-lifecycle).discoverInstalledStates(...)
 *   - require(<pkg>/scripts/auto-update.js).buildInstallApplyArgs(record)
 * then feeds the built argv to <pkg>/scripts/install-apply.js.
 *
 * It deliberately does NOT call scripts/auto-update.js's runAutoUpdate, which
 * infers a repo root from a recorded sourcePath (deleted for a tarball install)
 * and runs git fetch/pull. buildInstallApplyArgs builds the exact replay argv,
 * including request.profile, --modules, --with/--without, hook consent, and
 * legacy languages — replaying --modules alone is insufficient because a
 * profile install records request.profile with request.modules: [].
 *
 * If no install state is discovered, prints a note and exits 0 without mutating.
 *
 * Exit codes: 0 = ok (or nothing to do), 5 = engine failure.
 */

'use strict';

const { spawnSync } = require('child_process');
const path = require('path');

function parseArgs(argv) {
  const opts = {
    pkg: null,
    home: null,
    project: null,
    targets: [],
    dryRun: false,
    json: false,
    logDir: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      i += 1;
      return argv[i];
    };
    if (arg === '--package') opts.pkg = next();
    else if (arg === '--home') opts.home = next();
    else if (arg === '--project') opts.project = next();
    else if (arg === '--targets') opts.targets = next().split(',').filter(Boolean);
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg === '--log-dir') opts.logDir = next();
    else throw new Error(`unknown option: ${arg}`);
  }
  if (!opts.pkg) throw new Error('--package is required');
  if (!opts.home) throw new Error('--home is required');
  if (!opts.targets.length) throw new Error('--targets requires at least one target');
  return opts;
}

function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`update-runner: ${error.message}\n`);
    return 2;
  }

  const lifecycle = require(path.join(opts.pkg, 'scripts', 'lib', 'install-lifecycle.js'));
  const { buildInstallApplyArgs } = require(path.join(opts.pkg, 'scripts', 'auto-update.js'));

  const records = lifecycle.discoverInstalledStates({
    homeDir: opts.home,
    projectRoot: opts.project || opts.home,
    targets: opts.targets,
  });

  const installed = records.filter((record) => record.exists && record.state);

  if (!installed.length) {
    process.stderr.write('update: no installed ECC state discovered; nothing to do\n');
    // --json contract: every --json path emits a single JSON document on stdout,
    // including the empty/no-op case (previously empty stdout + stderr-only note).
    if (opts.json) {
      const envelope = {
        ok: true,
        action: 'update',
        dryRun: opts.dryRun,
        targets: [],
        exitCode: 0,
      };
      process.stdout.write(JSON.stringify(envelope, null, 2) + '\n');
    }
    return 0;
  }

  let failures = 0;
  // Non-project targets must not run in the caller's cwd: install-apply reads
  // ecc-install.json from the process cwd, so a stray one in the caller's
  // directory could hijack the replay. Project targets legitimately run in the
  // project (their state lives there); everything else runs in a neutral
  // scratch directory.
  const os = require('os');
  const fs = require('fs');
  let scratch = null;
  const collected = [];
  for (const record of installed) {
    const target = (record.state.target && record.state.target.target) || record.adapter.target;
    const args = buildInstallApplyArgs(record);
    if (opts.dryRun) args.push('--dry-run');
    args.push('--json');

    const isProject = record.adapter.kind === 'project';
    let cwd;
    if (isProject && opts.project) {
      cwd = opts.project;
    } else {
      if (!scratch) scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc-update-'));
      cwd = scratch;
    }
    const logFile = opts.logDir
      ? path.join(opts.logDir, `update-${target}.log`)
      : null;

    process.stderr.write(`update: target ${target}${opts.dryRun ? ' (dry-run)' : ''}\n`);

    const result = spawnSync(process.execPath,
      [path.join(opts.pkg, 'scripts', 'install-apply.js'), ...args],
      // HOME (POSIX) + USERPROFILE (Windows) both point at the recorded home so
      // the engine resolves the same state on either platform.
      { cwd, env: { ...process.env, HOME: opts.home, USERPROFILE: opts.home }, encoding: 'utf8' });

    if (result.stdout) collected.push(result.stdout.trim());
    if (logFile && result.stdout) {
      fs.writeFileSync(logFile, result.stdout);
    }
    if (result.stderr) process.stderr.write(result.stderr);

    if (result.status !== 0) {
      process.stderr.write(`update: engine failed for target ${target} (exit ${result.status})\n`);
      failures += 1;
    }
  }

  // --json contract (installer/README.md): a single JSON result document on
  // stdout. Previously only the per-target log files captured the engine JSON,
  // leaving stdout empty. Emit an aggregate envelope.
  if (opts.json) {
    const envelope = {
      ok: failures === 0,
      action: 'update',
      dryRun: opts.dryRun,
      targets: collected.map((stdout) => {
        try { return JSON.parse(stdout); } catch { return { raw: stdout }; }
      }),
      exitCode: failures > 0 ? 5 : 0,
    };
    process.stdout.write(JSON.stringify(envelope, null, 2) + '\n');
  }

  if (scratch) {
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch { /* best effort */ }
  }
  return failures > 0 ? 5 : 0;
}

process.exitCode = main(process.argv.slice(2));
