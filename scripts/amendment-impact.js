#!/usr/bin/env node
'use strict';

/**
 * A-10 minimum — amendment impact analysis CLI (WI-20261210-003).
 *
 * Read-only analysis: for each requirement in an amended plan version, classify
 * whether its recorded verification evidence is a REUSE CANDIDATE or must be
 * REVALIDATED, based on the P2 requirement / test / implementation identity.
 *
 * This tool is ANALYSIS ONLY. It never writes to the target work item, never
 * mutates acceptance/verificationStatus, never marks evidence as used, and never
 * performs an automatic reuse. It prints a report (JSON by default) and exits.
 *
 * Usage:
 *   node scripts/amendment-impact.js --item WI-... --base <plan-v1> --amended <plan-v2> \
 *        [--test <current-test-file>] [--implementation <current-impl-file>] [--json]
 */

const fs = require('node:fs');
const { analyzeAmendmentImpact, AmendmentImpactError } = require('./lib/amendment-impact');

function parseArgs(argv) {
  const options = { json: true };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const value = () => {
      index += 1;
      if (index >= argv.length) throw new AmendmentImpactError(`${arg} requires a value`);
      return argv[index];
    };
    if (arg === '--item') options.itemId = value();
    else if (arg === '--item-dir') options.itemDir = value();
    else if (arg === '--base') options.basePath = value();
    else if (arg === '--amended') options.amendedPath = value();
    else if (arg === '--test') options.testPath = value();
    else if (arg === '--implementation') options.implementationPath = value();
    else if (arg === '--json') options.json = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else positional.push(arg);
  }
  if (positional.length && !options.itemId) options.itemId = positional[0];
  return options;
}

function usage() {
  return [
    'Usage: node scripts/amendment-impact.js --item WI-YYYYMMDD-NNN-slug \\',
    '       --base <base-plan-version> --amended <amended-plan-version> \\',
    '       [--test <current-test-file>] [--implementation <current-impl-file>] [--json]',
    '',
    '       (--item-dir <work-item-dir> may override item resolution to point at any',
    '        recorded work-item directory, e.g. a nested reference fixture.)',
    '',
    'Classifies each requirement of the amended plan version as REUSE CANDIDATE or',
    'REVALIDATE, comparing P2 requirement / test / implementation identity and citing',
    'the evidence checked. Analysis only — nothing is written or reused automatically.',
    '',
    'Provide --test / --implementation to re-verify the recorded test / implementation',
    'digests against the current files. Without them (or when the file is gone), those',
    'identities are reported unverifiable and the requirement falls to REVALIDATE —',
    'doubt always falls to REVALIDATE.',
  ].join('\n');
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error.message}\n\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  const missing = ['itemId', 'basePath', 'amendedPath'].filter(key => !options[key]);
  if (missing.length) {
    process.stderr.write(`Missing required option(s): ${missing.map(key => `--${key}`).join(', ')}\n\n${usage()}\n`);
    process.exitCode = 1;
    return;
  }
  try {
    const report = analyzeAmendmentImpact({ ...options, root: fs.realpathSync(process.cwd()) });
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    // Exit 0: a REVALIDATE finding is a successful analysis, not a tool failure.
    process.exitCode = 0;
  } catch (error) {
    process.stderr.write(`Error: ${error.message}\n`);
    process.exitCode = 1;
  }
}

main();
