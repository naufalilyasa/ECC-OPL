#!/usr/bin/env node
'use strict';
const { diagnoseAgentConfig } = require('./lib/agent-config/doctor');
const args = process.argv.slice(2);
if (args[0] !== 'validate' || args.slice(1).some(a => a !== '--json')) {
  console.error('Usage: ecc config validate [--json]. Canonical version is 1; no migration is required. Native configuration is never imported.');
  process.exitCode = 1;
} else {
  const report = diagnoseAgentConfig();
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.valid ? 0 : 1;
}
