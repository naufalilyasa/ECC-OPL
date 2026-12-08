#!/usr/bin/env bash
#
# installer/test/matrix/collect-windows-result.sh
#
# After the Windows VM powers off, the payload drive is the third drive in the
# VM bundle (a qcow2 copy made by UTM at creation). Convert it to raw, mount the
# FAT partition and copy result/ into the work-item evidence logs/windows/,
# then write the pass marker from exit.txt.
#
# Requires the VM to be stopped.

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
MATRIX="$WI/evidence/matrix"
DEST="$MATRIX/logs/windows"
VM="$HOME/Library/Containers/com.utmapp.UTM/Data/Documents/ecc-windows-arm64.utm"
QEMU_IMG="${ECC_QEMU_IMG:-$HOME/Library/Android/sdk/emulator/qemu-img}"
RAW="$MATRIX/stage/windows-payload-readback.raw"

mkdir -p "$DEST"

[ -d "$VM" ] || { echo "FAIL: VM bundle not found: $VM" >&2; exit 1; }
[ -x "$QEMU_IMG" ] || { echo "FAIL: qemu-img not found: $QEMU_IMG" >&2; exit 1; }

# third drive in the configuration = payload (0 main NVMe, 1 Windows ISO, 2 payload)
PAYLOAD_IMG="$(/usr/libexec/PlistBuddy -c "Print :Drive:2:ImageName" "$VM/config.plist" 2>/dev/null)"
PAYLOAD_QCOW2="$VM/Data/$PAYLOAD_IMG"
[ -f "$PAYLOAD_QCOW2" ] || { echo "FAIL: payload qcow2 not found: $PAYLOAD_QCOW2" >&2; exit 1; }
echo "== payload qcow2: $PAYLOAD_QCOW2 =="

"$QEMU_IMG" convert -O raw "$PAYLOAD_QCOW2" "$RAW"
DEV="$(hdiutil attach -nomount -readonly -imagekey diskimage-class=CRawDiskImage "$RAW" | awk '{print $1}' | head -1)"
trap 'hdiutil detach "$DEV" >/dev/null 2>&1 || true; rm -f "$RAW"' EXIT
MNT="$(mktemp -d)"
diskutil mount -readonly -mountPoint "$MNT" "$DEV"s1 >/dev/null

cp -R "$MNT/result/." "$DEST/" 2>/dev/null || true
echo "== collected from payload result/ =="
ls -la "$DEST"

EXIT_CODE="$(tr -d '[:space:]' < "$DEST/exit.txt" 2>/dev/null || echo missing)"
echo "installer exit code in guest: $EXIT_CODE"
if [ "$EXIT_CODE" = "0" ] && [ -f "$DEST/opencode-state.json" ]; then
  echo pass > "$MATRIX/state/pass-windows"
  echo "== pass-windows marker written =="
else
  echo "== FAIL: windows run did not pass (exit=$EXIT_CODE) =="
  exit 1
fi

diskutil unmount "$MNT" >/dev/null 2>&1 || true
trap - EXIT
hdiutil detach "$DEV" >/dev/null 2>&1 || true
rm -f "$RAW"
