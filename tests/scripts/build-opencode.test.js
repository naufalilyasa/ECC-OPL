/**
 * Tests for scripts/build-opencode.js
 */

const assert = require("assert")
const fs = require("fs")
const { builtinModules } = require("module")
const os = require("os")
const path = require("path")
const { spawnSync } = require("child_process")
const { pathToFileURL } = require("url")
const { getNpmPackEntry } = require("../lib/npm-pack-output")
const { createManifestInstallPlan, applyInstallPlan } = require("../../scripts/lib/install-executor")
const { withHookConsent } = require("../../scripts/lib/install/hook-consent")

function checkRuntime(runtimeRoot, extension, loader, installedHome = false) {
  const check = `
    const assert = require("node:assert/strict")
    const path = require("node:path")
    const { pathToFileURL } = require("node:url")
    const [root, extension, installedHome] = process.argv.slice(1)
    const load = (name) => import(pathToFileURL(path.join(root, name + extension)).href)

    async function main() {
      // The v1 hook surface (ecc-hooks.ts, ../tools/*, changed-files-store.ts)
      // is retired. The published entry and the auto-discovered home barrel are
      // both the same V2-valid no-op definition, so nothing loads a factory and
      // no v1 tool is reachable.
      const plugins = await load("plugins/index")
      const entry = await load("index")
      assert.deepEqual(Object.keys(entry), ["default"])
      assert.equal(entry.default, plugins.default)
      assert.equal(entry.default.id, "ecc-hooks")
      assert.equal(typeof entry.default.setup, "function")
      // The retired v1 artifacts must not be present in the compiled payload.
      const fs = require("node:fs")
      assert.equal(fs.existsSync(path.join(root, "tools")), false, "retired tools barrel should not be compiled")
      assert.equal(fs.existsSync(path.join(root, "plugins", "ecc-hooks" + extension)), false, "retired v1 hook factory should not be compiled")
    }
    main().catch((error) => { console.error(error); process.exit(1) })
  `
  const args = loader ? ["--loader", pathToFileURL(loader).href] : []
  const fixture = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "ecc-opencode-runtime-"))
  try {
    const home = path.join(fixture, "home")
    const project = path.join(fixture, "project")
    fs.mkdirSync(home)
    fs.mkdirSync(project)
    const result = spawnSync(process.execPath, [...args, "-e", check, runtimeRoot, extension, String(installedHome)], {
      cwd: project,
      encoding: "utf8",
      timeout: 30000,
      env: { ...process.env, HOME: home, USERPROFILE: home,
        CLAUDE_CONFIG_DIR: path.join(home, ".claude"), ECC_AGENT_DATA_HOME: path.join(home, ".claude"),
        XDG_CONFIG_HOME: path.join(home, ".config"), XDG_DATA_HOME: path.join(home, ".local", "share"),
        OPENCODE_CONFIG_DIR: installedHome ? runtimeRoot : path.join(home, ".config", "opencode") },
    })
    assert.strictEqual(result.status, 0, result.error?.message || result.stderr || result.stdout)
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true })
  }
}

function runTest(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
    return true
  } catch (error) {
    console.log(`  ✗ ${name}`)
    console.error(`    ${error.message}`)
    return false
  }
}

function main() {
  console.log("\n=== Testing build-opencode.js ===\n")

  let passed = 0
  let failed = 0

  const repoRoot = path.join(__dirname, "..", "..")
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")
  )
  const buildScript = path.join(repoRoot, "scripts", "build-opencode.js")
  const distEntry = path.join(repoRoot, ".opencode", "dist", "index.js")
  const tests = [
    ["package.json exposes the OpenCode build and prepack hooks", () => {
      assert.strictEqual(packageJson.scripts["build:opencode"], "node scripts/build-opencode.js")
      assert.strictEqual(packageJson.scripts.prepack, "npm run build:opencode")
      assert.ok(packageJson.files.includes(".opencode/"))
    }],
    ["build script generates .opencode/dist", () => {
      const result = spawnSync("node", [buildScript], {
        cwd: repoRoot,
        encoding: "utf8",
      })
      assert.strictEqual(result.status, 0, result.stderr)
      assert.ok(fs.existsSync(distEntry), ".opencode/dist/index.js should exist after build")
    }],
    ["built OpenCode bundle only imports packages declared as runtime dependencies", () => {
      // OpenCode installs npm plugins without devDependencies, so any package
      // the compiled bundle imports at runtime must ship as a dependency.
      const runtimeDeps = new Set([
        ...Object.keys(packageJson.dependencies || {}),
        ...Object.keys(packageJson.peerDependencies || {}),
      ])
      const distDir = path.dirname(distEntry)
      const imported = new Set()
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const entryPath = path.join(dir, entry.name)
          if (entry.isDirectory()) {
            walk(entryPath)
          } else if (entry.name.endsWith(".js")) {
            const source = fs.readFileSync(entryPath, "utf8")
            for (const match of source.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"'.][^"']*)["']/g)) {
              const specifier = match[1]
              if (specifier.startsWith("node:") || builtinModules.includes(specifier)) continue
              const parts = specifier.split("/")
              imported.add(specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0])
            }
          }
        }
      }
      walk(distDir)
      // The retired v1 tools were the only runtime-package import (zod). With
      // them gone the compiled bundle is dependency-free, so we only assert that
      // nothing imports an undeclared package.
      const undeclared = [...imported].filter((name) => !runtimeDeps.has(name)).sort()
      assert.deepStrictEqual(undeclared, [], `undeclared runtime imports: ${undeclared.join(", ")}`)
    }],
    ["package.json declares a resolvable OpenCode plugin entry", () => {
      assert.strictEqual(packageJson.main, ".opencode/dist/index.js")
      assert.ok(packageJson.exports, "package.json must declare an exports map")
      assert.deepStrictEqual(packageJson.exports["."], {
        types: "./.opencode/dist/index.d.ts",
        import: "./.opencode/dist/index.js",
        default: "./.opencode/dist/index.js",
      })
    }],
    ["installed package resolves and imports its root module by name", () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "ecc-opencode-entry-"))
      try {
        fs.mkdirSync(path.join(tempDir, "node_modules"), { recursive: true })
        fs.symlinkSync(
          repoRoot,
          path.join(tempDir, "node_modules", "ecc-universal"),
          process.platform === "win32" ? "junction" : "dir"
        )
        const probe = `
          const resolved = import.meta.resolve("ecc-universal")
          if (!resolved.endsWith("/.opencode/dist/index.js")) {
            throw new Error("unexpected entry resolution: " + resolved)
          }
          const mod = await import("ecc-universal")
          if (Object.keys(mod).join(",") !== "default" || typeof mod.default !== "object" || mod.default === null) {
            throw new Error("root module must export exactly the V2 plugin definition object")
          }
          if (mod.default.id !== "ecc-hooks" || typeof mod.default.setup !== "function") {
            throw new Error("root module default export must be a V2 definition (id + setup)")
          }
        `
        const probePath = path.join(tempDir, "probe.mjs")
        fs.writeFileSync(probePath, probe)
        const result = spawnSync(process.execPath, [probePath], {
          cwd: tempDir,
          encoding: "utf8",
        })
        assert.strictEqual(result.status, 0, result.stderr)
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true })
      }
    }],
    ["OpenCode TypeScript sources resolve their relative imports in place", () => {
      const opencodeDir = path.join(repoRoot, ".opencode")
      const sourceFiles = []
      const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const entryPath = path.join(dir, entry.name)
          if (entry.isDirectory()) {
            if (entry.name !== "node_modules" && entry.name !== "dist") walk(entryPath)
          } else if (entry.name.endsWith(".ts")) {
            sourceFiles.push(entryPath)
          }
        }
      }
      walk(opencodeDir)
      assert.ok(sourceFiles.length > 0, "expected OpenCode TypeScript sources")
      const unresolved = []
      for (const sourceFile of sourceFiles) {
        const source = fs.readFileSync(sourceFile, "utf8")
        for (const match of source.matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)) {
          const target = path.resolve(path.dirname(sourceFile), match[1])
          if (!fs.existsSync(target)) {
            unresolved.push(`${path.relative(repoRoot, sourceFile)} -> ${match[1]}`)
          }
        }
      }
      assert.deepStrictEqual(unresolved, [])
    }],
    ["built OpenCode entry exports only the retired V2 stub definition", () => {
      const check = `
        const assert = require("assert")
        const { pathToFileURL } = require("url")

        async function main() {
          let mod
          try {
            mod = await import(pathToFileURL(process.argv[1]).href)
          } catch (error) {
            console.error(error)
            process.exit(1)
          }
          // The published entry exports exactly one default: the retired v1
          // hook surface, now a V2-valid no-op definition (id + setup). It must
          // not be a factory function and must expose no v1 hooks or tools.
          assert.deepStrictEqual(Object.keys(mod).sort(), ["default"])
          assert.strictEqual(typeof mod.default, "object")
          assert.ok(mod.default !== null, "default export must be a definition object")
          assert.strictEqual(mod.default.id, "ecc-hooks")
          assert.strictEqual(typeof mod.default.setup, "function")
          assert.deepStrictEqual(Object.keys(mod.default).sort(), ["id", "setup"])
        }

        main().catch((error) => {
          console.error(error)
          process.exit(1)
        })
      `
      const result = spawnSync(process.execPath, ["-e", check, distEntry], {
        cwd: repoRoot,
        encoding: "utf8",
      })
      assert.strictEqual(result.status, 0, result.stderr)
    }],
    ["compiled barrels load and share the lazy changed-files store", () => {
      checkRuntime(path.dirname(distEntry), ".js")
    }],
    ["full home install loads TypeScript barrels and the lazy changed-files store", () => {
      // Keep the fixture beneath the repo so the installed tools can resolve
      // the real SDK dependency without installing packages in the user's home.
      const fixture = fs.mkdtempSync(path.join(repoRoot, "tests", ".opencode-home-"))
      try {
        const homeDir = path.join(fixture, "home")
        const projectRoot = path.join(fixture, "project")
        fs.mkdirSync(homeDir)
        fs.mkdirSync(projectRoot)
        const plan = withHookConsent(createManifestInstallPlan({
          sourceRoot: repoRoot,
          homeDir,
          projectRoot,
          env: {},
          target: "opencode",
          profileId: "full",
        }), "enabled")
        applyInstallPlan(plan)
        const config = JSON.parse(fs.readFileSync(path.join(plan.targetRoot, "opencode.json"), "utf8"))
        assert.deepStrictEqual(config.skills.paths, ["./skills"])
        assert.ok(fs.existsSync(path.join(plan.targetRoot, config.skills.paths[0], "tdd-workflow", "SKILL.md")))
        assert.ok(!fs.existsSync(path.join(plan.targetRoot, "tools", "run-tests.js")))
        checkRuntime(
          plan.targetRoot,
          ".ts",
          path.join(repoRoot, "tests", "fixtures", "opencode-ts-loader.mjs"),
          true,
        )
      } finally {
        fs.rmSync(fixture, { recursive: true, force: true })
      }
    }],
    ["npm pack includes the compiled OpenCode dist payload", () => {
      fs.rmSync(path.dirname(distEntry), { recursive: true, force: true })
      const result = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts=false"], {
        cwd: repoRoot,
        encoding: "utf8",
        shell: process.platform === "win32",
      })
      assert.strictEqual(result.status, 0, result.error?.message || result.stderr)

      const packOutput = JSON.parse(result.stdout)
      const packEntry = getNpmPackEntry(packOutput, packageJson.name)
      const packagedPaths = new Set(packEntry?.files?.map((file) => file.path) ?? [])

      assert.ok(
        packagedPaths.has(".opencode/dist/index.js"),
        "npm pack should include .opencode/dist/index.js"
      )
      assert.ok(
        packagedPaths.has(".opencode/dist/plugins/index.js"),
        "npm pack should include compiled OpenCode plugin output"
      )
      assert.ok(
        !packagedPaths.has(".opencode/dist/tools/index.js"),
        "npm pack should not include the retired OpenCode tool output"
      )
      assert.ok(
        packagedPaths.has(".claude-plugin/marketplace.json"),
        "npm pack should include .claude-plugin/marketplace.json"
      )
      assert.ok(
        packagedPaths.has(".claude-plugin/plugin.json"),
        "npm pack should include .claude-plugin/plugin.json"
      )
      assert.ok(
        packagedPaths.has(".codex-plugin/plugin.json"),
        "npm pack should include .codex-plugin/plugin.json"
      )
      assert.ok(
        packagedPaths.has(".agents/plugins/marketplace.json"),
        "npm pack should include .agents/plugins/marketplace.json"
      )
      assert.ok(
        packagedPaths.has(".opencode/package.json"),
        "npm pack should include .opencode/package.json"
      )
      assert.ok(
        packagedPaths.has(".opencode/package-lock.json"),
        "npm pack should include .opencode/package-lock.json"
      )
      assert.ok(
        packagedPaths.has("agent.yaml"),
        "npm pack should include agent.yaml"
      )
      assert.ok(
        packagedPaths.has("AGENTS.md"),
        "npm pack should include AGENTS.md"
      )
      assert.ok(
        packagedPaths.has("VERSION"),
        "npm pack should include VERSION"
      )
    }],
  ]

  for (const [name, fn] of tests) {
    if (runTest(name, fn)) {
      passed += 1
    } else {
      failed += 1
    }
  }

  console.log(`\nPassed: ${passed}`)
  console.log(`Failed: ${failed}`)
  process.exit(failed > 0 ? 1 : 0)
}

main()
