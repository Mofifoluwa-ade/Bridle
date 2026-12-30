# Bridle contract (NEAR testnet)

One contract holds every mandate and proposal. The web app reads it directly over RPC and your wallet signs every write. There is no backend.

## What it enforces today

- **Mandate rules:** agent, chains (Base, Robinhood, Near; Solana planned, not signable), USDC on Base, USDG on Robinhood, native NEAR, per-chain recipient allowlist (empty denies all), per-payment cap, UTC-day cap, pause threshold, challenge window (60 s to 24 h), expiry (1 to 30 days).
- **Loosening is delayed.** Tightening applies instantly; any loosening waits one challenge window.
- **Blocked proposals are recorded** with the rule that stopped them.
- **Challenge window and flags.** Payments above the threshold wait. Watchers stake 10% of the agent bond to flag (0.01 NEAR minimum). The owner confirms (agent bond slashed 40% watcher / 30% owner / 30% burned) or dismisses (watcher stake goes to the agent). A flag nobody answers expires and nothing moves. A flagged payment never runs without the owner dismissing the flag.
- **Instant revoke and veto.**

## Signing an EVM payment (Chain Signatures)

Once a proposal is cleared (`execute`), it is `Signing`. Then:

1. The registered **executor** calls `request_signature(proposal_id, nonce, max_fee_per_gas, max_priority_fee_per_gas, gas_limit)` with 300 TGas.
2. The **contract** builds the transaction itself: an EIP-1559 ERC-20 `transfer(recipient, amount)` to the Base Sepolia USDC or Robinhood Chain testnet USDG contract, value 0. The executor chooses only the nonce and fees (capped: gas limit 250k, max fee 200 gwei). It cannot change the token, recipient or amount.
3. The contract hashes it and calls `v1.signer-prod.testnet` `sign` with the path `bridle-<mandate id>`. Each mandate therefore has its own EVM address (the same on Base and Robinhood Chain), derived from this contract's account and that path.
4. `on_signed` stores `r`, `s` and the recovery id in a signing record (`get_signing`). One record per proposal: a second request is refused, so a retry or a bad executor cannot pay twice. If the signer fails, the slot is freed and nothing was signed.
5. The executor assembles and broadcasts the transaction, then calls `report_execution(proposal_id, tx_hash)` (or `report_failure` if it reverted). See [`../executor`](../executor/README.md).

`timeout_signing` is refused while a signature exists, because a signed transaction may already be on its way.

**Not built:** Solana (Ed25519, domain 1). Intents. **Known limits:** once the MPC has signed, the transaction cannot be recalled, so revoking a mandate stops everything that is not yet signed. The executor is trusted to report truthfully; it is not trusted with the payment itself.

## Upgrading a deployed contract

Deploy the new wasm with the migration for your current layout as the init call, once, as the contract account — one transaction, so a failed migration rolls the deploy back with it instead of leaving new code sitting on unmigrated state:

- Claimable-ledger/index layout without claim links: call `migrate_v8` once — adds the claim-link table and the new agent recipient/payment attribution tables. Do not run `migrate_v7` on it.
- Pre-L3/L6 layout (EVM owners + per-owner index, no claimable ledger or indexes): call `migrate_v7` once — adds the claimable-payout ledger, indexes and claim-link table. Do not run `migrate_v8` afterwards; every migrator builds the full current layout and refuses to re-run.
- Older layouts: `migrate_v6` (EVM owners, no index), `migrate_v5` (fees layout), `migrate_v4` (v4 layout), `migrate` (native-NEAR layout with `near_balances`). Each installs all current maps/indexes, including agent recipients and payment details; none reads the pre-NEAR layout.

Migrations make one pass over mandates/proposals, so run while there are few. Mandates created before storage reserves existed have none and are not charged; every new mandate must attach NEAR at `create_mandate` (the app attaches 0.2 NEAR, the pay flow 0.1 NEAR). The frontend and executor must move with the contract: the signed `create_mandate_v2` action format and the executor-funded MPC fee (`request_signature` is payable) both break against old counterparts. Check the exact `near` commands against your installed version.

## Test it

```bash
cargo test            # 180 tests: policy rules, EVM transaction bytes (checked against viem), signing guards, regression tests
```

(`rust-toolchain.toml` adds the wasm target. If you run plain `cargo check`, use `cargo check --tests`.)

## Deploy

```bash
cargo install cargo-near
# near-cli-rs: https://github.com/near/near-cli-rs
./scripts/deploy-testnet.sh your-bridle.testnet            # executor defaults to the contract account
./scripts/deploy-testnet.sh your-bridle.testnet exec.testnet
```

Check the `near` and `cargo near` subcommands against your installed versions if the script errors; the CLIs change between releases.

## Two accounts to test with

You need an **owner** and an **agent** account (both `*.testnet`, free from the faucet / MyNearWallet). Create a mandate as the owner naming the agent, switch wallet accounts, post the bond as the agent from the Agent console, and propose.

## Methods

| Who | Method |
| --- | --- |
| Owner | `create_mandate`, `revoke`, `update_limits`, `veto`, `resolve_flag`, `owner_withdraw_evm`, storage reserve funding/withdrawal |
| Claim links | `create_linkdrop` (payable), `claim` / `create_account_and_claim` (link key), `cancel_claim` (sender, or anyone after the 2-day expiry) |
| Agent | `post_bond` (payable), `propose_payment`, `propose_agent_payment`, `withdraw_bond` |
| Watcher | `flag` (payable) |
| Anyone | `execute`, `expire_flag`, `apply_pending_limits`, `timeout_signing`, views (`get_signing`, `get_derivation_path`) |
| Executor | `request_signature`, `report_execution`, `report_failure`, `pause` |
| Contract account | `set_executor`, `set_fees`, `pause`, `unpause`, `refresh_link_keys`, `resolve_stuck_claim` |

## Refreshing claim-link keys

Each claim link's key carries a 0.1 NEAR gas allowance. NEAR checks a key's allowance at about 10x the current gas price, so links made while it was 0.005 NEAR cannot be claimed. After deploying this version, call `refresh_link_keys` from the contract account with each sender that has open links. It gives every open link from that sender a fresh allowance on the same key, so the links people already hold start working. It needs no migration.

```bash
near contract call-function as-transaction bridle.testnet refresh_link_keys json-args '{"sender":"bridle.testnet"}' prepaid-gas '100.0 Tgas' attached-deposit '0 NEAR' sign-as bridle.testnet network-config testnet sign-with-keychain send
```

## Settling a stuck claim

Before this version, claiming a link into a new account paid out but crashed the callback (the registrar answers `true` and the callback expected nothing), leaving the link in Claiming: it cannot be claimed twice, but the sender cannot cancel it and the overhead is never booked. After deploying, check the new account holds the money, then settle the link from the contract account with `paid: true` (or `false` if the money never arrived, which reopens the link):

```bash
near contract call-function as-transaction bridle.testnet resolve_stuck_claim json-args '{"public_key":"ed25519:...","paid":true}' prepaid-gas '30.0 Tgas' attached-deposit '0 NEAR' sign-as bridle.testnet network-config testnet sign-with-keychain send
```

## Emergency pause

`pause(reason)` stops the contract in one call. The contract account or the executor can pause; only the contract account can resume with `unpause`, so a stolen executor key can stop payments but never restart them. `is_paused` is a view.

While paused the contract refuses new rules, funding, the agent's bond, proposals, `execute`, signatures for agent payments, claim links and `claim_payout`. Owners can still revoke, veto, flag, change limits, withdraw NEAR and their storage reserve, and withdraw from a rule's EVM address (the executor still signs owner withdrawals). Agents can still take their bond back, and claim-link senders can still cancel.

The flag lives under its own storage key, not in the state struct, so this upgrade needs no migration: deploy the new wasm with no init call. `paused` and `unpaused` events are logged.

Amounts are integers in smallest units (USDC and USDG have 6 decimals, NEAR 24). Bonds are yoctoNEAR.
