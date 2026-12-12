#!/usr/bin/env node

const os = require('os');
const { stripAnsi } = require('./lib/utils');
const terminalText = value => stripAnsi(String(value || '')).replace(/[^\x20-\x7E]/g, '?');
const { buildDoctorReport } = require('./lib/install-lifecycle');
const { SUPPORTED_INSTALL_TARGETS } = require('./lib/install-manifests');
const { problemReportLines } = require('./lib/feedback-links');
const { buildCapabilityReport } = require('./lib/doctor-capability');

function showHelp(exitCode = 0) {
  console.log(`
Usage: node scripts/doctor.js [--target <${SUPPORTED_INSTALL_TARGETS.join('|')}>] [--json]

Diagnose drift and missing managed files for ECC install-state in the current context,
and report the capability (Installed/Compatible/Available/Operationally verified) of key
workflows across the global and AGY surfaces. The capability section is dependency-light
and emits even when the legacy drift-report cannot run (e.g. 'ajv' missing -- set NODE_PATH
to a dependency tree to enable the drift report).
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
    if (Array.isArray(configuration.matrix)) {
      console.log('Effective matrix:');
      for (const row of configuration.matrix) {
        const projection = row.projection.present
          ? `native${row.projection.model ? ` model=${row.projection.model}` : ''}`
          : 'none';
        console.log(terminalText(
          `  ${row.role}: route=${row.route || '-'} runtime=${row.runtime} model=${row.model || 'inherited'} `
          + `variant=${row.variant || 'inherited'} delegation=${row.delegation} eligibility=${row.eligibility || '-'} projection=${projection}`,
        ));
      }
    }
    if (Array.isArray(configuration.drift)) {
      if (configuration.drift.length === 0) console.log('Configuration drift: none');
      else {
        console.log('Configuration drift:');
        for (const entry of configuration.drift) {
          console.log(terminalText(`  [${entry.severity}] ${entry.kind} ${entry.role}: ${entry.detail}`));
        }
      }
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

/** Human-readable rendering of the capability section (dependency-light, ajv-free). */
function printCapabilityHuman(capability) {
  console.log('\nCapability report:');
  console.log(`  Status model (highest proven tier wins): ${capability.statusModel.ordered.join(' -> ')}`);
  for (const item of capability.capabilities) {
    const hold = item.hold ? ' [HOLD]' : '';
    console.log(terminalText(`- ${item.label}: ${statusLabel(item.status)}${hold}`));
    if (item.surfaces) {
      for (const surface of item.surfaces) {
        const evidence = surface.operationalEvidence ? ' (probe evidence)' : '';
        console.log(terminalText(`    ${surface.surface}: ${statusLabel(surface.status)}${evidence}`));
        for (const tier of surface.tiers) {
          if (!tier.attained && tier.status !== surface.status) {
            console.log(terminalText(`      not ${tier.status}: ${tier.reason}`));
          }
        }
      }
      continue;
    }
    if (item.holdReason) {
      console.log(terminalText(`    ${item.holdReason}`));
    }
    for (const tier of item.tiers) {
      if (!tier.attained && tier.status !== item.status) {
        console.log(terminalText(`    not ${tier.status}: ${tier.reason}`));
      }
    }
  }
  if (capability.profileSurfaces) {
    const projection = capability.profileSurfaces;
    console.log('\nDesign-build availability per profile (static manifest projection):');
    if (projection.error) {
      console.log(terminalText(`  ${projection.error}`));
    } else {
      for (const row of projection.profiles) {
        const state = row.complete ? 'complete' : `incomplete - missing: ${row.missing.join(', ')}`;
        console.log(terminalText(`  ${row.profile}: entrypoint=${row.entrypoint ? 'yes' : 'no'} helper=${row.helper ? 'yes' : 'no'} skill=${row.skill ? 'yes' : 'no'} - ${state}`));
      }
    }
    console.log(terminalText(`  Disposition: ${projection.disposition}`));
  }
}

function main() {
  const options = parseArgs(process.argv);
  if (options.help) {
    showHelp(0);
  }

  const repoRoot = require('path').join(__dirname, '..');
  const homeDir = process.env.HOME || os.homedir();
  const projectRoot = process.cwd();

  // The capability section is dependency-light (ajv-free) and must always emit,
  // even when the legacy drift-report cannot run (e.g. `ajv` missing in a checkout
  // without node_modules). Compute it independently and capture legacy failure.
  let capability;
  try {
    capability = buildCapabilityReport({
      repoRoot,
      homeDir,
      projectRoot,
      env: process.env,
    });
  } catch (error) {
    console.error(`Error: capability report failed: ${error.message}`);
    process.exit(1);
  }

  let report = null;
  let legacyError = null;
  try {
    report = buildDoctorReport({
      repoRoot,
      homeDir,
      env: process.env,
      projectRoot,
      targets: options.targets,
    });
  } catch (error) {
    legacyError = error.message;
  }

  if (report) {
    report.capability = capability;
    const hasIssues = report.summary.errorCount > 0 || !report.configuration.valid;
    if (options.json) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printHuman(report);
      printCapabilityHuman(capability);
    }
    process.exitCode = hasIssues ? 1 : 0;
    return;
  }

  // Legacy drift-report failed (e.g. ajv missing): still emit the capability
  // section honestly, plus the captured legacy error. Never fabricate a clean report.
  const degraded = {
    generatedAt: new Date().toISOString(),
    capability,
    legacyReport: { ok: false, error: legacyError },
  };
  if (options.json) {
    console.log(JSON.stringify(degraded, null, 2));
  } else {
    console.log(`Legacy drift-report unavailable: ${legacyError}`);
    console.log('(install `ajv` or set NODE_PATH to a dependency tree to enable the drift report; capability below is independent of it)');
    printCapabilityHuman(capability);
    console.log(`\n${problemReportLines().join('\n')}`);
  }
  process.exitCode = 1;
}

main();
