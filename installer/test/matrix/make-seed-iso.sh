#!/usr/bin/env bash
#
# installer/test/matrix/make-seed-iso.sh
#
# Prepare the Linux UTM guest inputs (cloud-image path):
#   1. download the pinned Ubuntu 24.04 ARM64 *server cloud image* (.img/qcow2)
#      + SHA256SUMS and verify before use — NOTE: releases.ubuntu.com no longer
#      publishes a 24.04 arm64 live-server *installer* ISO (404), so we use the
#      cloud image, which boots directly and needs no autoinstall/UEFI fallback,
#   2. render the cloud-init (NoCloud) user-data with the test SSH pubkey,
#   3. build the NoCloud seed ISO with volume label CIDATA.
#
# Env:
#   ECC_UBUNTU_VERSION  Ubuntu release (default 24.04)
#   ECC_ISO_DIR         where to store the cloud image + seed (default <WI>/evidence/matrix/iso)
#
# Outputs (printed): CLOUDIMG path, SEED path, KEY path.

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
MATRIX="$WI/evidence/matrix"
ISO_DIR="${ECC_ISO_DIR:-$MATRIX/iso}"
STAGE="$MATRIX/stage"
SEED_SRC="$MATRIX/ubuntu-cloudinit-rendered"

UBUNTU_VERSION="${ECC_UBUNTU_VERSION:-24.04}"
IMG_NAME="ubuntu-${UBUNTU_VERSION}-server-cloudimg-arm64.img"
BASE_URL="https://cloud-images.ubuntu.com/releases/${UBUNTU_VERSION}/release"
IMG_URL="${BASE_URL}/${IMG_NAME}"
SUMS_URL="${BASE_URL}/SHA256SUMS"

mkdir -p "$ISO_DIR" "$STAGE" "$SEED_SRC"

echo "== [linux] ISO dir: $ISO_DIR =="

# ---------------------------------------------------------------------------
# 1. Download + verify the Ubuntu arm64 cloud image
# ---------------------------------------------------------------------------
IMG_PATH="$ISO_DIR/$IMG_NAME"
SUMS_PATH="$ISO_DIR/cloud-SHA256SUMS"
if [ ! -f "$SUMS_PATH" ]; then
  echo "== [linux] fetching cloud SHA256SUMS =="
  curl -fsSL --retry 3 --proto '=https' "$SUMS_URL" -o "$SUMS_PATH"
fi
EXPECTED="$(tr -d '\r' < "$SUMS_PATH" | awk -v f="$IMG_NAME" '{ sub(/^\*/, "", $2) } $2 == f { print $1 }')"
[ -n "$EXPECTED" ] || { echo "FAIL: no SHA256SUMS entry for $IMG_NAME" >&2; exit 1; }

if [ ! -f "$IMG_PATH" ]; then
  echo "== [linux] downloading $IMG_NAME (~600 MB) =="
  curl -fL --retry 3 --retry-connrefused --proto '=https' "$IMG_URL" -o "$IMG_PATH.part"
  mv "$IMG_PATH.part" "$IMG_PATH"
else
  echo "== [linux] cloud image already present =="
fi

ACTUAL="$(shasum -a 256 "$IMG_PATH" | cut -d' ' -f1)"
if [ "$ACTUAL" != "$EXPECTED" ]; then
  echo "FAIL: cloud image checksum mismatch: expected $EXPECTED got $ACTUAL" >&2
  exit 1
fi
echo "== [linux] cloud image verified: $ACTUAL =="
echo "$ACTUAL" > "$MATRIX/logs/linux/cloudimg-sha256.txt"

# ---------------------------------------------------------------------------
# 2. Render cloud-init user-data
# ---------------------------------------------------------------------------
echo "== [linux] generating test SSH key =="
KEY="$STAGE/linux-test-key"
if [ ! -f "$KEY" ]; then
  ssh-keygen -t ed25519 -N '' -f "$KEY" -C ecc-linux-test >/dev/null
fi
PUBKEY="$(cat "$KEY.pub")"

sed -e "s|__SSH_PUBKEY__|${PUBKEY}|g" \
    "$REPO_ROOT/installer/test/matrix/ubuntu-autoinstall/user-data.tmpl" > "$SEED_SRC/user-data"
cp "$REPO_ROOT/installer/test/matrix/ubuntu-autoinstall/meta-data" "$SEED_SRC/meta-data"
chmod 644 "$SEED_SRC/user-data" "$SEED_SRC/meta-data"

# ---------------------------------------------------------------------------
# 3. Build the NoCloud seed ISO (label MUST be CIDATA)
# ---------------------------------------------------------------------------
SEED_ISO="$ISO_DIR/seed.iso"
echo "== [linux] building seed.iso (label CIDATA) =="
hdiutil makehybrid -o "$SEED_ISO" -iso -joliet -default-volume-name CIDATA "$SEED_SRC" >/dev/null

MNT="$(mktemp -d)"
hdiutil attach "$SEED_ISO" -mountpoint "$MNT" -nobrowse >/dev/null
if [ ! -f "$MNT/user-data" ] || [ ! -f "$MNT/meta-data" ]; then
  hdiutil detach "$MNT" >/dev/null || true
  echo "FAIL: seed.iso missing user-data/meta-data" >&2
  exit 1
fi
hdiutil detach "$MNT" >/dev/null || true
echo "== [linux] seed.iso OK (user-data + meta-data present) =="

echo "CLOUDIMG=$IMG_PATH"
echo "SEED=$SEED_ISO"
echo "KEY=$KEY"
