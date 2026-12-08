#!/usr/bin/env bash
#
# installer/test/matrix/make-windows-payload.sh
#
# Build the Windows test payload: a raw MBR/FAT32 disk image that is attached
# to the VM as a USB drive. It is TWO-WAY:
#   input  : autounattend.xml, installer/, pkg/ (release pair), Node MSI,
#            firstlogon.ps1, ecc-payload.marker
#   output : result/ written by firstlogon.ps1 inside the guest
#
# The host re-attaches the same image after the VM powers off to read results.
#
# Env:
#   ECC_WIN_PAYLOAD_MB  payload size in MiB (default 2048)
#
# Output: prints the payload image path.

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
MATRIX="$WI/evidence/matrix"
STAGE="$MATRIX/stage/windows"
PAYLOAD="$MATRIX/stage/windows-payload.img"
PAYLOAD_MB="${ECC_WIN_PAYLOAD_MB:-2048}"
RELEASE_DIR="$HOME/Downloads/ecc-release-v2.2.5"

mkdir -p "$MATRIX/logs/windows"

echo "== [windows] payload image: $PAYLOAD (${PAYLOAD_MB} MiB) =="
if [ -f "$PAYLOAD" ]; then
  echo "== [windows] reusing existing payload image (will repopulate) =="
else
  # raw zero file -> attach as raw disk -> MBR + FAT32 -> populate -> detach
  dd if=/dev/zero of="$PAYLOAD" bs=1m count="$PAYLOAD_MB" 2>/dev/null
fi

DEV="$(hdiutil attach -nomount -imagekey diskimage-class=CRawDiskImage "$PAYLOAD" | awk '{print $1}' | head -1)"
echo "== [windows] attached raw device: $DEV =="
trap 'hdiutil detach "$DEV" >/dev/null 2>&1 || true' EXIT

# (re)partition as MBR + single FAT32 partition labelled ECCPAYLOAD
diskutil partitionDisk "$DEV" MBR MS-DOS ECCPAYLOAD 100% >/dev/null 2>&1 || {
  echo "FAIL: could not partition payload" >&2; exit 1;
}
MNT="$(diskutil info "$DEV"s1 2>/dev/null | awk -F: '/Mount Point/ {gsub(/^ +/,"",$2); print $2}')"
if [ -z "$MNT" ] || [ ! -d "$MNT" ]; then
  MNT="$(mktemp -d)"
  diskutil mount -mountPoint "$MNT" "$DEV"s1 >/dev/null
fi
echo "== [windows] payload mounted at: $MNT =="

# --- input payload ----------------------------------------------------------
cp "$REPO_ROOT/installer/test/matrix/windows/autounattend.xml" "$MNT/autounattend.xml"
cp "$REPO_ROOT/installer/test/matrix/windows/firstlogon.ps1" "$MNT/firstlogon.ps1"
echo ecc-payload > "$MNT/ecc-payload.marker"
cp -R "$REPO_ROOT/installer" "$MNT/installer"
rm -rf "$MNT/installer/test"   # keep only the wrapper + lib on the payload
mkdir -p "$MNT/pkg"
cp "$RELEASE_DIR/ecc-universal-2.2.5.tgz" "$RELEASE_DIR/SHA256SUMS" "$MNT/pkg/"
cp "$STAGE"/node-*-arm64.msi "$MNT/"
mkdir -p "$MNT/result"

echo "== [windows] payload contents =="
ls -1 "$MNT"

sync
diskutil unmount "$MNT" >/dev/null 2>&1 || hdiutil detach "$MNT" >/dev/null 2>&1 || true
trap - EXIT
hdiutil detach "$DEV" >/dev/null 2>&1 || true
echo "PAYLOAD=$PAYLOAD"
