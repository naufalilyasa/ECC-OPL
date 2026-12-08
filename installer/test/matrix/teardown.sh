#!/usr/bin/env bash
#
# installer/test/matrix/teardown.sh
#
# Pre-authorized cleanup AFTER all three environments pass. Refuses to run
# unless pass-macos, pass-linux and pass-windows markers all exist.
#
# Deletes (and reports exactly what it deleted):
#   * the UTM VMs (ecc-linux-arm64, ecc-windows-arm64)
#   * downloaded ISOs / cloud images / seed ISOs / payload image
#   * the macOS sandbox HOMEs
#   * UTM.app itself (+ utmctl), the powershell formula (installed for the
#     Windows parse gate), and CrystalFetch
# Keeps: installer/, logs, evidence, the final packet.

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
MATRIX="$WI/evidence/matrix"
STATE="$MATRIX/state"
DELETED=()

for m in pass-macos pass-linux pass-windows; do
  if [ ! -f "$STATE/$m" ]; then
    echo "REFUSED: $STATE/$m missing. Teardown is only authorized after all three environments pass." >&2
    exit 1
  fi
done

export PATH="/opt/homebrew/bin:$PATH"

# --- UTM VMs ---------------------------------------------------------------
for vm in ecc-linux-arm64 ecc-windows-arm64; do
  if utmctl list 2>/dev/null | awk '{print $3}' | grep -qx "$vm"; then
    utmctl stop "$vm" >/dev/null 2>&1 || true
    utmctl delete "$vm" >/dev/null 2>&1 || true
    DELETED+=("UTM VM: $vm")
  fi
done

# --- ISOs / images ---------------------------------------------------------
for f in \
  "$MATRIX/iso/ubuntu-24.04-server-cloudimg-arm64.img" \
  "$MATRIX/iso/seed.iso" \
  "$MATRIX/iso/SHA256SUMS" \
  "$MATRIX/iso/cloud-SHA256SUMS" \
  "$MATRIX/stage/windows-payload.img" \
  "$HOME/Downloads/ecc-release-v2.2.5/26100.4349.250607-1500.ge_release_svc_refresh_CLIENTCONSUMER_RET_A64FRE_en-us.iso"
do
  if [ -e "$f" ]; then
    ga trash "$f" >/dev/null 2>&1 || rm -f "$f"
    DELETED+=("file: $f")
  fi
done

# --- sandbox HOMEs ---------------------------------------------------------
for d in "$MATRIX"/sandbox-home* "$MATRIX"/stage/macos-home* "$MATRIX"/stage/linux-test-key*; do
  if [ -e "$d" ]; then
    ga trash "$d" >/dev/null 2>&1 || rm -rf "$d"
    DELETED+=("dir: $d")
  fi
done

# --- apps / formulae ------------------------------------------------------
if [ -d /Applications/UTM.app ]; then
  brew uninstall --cask utm >/dev/null 2>&1 || true
  DELETED+=("app: /Applications/UTM.app (cask utm)")
fi
if [ -d /Applications/CrystalFetch.app ]; then
  brew uninstall --cask crystalfetch >/dev/null 2>&1 || true
  DELETED+=("app: /Applications/CrystalFetch.app (cask crystalfetch)")
fi
if command -v pwsh >/dev/null 2>&1; then
  brew uninstall powershell >/dev/null 2>&1 || true
  DELETED+=("formula: powershell (+ dotnet dependency left to brew autoremove)")
fi

# --- report ---------------------------------------------------------------
echo "=== teardown deletions ==="
if [ ${#DELETED[@]} -eq 0 ]; then
  echo "(nothing to delete)"
else
  printf '%s\n' "${DELETED[@]}"
fi
echo "=== disk after teardown ==="
df -g / | tail -1 | awk '{print "free GiB:", $4, "| used%:", $5}'
echo "=== kept ==="
echo "installer/ (deliverable), $MATRIX (logs/evidence), final packet in ~/Downloads"
