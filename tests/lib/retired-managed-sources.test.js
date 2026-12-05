'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyMissingSource } = require('../../scripts/lib/retired-managed-sources');
test('exact retirement map distinguishes real missing sources and runtime marker', () => {
  assert.equal(classifyMissingSource('scripts/lib/install-targets/adal-project.js'), 'retired-managed-source');
  assert.equal(classifyMissingSource('.opencode/markers/code-review-quick.md'), 'runtime-only-marker');
  assert.equal(classifyMissingSource('scripts/lib/install-targets/opencode-home.js'), 'missing-source-files');
  assert.equal(classifyMissingSource('scripts/lib/install-targets/adal-project.js.extra'), 'missing-source-files');
  assert.equal(classifyMissingSource('../scripts/lib/install-targets/adal-project.js'), 'missing-source-files');
});
test('retired OpenCode v1 plugin surface is classified retired-managed-source', () => {
  // Exact source-relative paths removed by the deployment-safety amendment. Each must
  // classify as retired so a reinstall archives any unchanged managed copy instead of
  // re-projecting it from the (now absent) source.
  const retired = [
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
  ];
  for (const relative of retired) {
    assert.equal(classifyMissingSource(relative), 'retired-managed-source', relative);
  }
});
test('retained V2-native workflow-gate plugin is NOT retired', () => {
  // workflow-gate.ts loads and enforces under OpenCode 2.x; it must never land in the
  // retirement map, or a reinstall would archive the live gate.
  assert.equal(classifyMissingSource('.opencode/plugins/workflow-gate.ts'), 'missing-source-files');
});
