#!/usr/bin/env bash
set -euo pipefail

# Reproducible build & deploy script for NoFalta Pay on Stellar Testnet.
# Uses stellar-cli local identities (never commits secrets to git).

NETWORK="${STELLAR_NETWORK:-testnet}"
IDENTITY="${STELLAR_IDENTITY:-nofalta-merchant}"

echo "1. Running Rust unit tests..."
cargo test

echo "2. Building Soroban WASM..."
stellar contract build

echo "3. Ensuring Testnet identity '$IDENTITY' exists and is funded..."
if ! stellar keys address "$IDENTITY" >/dev/null 2>&1; then
  stellar keys generate "$IDENTITY" --network "$NETWORK" --fund
fi
MERCHANT_ADDR="$(stellar keys address "$IDENTITY")"
XLM_SAC="$(stellar contract id asset --asset native --network "$NETWORK")"

echo "4. Deploying nofalta_pay.wasm to $NETWORK..."
CONTRACT_ID="$(stellar contract deploy \
  --wasm target/wasm32v1-none/release/nofalta_pay.wasm \
  --source "$IDENTITY" \
  --network "$NETWORK")"

echo "Deployed Contract ID: $CONTRACT_ID"

echo "5. Initializing contract with Native XLM SAC ($XLM_SAC)..."
stellar contract invoke \
  --id "$CONTRACT_ID" \
  --source "$IDENTITY" \
  --network "$NETWORK" -- \
  initialize --admin "$MERCHANT_ADDR" --payment_token "$XLM_SAC"

echo "Done! Set VITE_CONTRACT_ID=$CONTRACT_ID in frontend/.env.local"
