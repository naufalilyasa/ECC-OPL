#!/usr/bin/env node
'use strict';

/**
 * Explicit per-file adoption / owner-authorized replacement for an installed
 * ECC surface. This is the ONLY entry point that records an unrecorded
 * destination as managed. The normal install flow never adopts.
 *
 * Usage:
 *   node scripts/install-adopt.js --adopt <relativePath> \
 *       --install-state <path> --reason "<authorization reference>" [--module-id <id>] [--json]
 *
 *   node scripts/install-adopt.js --owner-override <relativePath> \
 *       --install-state <path> --backup <path> \
 *       --owner-decision "<owner decision ref>" --reason "<reason>" [--module-id <id>] [--json]
 *
 * `--source-root` defaults to this repository root. `--install-state` defaults
 * to `<cwd>/.agents/ecc-install-state.json`.
 */

const path = require('path');

const { adoptFile, ownerOverrideFile } = require('./lib/install/adoption');

function parseArgs(argv) {
  const args = argv.slice(2);
  const parsed = {
    mode: null,
    relativePath: null,
    installStatePath: null,
    sourceRoot: null,
    moduleId: null,
    reason: null,
    ownerDecision: null,
    backupPath: null,
    json: false,
    dryRun: false,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const take = () => {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`Missing value for ${arg}`);
      }
      index += 1;
      return value;
    };
    if (arg === '--adopt') {
      parsed.mode = 'adopt';
      parsed.relativePath = take();
    } else if (arg === '--owner-override') {
      parsed.mode = 'override';
      parsed.relativePath = take();
    } else if (arg === '--install-state') {
      parsed.installStatePath = take();
    } else if (arg === '--source-root') {
      parsed.sourceRoot = take();
    } else if (arg === '--module-id') {
      parsed.moduleId = take();
    } else if (arg === '--reason') {
      parsed.reason = take();
    } else if (arg === '--owner-decision') {
      parsed.ownerDecision = take();
    } else if (arg === '--backup') {
      parsed.backupPath = take();
    } else if (arg === '--json') {
      parsed.json = true;
    } else if (arg === '--dry-run') {
      parsed.dryRun = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return parsed;
}

function printHelp() {
  process.stdout.write([
    'Usage:',
    '  install-adopt.js --adopt <relativePath> --install-state <path> --reason "<ref>" [--module-id <id>] [--json] [--dry-run]',
    '  install-adopt.js --owner-override <relativePath> --install-state <path> --backup <path> \\',
    '                    --owner-decision "<ref>" --reason "<reason>" [--module-id <id>] [--json] [--dry-run]',
    '',
    'Adoption succeeds only when the live bytes equal the source payload exactly.',
    'The owner override verifies a byte-identical backup before replacing a stale file.',
    '',
  ].join('\n'));
}

function main() {
  try {
    const options = parseArgs(process.argv);
    if (options.help) {
      printHelp();
      return;
    }
    const sourceRoot = options.sourceRoot
      ? path.resolve(options.sourceRoot)
      : path.join(__dirname, '..');
    const installStatePath = options.installStatePath
      ? path.resolve(options.installStatePath)
      : path.join(process.cwd(), '.agents', 'ecc-install-state.json');

    if (!options.mode) {
      throw new Error('Choose exactly one mode: --adopt <path> or --owner-override <path>.');
    }

    let result;
    if (options.mode === 'adopt') {
      result = adoptFile({
        installStatePath,
        sourceRoot,
        relativePath: options.relativePath,
        moduleId: options.moduleId || undefined,
        reason: options.reason,
        decision: options.reason,
        dryRun: options.dryRun,
      });
    } else {
      result = ownerOverrideFile({
        installStatePath,
        sourceRoot,
        relativePath: options.relativePath,
        moduleId: options.moduleId || undefined,
        backupPath: options.backupPath,
        ownerDecision: options.ownerDecision,
        reason: options.reason,
        dryRun: options.dryRun,
      });
    }

    if (options.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else if (result.overridden) {
      process.stdout.write([
        `Owner override applied to ${options.relativePath}`,
        `  previous sha256: ${result.previousSha256}`,
        `  new sha256:      ${result.newSha256}`,
        `  backup:          ${result.backupPath}`,
      ].join('\n') + '\n');
    } else {
      process.stdout.write([
        `Adopted ${options.relativePath} as managed (byte-identical to source)`,
        `  sha256: ${result.operation.contentSha256}`,
        `  reason: ${result.operation.adoption.reason}`,
      ].join('\n') + '\n');
    }
  } catch (error) {
    process.stderr.write(`Error: ${error.message}\n`);
    process.exitCode = 1;
  }
}

main();
