/**
 * Retirement guard for the former Pi coding-agent harness.
 *
 * ECC retired the Pi secondary harness: the generated `pi/` profile, the
 * `pi` package manifest key, the `.pi/` adapter, and the `build-pi-core`
 * generator are gone. This test asserts they stay gone, and that the shared
 * surfaces the old `pi` manifest merely pointed at are untouched.
 */

const assert = require("assert")
const fs = require("fs")
const path = require("path")

const ROOT = path.resolve(__dirname, "../..")

let passed = 0
let failed = 0

function runTest(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
    passed += 1
  } catch (error) {
    console.log(`  ✗ ${name}`)
    console.error(`    ${error.message}`)
    failed += 1
  }
}

const packageJson = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"))

runTest("package.json has no pi manifest key", () => {
  assert.ok(!Object.prototype.hasOwnProperty.call(packageJson, "pi"), "package.json must not define a pi key")
})

runTest("package.json does not ship a .pi/ adapter", () => {
  const files = Array.isArray(packageJson.files) ? packageJson.files : []
  assert.ok(!files.includes(".pi/"), "files array must not include .pi/")
  assert.ok(!files.some(entry => String(entry).startsWith("pi/")), "files array must not include pi/")
})

runTest("no generator or manifest for the retired Pi profile remains", () => {
  for (const relativePath of [
    "scripts/build-pi-core.js",
    "scripts/ci/pi-core-load-test.js",
    "manifests/pi-core.json",
    "tests/scripts/build-pi-core.test.js",
  ]) {
    assert.ok(!fs.existsSync(path.join(ROOT, relativePath)), `${relativePath} must not exist`)
  }
})

runTest("no generated pi/ profile or .pi/ adapter directory exists", () => {
  assert.ok(!fs.existsSync(path.join(ROOT, "pi")), "pi/ must not be regenerated")
  assert.ok(!fs.existsSync(path.join(ROOT, ".pi")), ".pi/ adapter must not exist")
})

runTest("shared skills/ and commands/ directories are preserved", () => {
  assert.ok(fs.statSync(path.join(ROOT, "skills")).isDirectory(), "skills/ must remain")
  assert.ok(fs.statSync(path.join(ROOT, "commands")).isDirectory(), "commands/ must remain")
  const skillCount = fs.readdirSync(path.join(ROOT, "skills")).length
  assert.ok(skillCount > 0, "skills/ must not be empty")
})

console.log(`\nPassed: ${passed}\nFailed: ${failed}`)
if (failed > 0) {
  process.exitCode = 1
}
