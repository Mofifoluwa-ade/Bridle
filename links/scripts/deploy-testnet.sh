#!/usr/bin/env bash
# Build and deploy the Bridle links contract to NEAR testnet.
# Needs: Rust, cargo-near, near-cli-rs, and the contract account's key in your keychain.
# Usage:  ./scripts/deploy-testnet.sh [links-account.testnet] [registrar]
#   First deploy: initialises with new(registrar). Upgrades: pass UPGRADE=1 to skip the init call.
set -euo pipefail

CONTRACT="${1:-links.bridle.testnet}"
REGISTRAR="${2:-testnet}"
cd "$(dirname "$0")/.."

echo "==> Building"
cargo near build non-reproducible-wasm
WASM="$(ls target/near/*.wasm | head -n1)"

if [ "${UPGRADE:-0}" = "1" ]; then
  echo "==> Upgrading $CONTRACT with $WASM"
  near contract deploy "$CONTRACT" use-file "$WASM" without-init-call network-config testnet sign-with-keychain send
else
  echo "==> Deploying $WASM to $CONTRACT and initialising (registrar: $REGISTRAR)"
  near contract deploy "$CONTRACT" use-file "$WASM" with-init-call new json-args "{\"registrar\":\"$REGISTRAR\"}" prepaid-gas '100 Tgas' attached-deposit '0 NEAR' network-config testnet sign-with-keychain send
fi

echo
echo "Check it:  near contract call-function as-read-only $CONTRACT version json-args '{}' network-config testnet now"
echo "App env:   NEXT_PUBLIC_BRIDLE_LINKS_CONTRACT=$CONTRACT"
