// E2E-09 regression: strict reporter normalization and explicit positive
// eligibility in the PRODUCT verifier. Every negative probe asserts
// `eligible === false` strictly (rejected inputs can never carry eligibility),
// and malformed or non-covering runs can never grant coverage credit.
// Synthetic artifacts are validator fixtures, never proof of a real run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { verifyExecutionEvidence } from '../../../../.opencode/scripts/e2e-runtime/acceptance-ledger.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const sha = (s) => createHash('sha256').update(Buffer.from(String(s), 'utf8')).digest('hex')
const SPEC_TEXT = 'module.exports = () => 1\n'
const SPEC_SHA = sha(SPEC_TEXT)
const NODE_TITLE = 'checkout flow > confirms'
const TEST_ID = 'TEST-E2E-001'
const COMMAND = 'node tests/checkout.spec.cjs'

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'e2e-strict-'))
  const repo = join(dir, 'repo'); mkdirSync(join(repo, 'tests'), { recursive: true })
  writeFileSync(join(repo, 'tests/checkout.spec.cjs'), SPEC_TEXT)
  const ev = join(dir, 'evidence'); mkdirSync(ev, { recursive: true })
  return { dir, repo, ev }
}

// evidence(): builds a sha-consistent bundle + reporter artifact. The reporter
// defaults to the V2.0 key/value text format; `format: 'json'` emits the JSON
// reporter shape (camelCase aliases, boolean skipped, numeric test_count) that
// parseReporter normalizes. `undefined` field values are omitted entirely, so a
// "missing field" probe genuinely omits the key rather than writing "undefined".
function evidence(dir, { reporter = {}, bundle = {}, runKey = 'happy', runOverrides = {}, format = 'text' } = {}) {
  const base = { status: 'PASS', exit_code: 0, assertion: 'behavioral', test_count: 1, skipped: 'false',
    test_id: TEST_ID, command: COMMAND }
  const fields = { ...base, ...reporter }
  const omitUndefined = (obj) => Object.fromEntries(
    Object.entries(obj).filter(([, v]) => v !== undefined))
  let reporterText
  if (format === 'json') {
    const json = omitUndefined({
      status: fields.status, exitCode: fields.exit_code, assertionKind: fields.assertion,
      testCount: fields.test_count, skipped: fields.skipped === 'true' ? true
        : fields.skipped === 'false' ? false : fields.skipped,
      testId: fields.test_id, command: fields.command,
    })
    reporterText = JSON.stringify(json)
  } else {
    const lines = ['# PLAYWRIGHT REPORTER']
    for (const [k, v] of Object.entries({
      status: fields.status, exit_code: fields.exit_code, assertion: fields.assertion,
      test_count: fields.test_count, skipped: fields.skipped,
      test_id: fields.test_id, command: fields.command,
    })) if (v !== undefined) lines.push(`${k}: ${v}`)
    reporterText = lines.join('\n') + '\n'
  }
  const art = 'evidence.txt'; writeFileSync(join(dir, art), reporterText)
  const run = { executionMethod: 'real_playwright_scratch', targetLabel: 'E2E_NONPROD_LOCAL_FIXTURE',
    status: 'PASS', exitCode: 0, assertionKind: 'behavioral', testCount: 1, skipped: false,
    ...runOverrides,
    artifacts: [{ path: art, bytes: Buffer.byteLength(reporterText), sha256: sha(reporterText) }] }
  const body = { scenario_id: 'C04', acceptance: ['C04'], spec: 'tests/checkout.spec.cjs',
    spec_sha256: SPEC_SHA, test_node: NODE_TITLE, command: COMMAND, test_id: TEST_ID,
    runs: { [runKey]: run }, ...bundle }
  const bytes = JSON.stringify(body)
  const path = join(dir, 'playwright-evidence.json'); writeFileSync(path, bytes)
  return { path, sha: sha(bytes) }
}

function verify(dir, ev, overrides = {}) {
  return verifyExecutionEvidence({
    evidenceRoot: dir, evidencePath: 'playwright-evidence.json', expectedSha256: ev.sha,
    testId: TEST_ID, specPath: 'tests/checkout.spec.cjs', specSha256: SPEC_SHA, testNode: NODE_TITLE,
    specRoot: join(dir, '..', 'repo'), runKey: 'happy', authorizedTarget: 'E2E_NONPROD_LOCAL_FIXTURE', ...overrides,
  })
}

test('E2E-09 positive control: genuine behavioral PASS is eligible', () => {
  const f = fixture(); const ev = evidence(f.ev)
  const r = verify(f.ev, ev)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.code, 'VERIFIED')
  assert.equal(r.verdict, 'PASS_VERIFIED')
  assert.equal(r.eligible, true)
})

const REJECTS = [
  ['status BLOCKED is non-covering', { reporter: { status: 'BLOCKED' } }, (r) => { assert.equal(r.ok, true); assert.equal(r.verdict, 'BLOCKED') }],
  ['missing status', { reporter: { status: undefined } }, (r) => { assert.equal(r.ok, false); assert.equal(r.code, 'REPORTER_FIELDS_MALFORMED'); assert.ok(r.fields.includes('status')) }],
  ['unknown status', { reporter: { status: 'OK' } }, (r) => { assert.equal(r.ok, false); assert.equal(r.code, 'REPORTER_FIELDS_MALFORMED') }],
  ['fractional test_count 0.5', { reporter: { test_count: 0.5 } }, (r) => { assert.equal(r.ok, false); assert.equal(r.code, 'REPORTER_FIELDS_MALFORMED'); assert.ok(r.fields.includes('test_count')) }],
  ['missing skipped field', { reporter: { skipped: undefined } }, (r) => { assert.equal(r.ok, false); assert.equal(r.code, 'REPORTER_FIELDS_MALFORMED'); assert.ok(r.fields.includes('skipped')) }],
  ['skipped string "true" is skipped, not pass', { reporter: { skipped: 'true' } }, (r) => { assert.equal(r.ok, true); assert.equal(r.verdict, 'NOT_EXECUTED') }],
  ['zero executed tests', { reporter: { test_count: 0 } }, (r) => { assert.equal(r.ok, true); assert.equal(r.verdict, 'NOT_EXECUTED') }],
  ['contradictory PASS with non-zero exit', { reporter: { exit_code: 1 } }, (r) => { assert.equal(r.ok, true); assert.equal(r.verdict, 'FAIL') }],
  ['non-behavioral assertion', { reporter: { assertion: 'visibility-only' } }, (r) => { assert.equal(r.ok, true); assert.equal(r.verdict, 'PASS_UNVERIFIED') }],
  ['unparseable exit code', { reporter: { exit_code: '0.5' } }, (r) => { assert.equal(r.ok, false); assert.equal(r.code, 'REPORTER_FIELDS_MALFORMED'); assert.ok(r.fields.includes('exit_code')) }],
]

for (const [name, over, extra] of REJECTS) {
  test(`E2E-09 ${name} → eligible strictly false`, () => {
    const f = fixture(); const ev = evidence(f.ev, over)
    const r = verify(f.ev, ev)
    extra(r)
    assert.equal(r.eligible, false, JSON.stringify(r))
  })
}

test('E2E-09 TEST-ID mismatch → eligible strictly false', () => {
  const f = fixture(); const ev = evidence(f.ev, { reporter: { test_id: 'TEST-E2E-999' } })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, false); assert.match(String(r.code), /TEST_ID_MISMATCH/)
  assert.equal(r.eligible, false)
})

test('E2E-09 test-node mismatch → eligible strictly false', () => {
  const f = fixture(); const ev = evidence(f.ev, { bundle: { test_node: 'other > node' } })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, false); assert.equal(r.code, 'TEST_NODE_MISMATCH')
  assert.equal(r.eligible, false)
})

test('E2E-09 spec hash mismatch → eligible strictly false', () => {
  const f = fixture(); const ev = evidence(f.ev, { bundle: { spec_sha256: sha('wrong spec') } })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, false); assert.match(String(r.code), /SPEC_DIGEST_MISMATCH/)
  assert.equal(r.eligible, false)
})

test('E2E-09 changed spec bytes on disk → eligible strictly false', () => {
  const f = fixture(); const ev = evidence(f.ev)
  writeFileSync(join(f.repo, 'tests/checkout.spec.cjs'), SPEC_TEXT + '// changed\n')
  const r = verify(f.ev, ev)
  assert.equal(r.ok, false); assert.equal(r.code, 'SPEC_FILE_DIGEST_MISMATCH')
  assert.equal(r.eligible, false)
})

test('E2E-09 evidence hash mismatch → eligible strictly false', () => {
  const f = fixture(); const ev = evidence(f.ev)
  const r = verify(f.ev, ev, { expectedSha256: sha('fabricated') })
  assert.equal(r.ok, false); assert.equal(r.code, 'EVIDENCE_SHA_MISMATCH')
  assert.equal(r.eligible, false)
})

test('E2E-09 unauthorized environment label → eligible strictly false', () => {
  const f = fixture(); const ev = evidence(f.ev, { runOverrides: { targetLabel: 'SHARED_STAGING' } })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, false); assert.equal(r.code, 'TARGET_NOT_AUTHORIZED')
  assert.equal(r.eligible, false)
})

test('E2E-09 caller assertion_kind text is never trusted over the artifact', () => {
  // The bundle claims behavioral; the reporter artifact says visibility-only.
  // Eligibility must follow the artifact, so this cannot become covered.
  const f = fixture(); const ev = evidence(f.ev, { reporter: { assertion: 'visibility-only' } })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, true); assert.equal(r.verdict, 'PASS_UNVERIFIED')
  assert.equal(r.eligible, false)
})

// --- JSON reporter shape (parseReporter's camelCase aliases / typed fields) ---

test('E2E-09 JSON reporter positive control: genuine behavioral PASS is eligible', () => {
  const f = fixture(); const ev = evidence(f.ev, { format: 'json' })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.code, 'VERIFIED')
  assert.equal(r.verdict, 'PASS_VERIFIED')
  assert.equal(r.eligible, true)
})

test('E2E-09 JSON reporter BLOCKED with zero test_count is BLOCKED, not NOT_EXECUTED', () => {
  const f = fixture()
  const ev = evidence(f.ev, { reporter: { status: 'BLOCKED', test_count: 0 }, format: 'json' })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.verdict, 'BLOCKED')
  assert.equal(r.eligible, false)
})

test('E2E-09 JSON reporter FAIL with zero test_count is FAIL, not NOT_EXECUTED', () => {
  const f = fixture()
  const ev = evidence(f.ev, { reporter: { status: 'FAIL', test_count: 0, exit_code: 1 }, format: 'json' })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.verdict, 'FAIL')
  assert.equal(r.eligible, false)
})

test('E2E-09 text BLOCKED with zero test_count is BLOCKED, not NOT_EXECUTED', () => {
  const f = fixture()
  const ev = evidence(f.ev, { reporter: { status: 'BLOCKED', test_count: 0 } })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.verdict, 'BLOCKED')
  assert.equal(r.eligible, false)
})

test('E2E-09 JSON non-reporter object artifact is not a reporter', () => {
  // A `.json` artifact that is unrelated (trace metadata) must not lock in as
  // the reporter and fail a run that has a valid reporter artifact.
  const f = fixture()
  const metaPath = 'meta.json'
  writeFileSync(join(f.ev, metaPath), JSON.stringify({ trace: 'ok', durationMs: 12 }))
  const metaBytes = Buffer.byteLength(JSON.stringify({ trace: 'ok', durationMs: 12 }))
  const reporterText = JSON.stringify({ status: 'PASS', exitCode: 0, assertionKind: 'behavioral',
    testCount: 1, skipped: false, testId: TEST_ID, command: COMMAND })
  writeFileSync(join(f.ev, 'evidence.txt'), reporterText)
  const run = { executionMethod: 'real_playwright_scratch', targetLabel: 'E2E_NONPROD_LOCAL_FIXTURE',
    status: 'PASS', exitCode: 0, assertionKind: 'behavioral', testCount: 1, skipped: false,
    artifacts: [
      { path: metaPath, bytes: metaBytes, sha256: sha(JSON.stringify({ trace: 'ok', durationMs: 12 })) },
      { path: 'evidence.txt', bytes: Buffer.byteLength(reporterText), sha256: sha(reporterText) },
    ] }
  const body = { scenario_id: 'C04', acceptance: ['C04'], spec: 'tests/checkout.spec.cjs',
    spec_sha256: SPEC_SHA, test_node: NODE_TITLE, command: COMMAND, test_id: TEST_ID,
    runs: { happy: run } }
  const bytes = JSON.stringify(body)
  const path = join(f.ev, 'playwright-evidence.json'); writeFileSync(path, bytes)
  const r = verify(f.ev, { path, sha: sha(bytes) })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.verdict, 'PASS_VERIFIED')
  assert.equal(r.eligible, true)
})

test('E2E-09 JSON array artifact is never a reporter', () => {
  const f = fixture()
  const arrPath = 'trace.json'
  writeFileSync(join(f.ev, arrPath), JSON.stringify([1, 2, 3]))
  const arrBytes = Buffer.byteLength(JSON.stringify([1, 2, 3]))
  const reporterText = JSON.stringify({ status: 'PASS', exitCode: 0, assertionKind: 'behavioral',
    testCount: 1, skipped: false, testId: TEST_ID, command: COMMAND })
  writeFileSync(join(f.ev, 'evidence.txt'), reporterText)
  const run = { executionMethod: 'real_playwright_scratch', targetLabel: 'E2E_NONPROD_LOCAL_FIXTURE',
    status: 'PASS', exitCode: 0, assertionKind: 'behavioral', testCount: 1, skipped: false,
    artifacts: [
      { path: arrPath, bytes: arrBytes, sha256: sha(JSON.stringify([1, 2, 3])) },
      { path: 'evidence.txt', bytes: Buffer.byteLength(reporterText), sha256: sha(reporterText) },
    ] }
  const body = { scenario_id: 'C04', acceptance: ['C04'], spec: 'tests/checkout.spec.cjs',
    spec_sha256: SPEC_SHA, test_node: NODE_TITLE, command: COMMAND, test_id: TEST_ID,
    runs: { happy: run } }
  const bytes = JSON.stringify(body)
  const path = join(f.ev, 'playwright-evidence.json'); writeFileSync(path, bytes)
  const r = verify(f.ev, { path, sha: sha(bytes) })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.verdict, 'PASS_VERIFIED')
  assert.equal(r.eligible, true)
})

test('E2E-09 substring assertion "behavioral-ish" is rejected, not accepted', () => {
  // parseReporter must not substring-match: "behavioral-ish" is NOT behavioral.
  const f = fixture(); const ev = evidence(f.ev, { reporter: { assertion: 'behavioral-ish' } })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, false, JSON.stringify(r))
  assert.equal(r.code, 'REPORTER_FIELDS_MALFORMED')
  assert.ok(r.fields.includes('assertion_kind'))
  assert.equal(r.eligible, false)
})

test('E2E-09 JSON float exit code is rejected, not coerced', () => {
  const f = fixture(); const ev = evidence(f.ev, { reporter: { exit_code: 0.5 }, format: 'json' })
  const r = verify(f.ev, ev)
  assert.equal(r.ok, false, JSON.stringify(r))
  assert.equal(r.code, 'REPORTER_FIELDS_MALFORMED')
  assert.ok(r.fields.includes('exit_code'))
  assert.equal(r.eligible, false)
})
