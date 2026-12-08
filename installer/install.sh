#!/usr/bin/env bash
#
# installer/install.sh — ECC-OPL cross-platform bootstrap (macOS + Linux)
#
# THIN wrapper over the ecc-install engine shipped inside the acquired release
# package (scripts/install-apply.js + scripts/lib/install/* +
# scripts/lib/install-targets/*). It acquires the immutable release tarball,
# verifies its SHA-256 fail-closed, prepares the engine's runtime dependencies,
# and delegates every mutation to the engine. It does NOT reimplement the engine.
#
# Bash 3.2 compatible (macOS system bash): indexed arrays only, no associative
# arrays, no ${var,,}. Arrays are expanded as "${arr[@]+${arr[@]}}" because
# `set -u` errors on an empty array under 3.2.
#
# Exit codes:
#   0 success
#   1 usage / argument / project-path error, or engine reported failure
#   2 unsupported platform or architecture
#   3 missing prerequisite (node / npm)
#   4 checksum verification failure (fail-closed)
#   5 engine failed in a way not otherwise classified
#   6 post-install verification failure

# Re-exec under bash if started by sh (probe a bashism before enabling strict mode).
if ! ( [[ 1 == 1 ]] ) 2>/dev/null; then
  exec bash "$0" "$@"
fi

set -eu

INSTALLER_VERSION="1.0.0"
DEFAULT_PACKAGE_VERSION="2.2.5"
GITHUB_REPO="naufalilyasa/ECC-OPL"
NODE_MIN_MAJOR=18

# ---------------------------------------------------------------------------
# Logging (always to stderr so stdout stays parseable / reserved for --json)
# ---------------------------------------------------------------------------
if [ -n "${ECC_INSTALLER_COLOR:-}" ]; then
  C_INFO=""
  C_WARN=""
  C_ERR=""
  C_RST=""
else
  C_INFO=""
  C_WARN=""
  C_ERR=""
  C_RST=""
fi

info() { printf '%s[install]%s %s\n' "$C_INFO" "$C_RST" "$*" >&2; }
warn() { printf '%s[warn]%s %s\n' "$C_WARN" "$C_RST" "$*" >&2; }
err()  { printf '%s[error]%s %s\n' "$C_ERR" "$C_RST" "$*" >&2; }
die()  { local code="$1"; shift; err "$*"; exit "$code"; }

usage() {
  cat <<'INSTALLER_USAGE_EOF'
ECC-OPL bootstrap installer (macOS + Linux)

USAGE
  install.sh [SUBCOMMAND] [OPTIONS]

SUBCOMMAND
  install      Acquire, verify, and install ECC (default when omitted)
  update       Re-apply the recorded install request from install-state
  uninstall    Remove an installed target (engine uninstall.js)
  repair       Repair an installed target (engine repair.js)

OPTIONS
  --source <dir>          Offline source dir containing the release .tgz and
                          SHA256SUMS (default: download from GitHub Releases)
  --package-version <ver> Release version pin (default: 2.2.5)
  --sha256 <hex>          Additionally assert the tarball digest out of band
  --project <path>        Also install the antigravity-cli project target for
                          the given project path
  --target <id>           Engine target to install; repeatable. Replaces the
                          default (opencode). e.g. opencode, antigravity-cli
  --profile <id>          Override the engine profile (default is mapped per
                          target: opencode->opencode, antigravity-cli->core)
  --dry-run               Resolve and print the plan; write nothing
  --json                  Emit a single JSON result object on stdout
  --skip-deps             Do not run npm install inside the extracted package
  --version               Print the installer version and exit
  --help                  Show this help and exit

This is NOT the install.sh that ships at the root of the release tarball.
INSTALLER_USAGE_EOF
}

# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------
SUBCOMMAND="install"
SOURCE_DIR=""
PKG_VERSION="$DEFAULT_PACKAGE_VERSION"
ASSERT_SHA256=""
PROJECT=""
DRY_RUN=0
JSON_OUT=0
SKIP_DEPS=0
PROFILE_OVERRIDE=""
TARGETS=()
TARGETS_EXPLICIT=0
PROJECT_APPENDED=0

while [ $# -gt 0 ]; do
  case "$1" in
    install|update|uninstall|repair)
      SUBCOMMAND="$1"
      shift
      ;;
    --source)
      [ $# -ge 2 ] || die 1 "--source requires a value"
      SOURCE_DIR="$2"; shift 2
      ;;
    --package-version)
      [ $# -ge 2 ] || die 1 "--package-version requires a value"
      PKG_VERSION="$2"; shift 2
      ;;
    --sha256)
      [ $# -ge 2 ] || die 1 "--sha256 requires a value"
      ASSERT_SHA256="$2"; shift 2
      ;;
    --project)
      [ $# -ge 2 ] || die 1 "--project requires a value"
      PROJECT="$2"; shift 2
      ;;
    --target)
      [ $# -ge 2 ] || die 1 "--target requires a value"
      if [ "$TARGETS_EXPLICIT" -eq 0 ]; then
        TARGETS=()
        TARGETS_EXPLICIT=1
      fi
      TARGETS+=("$2")
      shift 2
      ;;
    --profile)
      [ $# -ge 2 ] || die 1 "--profile requires a value"
      PROFILE_OVERRIDE="$2"; shift 2
      ;;
    --dry-run)
      DRY_RUN=1; shift
      ;;
    --json)
      JSON_OUT=1; shift
      ;;
    --skip-deps)
      SKIP_DEPS=1; shift
      ;;
    --version)
      printf 'installer %s\n' "$INSTALLER_VERSION"
      exit 0
      ;;
    --help|-h)
      usage
      exit 0
      ;;
    --*)
      err "unknown option: $1"
      usage >&2
      exit 1
      ;;
    *)
      err "unknown argument: $1"
      usage >&2
      exit 1
      ;;
  esac
done

if [ "$TARGETS_EXPLICIT" -eq 0 ]; then
  TARGETS=(opencode)
fi

# ---------------------------------------------------------------------------
# Platform + architecture gate
# ---------------------------------------------------------------------------
OS_NAME="$(uname -s)"
ARCH_NAME="$(uname -m)"

case "$OS_NAME" in
  Darwin|Linux) : ;;
  MINGW*|MSYS*|CYGWIN*)
    die 2 "POSIX shell on Windows detected ($OS_NAME). Run installer/install.ps1 in PowerShell instead."
    ;;
  *)
    die 2 "unsupported platform: $OS_NAME (supported: macOS, Linux)"
    ;;
esac

case "$ARCH_NAME" in
  arm64|aarch64|x86_64|amd64) : ;;
  *) die 2 "unsupported architecture: $ARCH_NAME (supported: arm64/aarch64, x86_64/amd64)" ;;
esac

PLATFORM_PAIR="$(printf '%s/%s' \
  "$(printf '%s' "$OS_NAME" | tr '[:upper:]' '[:lower:]')" \
  "$(printf '%s' "$ARCH_NAME" | tr '[:upper:]' '[:lower:]')")"

# ---------------------------------------------------------------------------
# Node prerequisite gate (print guidance, never install)
# ---------------------------------------------------------------------------
node_guidance() {
  case "$OS_NAME" in
    Darwin)
      printf 'Install Node.js %s+ with one of:\n' "$NODE_MIN_MAJOR" >&2
      printf '  brew install node\n' >&2
      printf '  or https://nodejs.org/en/download\n' >&2
      ;;
    Linux)
      printf 'Install Node.js %s+ with one of:\n' "$NODE_MIN_MAJOR" >&2
      printf '  sudo apt-get install -y nodejs npm\n' >&2
      printf '  sudo dnf install -y nodejs npm\n' >&2
      printf '  or NodeSource: https://github.com/nodesource/distributions\n' >&2
      printf '  or https://nodejs.org/en/download\n' >&2
      ;;
  esac
}

if ! command -v node >/dev/null 2>&1; then
  err "Node.js is required but was not found on PATH."
  node_guidance
  exit 3
fi

NODE_MAJOR="$(node -p 'parseInt(process.versions.node.split(".")[0], 10)')"
if [ "$NODE_MAJOR" -lt "$NODE_MIN_MAJOR" ]; then
  err "Node.js >= ${NODE_MIN_MAJOR} is required, found $(node --version)."
  node_guidance
  exit 3
fi

# ---------------------------------------------------------------------------
# SHA-256 helper (Darwin: shasum -a 256, Linux: sha256sum)
# ---------------------------------------------------------------------------
sha256_of() {
  case "$OS_NAME" in
    Darwin) shasum -a 256 "$1" | cut -d' ' -f1 ;;
    Linux)  sha256sum "$1" | cut -d' ' -f1 ;;
  esac
}

# ---------------------------------------------------------------------------
# Acquire the release package (online or --source)
# ---------------------------------------------------------------------------
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ecc-install.XXXXXX")"
cleanup() { rm -rf "$WORK_DIR"; }
trap cleanup EXIT

if [ -n "${ECC_INSTALL_LOG_DIR:-}" ]; then
  LOG_DIR="$ECC_INSTALL_LOG_DIR"
else
  LOG_DIR="$WORK_DIR/logs"
fi
mkdir -p "$LOG_DIR"
info "platform: $PLATFORM_PAIR"
info "log dir: $LOG_DIR"

TGZ_NAME="ecc-universal-${PKG_VERSION}.tgz"

fetch() { # fetch <url> <dest>
  curl -fsSL --retry 3 --retry-connrefused --proto '=https' "$1" -o "$2"
}

if [ -n "$SOURCE_DIR" ]; then
  [ -d "$SOURCE_DIR" ] || die 1 "--source directory not found: $SOURCE_DIR"
  TGZ_PATH="$SOURCE_DIR/$TGZ_NAME"
  SUMS_PATH="$SOURCE_DIR/SHA256SUMS"
  [ -f "$TGZ_PATH" ] || die 4 "--source is missing $TGZ_NAME: $SOURCE_DIR"
  [ -f "$SUMS_PATH" ] || die 4 "--source is missing SHA256SUMS: $SOURCE_DIR"
  info "source: offline ($SOURCE_DIR)"
else
  TGZ_PATH="$WORK_DIR/$TGZ_NAME"
  SUMS_PATH="$WORK_DIR/SHA256SUMS"
  BASE_URL="https://github.com/${GITHUB_REPO}/releases/download/v${PKG_VERSION}"
  info "source: online ($BASE_URL)"
  fetch "${BASE_URL}/${TGZ_NAME}" "$TGZ_PATH" || die 4 "failed to download ${TGZ_NAME}"
  fetch "${BASE_URL}/SHA256SUMS" "$SUMS_PATH" || die 4 "failed to download SHA256SUMS"
fi

# ---------------------------------------------------------------------------
# Fail-closed SHA-256 verification (before any extraction)
# ---------------------------------------------------------------------------
EXPECTED_HEX="$(tr -d '\r' < "$SUMS_PATH" | awk -v f="$TGZ_NAME" '$2 == f { print $1 }')"
HEX_COUNT="$(printf '%s\n' "$EXPECTED_HEX" | grep -c . || true)"

if [ "$HEX_COUNT" -eq 0 ]; then
  die 4 "no checksum entry for ${TGZ_NAME} in ${SUMS_PATH}"
fi
if [ "$HEX_COUNT" -ge 2 ]; then
  die 4 "ambiguous checksum entry for ${TGZ_NAME} in ${SUMS_PATH} ($HEX_COUNT matches)"
fi

# The recorded digest must itself be a 64-hex value. Comparing via a regex would
# let a crafted entry (e.g. ".*") match any hash, so validate the shape first
# and then compare LITERALLY (string equality, never a pattern).
if ! printf '%s' "$EXPECTED_HEX" | grep -Eq '^[0-9a-fA-F]{64}$'; then
  die 4 "malformed checksum entry for ${TGZ_NAME} in ${SUMS_PATH}: not a SHA-256 hex digest (${EXPECTED_HEX})"
fi

ACTUAL_HEX="$(sha256_of "$TGZ_PATH")"

lower() { printf '%s' "$1" | tr 'A-Z' 'a-z'; }

if [ "$(lower "$ACTUAL_HEX")" != "$(lower "$EXPECTED_HEX")" ]; then
  die 4 "checksum mismatch for ${TGZ_NAME}: expected ${EXPECTED_HEX}, got ${ACTUAL_HEX}"
fi

if [ -n "$ASSERT_SHA256" ]; then
  if ! printf '%s' "$ASSERT_SHA256" | grep -Eq '^[0-9a-fA-F]{64}$'; then
    die 4 "malformed --sha256 assertion for ${TGZ_NAME}: not a SHA-256 hex digest (${ASSERT_SHA256})"
  fi
  if [ "$(lower "$ACTUAL_HEX")" != "$(lower "$ASSERT_SHA256")" ]; then
    die 4 "--sha256 assertion failed for ${TGZ_NAME}: expected ${ASSERT_SHA256}, got ${ACTUAL_HEX}"
  fi
fi

info "sha256: ${ACTUAL_HEX} OK"

# ---------------------------------------------------------------------------
# Extract, assert layout, prepare engine dependencies
# ---------------------------------------------------------------------------
PKG="$WORK_DIR/pkg"
mkdir -p "$PKG"
tar -xzf "$TGZ_PATH" -C "$PKG" --strip-components=1

for required in scripts/install-apply.js manifests/install-profiles.json .opencode/dist/index.js; do
  [ -e "$PKG/$required" ] || die 1 "release package is missing required path: $required"
done

# Pass $PKG via argv (not interpolated into the -e string) so paths with
# spaces/metacharacters survive and the script text stays inert.
PACKAGE_VERSION="$(node -e 'process.stdout.write(String(require(process.argv[1]).version || ""))' "$PKG/package.json")"
[ -n "$PACKAGE_VERSION" ] || PACKAGE_VERSION="$PKG_VERSION"

if [ ! -d "$PKG/node_modules" ] && [ "$SKIP_DEPS" -eq 0 ]; then
  if ! command -v npm >/dev/null 2>&1; then
    die 3 "npm is required to prepare engine dependencies and was not found on PATH. Install Node.js (bundling npm) or re-run with --skip-deps plus NODE_PATH."
  fi
  info "preparing engine dependencies (npm install --omit=dev --ignore-scripts)"
  (cd "$PKG" && npm install --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error) \
    >>"$LOG_DIR/npm-install.log" 2>&1 || die 3 "npm install failed; see $LOG_DIR/npm-install.log"
fi

if [ -d "$PKG/node_modules" ]; then
  node -e 'require(process.argv[1])' "$PKG/node_modules/ajv" 2>/dev/null \
    || die 3 "engine dependency 'ajv' not resolvable after dependency preparation"
fi

# ---------------------------------------------------------------------------
# Target / profile resolution
# ---------------------------------------------------------------------------
profile_for() {
  case "$1" in
    opencode) printf 'opencode' ;;
    antigravity-cli) printf 'core' ;;
    *) printf '' ;;
  esac
}

if [ -n "$PROJECT" ]; then
  if [ ! -d "$PROJECT" ]; then
    die 1 "--project path does not exist or is not a directory: $PROJECT"
  fi
  PROJECT="$(cd "$PROJECT" && pwd)"
fi

SCRATCH_CWD="$WORK_DIR/cwd"
mkdir -p "$SCRATCH_CWD"

# Numeric flags: build explicit argv flags (bash `:+` treats "0" as set).
DRY_FLAG=""
if [ "$DRY_RUN" -eq 1 ]; then
  DRY_FLAG="--dry-run"
fi
JSON_FLAG=""
if [ "$JSON_OUT" -eq 1 ]; then
  JSON_FLAG="--json"
fi

# Build the final effective target list including the project target.
EFFECTIVE_TARGETS=()
seen_project=0
for t in ${TARGETS[@]+"${TARGETS[@]}"}; do
  EFFECTIVE_TARGETS+=("$t")
  if [ "$t" = "antigravity-cli" ]; then
    seen_project=1
  fi
done
if [ -n "$PROJECT" ] && [ "$seen_project" -eq 0 ]; then
  EFFECTIVE_TARGETS+=("antigravity-cli")
fi

TARGETS_CSV="$(IFS=,; printf '%s' "${EFFECTIVE_TARGETS[*]}")"

# ---------------------------------------------------------------------------
# Passthrough: uninstall / repair (engine scripts; none accept --project)
# ---------------------------------------------------------------------------
run_uninstall_or_repair() {
  local mode="$1" rc=0 t script failed=0 first_rc=0
  # --json must put exactly ONE JSON document on stdout covering all targets
  # (a results array), not one document per target concatenated. Capture each
  # target's engine JSON, then emit a single aggregate envelope.
  local aggregate=""
  if [ "$JSON_OUT" -eq 1 ]; then aggregate="$WORK_DIR/${mode}-aggregate.json"; : > "$aggregate"; fi
  for t in ${EFFECTIVE_TARGETS[@]+"${EFFECTIVE_TARGETS[@]}"}; do
    if [ "$t" = "antigravity-cli" ]; then
      [ -n "$PROJECT" ] || die 1 "target antigravity-cli requires --project"
      script="$PKG/scripts/uninstall.js"
      [ "$mode" = "repair" ] && script="$PKG/scripts/repair.js"
      info "${mode}: antigravity-cli (cwd=$PROJECT)"
      # stdout -> captured file (aggregated under --json); stderr -> log.
      set +e
      (cd "$PROJECT" && HOME="$HOME" node "$script" --target antigravity-cli ${DRY_FLAG} ${JSON_FLAG}) \
        >"$LOG_DIR/${mode}-antigravity-cli.json" 2>"$LOG_DIR/${mode}-antigravity-cli.log"
      rc=$?
      set -e
    else
      script="$PKG/scripts/uninstall.js"
      [ "$mode" = "repair" ] && script="$PKG/scripts/repair.js"
      info "${mode}: $t"
      set +e
      (cd "$SCRATCH_CWD" && HOME="$HOME" node "$script" --target "$t" ${DRY_FLAG} ${JSON_FLAG}) \
        >"$LOG_DIR/${mode}-${t}.json" 2>"$LOG_DIR/${mode}-${t}.log"
      rc=$?
      set -e
    fi
    if [ "$rc" -ne 0 ]; then
      [ "$first_rc" -eq 0 ] && first_rc="$rc"
      failed=$((failed + 1))
      err "${mode} failed for target $t (exit $rc); see $LOG_DIR/${mode}-${t}.log"
    fi
    if [ "$JSON_OUT" -eq 1 ]; then
      OUTFILE="$LOG_DIR/${mode}-${t}.json" TARGET="$t" RC="$rc" node -e '
        const fs = require("fs");
        const aggPath = process.argv[1];
        const raw = fs.existsSync(process.env.OUTFILE) ? fs.readFileSync(process.env.OUTFILE, "utf8").trim() : "";
        let parsed = null;
        if (raw) { try { parsed = JSON.parse(raw); } catch { parsed = null; } }
        const entry = { target: process.env.TARGET, exitCode: Number(process.env.RC), result: parsed };
        const agg = fs.existsSync(aggPath) && fs.readFileSync(aggPath, "utf8").trim()
          ? JSON.parse(fs.readFileSync(aggPath, "utf8"))
          : [];
        agg.push(entry);
        fs.writeFileSync(aggPath, JSON.stringify(agg));
      ' "$aggregate"
    fi
  done
  if [ "$JSON_OUT" -eq 1 ]; then
    MODE="$mode" DRY_RUN="$DRY_RUN" node -e '
      const fs = require("fs");
      const aggPath = process.argv[1];
      const agg = fs.existsSync(aggPath) && fs.readFileSync(aggPath, "utf8").trim()
        ? JSON.parse(fs.readFileSync(aggPath, "utf8"))
        : [];
      const failed = agg.filter((e) => e.exitCode !== 0).length;
      const out = {
        ok: failed === 0,
        action: process.env.MODE,
        dryRun: process.env.DRY_RUN === "1",
        targets: agg,
        exitCode: failed > 0 ? agg.find((e) => e.exitCode !== 0).exitCode : 0,
      };
      process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    ' "$aggregate"
  fi
  return "$first_rc"
}

# ---------------------------------------------------------------------------
# Passthrough: update (replay recorded request via buildInstallApplyArgs)
# ---------------------------------------------------------------------------
run_update() {
  node "$INSTALLER_DIR/lib/update-runner.js" \
    --package "$PKG" --home "$HOME" ${PROJECT:+--project "$PROJECT"} \
    --targets "$TARGETS_CSV" \
    ${DRY_FLAG} ${JSON_FLAG} --log-dir "$LOG_DIR"
}

# ---------------------------------------------------------------------------
# Main install path: one engine run per target, then verify
# ---------------------------------------------------------------------------
run_install() {
  local t profile cwd rc state_out rc_engine
  local any_fail=0

  for t in ${EFFECTIVE_TARGETS[@]+"${EFFECTIVE_TARGETS[@]}"}; do
    if [ "$t" = "antigravity-cli" ]; then
      [ -n "$PROJECT" ] || { err "target antigravity-cli requires --project"; return 1; }
      cwd="$PROJECT"
    else
      cwd="$SCRATCH_CWD"
    fi

    if [ -n "$PROFILE_OVERRIDE" ]; then
      profile="$PROFILE_OVERRIDE"
    else
      profile="$(profile_for "$t")"
    fi

    info "installing target: $t${profile:+ (profile: $profile)}${DRY_FLAG:+ (dry-run)}"

    ENGINE_ARGS=(--target "$t" --json)
    if [ "$DRY_RUN" -eq 1 ]; then
      ENGINE_ARGS+=(--dry-run)
    fi
    if [ -n "$profile" ]; then
      ENGINE_ARGS+=(--profile "$profile")
    fi

    set +e
    engine_out="$(cd "$cwd" && HOME="$HOME" node "$PKG/scripts/install-apply.js" \
      ${ENGINE_ARGS[@]+"${ENGINE_ARGS[@]}"} 2>"$LOG_DIR/${t}.err")"
    rc_engine=$?
    set -e

    printf '%s\n' "$engine_out" > "$LOG_DIR/${t}.json"
    if [ -s "$LOG_DIR/${t}.err" ]; then
      cat "$LOG_DIR/${t}.err" >&2
    fi

    if [ "$rc_engine" -ne 0 ]; then
      err "engine install failed for target $t (exit $rc_engine); see $LOG_DIR/${t}.err"
      return 5
    fi
  done

  if [ "$DRY_RUN" -eq 1 ]; then
    info "dry-run complete: no files written"
    return 0
  fi

  # Post-install verification (real run only)
  EXPECT_RUNTIME="${ECC_EXPECT_ROLE_RUNTIME:-}"
  VERIFY_ARGS=(--package "$PKG" --home "$HOME" --targets "$TARGETS_CSV" \
    --version "$PKG_VERSION")
  [ -n "$PROJECT" ] && VERIFY_ARGS+=(--project "$PROJECT")
  [ -n "$EXPECT_RUNTIME" ] && VERIFY_ARGS+=(--expect-role-runtime "$EXPECT_RUNTIME")

  set +e
  verify_out="$(node "$INSTALLER_DIR/lib/verify-install.js" "${VERIFY_ARGS[@]}" 2>"$LOG_DIR/verify.err")"
  verify_rc=$?
  set -e
  printf '%s\n' "$verify_out" > "$LOG_DIR/verify.json"
  if [ -s "$LOG_DIR/verify.err" ]; then
    cat "$LOG_DIR/verify.err" >&2
  fi

  printf '%s\n' "$verify_out" > "$WORK_DIR/verify.json"

  if [ "$verify_rc" -ne 0 ]; then
    err "post-install verification failed (exit $verify_rc)"
    return 6
  fi

  return 0
}

# pwd -P resolves any symlink in the path so INSTALLER_DIR points at the real
# directory (cd into a symlinked install dir must still locate lib/ helpers).
INSTALLER_DIR="$(cd "$(dirname "$0")" && pwd -P)"

# ---------------------------------------------------------------------------
# Dispatch
# ---------------------------------------------------------------------------
FINAL_RC=0
case "$SUBCOMMAND" in
  install)
    run_install || FINAL_RC=$?
    ;;
  update)
    run_update || FINAL_RC=$?
    ;;
  uninstall)
    run_uninstall_or_repair uninstall || FINAL_RC=$?
    ;;
  repair)
    run_uninstall_or_repair repair || FINAL_RC=$?
    ;;
esac

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
export INSTALLER_VERSION
export LOG_DIR
export PACKAGE_VERSION
export TARGETS_CSV
if [ "$SUBCOMMAND" = "install" ] && [ "$FINAL_RC" -eq 0 ] && [ "$DRY_RUN" -eq 1 ]; then
  # Dry-run: emit a resolved-plan summary (no verification, nothing written).
  if [ "$JSON_OUT" -eq 1 ]; then
    node -e '
      const out = {
        ok: true, dryRun: true,
        installerVersion: process.env.INSTALLER_VERSION,
        packageVersion: process.env.PACKAGE_VERSION,
        targets: process.env.TARGETS_CSV.split(",").filter(Boolean).map(t => ({ target: t })),
        logDir: process.env.LOG_DIR,
        exitCode: 0,
      };
      process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    '
  else
    info "dry-run complete: no files written (targets: $TARGETS_CSV)"
  fi
elif [ "$SUBCOMMAND" = "install" ] && [ "$DRY_RUN" -eq 0 ] && [ "$FINAL_RC" -eq 0 ]; then
  if [ "$JSON_OUT" -eq 1 ]; then
    node -e '
      const fs = require("fs");
      const v = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      const out = {
        ok: true,
        installerVersion: process.env.INSTALLER_VERSION,
        packageVersion: v.packageVersion,
        targets: v.targets.map(t => ({
          target: t.target, adapterId: t.adapterId, root: t.root,
          statePath: t.statePath, verified: t.verified,
        })),
        resolver: v.resolver,
        logDir: process.env.LOG_DIR,
        exitCode: 0,
      };
      process.stdout.write(JSON.stringify(out, null, 2) + "\n");
    ' "$WORK_DIR/verify.json"
  else
    node -e '
      const fs = require("fs");
      const v = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      process.stderr.write("ECC-OPL installed successfully\n");
      process.stderr.write("  package: " + v.packageVersion + "\n");
      for (const t of v.targets) {
        process.stderr.write("  target " + t.target + " (" + t.adapterId + "): "
          + t.root + "\n    state: " + t.statePath + " verified=" + t.verified + "\n");
      }
      process.stderr.write("  code-reviewer -> " + (v.resolver ? v.resolver.runtime : "?") + "\n");
      process.stderr.write("  verification: OK (" + v.targets.length + " targets)\n");
      process.stderr.write("  logs: " + process.env.LOG_DIR + "\n");
    ' "$WORK_DIR/verify.json"
  fi
fi

exit "$FINAL_RC"
