#!/usr/bin/env bash
#
# installer/test/matrix/run-macos-sandbox.sh
#
# Matrix environment 1: macOS host, sandboxed HOME (no VM).
#
# Runs installer/install.sh end-to-end against a redirected HOME, plus the
# negative cases required by the brief (tampered checksum, missing Node). Writes
# the pass marker only when the happy path AND all negative cases are green.
#
# The canonical config (~/.config/ecc-opl/config.jsonc) is COPIED into the
# sandbox (never edited), so code-reviewer resolves to antigravity-cli here.
#
# Usage: bash installer/test/matrix/run-macos-sandbox.sh
# Env:
#   ECC_RELEASE_SOURCE  offline source dir (default ~/Downloads/ecc-release-v2.2.5)
#   ECC_TARBALL_SHA256  expected tarball digest (default the 2.2.5 pin)

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
INSTALLER="$REPO_ROOT/installer/install.sh"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
LOG="$WI/evidence/matrix/logs/macos"
STATE="$WI/evidence/matrix/state"
SBX_BASE="$(mktemp -d "${TMPDIR:-/tmp}/ecc-macos-sandbox.XXXXXX")"
SBX_HOME="$SBX_BASE/home"
SBX_PROJECT="$SBX_BASE/proj"

SOURCE_DIR="${ECC_RELEASE_SOURCE:-$HOME/Downloads/ecc-release-v2.2.5}"
TARBALL_SHA256="${ECC_TARBALL_SHA256:-ebc4bc05bf48d6f2758d35ee750254ddc62f7446df86baa9bea930231a8398e8}"

mkdir -p "$LOG" "$STATE" "$SBX_HOME" "$SBX_PROJECT"
echo "SBX=$SBX_BASE" > "$LOG/sandbox-path.txt"

echo "== [macOS sandbox] source=$SOURCE_DIR =="
echo "== [macOS sandbox] sandbox HOME=$SBX_HOME =="

# Seed a COPY of the canonical config into the sandbox (read-only on the real one).
CANONICAL_CONFIG="$HOME/.config/ecc-opl/config.jsonc"
if [ -f "$CANONICAL_CONFIG" ]; then
  mkdir -p "$SBX_HOME/.config/ecc-opl"
  cp "$CANONICAL_CONFIG" "$SBX_HOME/.config/ecc-opl/config.jsonc"
  echo "== [macOS sandbox] seeded config.jsonc copy (code-reviewer -> antigravity-cli) =="
else
  echo "== [macOS sandbox] no canonical config; code-reviewer will resolve to opencode =="
fi

mark_pass() { echo "pass" > "$STATE/pass-macos"; }

fail_env() {
  echo "FAIL: $1" >&2
  echo "$1" > "$LOG/FAILURE.txt"
  exit 1
}

# Record the immutable-input digest before and after (IS-7).
BEFORE_SHA="$(shasum -a 256 "$SOURCE_DIR/ecc-universal-2.2.5.tgz" | cut -d' ' -f1)"
echo "$BEFORE_SHA" > "$LOG/tarball-sha-before.txt"

# ---------------------------------------------------------------------------
# Happy path
# ---------------------------------------------------------------------------
echo "== [macOS sandbox] happy path =="
set +e
(
  cd "$SBX_PROJECT" && \
  env -u OPENCODE_CONFIG_DIR -u XDG_CONFIG_HOME \
      HOME="$SBX_HOME" \
      ECC_INSTALL_LOG_DIR="$LOG" \
      ECC_EXPECT_ROLE_RUNTIME=antigravity-cli \
      bash "$INSTALLER" \
        --source "$SOURCE_DIR" \
        --sha256 "$TARBALL_SHA256" \
        --project "$SBX_PROJECT" \
        --json
) > "$LOG/install.stdout.json" 2> "$LOG/install.log"
HAPPY_RC=$?
set -e

echo "== [macOS sandbox] happy rc=$HAPPY_RC =="
tail -30 "$LOG/install.log" || true

if [ "$HAPPY_RC" -ne 0 ]; then
  fail_env "macOS sandbox happy path exited $HAPPY_RC (expected 0)"
fi

# Assert the --json result shape and that both targets verified.
node -e '
  const fs = require("fs");
  const v = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const assert = require("assert");
  assert.strictEqual(v.ok, true, "json ok");
  assert.ok(Array.isArray(v.targets) && v.targets.length === 2, "two targets");
  for (const t of v.targets) {
    assert.strictEqual(t.verified, true, "target verified: " + t.target);
  }
  assert.strictEqual(v.resolver.runtime, "antigravity-cli", "resolver runtime");
  assert.ok(typeof v.packageVersion === "string" && v.packageVersion, "packageVersion");
  assert.ok(typeof v.logDir === "string", "logDir");
' "$LOG/install.stdout.json" || fail_env "macOS sandbox --json result failed assertions"

# State file must exist in the sandbox home.
OPSTATE="$SBX_HOME/.config/opencode/ecc-install-state.json"
[ -f "$OPSTATE" ] || fail_env "opencode install-state missing: $OPSTATE"
AGSTATE="$SBX_PROJECT/.agents/ecc-install-state.json"
[ -f "$AGSTATE" ] || fail_env "antigravity-cli install-state missing: $AGSTATE"
echo "== [macOS sandbox] state files present =="

# ---------------------------------------------------------------------------
# Negative: tampered checksum -> exit 4, no target writes
# ---------------------------------------------------------------------------
echo "== [macOS sandbox] negative: tampered checksum =="
TAMPER_DIR="$SBX_BASE/tamper"
mkdir -p "$TAMPER_DIR"
cp "$SOURCE_DIR/ecc-universal-2.2.5.tgz" "$TAMPER_DIR/"
cp "$SOURCE_DIR/SHA256SUMS" "$TAMPER_DIR/"
printf 'x' >> "$TAMPER_DIR/ecc-universal-2.2.5.tgz"   # corrupt the tarball
set +e
(
  cd "$SBX_PROJECT" && \
  env -u OPENCODE_CONFIG_DIR -u XDG_CONFIG_HOME HOME="$SBX_HOME" \
    bash "$INSTALLER" --source "$TAMPER_DIR" --dry-run --json
) > "$LOG/negative-sha-tamper.stdout" 2> "$LOG/negative-sha-tamper.log"
TAMPER_RC=$?
set -e
if [ "$TAMPER_RC" -ne 4 ]; then
  fail_env "tampered checksum exited $TAMPER_RC (expected 4)"
fi
grep -qi "checksum mismatch" "$LOG/negative-sha-tamper.log" \
  || fail_env "tampered checksum did not report mismatch"
echo "== [macOS sandbox] tampered checksum -> exit 4 OK =="

# ---------------------------------------------------------------------------
# Negative: missing checksum line -> exit 4
# ---------------------------------------------------------------------------
echo "== [macOS sandbox] negative: missing checksum line =="
MISSING_DIR="$SBX_BASE/missing"
mkdir -p "$MISSING_DIR"
cp "$SOURCE_DIR/ecc-universal-2.2.5.tgz" "$MISSING_DIR/"
# SHA256SUMS present but WITHOUT the row for the tarball that IS present.
grep -v "ecc-universal-2.2.5.tgz" "$SOURCE_DIR/SHA256SUMS" > "$MISSING_DIR/SHA256SUMS" || true
set +e
(
  cd "$SBX_PROJECT" && \
  env -u OPENCODE_CONFIG_DIR -u XDG_CONFIG_HOME HOME="$SBX_HOME" \
    bash "$INSTALLER" --source "$MISSING_DIR" --dry-run --json
) > "$LOG/negative-sha-missing.stdout" 2> "$LOG/negative-sha-missing.log"
MISSING_RC=$?
set -e
if [ "$MISSING_RC" -ne 4 ]; then
  fail_env "missing checksum line exited $MISSING_RC (expected 4)"
fi
grep -qi "no checksum entry" "$LOG/negative-sha-missing.log" \
  || fail_env "missing checksum did not report missing entry"
echo "== [macOS sandbox] missing checksum line -> exit 4 OK =="

# ---------------------------------------------------------------------------
# Negative: Node missing -> exit 3, no package manager invoked
# ---------------------------------------------------------------------------
echo "== [macOS sandbox] negative: node missing =="
SHIM_DIR="$SBX_BASE/shim-no-node"
mkdir -p "$SHIM_DIR"
SHIM_LOG="$SHIM_DIR/invocations.txt"
: > "$SHIM_LOG"
for pm in brew apt-get dnf sudo; do
  printf '#!/bin/sh\necho "%%s %%@" "$0" >> "%s"\nexit 0\n' "$SHIM_LOG" > "$SHIM_DIR/$pm"
  chmod +x "$SHIM_DIR/$pm"
done
# Provide node-absent PATH: only the shim dir plus coreutils needed by the script.
set +e
(
  cd "$SBX_PROJECT" && \
  env -i PATH="$SHIM_DIR:/usr/bin:/bin" HOME="$SBX_HOME" \
    bash "$INSTALLER" --source "$SOURCE_DIR" --dry-run --json
) > "$LOG/negative-node.stdout" 2> "$LOG/negative-node.log"
NODE_RC=$?
set -e
if [ "$NODE_RC" -ne 3 ]; then
  fail_env "node-missing exited $NODE_RC (expected 3)"
fi
grep -qi "Node.js is required" "$LOG/negative-node.log" \
  || fail_env "node-missing did not print guidance"
grep -qi "brew install node" "$LOG/negative-node.log" \
  || fail_env "node-missing guidance did not mention brew install node"
# No package manager may have been executed.
if [ -s "$SHIM_LOG" ]; then
  fail_env "package manager was invoked despite node missing: $(cat "$SHIM_LOG")"
fi
echo "== [macOS sandbox] node-missing -> exit 3, no PM invoked OK =="

# ---------------------------------------------------------------------------
# Immutable-input check after the run (IS-7)
# ---------------------------------------------------------------------------
AFTER_SHA="$(shasum -a 256 "$SOURCE_DIR/ecc-universal-2.2.5.tgz" | cut -d' ' -f1)"
echo "$AFTER_SHA" > "$LOG/tarball-sha-after.txt"
if [ "$BEFORE_SHA" != "$AFTER_SHA" ]; then
  fail_env "staged tarball digest changed across the run ($BEFORE_SHA -> $AFTER_SHA)"
fi
if [ "$AFTER_SHA" != "$TARBALL_SHA256" ]; then
  fail_env "staged tarball digest does not equal the 2.2.5 pin"
fi

mark_pass
echo "== [macOS sandbox] ALL GREEN; marker written =="

# Preserve sandbox for inspection until teardown.
echo "$SBX_BASE" > "$LOG/sandbox-path.txt"
exit 0
