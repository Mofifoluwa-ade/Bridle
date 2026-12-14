# Stellar rail

Stellar is a Bridle execution rail, feature-flagged **off** by default
(`NEXT_PUBLIC_STELLAR_ENABLED=true` to enable). The policy core stays on
NEAR; on Stellar the `bridle_policy` Soroban contract enforces the same
mandate rules on-chain: per-transaction cap, total cap, payee allowlist,
expiry, review threshold with one-time owner approval, and instant revoke.
The agent never holds the funds — the owner escrows them in the contract
and the agent can only draw inside the mandate.

Honest scope: testnet only, not audited, and the paid-endpoint leg is a
plain Stellar Asset Contract (SAC) transfer through the policy contract,
**not** a live x402 facilitator integration. x402 is the intended caller.

Contract source and demo: https://github.com/Mofifoluwa-ade/bridle-stellar
Testnet deployment: `CDEG2CHCISCL4VL3DO4ANBV6PWOTN3WNGA3EVYWBKXBYPPJZKUCHJELN`

## What is wired in this repo

- `lib/stellar/config.ts` — flag, testnet RPC/Horizon, policy contract id.
- `lib/stellar/mandate.ts` — TypeScript mirror of the contract checks
  (same error names/codes, same check order) plus invocation builders
  (`create_mandate`, `propose_payment`, `approve_payment`, `revoke`,
  `withdraw_unspent`) with exact contract argument names and signer role.
- `scripts/stellar.test.mts` — `npm run test:stellar`.

Not wired yet: a transport/signer (stellar-sdk or wallet) that submits
invocations, app UI offering Stellar, and executor polling of Stellar
events. The contract re-checks every rule on-chain regardless of what
this client code previews.

## Deploy runbook (owner deploys; testnet only)

Prereqs: Rust + `stellar` CLI, a funded testnet identity. Never mainnet
with this MVP, never real funds.

```sh
# in the bridle-stellar repo
cargo test
stellar contract build
stellar keys generate bridle-owner --network testnet --fund   # once
stellar contract deploy \
  --wasm target/wasm32v1-none/release/bridle_policy.wasm \
  --source bridle-owner --network testnet
# note the printed contract id, then set in this repo's env:
# NEXT_PUBLIC_STELLAR_POLICY_CONTRACT=<contract id>
# NEXT_PUBLIC_STELLAR_ENABLED=true   (only when ready to offer it)
```

Then fund escrow by transferring the asset (e.g. native XLM SAC
`CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC`) to the
contract address, create a mandate, and run the demo script in
bridle-stellar (`scripts/demo.sh`) to verify caps/payee/threshold/revoke
revert as expected before enabling the flag anywhere public.

Known MVP limits: escrow is pooled per asset (`withdraw_unspent` is
bounded by the mandate's unspent cap, not segregated accounting), one
asset per mandate, no frontend yet.
