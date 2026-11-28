#!/usr/bin/env node
// Acceptance test for the Main Agent consolidation work item.
// Repo assertions always run. Assertions against the installed runtime are
// machine-local and only run with ECC_VERIFY_LOCAL_RUNTIME=1, so CI and fresh
// clones do not fail on a missing ~/.config/opencode.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')

const root = path.resolve(__dirname, '../..')
const globalConfigDir = path.join(os.homedir(), '.config/opencode')
const verifyLocalRuntime = process.env.ECC_VERIFY_LOCAL_RUNTIME === '1'

const read = (p) => fs.readFileSync(p, 'utf8')
const json = (p) => JSON.parse(read(p))

const repoCases = []
const runtimeCases = []
const check = (list, name, fn) => list.push({ name, fn })

check(repoCases, 'project instructions collapsed to the canonical entry', () => {
  assert.deepStrictEqual(json(path.join(root, '.opencode/opencode.json')).instructions, ['AGENTS.md'])
})

check(repoCases, 'intent-gate agent unregistered in project config', () => {
  assert.ok(!Object.hasOwn(json(path.join(root, '.opencode/opencode.json')).agent, 'intent-gate'))
})

check(repoCases, 'intent-gate prompt file absent from repo', () => {
  assert.ok(!fs.existsSync(path.join(root, '.opencode/prompts/agents/intent-gate.txt')))
})

check(repoCases, 'repo build prompt carries no gate protocol', () => {
  assert.ok(!/intent-gate/i.test(read(path.join(root, '.opencode/prompts/agents/build.txt'))))
})

check(repoCases, 'skill manager TUI no longer classifies the retired agent', () => {
  assert.ok(!read(path.join(root, 'scripts/skill-manager-tui.js')).includes("'intent-gate'"))
})

check(repoCases, 'workflow documentation no longer documents the gate protocol', () => {
  assert.ok(!/intent-gate/i.test(read(path.join(root, 'docs/CUSTOM-WORKFLOW.md'))))
})

check(repoCases, 'workflow-state skill no longer lists the gate log as writable state', () => {
  assert.ok(!/intent-gate/i.test(read(path.join(root, 'skills/workflow-state/SKILL.md'))))
})

check(repoCases, 'on-demand skill bodies stay installed while leaving the instruction array', () => {
  const skills = [
    'tdd-workflow', 'security-review', 'coding-standards', 'frontend-patterns',
    'frontend-slides', 'backend-patterns', 'e2e-testing', 'verification-loop',
    'api-design', 'strategic-compact', 'eval-harness',
  ]
  for (const s of skills) assert.ok(fs.existsSync(path.join(root, 'skills', s, 'SKILL.md')), `missing skills/${s}`)
})

check(runtimeCases, 'global instructions collapsed to the canonical entry', () => {
  assert.deepStrictEqual(json(path.join(globalConfigDir, 'opencode.json')).instructions, ['AGENTS.md'])
})

check(runtimeCases, 'intent-gate agent unregistered in global config', () => {
  assert.ok(!Object.hasOwn(json(path.join(globalConfigDir, 'opencode.json')).agent, 'intent-gate'))
})

check(runtimeCases, 'intent-gate model override removed from global jsonc', () => {
  assert.ok(!read(path.join(globalConfigDir, 'opencode.jsonc')).includes('"intent-gate"'))
})

check(runtimeCases, 'intent-gate prompt file absent from installed runtime', () => {
  assert.ok(!fs.existsSync(path.join(globalConfigDir, 'prompts/agents/intent-gate.txt')))
})

check(runtimeCases, 'installed build prompt carries no gate protocol and matches the repo copy', () => {
  const installed = read(path.join(globalConfigDir, 'prompts/agents/build.txt'))
  assert.ok(!/intent-gate/i.test(installed))
  assert.strictEqual(installed, read(path.join(root, '.opencode/prompts/agents/build.txt')))
})

check(runtimeCases, 'workflow gate no longer exempts the retired log path', () => {
  assert.ok(!/intent-gate\.log/.test(read(path.join(globalConfigDir, 'plugins/workflow-gate.ts'))))
})

check(runtimeCases, 'installer state no longer manages the retired log artifact', () => {
  const state = json(path.join(globalConfigDir, 'ecc-install-state.json'))
  assert.ok(Array.isArray(state.operations))
  assert.ok(!state.operations.some((op) => JSON.stringify(op).includes('intent-gate')))
})

let passed = 0
let failed = 0
let skipped = 0
for (const c of repoCases) {
  try {
    c.fn()
    passed += 1
    console.log(`PASS ${c.name}`)
  } catch (err) {
    failed += 1
    console.log(`FAIL ${c.name}\n     ${err.message}`)
  }
}
for (const c of runtimeCases) {
  if (!verifyLocalRuntime) {
    skipped += 1
    console.log(`SKIP ${c.name}`)
    continue
  }
  try {
    c.fn()
    passed += 1
    console.log(`PASS ${c.name}`)
  } catch (err) {
    failed += 1
    console.log(`FAIL ${c.name}\n     ${err.message}`)
  }
}

console.log(`Passed: ${passed}, Failed: ${failed}, Skipped: ${skipped}`)
process.exit(failed === 0 ? 0 : 1)
