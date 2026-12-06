#!/usr/bin/env bash
# Apple Wallet for StanOS cards, from the Pass Type ID certificate you exported from Keychain.
#
#   scripts/apple-wallet.sh [path/to/stanos-pass.p12] [--push]
#
# Reads the .p12 password from APPLE_P12_PASSWORD (environment, else .env), pulls out the
# certificate and key, fetches Apple's WWDR G4 certificate, checks they all fit together, reads the
# Pass Type ID and Team ID from the certificate itself, and signs a test pass. With --push it sets
# the APPLE_* variables on Railway (production, stanos), which redeploys. Nothing secret is printed.
set -euo pipefail
P12="${HOME}/Downloads/stanos-pass.p12"; PUSH=0
for a in "$@"; do case "$a" in --push) PUSH=1;; *) P12="$a";; esac; done
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$P12" ] || { echo "No .p12 at $P12. Export it from Keychain Access (My Certificates → Pass Type ID: … → Export)."; exit 1; }
if [ -z "${APPLE_P12_PASSWORD:-}" ]; then
  for f in "$ROOT/.env" "$HOME/code/StanOS/.env"; do
    [ -f "$f" ] && v=$(grep -E '^APPLE_P12_PASSWORD=' "$f" | tail -1 | cut -d= -f2- | sed -E 's/^["'\'']|["'\'']$//g') && [ -n "$v" ] && { export APPLE_P12_PASSWORD="$v"; break; }
  done
fi
[ -n "${APPLE_P12_PASSWORD:-}" ] || { echo "Put the .p12 password in .env as APPLE_P12_PASSWORD=…"; exit 1; }

W=$(mktemp -d); trap 'rm -rf "$W"' EXIT; chmod 700 "$W"
p12() { openssl pkcs12 -in "$P12" -passin env:APPLE_P12_PASSWORD "$@" 2>/dev/null || openssl pkcs12 -legacy -in "$P12" -passin env:APPLE_P12_PASSWORD "$@"; }
p12 -clcerts -nokeys | openssl x509 -out "$W/cert.pem" || { echo "Couldn't open the .p12: wrong password?"; exit 1; }
p12 -nocerts -nodes | openssl pkey -out "$W/key.pem" || { echo "The .p12 has no private key. Export from 'My Certificates' (the one with a ▶ key under it)."; exit 1; }
[ "$(openssl x509 -in "$W/cert.pem" -noout -pubkey)" = "$(openssl pkey -in "$W/key.pem" -pubout)" ] || { echo "The key doesn't match the certificate."; exit 1; }

SUBJ=$(openssl x509 -in "$W/cert.pem" -noout -subject -nameopt multiline)
PASS_TYPE=$(echo "$SUBJ" | awk -F' = ' '/userId|UID/{print $2; exit}')
TEAM=$(echo "$SUBJ" | awk -F' = ' '/organizationalUnitName/{print $2; exit}')
[[ "$PASS_TYPE" == pass.* ]] || { echo "This isn't a Pass Type ID certificate (UID: ${PASS_TYPE:-none})."; exit 1; }
[ -n "$TEAM" ] || { echo "No Team ID (OU) in the certificate."; exit 1; }
openssl x509 -in "$W/cert.pem" -noout -checkend 0 >/dev/null || { echo "The certificate has expired."; exit 1; }
echo "Pass Type ID: $PASS_TYPE   Team ID: $TEAM   expires: $(openssl x509 -in "$W/cert.pem" -noout -enddate | cut -d= -f2)"

curl -fsS https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer -o "$W/wwdr.cer"
openssl x509 -inform DER -in "$W/wwdr.cer" -out "$W/wwdr.pem"
[ "${STANOS_SKIP_WWDR_CHECK:-}" = 1 ] || openssl verify -partial_chain -CAfile "$W/wwdr.pem" "$W/cert.pem" >/dev/null || { echo "The certificate wasn't issued by Apple's WWDR G4."; exit 1; }

export APPLE_PASS_TYPE_ID="$PASS_TYPE" APPLE_TEAM_ID="$TEAM"
export APPLE_PASS_CERT="$(cat "$W/cert.pem")" APPLE_PASS_KEY="$(cat "$W/key.pem")" APPLE_WWDR="$(cat "$W/wwdr.pem")"
OUT="${STANOS_PASS_OUT:-$HOME/Downloads/stanos-test.pkpass}"
(cd "$ROOT" && npx tsx scripts/apple-pass-check.ts "$OUT")
unzip -l "$OUT" | grep -q signature || { echo "The pass has no signature."; exit 1; }
echo "Test pass OK. AirDrop $OUT to your iPhone to see it in Wallet."

if [ "$PUSH" = 1 ]; then
  esc() { awk 'BEGIN{ORS="\\n"} {print}' "$1" | sed 's/\\n$//'; } # PEM on one line with literal \n
  railway variables -p 3d8b5a88-4773-47a0-bb46-b11a8730ab0e -e production -s stanos \
    --set "APPLE_PASS_TYPE_ID=$PASS_TYPE" --set "APPLE_TEAM_ID=$TEAM" \
    --set "APPLE_PASS_CERT=$(esc "$W/cert.pem")" --set "APPLE_PASS_KEY=$(esc "$W/key.pem")" --set "APPLE_WWDR=$(esc "$W/wwdr.pem")" >/dev/null
  echo "Set on Railway (stanos, production). It redeploys; then open a card page in Safari → Add to Apple Wallet."
fi
