'use strict';

/**
 * Focused tests for the A-10 amendment impact analysis (WI-20261210-003).
 *
 * Locks the four classification cases the owner brief requires, using SYNTHETIC
 * fixtures (plan markdown + a recorded acceptance event + real test/implementation
 * files). Dogfood claims are made from real recorded data elsewhere; this suite is
 * the deterministic behaviour lock.
 *
 *   (a) requirement identical in both versions + test/implementation identity still
 *       matches the recorded evidence  -> REUSE CANDIDATE
 *   (b) requirement content changed     -> REVALIDATE
 *   (c) requirement identical but the recorded test identity no longer matches the
 *       current test file               -> REVALIDATE
 *   (d) identity missing / not provable -> REVALIDATE
 *
 * Also locks: the analysis is READ-ONLY (it never mutates the target work item,
 * never mutates acceptance, never performs a reuse), and every classification
 * cites the identity evidence it compared.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const { analyzeAmendmentImpact, CLASSIFICATION } = require('../../scripts/lib/amendment-impact');
const { requirementDigest } = require('../../scripts/lib/work-item/work-item');

const ITEM_ID = 'WI-20261210-901-amend-fixture';

function sha256(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function makeTemp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Write a one-requirement plan-markdown version and return its path. */
function writePlanVersion(dir, name, requirementId, content) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `| IS-1 | ${content} [REQ:${requirementId}] |\n`);
  return file;
}

/**
 * Build a synthetic work item with:
 *   - a base + amended plan-markdown version for one requirement
 *   - an acceptance event binding the requirement to recorded test/implementation digests
 *   - current test + implementation files whose bytes the caller controls
 * The recorded digests are derived from `recorded` so tests can make them match or
 * diverge from the current files.
 */
function buildFixture(root, options) {
  const {
    requirementId = 'REQ-1',
    baseContent = 'The system SHALL do the thing.',
    amendedContent = baseContent,
    testFileContent = 'test bytes v1',
    implementationFileContent = 'impl bytes v1',
    recordedTestContent = testFileContent,
    recordedImplementationContent = implementationFileContent,
    withEvidence = true,
    eventOutcome = 'pass',
  } = options;

  const itemDir = path.join(root, '.ecc-opl', 'work-items', ITEM_ID);
  fs.mkdirSync(itemDir, { recursive: true });
  fs.writeFileSync(path.join(itemDir, 'manifest.json'), `${JSON.stringify({ id: ITEM_ID, status: 'active' }, null, 2)}\n`);

  const basePlan = writePlanVersion(itemDir, 'plan-base.md', requirementId, baseContent);
  const amendedPlan = writePlanVersion(itemDir, 'plan-amended.md', requirementId, amendedContent);

  const testFile = path.join(itemDir, 'fixture.test.js');
  const implementationFile = path.join(itemDir, 'fixture.js');
  fs.writeFileSync(testFile, testFileContent);
  fs.writeFileSync(implementationFile, implementationFileContent);

  if (withEvidence) {
    const event = {
      ts: '2026-12-10T00:00:00.000Z',
      workflow: 'verify',
      artifact: 'acceptance',
      outcome: eventOutcome,
      event_id: 'verify-1',
      requirement_id: requirementId,
      requirement_sha256: requirementDigest(baseContent),
      test_sha256: sha256(recordedTestContent),
      implementation_sha256: sha256(recordedImplementationContent),
    };
    fs.writeFileSync(path.join(itemDir, 'timeline.jsonl'), `${JSON.stringify(event)}\n`);
  } else {
    fs.writeFileSync(path.join(itemDir, 'timeline.jsonl'), '');
  }

  return { itemDir, basePlan, amendedPlan, testFile, implementationFile };
}

function snapshotDir(dir) {
  const digest = crypto.createHash('sha256');
  const visit = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else digest.update(entry.name).update(fs.readFileSync(full));
    }
  };
  visit(dir);
  return digest.digest('hex');
}

test('(a) identical requirement + unchanged test/implementation identity -> REUSE CANDIDATE', () => {
  const root = makeTemp('ecc-a10-reuse-');
  try {
    const fixture = buildFixture(root, {});
    const report = analyzeAmendmentImpact({
      root,
      itemId: ITEM_ID,
      basePath: fixture.basePlan,
      amendedPath: fixture.amendedPlan,
      testPath: fixture.testFile,
      implementationPath: fixture.implementationFile,
    });
    assert.equal(report.requirements.length, 1);
    const analysis = report.requirements[0];
    assert.equal(analysis.classification, CLASSIFICATION.REUSE);
    assert.equal(analysis.axes.requirement.status, 'unchanged');
    assert.equal(analysis.axes.test.status, 'unchanged');
    assert.equal(analysis.axes.implementation.status, 'unchanged');
    assert.equal(report.summary.reuseCandidates, 1);
    assert.equal(report.summary.revalidate, 0);
    // Every axis cites the evidence it compared.
    assert.ok(analysis.axes.requirement.evidence.base.contentSha256);
    assert.equal(analysis.axes.test.evidence.currentDigest, analysis.axes.test.evidence.recordedDigest);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('(b) requirement content changed -> REVALIDATE', () => {
  const root = makeTemp('ecc-a10-changed-');
  try {
    const fixture = buildFixture(root, {
      baseContent: 'The system SHALL do the thing.',
      amendedContent: 'The system SHALL do the thing differently.',
    });
    const report = analyzeAmendmentImpact({
      root,
      itemId: ITEM_ID,
      basePath: fixture.basePlan,
      amendedPath: fixture.amendedPlan,
      testPath: fixture.testFile,
      implementationPath: fixture.implementationFile,
    });
    const analysis = report.requirements[0];
    assert.equal(analysis.classification, CLASSIFICATION.REVALIDATE);
    assert.equal(analysis.axes.requirement.status, 'changed');
    assert.ok(analysis.reasons.some(reason => /requirement REQ-1 content changed/.test(reason)));
    // The changed requirement is cited with both digests and source files.
    assert.notEqual(analysis.axes.requirement.evidence.base.contentSha256, analysis.axes.requirement.evidence.amended.contentSha256);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('(c) requirement identical but test identity changed -> REVALIDATE', () => {
  const root = makeTemp('ecc-a10-testchanged-');
  try {
    // Recorded test digest corresponds to DIFFERENT bytes than the current test file.
    const fixture = buildFixture(root, {
      testFileContent: 'test bytes v2 (current)',
      recordedTestContent: 'test bytes v1 (recorded)',
    });
    const report = analyzeAmendmentImpact({
      root,
      itemId: ITEM_ID,
      basePath: fixture.basePlan,
      amendedPath: fixture.amendedPlan,
      testPath: fixture.testFile,
      implementationPath: fixture.implementationFile,
    });
    const analysis = report.requirements[0];
    assert.equal(analysis.classification, CLASSIFICATION.REVALIDATE);
    assert.equal(analysis.axes.requirement.status, 'unchanged', 'requirement itself is unchanged');
    assert.equal(analysis.axes.test.status, 'changed');
    assert.ok(analysis.reasons.some(reason => /test identity changed/.test(reason)));
    assert.equal(analysis.axes.implementation.status, 'unchanged');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('(d) identity missing / not provable -> REVALIDATE', () => {
  const root = makeTemp('ecc-a10-missing-');
  try {
    // No acceptance evidence recorded at all.
    const fixture = buildFixture(root, { withEvidence: false });
    const report = analyzeAmendmentImpact({
      root,
      itemId: ITEM_ID,
      basePath: fixture.basePlan,
      amendedPath: fixture.amendedPlan,
      testPath: fixture.testFile,
      implementationPath: fixture.implementationFile,
    });
    const analysis = report.requirements[0];
    assert.equal(analysis.classification, CLASSIFICATION.REVALIDATE);
    assert.equal(analysis.axes.requirement.status, 'unchanged');
    assert.equal(analysis.axes.test.status, 'missing');
    assert.equal(analysis.axes.implementation.status, 'missing');
    assert.ok(analysis.reasons.some(reason => /no acceptance evidence binds test identity/.test(reason)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('doubt falls to REVALIDATE: recorded digest with no current file is never reused', () => {
  const root = makeTemp('ecc-a10-unverifiable-');
  try {
    const fixture = buildFixture(root, {});
    const report = analyzeAmendmentImpact({
      root,
      itemId: ITEM_ID,
      basePath: fixture.basePlan,
      amendedPath: fixture.amendedPlan,
      // No test/implementation path supplied -> recorded digests cannot be re-verified.
    });
    const analysis = report.requirements[0];
    assert.equal(analysis.classification, CLASSIFICATION.REVALIDATE);
    assert.equal(analysis.axes.test.status, 'unverifiable');
    assert.equal(analysis.axes.implementation.status, 'unverifiable');
    assert.match(analysis.axes.test.reason, /no current test file was supplied/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('analysis is read-only: the target work item directory is never mutated', () => {
  const root = makeTemp('ecc-a10-readonly-');
  try {
    const fixture = buildFixture(root, {});
    const before = snapshotDir(fixture.itemDir);
    analyzeAmendmentImpact({
      root,
      itemId: ITEM_ID,
      basePath: fixture.basePlan,
      amendedPath: fixture.amendedPlan,
      testPath: fixture.testFile,
      implementationPath: fixture.implementationFile,
    });
    const after = snapshotDir(fixture.itemDir);
    assert.equal(after, before, 'analysis must not write to the target work item');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('requirements-identity JSON representation is supported alongside plan markdown', () => {
  const root = makeTemp('ecc-a10-identityjson-');
  try {
    const fixture = buildFixture(root, {});
    // Build base/amended as requirements-identity JSON (the shape P2 acceptance reads).
    const toIdentity = (file, content) => ({
      version: 1,
      requirements: [{ id: 'REQ-1', kind: 'acceptance', content, contentSha256: requirementDigest(content) }],
    });
    const baseJson = path.join(fixture.itemDir, 'identity-base.json');
    const amendedJson = path.join(fixture.itemDir, 'identity-amended.json');
    fs.writeFileSync(baseJson, `${JSON.stringify(toIdentity(baseJson, 'The system SHALL do the thing.'), null, 2)}\n`);
    fs.writeFileSync(amendedJson, `${JSON.stringify(toIdentity(amendedJson, 'The system SHALL do the thing.'), null, 2)}\n`);
    const report = analyzeAmendmentImpact({
      root,
      itemId: ITEM_ID,
      basePath: baseJson,
      amendedPath: amendedJson,
      testPath: fixture.testFile,
      implementationPath: fixture.implementationFile,
    });
    assert.equal(report.baseVersion.representation, 'requirements-identity-json');
    assert.equal(report.requirements[0].classification, CLASSIFICATION.REUSE);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI prints a JSON report and exits 0 (a REVALIDATE finding is a successful analysis)', () => {
  const root = makeTemp('ecc-a10-cli-');
  try {
    const fixture = buildFixture(root, {
      baseContent: 'The system SHALL do the thing.',
      amendedContent: 'The system SHALL do the thing differently.',
    });
    const result = spawnSync(process.execPath, [
      path.join(REPO_ROOT, 'scripts', 'amendment-impact.js'),
      '--item', ITEM_ID,
      '--base', fixture.basePlan,
      '--amended', fixture.amendedPlan,
      '--test', fixture.testFile,
      '--implementation', fixture.implementationFile,
    ], { cwd: root, encoding: 'utf8', timeout: 20000 });
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.tool, 'ecc-amendment-impact');
    assert.match(report.mode, /analysis-only/);
    assert.equal(report.requirements[0].classification, CLASSIFICATION.REVALIDATE);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
