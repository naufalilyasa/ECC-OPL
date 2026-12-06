#!/usr/bin/env node

const os = require('os');
const { stripAnsi } = require('./lib/utils');
const terminalText = value => stripAnsi(String(value || '')).replace(/[^\x20-\x7E]/g, '?');
const { buildDoctorReport } = require('./lib/install-lifecycle');
const { SUPPORTED_INSTALL_TARGETS } = require('./lib/install-manifests');
const { problemReportLines } = require('./lib/feedback-links');

function showHelp(exitCode = 0) {
  console.log(`
Usage: node scripts/doctor.js [--target <${SUPPORTED_INSTALL_TARGETS.join('|')}>] [--json]

Diagnose drift and missing managed files for ECC install-state in the current context.
`);
  process.exit(exitCode);
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const parsed = {
    targets: [],
    json: false,
    help: false,
  };

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === '--target') {
      parsed.targets.push(args[index + 1] || null);
      index += 1;
    } else if (arg === '--json') {
      parsed.json = true;
    } else if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return parsed;
}

function statusLabel(status) {
  if (status === 'ok') {
    return 'OK';
  }

  if (status === 'warning') {
    return 'WARNING';
  }

  if (status === 'error') {
    return 'ERROR';
  }

  return status.toUpperCase();
}

function printHuman(report) {
  for (const diagnostic of report.configuration.diagnostics) {
    console.log(terminalText(`[${diagnostic.severity}] ${diagnostic.code} ${diagnostic.file || ''}${diagnostic.path}: ${diagnostic.message}`));
  }
  const configuration = report.configuration;
  if (configuration.effective) {
    console.log('Effective configuration:');
    for (const [role, value] of Object.entries(configuration.roles || {})) {
      const line = value.error
        ? `${role}: ${value.error} - ${value.message}`
        : `${role}: runtime=${value.runtime} model=${value.model || 'inherited'} variant=${value.variant || 'inherited'} delegation=${value.delegation}`;
      console.log(terminalText(`  ${line}`));
    }
    console.log('Managed routing:');
    for (const decision of (configuration.routing && configuration.routing.decisions) || []) {
      const outcome = decision.ok
        ? `${decision.mode} ${decision.runtime}${decision.model ? ` model=${decision.model}` : ''}`
        : decision.code;
      console.log(terminalText(`  ${decision.command}/${decision.role}: ${outcome}${decision.dispatchBypass ? ' (native dispatch bypass)' : ''}`));
    }
    console.log(terminalText(`  Herdr: ${configuration.availability.herdr || 'unavailable'}  AGY: ${configuration.availability.agy || 'unavailable'}`));
    for (const override of configuration.ownerOverrides || []) {
      console.log(terminalText(`  Native override: ${override.role} ${override.action}${override.reason ? ` (${override.reason})` : ''}`));
    }
    if (configuration.canvas) {
      console.log(terminalText(`  Canvas: ${configuration.canvas.previewOrigin || 'unavailable'} SDK handshake: ${configuration.canvas.sdkHandshake.status}`));
    }
    if (configuration.versions && !configuration.versions.consistent) {
      console.log(terminalText(`  Version surfaces disagree: ${configuration.versions.values.map(entry => `${entry.file}=${entry.version}`).join(', ')}`));
    }
  }
  if (report.results.length === 0) {
    console.log('No ECC install-state files found for the current home/project context.');
    console.log(`\n${problemReportLines().join('\n')}`);
    return;
  }

  console.log('Doctor report:\n');
  for (const result of report.results) {
    console.log(`- ${result.adapter.id}`);
    console.log(`  Status: ${statusLabel(result.status)}`);
    console.log(`  Install-state: ${result.installStatePath}`);

    if (result.issues.length === 0) {
      console.log('  Issues: none');
      continue;
    }

    for (const issue of result.issues) {
      console.log(`  - [${issue.severity}] ${issue.code}: ${issue.message}`);
    }
  }

  console.log(`\nSummary: checked=${report.summary.checkedCount}, ok=${report.summary.okCount}, warnings=${report.summary.warningCount}, errors=${report.summary.errorCount}`);

  if (report.summary.errorCount > 0 || report.summary.warningCount > 0) {
    console.log(`\n${problemReportLines().join('\n')}`);
  }
}

function main() {
  try {
    const options = parseArgs(process.argv);
    if (options.help) {
      showHelp(0);
    }

    const report = buildDoctorReport({
      repoRoot: require('path').join(__dirname, '..'),
      homeDir: process.env.HOME || os.homedir(),
      env: process.env,
      projectRoot: process.cwd(),
      targets: options.targets,
    });
    const hasIssues = report.summary.errorCount > 0 || !report.configuration.valid;

    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHuman(report);
    }

    process.exitCode = hasIssues ? 1 : 0;
  } catch (error) {
    console.error(`Error: ${error.message}`);
    process.exit(1);
  }
}

main();
