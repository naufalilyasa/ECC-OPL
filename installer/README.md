# ECC-OPL cross-platform installer

`installer/install.sh` (macOS + Linux) and `installer/install.ps1` (Windows) are
**thin bootstrap wrappers** over the ecc-install engine that ships inside the
release package (`scripts/install-apply.js`, `scripts/lib/install/*`,
`scripts/lib/install-targets/*`). The wrappers acquire the immutable release
tarball, verify its SHA-256 **fail-closed**, prepare the engine's runtime
dependencies, and delegate every mutation to the engine. They do **not**
reimplement the engine.

> **Not the same as the tarball's own `install.sh` / `install.ps1`.** The
> release tarball ships legacy `install.sh` / `install.ps1` entrypoints at its
> root. The files in this `installer/` directory are a separate, newer bootstrap
> layer with a different role: acquire + verify + delegate. Same basenames,
> different purpose — do not confuse them.

## Quick start

macOS / Linux (bash):

```bash
bash installer/install.sh                        # install default target (opencode) from GitHub Releases
bash installer/install.sh --project /path/to/proj # also the antigravity-cli project target
bash installer/install.sh --source ~/ecc-release-v2.2.5 --sha256 <digest>   # offline
```

Windows (PowerShell 5.1+):

```powershell
powershell -ExecutionPolicy Bypass -File installer\install.ps1
powershell -ExecutionPolicy Bypass -File installer\install.ps1 -Source C:\ecc\pkg -Sha256 <digest>
```

## Flags

| Flag | Meaning |
|---|---|
| `--source <dir>` (`-Source`) | Offline source dir containing the release `.tgz` and `SHA256SUMS` (default: download from GitHub Releases) |
| `--package-version <ver>` (`-PackageVersion`) | Release version pin (default `2.2.5`) |
| `--sha256 <hex>` (`-Sha256`) | Additionally assert the tarball digest out of band, on top of `SHA256SUMS` |
| `--project <path>` (`-Project`) | Also install the `antigravity-cli` project target for the given project path |
| `--target <id>` (`-Target`) | Engine target; repeatable. Replaces the default (`opencode`). e.g. `opencode`, `antigravity-cli` |
| `--profile <id>` (`-Profile`) | Override the engine profile. Default is mapped per target: `opencode→opencode`, `antigravity-cli→core`, others → engine default |
| `--dry-run` (`-DryRun`) | Resolve and print the plan; write nothing |
| `--json` (`-Json`) | Emit a single JSON result object on stdout |
| `--skip-deps` (`-SkipDeps`) | Do not run `npm install` inside the extracted package |
| `--version` (`-Version`) | Print the **installer** version and exit |
| `--help` (`-Help`) | Show help and exit |

### Subcommands

`install` (default) · `update` · `uninstall` · `repair`

`update` / `uninstall` / `repair` operate on the engine's recorded install-state.
`uninstall` and `repair` forward to the engine's `uninstall.js` / `repair.js`.
`update` replays the recorded install request (profile, modules, components, hook
consent) through the engine via the engine's own `buildInstallApplyArgs`.

> Note: none of `update`/`uninstall`/`repair` accept `--project` (engine
> behaviour). A project (`antigravity-cli`) target is handled by running the
> engine with cwd = the project path.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | success |
| `1` | usage / argument / project-path error, or engine reported failure |
| `2` | unsupported platform or architecture |
| `3` | missing prerequisite (node / npm) |
| `4` | checksum verification failure (fail-closed: mismatch, ambiguous, or missing entry) |
| `5` | engine failure not otherwise classified |
| `6` | post-install verification failure |

## Behaviour contract (both scripts)

1. Detect OS + architecture; refuse cleanly on unsupported combinations
   (POSIX shell on Windows → "run install.ps1"; exit `2`).
2. Require Node.js ≥ 18. If missing, print the correct per-OS install route
   (macOS: `brew install node`; Linux: `apt`/`dnf`/NodeSource; Windows:
   `winget install --id OpenJS.NodeJS.LTS -e`) and stop — **never** install
   system packages silently. Exit `3`.
3. Obtain the package: default pin `2.2.5`; online = GitHub Release assets of
   `naufalilyasa/ECC-OPL v2.2.5`; offline = `--source <dir>`.
4. Verify SHA-256 against `SHA256SUMS` **before** extraction; fail closed on
   mismatch / ambiguous / missing entry (exit `4`).
5. Extract, assert package layout, and prepare engine dependencies with
   `npm install --omit=dev --ignore-scripts --no-audit --no-fund`.
6. Run `ecc-install` **once per target** (the engine is single-target and
   profile-mandatory): default `opencode` (`--profile opencode`);
   `--project` adds `antigravity-cli` (`--profile core`).
7. Post-install verification: `ecc-install-state.json` exists for each target,
   schema/adapter/version asserted, and a resolver smoke check resolves
   `code-reviewer` to a valid runtime. Print a summary; exit `6` on failure.

## Verification JSON schema (`--json`)

```json
{
  "ok": true,
  "installerVersion": "1.0.0",
  "packageVersion": "2.2.5",
  "targets": [{ "target": "opencode", "adapterId": "opencode-home", "root": "...", "statePath": "...", "verified": true }],
  "resolver": { "role": "code-reviewer", "runtime": "antigravity-cli" },
  "logDir": "...",
  "exitCode": 0
}
```

## Logging

Set `ECC_INSTALL_LOG_DIR` to a directory to retain the raw engine JSON, npm log,
and verification output. Otherwise a temp dir is used and cleaned up on exit.
