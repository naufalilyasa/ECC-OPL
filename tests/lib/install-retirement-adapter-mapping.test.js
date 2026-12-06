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
const LEGACY_SOURCE = '.opencode/tools/index.ts';

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function makePlan(temp) {
  return createManifestInstallPlan({
    sourceRoot: repo,
    homeDir: path.join(temp, 'home'),
    projectRoot: temp,
    target: 'opencode',
    moduleIds: ['platform-configs'],
    hookConsent: 'disabled',
    exemptValidationCodes: ['opencode-plugin-not-built'],
  });
}

function seedLegacyRecord(plan, receiptPath, content) {
  const destinationPath = path.join(plan.targetRoot, 'tools', 'index.ts');
  fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
  fs.writeFileSync(destinationPath, content);
  const state = JSON.parse(fs.readFileSync(receiptPath));
  state.operations.push({
    kind: 'copy-file',
    moduleId: 'platform-configs',
    sourceRelativePath: LEGACY_SOURCE,
    sourcePath: path.join(repo, LEGACY_SOURCE),
    destinationPath,
    ownership: 'managed',
    strategy: 'preserve-relative-path',
    scaffoldOnly: false,
    contentSha256: sha256('legacy'),
  });
  fs.writeFileSync(receiptPath, JSON.stringify(state));
  return destinationPath;
}

test('opencode-home archives an unchanged legacy retired record at its adapter-mapped destination', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc adapter retirement '));
  try {
    const first = makePlan(temp);
    applyInstallPlan(first);
    const destinationPath = seedLegacyRecord(first, first.installStatePath, 'legacy');
    const archivePath = path.join(first.targetRoot, '.ecc-retired', sha256('legacy'), 'tools/index.ts.disabled');
    const workflowGate = path.join(first.targetRoot, 'plugins', 'workflow-gate.ts');
    assert.ok(fs.existsSync(workflowGate), 'workflow-gate.ts is installed');
    const workflowGateDigest = sha256(fs.readFileSync(workflowGate, 'utf8'));

    applyInstallPlan(makePlan(temp));

    assert.equal(fs.existsSync(destinationPath), false, 'legacy destination is archived away');
    assert.equal(fs.readFileSync(archivePath, 'utf8'), 'legacy', 'archive keeps the verified bytes');
    const receipt = JSON.parse(fs.readFileSync(first.installStatePath));
    assert.equal(receipt.operations.some((op) => op.destinationPath === destinationPath), false,
      'retired record left the receipt');
    assert.equal(sha256(fs.readFileSync(workflowGate, 'utf8')), workflowGateDigest,
      'workflow-gate.ts is not retired and keeps its bytes');

    applyInstallPlan(makePlan(temp));
    assert.equal(fs.existsSync(destinationPath), false, 'rerun does not resurrect the retired record');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});

test('opencode-home preserves an owner-modified legacy record instead of archiving it', () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'ecc adapter retirement owner '));
  try {
    const first = makePlan(temp);
    applyInstallPlan(first);
    const destinationPath = seedLegacyRecord(first, first.installStatePath, 'legacy');
    fs.writeFileSync(destinationPath, 'owner-edited');
    const ownerDigest = sha256('owner-edited');

    applyInstallPlan(makePlan(temp));

    assert.equal(fs.readFileSync(destinationPath, 'utf8'), 'owner-edited', 'owner bytes are intact');
    const receipt = JSON.parse(fs.readFileSync(first.installStatePath));
    assert.ok(receipt.operations.some((op) => op.destinationPath === destinationPath),
      'the owner-modified record is retained');
    const archiveRoot = path.join(first.targetRoot, '.ecc-retired', ownerDigest);
    assert.equal(fs.existsSync(archiveRoot), false, 'no archive was created from owner bytes');
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
});
