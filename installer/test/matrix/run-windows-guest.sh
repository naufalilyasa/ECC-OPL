#!/usr/bin/env bash
#
# installer/test/matrix/run-windows-guest.sh
#
# Orchestrate the Windows 11 ARM64 UTM guest end to end:
#   1. build the two-way payload FAT image (autounattend + installer + pkg +
#      Node MSI + firstlogon.ps1),
#   2. create the UTM VM (TPM 2.0, UEFI, NVMe main disk, ISO CD, payload USB),
#   3. start it and wait for the guest to power off (firstlogon shuts down),
#   4. collect result/ from the payload and write the pass marker.
#
# Requires: UTM + utmctl installed, the Windows 11 ARM64 ISO present, and the
# owner-granted Automation permission for UTM.

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
MATRIX="$WI/evidence/matrix"
ISO_PATH="${ECC_WINDOWS_ISO:-$HOME/Downloads/ecc-release-v2.2.5/26100.4349.250607-1500.ge_release_svc_refresh_CLIENTCONSUMER_RET_A64FRE_en-us.iso}"
PAYLOAD="$MATRIX/stage/windows-payload.img"
WAIT_MIN="${ECC_WIN_WAIT_MIN:-75}"
export PATH="/opt/homebrew/bin:$PATH"

[ -f "$ISO_PATH" ] || { echo "FAIL: Windows ISO not found: $ISO_PATH" >&2; exit 1; }

echo "== [windows] step 1: payload =="
bash "$REPO_ROOT/installer/test/matrix/make-windows-payload.sh"

echo "== [windows] step 2: VM =="
if utmctl list 2>/dev/null | awk '{print $3}' | grep -qx ecc-windows-arm64; then
  echo "== [windows] VM already exists; reusing =="
else
  osascript "$REPO_ROOT/installer/test/matrix/vm-create-windows.applescript" "$ISO_PATH" "$PAYLOAD"
fi

echo "== [windows] step 3: boot + wait (max ${WAIT_MIN}m) =="
utmctl start ecc-windows-arm64
for i in $(seq 1 $(( WAIT_MIN * 2 ))); do
  ST="$(utmctl status ecc-windows-arm64 2>/dev/null | tail -1)"
  [ "$ST" = "stopped" ] && { echo "VM stopped after ~$((i*30))s"; break; }
  sleep 30
done
utmctl status ecc-windows-arm64 2>&1 | tail -1

echo "== [windows] step 4: collect =="
bash "$REPO_ROOT/installer/test/matrix/collect-windows-result.sh"
