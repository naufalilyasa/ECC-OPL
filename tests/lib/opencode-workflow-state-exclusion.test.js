'use strict';

/**
 * Live workflow state is runtime data, not install content. It must never be
 * planned for writing, and a stale reconciliation must keep its record and file.
 */

const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createInstallPlanFromRequest } = require('../../scripts/lib/install/runtime');
const { classifyMissingSource } = require('../../scripts/lib/retired-managed-sources');

const REPO_ROOT = path.join(__dirname, '..', '..');

nodeTest('classifies live workflow state as a runtime marker, not a deletable stale file', () => {
  assert.equal(
    classifyMissingSource('.opencode/workflows/active.json'),
    'runtime-only-marker',
  );
});

nodeTest('the OpenCode home plan never writes .opencode/workflows/active.json', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workflow-state-exclusion-'));
  try {
    const plan = createInstallPlanFromRequest(
      { mode: 'manifest', target: 'opencode', moduleIds: ['platform-configs'] },
      {
        sourceRoot: REPO_ROOT,
        homeDir: root,
        projectRoot: root,
        env: { OPENCODE_CONFIG_DIR: root },
        exemptValidationCodes: ['opencode-plugin-not-built'],
      },
    );
    const destinations = plan.operations.map(operation => (
      String(operation.destinationPath).split(path.sep).join('/')
    ));
    assert.ok(
      !destinations.some(destination => destination.endsWith('/workflows/active.json')),
      'workflows/active.json must not be a planned destination',
    );
    assert.ok(
      destinations.some(destination => destination.endsWith('/instructions/ECC-COMMON.md')),
      'platform policy is still planned',
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
