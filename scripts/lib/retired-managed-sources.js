'use strict';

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
]);

function classifyMissingSource(relative) {
  if (RETIRED.has(relative)) return 'retired-managed-source';
  if (relative === '.opencode/markers/code-review-quick.md') return 'runtime-only-marker';
  return 'missing-source-files';
}

module.exports = { classifyMissingSource };
