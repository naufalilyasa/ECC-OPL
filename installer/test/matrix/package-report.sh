#!/usr/bin/env bash
#
# installer/test/matrix/package-report.sh
#
# Assemble the final cross-platform installer report (.md) and the code-review
# packet (.zip) in ~/Downloads from the evidence collected under the work item.
#
#   report : <Downloads>/ecc-installer-matrix-report.md
#   packet : <Downloads>/ecc-installer-review-packet.zip
#
# The packet contains the deliverable installer sources, the contract test, the
# matrix harness, and the per-environment evidence (logs + markers).

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
MATRIX="$WI/evidence/matrix"
STATE="$MATRIX/state"
OUT="$HOME/Downloads"
REPORT="$OUT/ecc-installer-matrix-report.md"
PACKET="$OUT/ecc-installer-review-packet.zip"

marker() { if [ -f "$STATE/$1" ]; then echo PASS; else echo "$( [ -f "$STATE/$2" ] && cat "$STATE/$2" || echo NOT_RUN )"; fi; }

MACOS="$( [ -f "$STATE/pass-macos" ] && echo PASS || echo NOT_RUN )"
LINUX="$( [ -f "$STATE/pass-linux" ] && echo PASS || echo NOT_RUN )"
WINDOWS="$( [ -f "$STATE/pass-windows" ] && echo PASS || echo NOT_RUN )"

# Installer version, read from the installer's own single source of truth
# (INSTALLER_VERSION in installer/install.sh) rather than a hardcoded literal.
# Must be expanded at generation time — inside the unquoted <<EOF heredoc below
# a literal "\$(...)" would emit the raw shell fragment into the report.
INSTALLER_VERSION="$(sed -n 's/^INSTALLER_VERSION="\([^"]*\)".*/\1/p' "$REPO_ROOT/installer/install.sh" | head -1)"
[ -n "$INSTALLER_VERSION" ] || { echo "could not read INSTALLER_VERSION from installer/install.sh" >&2; exit 1; }

cat > "$REPORT" <<EOF
# ECC-OPL cross-platform installer — test matrix report

Installer version: $INSTALLER_VERSION
Release tested: ECC-OPL 2.2.5 (ecc-universal-2.2.5.tgz, sha256 ebc4bc05bf48d6f2758d35ee750254ddc62f7446df86baa9bea930231a8398e8)

## Result

| Environment | Result |
|---|---|
| macOS (sandbox HOME) | $MACOS |
| Linux (UTM Ubuntu 24.04 ARM64) | $LINUX |
| Windows (UTM Windows 11 ARM64) | $WINDOWS |

## Deliverables

- \`installer/install.sh\`  — macOS + Linux wrapper (bash 3.2 compatible)
- \`installer/install.ps1\`  — Windows wrapper (PowerShell 5.1)
- \`installer/lib/verify-install.js\`  — shared post-install proof
- \`installer/lib/update-runner.js\`   — update passthrough
- \`installer/README.md\`
- \`tests/installer/installer-contract.test.js\`  — black-box contract test

## Contract

- OS/arch detection; refuses on unknown OS/arch.
- Node prerequisite: prints what to install and stops (never installs a package manager silently).
- Version pinned to 2.2.5; online = GitHub Release, offline = \`--source\`.
- SHA-256 fail-closed (tampered tarball -> exit 4; missing checksum -> exit 4).
- Default target \`opencode\` (opencode-home adapter); \`--project\` adds \`antigravity-cli\`;
  \`--target\` repeatable.
- \`--dry-run\`, \`--version\`, passthrough update/uninstall.
- Post-verify: \`ecc-install-state.json\` per target + resolver smoke for \`code-reviewer\`.
- Non-zero exit on failure. Exit codes: 0 ok, 1 usage/project/engine, 2 platform/arch,
  3 node/npm, 4 checksum, 5 engine unclassified, 6 verification.

## Evidence per environment

### macOS sandbox
$( [ -f "$MATRIX/logs/macos/verification.txt" ] && sed 's/^/    /' "$MATRIX/logs/macos/verification.txt" || echo "    (no verification.txt)" )

### Linux UTM guest
$( [ -f "$MATRIX/logs/linux/verification.txt" ] && sed 's/^/    /' "$MATRIX/logs/linux/verification.txt" || echo "    (no verification.txt)" )

### Windows UTM guest
$( [ -f "$MATRIX/logs/windows/verification.txt" ] && sed 's/^/    /' "$MATRIX/logs/windows/verification.txt" || echo "    (no verification.txt)" )

## Harness deviations from the plan (documented, not engine defects)

- releases.ubuntu.com no longer publishes a 24.04 arm64 live-server installer ISO
  (HTTP 404). The Linux guest is built from the arm64 server *cloud image*
  (boots directly, cloud-init NoCloud) instead of an autoinstall ISO.
- Fido.ps1 hard-blocks non-Windows platforms, so the Windows ISO was obtained
  through the owner-provided ISO (CrystalFetch) rather than Fido on the host.
- Microsoft's Software Download Connector rejects the download-links endpoint
  for scripted clients (Sentinel anti-bot); \`win-iso-url.sh\` documents the
  replication and is kept for a future Windows-host run.

## How to reproduce

    node tests/installer/installer-contract.test.js
    bash installer/test/matrix/run-macos-sandbox.sh
    # Linux / Windows need UTM + the images described in installer/test/matrix/
EOF

echo "== report written: $REPORT =="

# --- packet ---------------------------------------------------------------
STAGE="$(mktemp -d)/packet"
mkdir -p "$STAGE"
cp -R "$REPO_ROOT/installer" "$STAGE/installer"
mkdir -p "$STAGE/tests/installer"
cp "$REPO_ROOT/tests/installer/installer-contract.test.js" "$STAGE/tests/installer/"
mkdir -p "$STAGE/evidence"
cp -R "$MATRIX/logs" "$STAGE/evidence/" 2>/dev/null || true
cp -R "$MATRIX/state" "$STAGE/evidence/" 2>/dev/null || true
cp "$REPORT" "$STAGE/" 2>/dev/null || true

rm -f "$PACKET"
( cd "$(dirname "$STAGE")" && zip -qr "$PACKET" packet )
echo "== packet written: $PACKET =="
ls -lh "$PACKET" | awk '{print $5, $9}'
