#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validateDesignContract } = require('./validate-design-contract');
const { validateRulesFile } = require('./validate-rules');
const { KNOWN_CHECKS } = require('./checks');
const {
  evaluateGate,
  evaluateGateMulti,
  formatReportText,
  formatMultiReportText,
} = require('./gate-engine');
const { initDesignContract, freezeDesignContract } = require('./design-contract-workflow');
const { mapComponentsToPatterns, formatMappingReport } = require('./pattern-mapper');
const { prepareCanvasSession, classifyCanvasFeedback } = require('./canvas-bridge');
const { proposeAmend, applyAmend, regateStale } = require('./amend-contract');
const { generateComponentRegistry } = require('./component-registry');
const { captureWebpBaseline } = require('./baseline-webp');
const { loadBuildState } = require('./build-state');

function parseFlags(args) {
  const out = { _: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = args[i + 1];
      if (!next || next.startsWith('--')) {
        out[key] = true;
      } else {
        out[key] = next;
        i += 1;
      }
    } else {
      out._.push(a);
    }
  }
  return out;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);

  if (!cmd || cmd === '--help' || cmd === '-h') {
    console.log([
      'Usage:',
      '  node scripts/design-gate/cli.js validate-contract <DESIGN.md> [--json]',
      '  node scripts/design-gate/cli.js validate-rules <rules.json> [--verify-fixtures] [--json]',
      '  node scripts/design-gate/cli.js run --target <html-or-url> --rules <rules.json> [--design <DESIGN.md>] [--source-dir <dir>] [--mode section|full] [--section <css>] [--require-coverage] [--format text|json]',
      '  node scripts/design-gate/cli.js ui-ux-gate --target <html-or-url> [--rules <rules.json>] [--project <dir>] [--design <DESIGN.md>] [--source-dir <dir>] [--mode section|full] [--section <css>] [--section-id <id>] [--allow-warn] [--require-coverage] [--format text|json]',
      '  node scripts/design-gate/cli.js contract-init --project <dir> [--id <slug>] [--name "<Name>"] [--overwrite]',
      '  node scripts/design-gate/cli.js contract-freeze --project <dir> --token "APPROVE DESIGN-CONTRACT <sha256>"',
      '  node scripts/design-gate/cli.js pattern-map --project <dir> [--design <DESIGN.md>] [--format text|json]',
      '  node scripts/design-gate/cli.js canvas-prepare --project <dir> --artifact <file> [--run-id <id>]',
      '  node scripts/design-gate/cli.js canvas-classify --project <dir> --feedback "<text>" [--target-file <file>]',
      '  node scripts/design-gate/cli.js amend-propose --project <dir> --proposed <DESIGN.proposed.md> [--summary "<text>"] [--id <AMEND-ID>]',
      '  node scripts/design-gate/cli.js amend-apply --project <dir> --id <AMEND-ID> --token "APPROVE AMEND <id> <sha256>"',
      '  node scripts/design-gate/cli.js regate-stale --project <dir> [--format text|json]',
      '  node scripts/design-gate/cli.js registry-generate --project <dir> [--source <src>] [--format text|json]',
      '  node scripts/design-gate/cli.js baseline-webp --project <dir> --section-id <id> --target <html-or-url> [--section <css>]',
    ].join('\n'));
    process.exit(0);
  }

  if (cmd === 'validate-contract') {
    const file = flags._[0];
    if (!file) { console.error('Missing path to DESIGN.md'); process.exit(2); }
    const res = validateDesignContract(file);
    if (flags.json) {
      console.log(JSON.stringify({ valid: res.valid, sourcePath: res.sourcePath, errors: res.errors, warnings: res.warnings, tokens: res.tokens }, null, 2));
    } else {
      console.log(`${res.valid ? 'VALID' : 'INVALID'}: ${res.sourcePath} (${res.errors.length} errors, ${res.warnings.length} warnings)`);
      for (const e of res.errors) console.log(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
      for (const w of res.warnings) console.log(`  [WARN]  ${w.code} (${w.path}): ${w.message}`);
    }
    process.exit(res.valid ? 0 : 1);
  }

  if (cmd === 'validate-rules') {
    const file = flags._[0];
    if (!file) { console.error('Missing path to rules.json'); process.exit(2); }
    const res = validateRulesFile(file, { knownChecks: KNOWN_CHECKS, verifyFixtures: Boolean(flags['verify-fixtures']) });
    if (flags.json) {
      console.log(JSON.stringify({ valid: res.valid, sourcePath: res.sourcePath, summary: res.summary, errors: res.errors, warnings: res.warnings }, null, 2));
    } else {
      console.log(`${res.valid ? 'VALID' : 'INVALID'}: ${res.sourcePath} (${res.errors.length} errors)`);
      if (res.summary) console.log(`  Summary: ${JSON.stringify(res.summary)}`);
      for (const e of res.errors) console.log(`  [ERROR] ${e.code} (${e.path}): ${e.message}`);
    }
    process.exit(res.valid ? 0 : 1);
  }

  if (cmd === 'run' || cmd === 'ui-ux-gate') {
    if (!flags.target) { console.error('Missing required --target <html-or-url>'); process.exit(2); }
    let rulesPaths = flags.rules ? [flags.rules] : [];
    let designPath = flags.design || null;
    if (flags.project && (rulesPaths.length === 0 || !designPath)) {
      let state = loadBuildState(flags.project);
      if (!designPath && state.contract?.path) {
        designPath = path.resolve(flags.project, state.contract.path);
      }
      if (rulesPaths.length === 0) {
        const existingSelected = state.patternMapping?.selectedRuleSets || [];
        const existingFoundation = state.patternMapping?.foundationRuleSets || [];
        const hasMissingPath = [...existingSelected, ...existingFoundation].some(r => !r?.rulesPath || !fs.existsSync(r.rulesPath));
        if (existingSelected.length === 0 || hasMissingPath) {
          mapComponentsToPatterns({
            projectRoot: flags.project,
            designPath,
            persist: true,
          });
          state = loadBuildState(flags.project);
        }
        const selected = state.patternMapping?.selectedRuleSets || [];
        const foundation = state.patternMapping?.foundationRuleSets || [];
        const secSkills = flags['section-id'] ? (state.sections?.[flags['section-id']]?.patternSkills || []) : [];
        if (secSkills.length) {
          const matchedSets = selected.filter(r => secSkills.includes(r.skill));
          rulesPaths = (matchedSets.length ? matchedSets : selected).map(r => r.rulesPath);
        } else {
          // Include all mapped component/flow skills PLUS deterministic global-foundation skills
          const detFoundation = foundation.filter(r => (r.deterministicCount || 0) > 0);
          const merged = new Map();
          for (const r of [...selected, ...detFoundation]) {
            if (r && r.rulesPath && fs.existsSync(r.rulesPath)) merged.set(r.skill, r.rulesPath);
          }
          rulesPaths = [...merged.values()];
        }
      }
    }
    if (rulesPaths.length === 0) { console.error('Missing --rules <rules.json> (or run pattern-map with --project first)'); process.exit(2); }

    const requireCoverage = Boolean(flags['require-coverage']);
    let output;
    if (rulesPaths.length === 1) {
      output = await evaluateGate({
        target: flags.target,
        rulesPath: rulesPaths[0],
        designContractPath: designPath,
        sourceDir: flags['source-dir'] || null,
        mode: flags.mode === 'section' ? 'section' : 'full',
        sectionSelector: flags.section || null,
        sectionId: flags['section-id'] || null,
        projectRoot: flags.project || null,
        requireCoverage,
      });
      if (flags.format === 'json') console.log(JSON.stringify(output, null, 2));
      else console.log(formatReportText(output));
    } else {
      // Single page.goto + shared DOM snapshot across all mapped rulesets (30x faster)
      output = await evaluateGateMulti({
        target: flags.target,
        rulesPaths,
        designContractPath: designPath,
        sourceDir: flags['source-dir'] || null,
        mode: flags.mode === 'section' ? 'section' : 'full',
        sectionSelector: flags.section || null,
        sectionId: flags['section-id'] || null,
        projectRoot: flags.project || null,
        requireCoverage,
      });
      if (flags.format === 'json') console.log(JSON.stringify(output, null, 2));
      else console.log(formatMultiReportText(output));
    }

    if (cmd === 'ui-ux-gate') {
      if (output.verdict === 'BLOCK') { process.exitCode = 1; return; }
      if (output.verdict === 'WARN' && !flags['allow-warn']) { process.exitCode = 3; return; }
      if (output.verdict === 'UNENFORCED' && requireCoverage) { process.exitCode = 3; return; }
      process.exitCode = 0;
      return;
    }
    if (output.verdict === 'BLOCK') { process.exitCode = 1; return; }
    if (output.verdict === 'UNENFORCED' && requireCoverage) { process.exitCode = 3; return; }
    process.exitCode = 0;
    return;
  }

  if (cmd === 'contract-init') {
    if (!flags.project) { console.error('Missing --project <dir>'); process.exit(2); }
    const res = initDesignContract({
      projectRoot: flags.project,
      contractId: flags.id || 'project-design',
      name: flags.name || 'Project Design System',
      overwrite: Boolean(flags.overwrite),
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  }

  if (cmd === 'contract-freeze') {
    if (!flags.project) { console.error('Missing --project <dir>'); process.exit(2); }
    const res = freezeDesignContract({
      projectRoot: flags.project,
      designPath: flags.design || null,
      ownerApprovalToken: flags.token || '',
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'pattern-map') {
    if (!flags.project) { console.error('Missing --project <dir>'); process.exit(2); }
    const res = mapComponentsToPatterns({
      projectRoot: flags.project,
      designPath: flags.design || null,
    });
    if (flags.format === 'json') console.log(JSON.stringify(res, null, 2));
    else console.log(formatMappingReport(res));
    process.exit(0);
  }

  if (cmd === 'canvas-prepare') {
    if (!flags.project || !flags.artifact) { console.error('Missing --project and --artifact'); process.exit(2); }
    console.log(JSON.stringify(prepareCanvasSession({
      projectRoot: flags.project,
      artifactPath: flags.artifact,
      runId: flags['run-id'] || 'design-gate-run',
    }), null, 2));
    process.exit(0);
  }

  if (cmd === 'canvas-classify') {
    if (!flags.project || !flags.feedback) { console.error('Missing --project and --feedback'); process.exit(2); }
    console.log(JSON.stringify(classifyCanvasFeedback({
      projectRoot: flags.project,
      feedbackText: flags.feedback,
      targetFile: flags['target-file'] || null,
    }), null, 2));
    process.exit(0);
  }

  if (cmd === 'amend-propose') {
    if (!flags.project || !flags.proposed) { console.error('Missing --project and --proposed'); process.exit(2); }
    const res = proposeAmend({
      projectRoot: flags.project,
      designPath: flags.design || null,
      proposedDesignPath: flags.proposed,
      summary: flags.summary || 'Contract token amendment',
      amendId: flags.id || null,
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  }

  if (cmd === 'amend-apply') {
    if (!flags.project || !flags.id) { console.error('Missing --project and --id'); process.exit(2); }
    const res = applyAmend({
      projectRoot: flags.project,
      amendId: flags.id,
      ownerApprovalToken: flags.token || '',
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'regate-stale') {
    if (!flags.project) { console.error('Missing --project <dir>'); process.exit(2); }
    const res = await regateStale({
      projectRoot: flags.project,
      evaluateGateFn: evaluateGate,
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(res.ok ? 0 : 1);
  }

  if (cmd === 'registry-generate') {
    if (!flags.project) { console.error('Missing --project <dir>'); process.exit(2); }
    const res = generateComponentRegistry({
      projectRoot: flags.project,
      sourceDir: flags.source || 'src',
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  }

  if (cmd === 'baseline-webp') {
    if (!flags.project || !flags['section-id'] || !flags.target) {
      console.error('Missing --project, --section-id, and --target');
      process.exit(2);
    }
    const res = await captureWebpBaseline({
      projectRoot: flags.project,
      sectionId: flags['section-id'],
      target: flags.target,
      sectionSelector: flags.section || null,
    });
    console.log(JSON.stringify(res, null, 2));
    process.exit(0);
  }

  console.error(`Unknown subcommand: ${cmd}`);
  process.exit(2);
}

main().catch(err => {
  console.error(`DESIGN_GATE_ERROR: ${err.message}`);
  process.exit(2);
});
