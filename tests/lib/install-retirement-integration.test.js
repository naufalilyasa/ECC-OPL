'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { createManifestInstallPlan } = require('../../scripts/lib/install/plan');
const { applyInstallPlan } = require('../../scripts/lib/install/apply');
const repo = path.resolve(__dirname, '../..');
test('installer commits exact retirement and restores archive on receipt-write failure', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc retirement integration '));
  try {
    const plan = () => createManifestInstallPlan({ sourceRoot: repo, homeDir: path.join(temp, 'home'),
      projectRoot: temp, target: 'antigravity-cli', moduleIds: ['shared-script-utils'] });
    const first = plan(); applyInstallPlan(first);
    const sourceRelativePath = 'scripts/lib/install-targets/adal-project.js';
    const destinationPath = path.join(first.targetRoot, sourceRelativePath);
    fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
    fs.writeFileSync(destinationPath, 'legacy');
    const state = JSON.parse(fs.readFileSync(first.installStatePath));
    state.operations.push({ kind: 'copy-file', moduleId: 'shared-script-utils', sourceRelativePath,
      sourcePath: path.join(repo, sourceRelativePath), destinationPath, ownership: 'managed',
      strategy: 'preserve-relative-path', scaffoldOnly: false,
      contentSha256: crypto.createHash('sha256').update('legacy').digest('hex') });
    fs.writeFileSync(first.installStatePath, JSON.stringify(state));
    const unrelated = path.join(temp, 'concurrent.txt');
    assert.throws(() => applyInstallPlan(plan(), { beforeInstallStateWrite() {
      if (!fs.existsSync(destinationPath)) { fs.writeFileSync(unrelated, 'owner'); throw new Error('receipt-injected'); }
    } }), /receipt-injected/);
    assert.equal(fs.readFileSync(destinationPath, 'utf8'), 'legacy');
    assert.equal(fs.readFileSync(unrelated, 'utf8'), 'owner');
    assert.ok(JSON.parse(fs.readFileSync(first.installStatePath)).operations.some(op => op.destinationPath === destinationPath));
    applyInstallPlan(plan());
    assert.equal(fs.existsSync(destinationPath), false);
    assert.equal(JSON.parse(fs.readFileSync(first.installStatePath)).operations.some(op => op.destinationPath === destinationPath), false);
    applyInstallPlan(plan());
    assert.equal(fs.existsSync(destinationPath), false, 'rerun must not reinstall obsolete path');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
