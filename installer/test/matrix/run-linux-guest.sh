#!/usr/bin/env bash
#
# installer/test/matrix/run-linux-guest.sh
#
# Matrix environment 2: Linux UTM guest (Ubuntu 24.04 ARM64 cloud image).
#
# Creates (or reuses) the ecc-linux-arm64 UTM VM from the verified cloud image +
# NoCloud seed ISO, boots it, waits for the qemu guest agent, then runs
# installer/install.sh END-TO-END inside the guest against an offline payload and
# collects evidence. Writes the pass marker only when the happy path AND the
# negative --sha256 case are green.
#
# Requires: utmctl (guest agent must come up, provisioned by cloud-init user-data),
#           the release payload staged locally, and an SSH key for file transfer.
#
# Usage: bash installer/test/matrix/run-linux-guest.sh
# Env:
#   ECC_RELEASE_SOURCE  offline source dir (default ~/Downloads/ecc-release-v2.2.5)
#   ECC_TARBALL_SHA256  expected tarball digest (default the 2.2.5 pin)
#   ECC_LINUX_VM        VM name (default ecc-linux-arm64)

set -eu

REPO_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
INSTALLER="$REPO_ROOT/installer/install.sh"
WI="$REPO_ROOT/.ecc-opl/work-items/WI-20261207-002-ecc-cross-platform-installer"
MATRIX="$WI/evidence/matrix"
LOG="$MATRIX/logs/linux"
STATE="$MATRIX/state"
ISO_DIR="$MATRIX/iso"
STAGE="$MATRIX/stage"

VM_NAME="${ECC_LINUX_VM:-ecc-linux-arm64}"
CLOUDIMG="$ISO_DIR/ubuntu-24.04-server-cloudimg-arm64.img"
SEED="$ISO_DIR/seed.iso"
SSH_KEY="$STAGE/linux-test-key"
GUEST_USER="ecc"
GUEST_PKG="/home/$GUEST_USER/pkg"
GUEST_PROJ="/home/$GUEST_USER/proj"

SOURCE_DIR="${ECC_RELEASE_SOURCE:-$HOME/Downloads/ecc-release-v2.2.5}"
TARBALL_SHA256="${ECC_TARBALL_SHA256:-ebc4bc05bf48d6f2758d35ee750254ddc62f7446df86baa9bea930231a8398e8}"

mkdir -p "$LOG" "$STATE"
: > "$LOG/install.log"

log() { echo "== [linux] $* ==" | tee -a "$LOG/install.log"; }
fail_env() { echo "FAIL: $1" >&2; echo "$1" > "$LOG/FAILURE.txt"; exit 1; }

[ -f "$CLOUDIMG" ] || fail_env "cloud image missing: $CLOUDIMG"
[ -f "$SEED" ] || fail_env "seed.iso missing: $SEED"
[ -f "$SSH_KEY" ] || fail_env "ssh key missing: $SSH_KEY (run make-seed-iso.sh)"
[ -f "$SOURCE_DIR/ecc-universal-2.2.5.tgz" ] || fail_env "release payload missing: $SOURCE_DIR"

# ---------------------------------------------------------------------------
# Create the VM if it does not already exist (never touches other VMs).
# ---------------------------------------------------------------------------
if utmctl list 2>/dev/null | grep -q "$VM_NAME"; then
  log "VM $VM_NAME already exists; reusing"
else
  log "creating VM $VM_NAME from cloud image + seed.iso"
  osascript "$REPO_ROOT/installer/test/matrix/vm-create-ubuntu.applescript" "$CLOUDIMG" "$SEED" \
    >>"$LOG/install.log" 2>&1 || fail_env "vm-create-ubuntu.applescript failed"
fi

# Start it (idempotent).
log "starting VM $VM_NAME"
utmctl start "$VM_NAME" >>"$LOG/install.log" 2>&1 || log "start returned nonzero (may already be running)"

# ---------------------------------------------------------------------------
# Wait for the guest agent + an IPv4 address (cloud-init installs nodejs/npm,
# which can take several minutes on first boot).
# ---------------------------------------------------------------------------
log "waiting for guest agent + IP (up to 8 min)"
GUEST_IP=""
for i in $(seq 1 48); do
  GUEST_IP="$(utmctl ip-address "$VM_NAME" 2>/dev/null | grep -E '^[0-9]+\.' | head -1 || true)"
  if [ -n "$GUEST_IP" ]; then break; fi
  sleep 10
done
[ -n "$GUEST_IP" ] || fail_env "guest never reported an IP address"
log "guest IP: $GUEST_IP"
echo "$GUEST_IP" > "$LOG/guest-ip.txt"

# Wait for SSH (cloud-init may still be installing packages).
log "waiting for SSH (up to 8 min)"
SSH_OK=0
for i in $(seq 1 48); do
  if ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
       -o ConnectTimeout=8 -o BatchMode=yes "$GUEST_USER@$GUEST_IP" true >/dev/null 2>&1; then
    SSH_OK=1; break
  fi
  sleep 10
done
[ "$SSH_OK" -eq 1 ] || fail_env "SSH never became available on $GUEST_IP"
log "SSH available"

gssh() {
  ssh -i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
      -o ConnectTimeout=15 "$GUEST_USER@$GUEST_IP" "$@"
}

# ---------------------------------------------------------------------------
# Remediate the small cloud-image root disk if needed, then stage the payload.
# (Test-harness responsibility, NOT the installer under test.)
# ---------------------------------------------------------------------------
log "guest disk before:"
gssh "df -h /" >>"$LOG/install.log" 2>&1 || true
gssh "sudo growpart /dev/vda 1 >/dev/null 2>&1 || true; sudo resize2fs /dev/vda1 >/dev/null 2>&1 || true; sudo apt-get install -y nodejs npm >/dev/null 2>&1 || true" \
  >>"$LOG/install.log" 2>&1 || true
log "guest node/npm: $(gssh 'node --version; npm --version' 2>/dev/null | tr '\n' ' ')"

log "staging release payload + installer into guest"
gssh "mkdir -p '$GUEST_PKG' '$GUEST_PROJ' /home/$GUEST_USER/installer/lib" >>"$LOG/install.log" 2>&1
scp -i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    "$SOURCE_DIR/ecc-universal-2.2.5.tgz" "$SOURCE_DIR/SHA256SUMS" \
    "$GUEST_USER@$GUEST_IP:$GUEST_PKG/" >>"$LOG/install.log" 2>&1 \
  || fail_env "failed to stage payload into guest"
scp -i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    "$INSTALLER" "$GUEST_USER@$GUEST_IP:/home/$GUEST_USER/installer/" >>"$LOG/install.log" 2>&1 \
  || fail_env "failed to stage installer into guest"
scp -i "$SSH_KEY" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
    "$REPO_ROOT/installer/lib/verify-install.js" "$REPO_ROOT/installer/lib/update-runner.js" \
    "$GUEST_USER@$GUEST_IP:/home/$GUEST_USER/installer/lib/" >>"$LOG/install.log" 2>&1 \
  || fail_env "failed to stage installer lib into guest"
gssh "cp '$GUEST_PKG/SHA256SUMS' '$GUEST_PKG/SHA256SUMS.bak'" >>"$LOG/install.log" 2>&1 || true

# ---------------------------------------------------------------------------
# Happy path
# ---------------------------------------------------------------------------
log "happy path"
set +e
gssh "cd '$GUEST_PROJ' && bash /home/$GUEST_USER/installer/install.sh --source '$GUEST_PKG' --sha256 '$TARBALL_SHA256' --project '$GUEST_PROJ' --json" \
  > "$LOG/install.stdout.json" 2> "$LOG/guest-install.log"
HAPPY_RC=$?
set -e
log "happy rc=$HAPPY_RC"
tail -30 "$LOG/guest-install.log" || true
if [ "$HAPPY_RC" -ne 0 ]; then
  fail_env "linux happy path exited $HAPPY_RC (expected 0)"
fi

node -e '
  const fs = require("fs");
  const v = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const assert = require("assert");
  assert.strictEqual(v.ok, true, "json ok");
  assert.ok(Array.isArray(v.targets) && v.targets.length >= 1, "at least one target");
  for (const t of v.targets) assert.strictEqual(t.verified, true, "target verified: " + t.target);
  assert.ok(typeof v.packageVersion === "string" && v.packageVersion, "packageVersion");
' "$LOG/install.stdout.json" || fail_env "linux --json result failed assertions"

# ---------------------------------------------------------------------------
# Negative: bad --sha256 assertion -> exit 4
# ---------------------------------------------------------------------------
log "negative: bad --sha256 assertion"
set +e
gssh "cd '$GUEST_PROJ' && bash /home/$GUEST_USER/installer/install.sh --source '$GUEST_PKG' --sha256 0000000000000000000000000000000000000000000000000000000000000000 --dry-run --json" \
  > "$LOG/negative-sha.stdout" 2> "$LOG/negative-sha.log"
NEG_RC=$?
set -e
if [ "$NEG_RC" -ne 4 ]; then
  fail_env "negative --sha256 exited $NEG_RC (expected 4)"
fi
grep -qi "assertion failed" "$LOG/negative-sha.log" || fail_env "negative --sha256 did not report failure"
log "negative --sha256 -> exit 4 OK"

mark_pass() { echo "pass" > "$STATE/pass-linux"; }
mark_pass
log "ALL GREEN; marker written"
exit 0
