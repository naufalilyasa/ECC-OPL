#!/usr/bin/env bash
#
# installer/test/matrix/win-iso-url.sh
#
# Replicate Fido's Microsoft "Software Download Connector" flow with curl to
# resolve a Windows 11 ARM64 (multi-edition ISO) download URL on macOS.
# Fido itself hard-blocks non-Windows platforms, so the harness uses the same
# documented endpoints directly.
#
#   Constants are Fido's public values: OrgId y6jn8c31, ProfileId 606624d44113,
#   InstanceId 560dc9f3-1aa5-4a2f-b63c-9e18f8d0e175, Win11 Pro edition ARM64 id 3816.
#
# Microsoft's Sentinel anti-bot frequently rejects the download-links endpoint
# with a transient 502 / SentinelReject, so each attempt uses a FRESH session
# and we retry the whole handshake (mirrors Fido's own retry loops).
#
# Usage: win-iso-url.sh [editionId]   (default 3816 = Win11 Pro ARM64)
#        env ECC_ISO_ATTEMPTS (default 8)
# Prints the resolved ISO URL on stdout.

set -eu

EDITION_ID="${1:-3816}"
LOCALE="en-us"
ORG_ID="y6jn8c31"
PROFILE_ID="606624d44113"
INSTANCE_ID="560dc9f3-1aa5-4a2f-b63c-9e18f8d0e175"
UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"
ATTEMPTS="${ECC_ISO_ATTEMPTS:-8}"

one_attempt() {
  local SESSION_ID JAR MDB W RT NOW SKU RESP LINKS
  SESSION_ID="$(uuidgen | tr '[:upper:]' '[:lower:]')"
  JAR="$(mktemp)"
  trap 'rm -f "$JAR"' RETURN

  # 1) whitelist the session id (Sentinel trust)
  curl -sS -A "$UA" -c "$JAR" -b "$JAR" -o /dev/null \
    "https://vlscppe.microsoft.com/tags?org_id=${ORG_ID}&session_id=${SESSION_ID}" || true

  # 2) mdt.js -> w + rticks
  MDB="$(curl -sS -A "$UA" -c "$JAR" -b "$JAR" \
    "https://ov-df.microsoft.com/mdt.js?instanceId=${INSTANCE_ID}&PageId=si&session_id=${SESSION_ID}")"
  W="$(printf '%s' "$MDB" | grep -oE '[?&]w=[A-F0-9]+' | head -1 | cut -d= -f2 || true)"
  RT="$(printf '%s' "$MDB" | grep -oE 'rticks="\+?[0-9]+' | grep -oE '[0-9]+' | head -1 || true)"
  [ -n "$W" ] && [ -n "$RT" ] || { echo "  [attempt] mdt.js extraction failed" >&2; return 1; }

  # 3) ov-df reply
  NOW="$(date +%s)000"
  curl -sS -A "$UA" -c "$JAR" -b "$JAR" -o /dev/null \
    "https://ov-df.microsoft.com/?session_id=${SESSION_ID}&CustomerId=${INSTANCE_ID}&PageId=si&w=${W}&mdt=${NOW}&rticks=${RT}" || true

  # 4) getskuinformationbyproductedition -> en-us SKU
  SKU=""
  for _ in 1 2 3; do
    RESP="$(curl -sS -A "$UA" -c "$JAR" -b "$JAR" \
      "https://www.microsoft.com/software-download-connector/api/getskuinformationbyproductedition?profile=${PROFILE_ID}&productEditionId=${EDITION_ID}&SKU=undefined&friendlyFileName=undefined&Locale=${LOCALE}&sessionID=${SESSION_ID}" 2>/dev/null || true)"
    if printf '%s' "$RESP" | grep -q '"Skus"'; then
      SKU="$(printf '%s' "$RESP" | jq -r '[.Skus[]|select(.Language=="English (United States)")][0].Id // .Skus[0].Id // empty')"
      break
    fi
    sleep 2
  done
  [ -n "$SKU" ] || { echo "  [attempt] no SKU (getsku failed)" >&2; return 1; }
  echo "  [attempt] sku=$SKU" >&2

  # 5) GetProductDownloadLinksBySku (needs Referer) -> ARM64 ISO URL
  for _ in 1 2 3 4; do
    LINKS="$(curl -sS -A "$UA" -c "$JAR" -b "$JAR" \
      -H "Referer: https://www.microsoft.com/software-download/windows11" \
      "https://www.microsoft.com/software-download-connector/api/GetProductDownloadLinksBySku?profile=${PROFILE_ID}&productEditionId=undefined&SKU=${SKU}&friendlyFileName=undefined&Locale=${LOCALE}&sessionID=${SESSION_ID}" 2>/dev/null || true)"
    URL="$(printf '%s' "$LINKS" | jq -r '.. | objects | (.Uri? // .Url? // empty)' | grep -iE 'arm64|aarch64|\.iso' | head -1 || true)"
    if [ -n "$URL" ]; then
      printf '%s\n' "$URL"
      return 0
    fi
    echo "  [attempt] links rejected: $(printf '%s' "$LINKS" | jq -r '.Errors[0].Key // "unknown"' 2>/dev/null || echo '?')" >&2
    sleep 3
  done
  return 1
}

for attempt in $(seq 1 "$ATTEMPTS"); do
  echo "== attempt $attempt/$ATTEMPTS ==" >&2
  if URL="$(one_attempt)"; then
    echo "$URL"
    exit 0
  fi
  sleep 4
done
echo "FAIL: could not resolve Windows 11 ARM64 ISO URL after $ATTEMPTS attempts" >&2
exit 1

