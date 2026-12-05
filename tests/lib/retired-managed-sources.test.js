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
