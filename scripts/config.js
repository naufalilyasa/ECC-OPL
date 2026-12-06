#!/usr/bin/env node
'use strict';

const { diagnoseAgentConfig } = require('./lib/agent-config/doctor');
const { initializeAgentConfig, SCOPES, INIT_RUNTIMES } = require('./lib/agent-config/init');
const { applyNativeProjection, planNativeProjection } = require('./lib/agent-config/native-projection');
const { RUNTIMES } = require('./lib/agent-config/resolver');

const USAGE = 'Usage:\n'
  + '  ecc config validate [--runtime <opencode|antigravity-cli>] [--json]\n'
  + '  ecc config init --scope <global|project> [--runtime <current|opencode|antigravity-cli>]'
  + ' [--dry-run] [--json]\n'
  + '  ecc config project [--apply] [--json]\n\n'
  + 'Canonical version is 1; no migration is required. Existing owner configuration is preserved.'
  + ' Native configuration is never imported. `config project` is a dry run unless --apply is given;'
  + ' it never overwrites an owner-set model.';

function fail(message) {
  console.error(message);
  console.error(USAGE);
  process.exitCode = 1;
}

function parseCommonArgs(args) {
  const options = { json: false, currentRuntime: null };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') {
      options.json = true;
    } else if (arg === '--runtime') {
      options.currentRuntime = args[index + 1] || '';
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (options.currentRuntime !== null && !RUNTIMES.includes(options.currentRuntime)) {
    throw new Error(`Unsupported runtime "${options.currentRuntime}". Use ${RUNTIMES.join(', ')}.`);
  }
  return options;
}

function parseInitArgs(args) {
  const options = { scope: null, runtime: 'current', dryRun: process.env.ECC_DRY_RUN === '1', json: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--scope') {
      options.scope = args[index + 1] || null;
      index += 1;
    } else if (arg === '--runtime') {
      options.runtime = args[index + 1] || '';
      index += 1;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--json') {
      options.json = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!options.scope) throw new Error('config init requires --scope <global|project>.');
  if (!SCOPES.includes(options.scope)) {
    throw new Error(`Unsupported scope "${options.scope}". Use ${SCOPES.join(' or ')}.`);
  }
  if (!INIT_RUNTIMES.includes(options.runtime)) {
    throw new Error(`Unsupported runtime "${options.runtime}". Use ${INIT_RUNTIMES.join(', ')}.`);
  }
  return options;
}

function parseProjectArgs(args) {
  const options = { apply: false, json: false };
  for (const arg of args) {
    if (arg === '--apply') options.apply = true;
    else if (arg === '--json') options.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return options;
}

function printProjection(result) {
  if (!result.ok) {
    console.log(`${result.code}: ${result.message}`);
    return;
  }
  console.log(result.dryRun ? 'Native model projection (dry run):' : 'Native model projection (applied):');
  for (const change of result.changes) {
    const detail = change.action === 'skip' || change.action === 'conflict'
      ? `${change.role}: ${change.action} (${change.reason})`
      : `${change.role}: ${change.action}${change.to ? ` -> ${change.to}` : ''}`;
    console.log(`- ${detail}${change.file ? ` [${change.file}]` : ''}`);
  }
  if (result.changes.length === 0) console.log('- nothing to project');
  if (result.dryRun) console.log('Re-run with --apply to write the ECC-owned values.');
}

function printInit(result) {
  const state = result.status === 'created'
    ? `Created ${result.configPath}`
    : result.status === 'planned'
      ? `Would create ${result.configPath}`
      : `Preserved existing ${result.configPath}`;
  console.log(state);
  if (result.status !== 'preserved') {
    console.log(`Schema: ${result.schemaPath} (${result.schemaStatus})`);
    console.log(`Runtime: ${result.runtime}`);
  }
  for (const warning of result.warnings) console.log(`Warning: ${warning.message}`);
}

const args = process.argv.slice(2);
const command = args[0];

if (command === 'validate') {
  try {
    const options = parseCommonArgs(args.slice(1));
    const report = diagnoseAgentConfig(options.currentRuntime
      ? { currentRuntime: options.currentRuntime }
      : {});
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.valid ? 0 : 1;
  } catch (error) {
    fail(error.message);
  }
} else if (command === 'init') {
  try {
    const options = parseInitArgs(args.slice(1));
    const result = initializeAgentConfig(options);
    if (options.json) console.log(JSON.stringify(result, null, 2));
    else printInit(result);
    process.exitCode = 0;
  } catch (error) {
    fail(error.message);
  }
} else if (command === 'project') {
  try {
    const options = parseProjectArgs(args.slice(1));
    const result = options.apply ? applyNativeProjection({}) : planNativeProjection({});
    if (options.json) console.log(JSON.stringify(result, null, 2));
    else printProjection(result);
    process.exitCode = result.ok ? 0 : 1;
  } catch (error) {
    fail(error.message);
  }
} else if (command === '--help' || command === '-h' || command === 'help') {
  console.log(USAGE);
} else {
  fail(command ? `Unknown config command: ${command}` : USAGE);
}
