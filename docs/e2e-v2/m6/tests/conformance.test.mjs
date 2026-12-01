// M6 static conformance — read-only verification of pinned surfaces under the
// isolated scratch HOME fixture. Active global config drift is recorded
// observationally and is never compared to a constant or used as a pass gate.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import * as F from './fixtures.mjs'

const require = createRequire(import.meta.url)
const { parseJsoncConfig } = require('../../../../scripts/lib/install/hook-consent.js')

const sha = (b) => createHash('sha256').update(b).digest('hex')
const ROOT = F.ROOT
const HOME = process.env.HOME
const REPORTS = join(ROOT, 'docs/e2e-v2/m6/reports')

const PINS = {
  'e2e.md': [join(ROOT, '.opencode/commands/e2e.md'), 'e1ce0cceb52b5012426cc95774e1b0b57595a5d49594c28c8cb078f1135d3d52'],
}

test('CONF-M6-0: pinned command definitions are byte-identical', () => {
  for (const name of ['e2e.md']) {
    const [path, expected] = PINS[name]
    assert.equal(existsSync(path), true, name)
    assert.equal(sha(readFileSync(path)), expected, name)
  }
})

test('CONF-M6-1: project and global command registration surfaces are present and parse', () => {
  // v2.1 reconciliation: byte-pinning owner-controlled active configs made this
  // check a gate over files M6 never owned and cannot hold stable (D2-era drift
  // is observational, see CONF-M6-4/5). Presence + parseability is the contract;
  // exact content belongs to the owner. The project surface is required; global
  // surfaces are validated only when present (a clean CI/dev machine without a
  // global opencode config is not a repo defect).
  const projectSurface = join(ROOT, '.opencode/opencode.json')
  assert.equal(existsSync(projectSurface), true, projectSurface)
  assert.doesNotThrow(() => JSON.parse(readFileSync(projectSurface, 'utf8')), `${projectSurface} is not valid JSON`)
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    const p = join(HOME, '.config/opencode', name)
    if (!existsSync(p)) continue
    const text = readFileSync(p, 'utf8')
    if (name.endsWith('.json')) {
      assert.doesNotThrow(() => JSON.parse(text), `${p} is not valid JSON`)
    } else {
      assert.doesNotThrow(() => parseJsoncConfig(text), `${p} is not valid JSONC`)
    }
  }
})

test('CONF-M6-2: TESTS.md and .governance/docs-map.json remain absent', () => {
  assert.equal(existsSync(join(ROOT, 'TESTS.md')), false)
  assert.equal(existsSync(join(ROOT, '.governance/docs-map.json')), false)
})

test('CONF-M6-3: frozen trees M1–M5 and contracts remain byte-identical', async () => {
  const result = (await import('./acceptance-ledger.mjs')).verifyFrozenTrees({ root: ROOT })
  assert.equal(result.trees.length, 6)
  assert.equal(result.allMatch, true)
  for (const t of result.trees) assert.equal(t.match, true, t.name)
})

test('CONF-M6-4: active owner config drift is observational only, never a gate', () => {
  // v2.1 reconciliation: the historical report is checked for INTERNAL
  // self-consistency only. It must never be compared against the live mutable
  // $HOME config — that comparison made an observational record look like a
  // gate over a file M6 does not own.
  const report = JSON.parse(readFileSync(join(REPORTS, 'm6-preflight.report.json'), 'utf8'))
  assert.match(report.owner_config_drift.observed_sha256, /^[0-9a-f]{64}$/)
  assert.equal(report.owner_config_drift.affects_pass_fail, false)
  assert.equal(report.owner_config_drift.compared_to_constant, false)
  assert.equal(report.owner_config_drift.modification_or_restoration_performed, false)
})

test('CONF-M6-5: emitted prompt-conformance report is internally consistent', () => {
  const report = JSON.parse(readFileSync(join(REPORTS, 'prompt-conformance.report.json'), 'utf8'))
  assert.equal(report.status, 'PASS')
  assert.equal(report.registry_writes, 0)
  assert.equal(report.runtime_enforcement_claimed, false)
  assert.equal(report.live_prompt_verification, 'NOT_RUN')
  assert.match(report.owner_config_drift.observed_sha256, /^[0-9a-f]{64}$/)
  assert.equal(report.owner_config_drift.affects_pass_fail, false)
  assert.equal(report.command_preimages.every((p) => p.match), true)
  assert.equal(report.project_config.match, true)
  assert.equal(Object.values(report.registry_absent).every(Boolean), true)
})

test('CONF-M6-6: all M6 writes stay inside docs/e2e-v2/m6/**', () => {
  const scope = JSON.parse(readFileSync(join(REPORTS, 'scope-check.report.json'), 'utf8'))
  assert.equal(scope.outside_writes, 0)
  assert.equal(scope.frozen_trees_all_match, true)
  for (const f of scope.files) assert.ok(f.path.startsWith('docs/e2e-v2/m6/'), f.path)
})
