'use strict';

const { isPackagingOnlySource } = require('./packaging-only-sources');

// Exact files removed by B6 commit 957b4fe6; not a prefix-based missing-file exemption.
const RETIRED = new Set([
  'scripts/lib/install-targets/adal-project.js',
  'scripts/lib/install-targets/codebuddy-project.js',
  'scripts/lib/install-targets/copilot-project.js',
  'scripts/lib/install-targets/gemini-project.js',
  'scripts/lib/install-targets/joycode-project.js',
  'scripts/lib/install-targets/openclaw-home.js',
  'scripts/lib/install-targets/qwen-home.js',
  'scripts/lib/install/copilot-agent.js',
  'scripts/lib/install/copilot-rule.js',
  // Retired OpenCode v1 plugin surface (deployment-safety amendment). These
  // target the OpenCode v1 Plugin API and are rejected at startup by OpenCode
  // 2.x (`PluginModule.LoadError`). ecc-hooks.ts was the v1 hook factory,
  // changed-files-store.ts backed the changed-files tool, and .opencode/tools/*
  // were only reachable through the failing v1 plugin. The V2-native
  // workflow-gate.ts is NOT retired. Listed by exact source-relative path so a
  // reinstall archives any unchanged managed copy instead of re-projecting it.
  '.opencode/plugins/ecc-hooks.ts',
  '.opencode/plugins/lib/changed-files-store.ts',
  '.opencode/tools/changed-files.ts',
  '.opencode/tools/dependency-analyzer.ts',
  '.opencode/tools/check-coverage.ts',
  '.opencode/tools/format-code.ts',
  '.opencode/tools/git-summary.ts',
  '.opencode/tools/lint-check.ts',
  '.opencode/tools/run-tests.ts',
  '.opencode/tools/security-audit.ts',
  '.opencode/tools/index.ts',
  '.opencode/tools/tool.ts',
]);

function classifyMissingSource(relative) {
  if (RETIRED.has(relative)) return 'retired-managed-source';
  if (isPackagingOnlySource(relative)) return 'packaging-only-metadata';
  if (relative === '.opencode/markers/code-review-quick.md'
    || relative === '.opencode/workflows/active.json') return 'runtime-only-marker';
  return 'missing-source-files';
}

module.exports = { classifyMissingSource };
