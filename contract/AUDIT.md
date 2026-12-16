# Bridle contract security review

Scope: `contract/src/lib.rs` and `contract/src/evm.rs` at main 2fa0c66 (NEAR testnet, `bridle.testnet`).
Method: full source read, entry-point and access-control map, state-transition and invariant review
(conservation of NEAR, mandate budgets, bond and flag accounting, signing flow), then a unit test per
finding. Severity follows Immunefi's smart contract scale, with the impact it names for each row.

Evidence tiers used below: **TESTED** means a cargo test demonstrates the behaviour on the old code and
the fixed behaviour on the new code. **SOURCE** means the source shows it but the sandbox cannot run
the NEAR runtime to measure it (gas and on-chain storage numbers).

No fork was possible (no NEAR RPC from the sandbox), so nothing here was run against testnet.
This review does not show the contract is free of bugs. It lists what was found and fixed, and what remains.

## Findings

| # | Severity | Title | Evidence | Status |
|---|---|---|---|---|
| 1 | High | Unbounded loops in `revoke` and `withdraw_bond` over every proposal in the contract | SOURCE | Fixed |
| 2 | High | Anyone can make the contract pay for storage (free mandates, free proposals) | SOURCE + TESTED | Fixed |
| 3 | High | USDC at a mandate's Base address is unrecoverable once the mandate is revoked or expires | TESTED | Fixed (new `owner_withdraw_base`) |
| 4 | Medium | `report_failure` refunds the daily budget after a valid signature exists | TESTED | Fixed |
| 5 | Medium | `timeout_signing` clock starts at eligibility, not at signing, so a cleared payment can be killed | TESTED | Fixed |
| 6 | Medium | A dead Waiting or Ready proposal locks the agent bond after expiry or revoke | TESTED | Fixed |
| 7 | Low | Zero-bond mandates allow free flagging | TESTED | Fixed (minimum watcher bond) |
| 8 | Low | Allowlist entries not validated per chain; Solana and non-USDC Base proposals can never be signed | TESTED | Fixed |
| 9 | Low | Agent-supplied strings had no length cap | SOURCE | Fixed |
| 10 | Info | Burn share sent to the all-zero implicit account | SOURCE | Fixed (kept in contract) |
| 11 | Low | Failed withdrawal transfer left the ledger debited, stranding the money | TESTED | Fixed (`on_withdraw_done` rollback) |
| 12 | Low | A signed proposal the executor never reports holds the agent bond forever | TESTED | Fixed (`release_stale_signing`) |

### 1. Unbounded loops in `revoke` and `withdraw_bond` (High)

Both functions iterated `self.proposals.values()`, which is every proposal of every mandate. A blocked
proposal is still stored, and anyone can create a mandate with themselves as agent, so an attacker grows
that map for the price of gas. Past roughly a thousand entries (estimate from the protocol gas schedule;
not measured) the loop exceeds the gas limit. Effect: the owner's `revoke` stops working, and every
agent's bond becomes permanently unwithdrawable. Not measured in a unit test because the mocked VM does not
meter storage iteration (gas was identical with 0 and 1500 extra proposals), so this is SOURCE-verified.
Immunefi impact: permanent freezing of funds (agent bonds), loss of the owner's emergency control.

Fix: `revoke` is one write. A per-mandate counter (`holds`) tracks Flagged and Signing proposals, and
`withdraw_bond` checks the counter. New permissionless `close_dead_proposal` closes Waiting and Ready
proposals of a revoked or expired mandate one at a time.

### 2. Contract pays for attacker storage (High)

`create_mandate` and `propose_payment` wrote storage with no deposit, so NEAR storage staking came out of
the contract balance, which also holds owner funding and bonds. An attacker pays about 0.0005 NEAR of gas
per call and locks several times that in storage. Withdrawals can then fail for lack of free balance
until someone tops the contract up. Immunefi impact: temporary freezing of funds.

Fix: `create_mandate` is payable and must cover the mandate's storage plus a 0.05 NEAR minimum reserve.
Every stored proposal (rejected ones too) is charged a fixed 500 bytes against that reserve, plus 700
bytes for the signing record a Base proposal may create. When the reserve is gone the agent is refused
until the owner calls `fund_storage`. After the mandate ends the owner can take the rest back with
`withdraw_storage_reserve`. Tests: `e_*`. A 0.15 NEAR reserve stopped a spam loop after 28 proposals.
The fixed byte counts are used because `near_sdk::store` writes lazily, so `storage_usage()` does not move
inside a call.

### 3. Base USDC stranded after the mandate ends (High)

The mandate's Base address is derived by the MPC signer for this contract and path `bridle-<id>`. Signing
required an Active, unexpired mandate, and mandates expire within 30 days with no renewal. Any USDC left
at the address then had no way out, and the owner had no signing path of their own.

Fix: `owner_withdraw_base(mandate_id, amount, recipient)`. Owner only, any mandate state, caps do not
apply, never counts against the agent budget. It creates a Signing proposal that the executor signs as
usual. Tests: `f_*`. Note: the owner can already move this money by funding it, so this does not widen what
an agent can do.

### 4. Budget refund after a signature exists (Medium, privileged)

A stored signature is a valid transaction anyone can broadcast. `report_failure` still refunded the daily
budget. A colluding executor and agent could broadcast, report failure, and have the agent propose the same
amount again, looping past the daily cap. Bounded by the allowlist and the per-payment cap, and needs the
executor key. Fix: refund only when no signing record exists. Tests: `c_*`.

### 5. Signing timeout measured from eligibility (Medium, griefing)

`timeout_signing` compared against `executable_at + 1h`. A proposal that waited more than an hour (a long
challenge window, or executor lag) could be moved to Expired by anyone in the same block as `execute`,
before the executor requested a signature. The payment is lost and the agent must wait the whole window
again. Fix: `execute` sets `executable_at` to the time signing starts. Tests: `b_*`.

### 6. Dead proposals lock the agent bond (Medium)

`withdraw_bond` refused while any Waiting or Ready proposal existed, but after expiry or revoke only the
owner could clear them. Fix: only Flagged and Signing proposals hold the bond. Tests: `d_*`.

### 7-10. Smaller items

- Flag bond was `bond / 10`, so a zero-bond mandate allowed free flags that forced the owner to answer or
  censor the agent. Floor of 0.01 NEAR now.
- Allowlist addresses are validated per chain at creation. Solana proposals and non-USDC Base proposals are
  rejected at proposal time instead of sitting in Signing until timeout.
- Recipient length is capped at 128 and asset at 16.
- The burn share now stays in the contract (`get_burned`). The all-zero implicit account is a small-order
  Ed25519 key; whether a signature can be forged for it depends on the NEAR verifier, which was not checked.
  Keeping the funds in the contract removes the question.

### 11. Failed withdrawal transfers (Low)

`withdraw_near`, `withdraw_storage_reserve` and `withdraw_bond` debited the ledger before the transfer and
never checked the result. If the recipient account no longer existed, the NEAR stayed in the contract with
nothing recording an owner. Each now chains `on_withdraw_done`, which restores the amount to the ledger it
was taken from when the transfer fails. Tests: `g_*`. Needs a redeploy; not run on testnet.

### 12. Unreported signed proposals (Low)

A Signing proposal with a stored signature could only be closed by the executor. If the executor went away,
the proposal held the agent's bond permanently. After 7 days anyone can call `release_stale_signing`. It
marks the proposal Expired and frees the bond hold, but does not refund the daily budget, because the
signature is still a valid transaction. Tests: `h_*`. Needs a redeploy.

## Trust assumptions (by design, not fixed)

- **Executor.** Trusted to broadcast signed transactions and report truthfully. It cannot change token,
  recipient or amount, and fees and gas are capped. If it never reports on a signed proposal, anyone can
  release the bond hold after 7 days (the budget stays spent).
- **Owner can slash the agent bond.** The owner can flag their own proposal from a second account and
  confirm it. The bond is only as safe as the owner is honest.
- **Daily cap is a UTC calendar day.** An agent can spend one cap just before midnight and another just
  after.
- **Owner key** can loosen limits after one challenge window (60 seconds minimum). Tightening is instant.

## Not demonstrated

- Nothing was run on testnet or against the real MPC signer.
- Gas costs of finding 1 and storage costs of finding 2 are estimates from the gas schedule and a fixed byte
  charge, not measurements.
- The executor service and the web app were only checked for compatibility with the new ABI (the app now
  attaches a deposit to `create_mandate`); they were not re-tested end to end.

## Upgrade notes

`migrate` now reads the native-NEAR layout (see README). Mandates created before the upgrade have no
reserve and are not charged, so they keep working; they are still exposed to nothing new, but the spam
path in finding 2 stays open only through new mandates, which now pay. Deploying and migrating needs the
contract account key; it was not done here.

## Protocol fees (added with `FeeConfig`)

Fees are off until the contract account calls `set_fees`. Design choices, each from a flaw in the first attempt:

- **Fees are pulled, not pushed.** They accrue in `fees_accrued` and only the treasury can `withdraw_fees`;
  a failed payout restores the amount (`on_fees_paid`). A treasury account that cannot receive NEAR can
  never block creating a rule.
- **Claim links refund on failure.** `create_linkdrop` forwards the deposit minus the claim fee to the
  linkdrop account, and `on_linkdrop_sent` returns everything (fee included) to the sender if that call
  fails. The fee is counted only after the call succeeds.
- **The linkdrop account is configurable** (`testnet` by default). Superseded by the contract's own claim links (below); the field is kept so the state layout does not change.
- **No fee on payments.** A percentage taken from an approved payment would pay the recipient less than the
  owner's rule allowed, so there is only a flat fee when a rule is created and a flat fee per claim link.
- **A rule's fee is fixed at creation.** Changing the schedule never touches existing rules. Each fee is
  capped at 1 NEAR, so a compromised contract key cannot turn fees into a drain.
- The web app reads `get_fee_config` before attaching a deposit and shows an error if that read fails,
  instead of assuming zero.

Upgrade: `migrate_v4` moves a contract with the audit-fix layout to this one (fees start at zero); `migrate`
(from the native-NEAR layout) now installs the same defaults. The send page now calls `create_linkdrop`, so
an older contract still works (the page falls back to the linkdrop account directly), but link refunds need the redeploy. Not deployed or run on testnet.

## EVM owners through a relayer (rebuilt from #85)

A rule can be owned by an EVM address. A relayer account pays NEAR gas and the deposit; the owner authorises each
action with an EIP-191 signature that the contract checks with `env::ecrecover` (`create_mandate_evm`, `evm_revoke`,
`evm_veto`, `evm_update_limits`, `evm_owner_withdraw`). Differences from the first version:

- **The relayer key is not an owner key.** The stored `owner` of these rules is the relayer account, so every direct
  owner method (`revoke`, `update_limits`, `veto`, `resolve_flag`, `owner_withdraw_evm`, funding and withdrawing NEAR
  balance, and the owner's shortcut past a challenge window) refuses a rule that has an EVM owner. A leaked relayer
  key can submit only what an owner signed. It can still withdraw the storage reserve (its own deposit) and receives
  the owner share of a slashed bond, because the stored owner is its account.
- **Signatures are bound to the contract, signer, nonce, deadline and exact action.** The nonce is per EVM address and
  is consumed on success; a failed call rolls it back. Malleable (high-s) signatures are rejected.
- **No native NEAR rules for EVM owners.** Their caps are in NEAR and the owner has no NEAR account to be paid at.
- **Multi-chain:** the signed `create_mandate` action names chains with their real names (`Base`, `Robinhood`), and
  withdrawals name the chain, so Robinhood rules work.
- `list_mandates_for_evm` reads a per-owner index (`evm_by_owner`), so it no longer walks every rule.
- `evm_resolve_flag` lets an EVM owner answer a flag with a signature (`resolve_flag:ID:true|false`). The owner has no
  NEAR account, so on a confirmed flag their 30% share is burned with the burn share, not paid to the relayer.
- **Robinhood recipients are normalised like Base** (stored lowercase, matched without case), so a checksummed
  allowlist entry no longer fails against a lowercase proposal. Rules saved earlier with a mixed-case address keep
  working because matching ignores case. No migration is needed.
- **The owner's withdrawal never depends on the storage reserve.** It takes what the reserve can still cover and the
  contract absorbs the rest, so an agent that uses the reserve up cannot trap the owner's funds. Cost: at most one
  signing record's storage per withdrawal, paid by the contract.
- **The signed `create_mandate` action is injective** (`create_mandate_v2`): every field is length-prefixed by its UTF-8
  byte length and every list is counted, so no asset name or address can pose as a delimiter and a signature for one
  rule cannot authorise a different one. Asset names are limited to `A-Z0-9`, 1 to 16 characters, and Solana allowlist
  addresses must be base58. The contract and `lib/evmAuth.ts` must stay byte-identical; a golden string pins both.
  This changes the signed format, so the contract and the app ship together.
- Known gaps: nonces are sequential, so a signed action that is never relayed blocks the next one until it expires;
  the relayer still keeps a rule's storage reserve.

Upgrade: the state gains two maps. From a contract running the fees layout (#101) call `migrate_v5`; from the audit-fix layout call `migrate_v4`; from the native-NEAR layout call `migrate`. Each installs empty EVM maps. From a contract that already has EVM owners (the layout deployed by #103) call `migrate_v6`, which adds the per-owner index and builds it with one pass over the rules. Not deployed or run on testnet.

## Audit lows L3–L8

- **L3, failed payouts are claimable.** Slash shares, watcher-bond refunds and linkdrop refunds no longer
  fire-and-forget: a failed transfer credits a per-account claimable ledger (`get_claimable` / `claim_payout`),
  so NEAR is never stranded with no record of who it belongs to.
- **L6, indexed views and flag storage.** `list_mandates_for` reads a per-account index and `list_proposals`
  reads a per-mandate index (global listing walks proposal ids downward, bounded by the page). Flag storage is
  charged to the mandate reserve saturating — a flag is never refused for an empty reserve.
- **L7, expiry grace.** A proposal created before mandate expiry whose challenge window ends after it can
  still clear and sign within a bounded grace (longest window + 1 hour). Nothing proposed after expiry can.
- **L8, mandate shape.** At most 4 chains and 8 assets; duplicate chains, assets (case-insensitive) and
  allowlist entries are rejected. **Caps are shared:** one per-payment/daily budget in raw asset units across
  every chain and asset on the rule, not per chain — keep a rule to like-decimal assets.
- **Upgrade:** from the pre-L3/L6 layout call `migrate_v7` once after deploying; it adds the claimable ledger
  (empty) and builds both indexes in one pass. Older migrate paths build the indexes too. (Live
  testnet is already past this layout; its upgrade is `migrate_v8` — see the claim-links section.)
## Emergency pause

- `pause(reason)` by the contract account or the executor; `unpause()` by the contract account
  only (`#[private]` plus an explicit predecessor check). The executor holds the hot key, so it
  may stop payments but never restart them.
- While paused: `create_mandate*`, `fund_mandate`, `fund_storage`, `post_bond`, `propose_payment`,
  `execute`, `request_signature` for agent payments, `create_linkdrop`, `claim`,
  `create_account_and_claim` and `claim_payout` refuse. Owner exits stay open: revoke, veto, flag
  handling, limit changes, NEAR and reserve withdrawals, owner EVM withdrawals (signed while
  paused because they are sweeps), `withdraw_bond`, `cancel_claim`, and the signing timeouts.
- Stored under the `PAUSED` storage key outside `Bridle`, so no state layout changed and no
  migrator is needed. Covered by `tests/pause.rs`.

## Mainnet readiness: executor rotation, MPC fee, deployment config (audit M5)

- **Executor rotation.** `set_executor` (contract account only, like `set_fees`) replaces the
  executor immediately; proposals already Signing stay signable by the new executor, and the old
  one is rejected from then on. A lost executor key no longer bricks EVM payments, and a
  compromised one can be cut off without a contract upgrade.
- **The MPC fee is paid by the executor.** `request_signature` is payable and forwards the whole
  attached deposit to the signer call; at least 1 yoctoNEAR is required. Nothing is taken from
  the contract balance that holds bonds, reserves and mandate funds, so repeated failing sign
  requests cannot drain it. On testnet 1 yoctoNEAR suffices; Chain Signatures on mainnet charges
  a per-signature fee, which the executor attaches via `MPC_FEE_YOCTO` — set it from the
  signer's published fee schedule at cutover, and attach exactly the fee.
- **Signer/token/chain config stays compile-time, per deployment.** The constants at the top of
  `lib.rs` (signer, chain ids, token addresses) are deliberately not runtime-changeable: whoever
  could change the token could redirect every payment. Cutover is therefore a fresh mainnet
  deployment built with mainnet constants (signer `v1.signer`; Base and Robinhood mainnet chain
  ids/tokens verified against each chain's own docs), not a state migration. Derived mandate
  addresses depend on the signer and the contract account, so testnet-funded addresses and
  mandates do not carry over — owners create new rules and fund the new derived addresses.
  No state layout changed for M5, so existing migrate paths are untouched.


## Own claim links (migrate_v8)

Bridle now holds claim links itself instead of forwarding to the `testnet` linkdrop, which currently
refuses new links ("Linkdrop creation and top-ups are disabled").

- `create_linkdrop(public_key, max_claim_fee)` stores `{sender, amount, state}` under the key and adds
  that key to the contract account as a function-call key limited to `claim` /
  `create_account_and_claim` (0.1 NEAR gas allowance; NEAR checks the allowance at about 10x the current gas price, so 0.005 could not cover even a `claim`, while the real gas burned stays near the 0.01 overhead). Payout = attached - claim fee -
  `CLAIM_OVERHEAD` (0.01 NEAR, kept for storage and key gas), so no other user's funds pay for a link.
  If adding the key fails the record is dropped and everything is refunded through the claimable
  ledger. `max_claim_fee` caps the fee the sender agreed to, so a fee change between the app's read
  and the call refuses instead of shrinking the payout.
- A link has a state: `Pending` (add-key promise in flight), `Open`, `Claiming`, `Cancelling`. Only
  `Open` links can be claimed or cancelled, and the record exists for the link's whole life, so its
  key can never be re-registered underneath a pending callback. Every callback is compare-and-swap on
  sender, amount and state; a stale callback touches nothing.
- `claim` / `create_account_and_claim` require predecessor == the contract and look the record up by
  the signing key. The payout runs first and the key is deleted only after it succeeds; a failed
  payout reopens the link with the key (and its remaining allowance) untouched.
- `create_account_and_claim` calls `create_account` on the configured registrar (`linkdrop_account`,
  `testnet` on testnet) and only for names directly under it. Whether the testnet registrar still
  allows that is not verified.
- `cancel_claim` (sender only, `Open` links only) deletes the key, then refunds the amount through
  the claimable ledger whether or not the deletion landed. The fee stays; the overhead is released
  to accrued fees when a link closes, claimed or cancelled.
- Links expire 2 days after creation (`expires_at`). After that the key cannot claim, and anyone may call
  `cancel_claim`, which refunds the sender (never the caller). The sender can cancel any time before.
- The app checks both the contract and the legacy `testnet` account for a key and takes the larger
  amount, so a minimum shadow link registered under a known public key cannot hide the real one.
  Old links still claim. An RPC failure while probing for own-claim support answers "not supported",
  so the sender attaches the legacy overhead rather than underfunding the legacy path.

### Review of the first version (branch `feat/own-claim-links`) and fixes

| # | Severity | Title | Status |
|---|---|---|---|
| H1 | High | Failed claims refilled the link key's gas allowance: claim deleted the key, the failure callback re-added it with a fresh 0.005 NEAR allowance, so looping claims to a nonexistent account drained the pooled balance at no cost to the holder | Fixed: key deleted only after a successful payout; failure reopens the link and the allowance depletes |
| M1 | Medium | `cancel_claim` removed the record then transferred with no failure callback; a deleted sender account stranded the amount with no ledger entry | Fixed: refund runs in `on_cancelled` through `pay_or_claim` |
| M2 | Medium | Callbacks overwrote/removed records blindly; between claim and callback anyone could re-register the (public) key and have the callback corrupt the new record | Fixed: state machine keeps the record in place; callbacks compare-and-swap |
| M3 | Medium | Migration footgun: every migrator builds the full current layout, so running the wrong migrator for the deployed layout, or running two migrators, rebuilds tables over live data | Fixed: exact sequence below, and every migrator refuses to run on current-layout state (guard itself fixed 2026-12-13 — it panicked on older layouts; see upgrade sequence) |
| M4 | Medium | No expiry: sender gone or recipient never claims locks the funds and a permanent access key | **Fixed.** 2-day expiry; after it anyone can trigger the refund to the sender. Tested (claim at expiry panics, stranger cancel before expiry panics, refund goes to the sender) |
| L1 | Low | Cancel during creation could brick the key (dangling key, fee lost) | Fixed: only `Open` links cancel; `Pending` refuses |
| L2 | Low | Registrar derived from the name suffix: `x.evil` sent the amount to an arbitrary `create_account` | Fixed: registrar pinned to `linkdrop_account`, direct subaccounts only |
| L3 | Low | Legacy-link shadowing in the app's `locate()` hid real funds behind a minimum shadow link | Fixed: both accounts checked, larger amount wins |
| L4 | Low | RPC errors counted as "own claims supported", underfunding the legacy path in the deploy window | Fixed: probe fails safe to the legacy overhead |
| L5 | Low | Per-link overhead sat in the pooled balance with no ledger | Fixed: overhead backs the open link and is released to accrued fees when it closes |
| L6 | Low | Fee-change race silently shrank the payout | Fixed: `max_claim_fee` argument |

Inherent, unchanged: a claim link is a bearer instrument (anyone with the link claims; the sender
can race-cancel after sending, so recipients should claim promptly); no mempool front-running theft,
since the claim transaction is signed by the link key with the recipient bound in its arguments;
name-squatting a chosen new account just fails the payout and reopens the link; `get_claim` publicly
exposes sender and amount per key; saved link secrets sit in browser `localStorage` in plaintext
(pre-existing).

### Upgrade sequence for claim links

Exactly one migrator runs, the one matching the layout actually deployed, because each builds the
full current layout (claim links included). Running a second is refused by the guard.

- **Live testnet (`bridle.testnet`) is on the claimable-ledger/index layout without claim links**
  (state verified on-chain 2026-12-13: 219 bytes, ledger and indexes present, no claims table —
  an earlier note here wrongly called it pre-L3/L6): **deploy, then run `migrate_v8` once.** Do
  not run `migrate_v7` on it.
- A deployment still on the pre-L3/L6 layout (no claimable ledger or indexes): run `migrate_v7`
  once, and do not follow it with `migrate_v8` — `migrate_v7` already built the claim-link table.
- Older layouts: `migrate_v6` / `migrate_v5` / `migrate_v4` / `migrate` as their sections describe;
  each now also installs the empty claim-link table.

Guard bug found on the first real deploy attempt (2026-12-13): `require_unmigrated` read state
with `env::state_read::<Bridle>()`, which panics ("Cannot deserialize the contract state") on any
older layout instead of returning `None`, so every migrator died in the guard before starting.
Both attempts (`migrate_v8`, then `migrate_v7` following the stale note above) rolled back
atomically with the deploy, leaving live code and state untouched. The guard now reads the raw
`STATE` bytes and tries to parse them as the current layout, refusing only when that succeeds;
regression tests write real `BridleV8`/`BridleV7` state bytes and run the migrators over them.

Not yet deployed or run on testnet; unit tests call the callbacks directly with the results the
network would give, including regression tests for H1, M1, M2, L1, L2 and L6.


### Per-wallet link list

`claims_by_sender` indexes open links by sender (capped at 200 per sender) and is updated by `drop_claim` at every removal, so
`list_claims_by(sender)` returns amounts, state and deadline for a wallet on any device. Secrets are never on chain, so the
list cannot rebuild a link; the sender can still cancel any listed link with the wallet alone. The field is part of the
same new layout, so the migration sequence above is unchanged.

## Link key refresh

Links created while the key allowance was 0.005 NEAR cannot be claimed: NEAR prices the
allowance check at about 10x the current gas price, so even a 10 TGas `claim` exceeds it.
`refresh_link_keys(sender)` (contract account only, `#[private]` plus an explicit check) deletes
and re-adds the key of every Open link from `sender` with the current allowance, in one batch per
link. It is owner-only because refilling an allowance is what H1 forbids anyone else from doing;
links that are Pending, Claiming or Cancelling are skipped.

## Claim callback result

`on_claimed` took `#[callback_result] Result<(), PromiseError>`. A plain transfer resolves to an
empty result, which parses as `()`, but the registrar's `create_account` resolves to `true`, which
does not, so every new-account claim paid out and then panicked in the callback, leaving the link
in Claiming (no double claim, but no cancel and no booked overhead). `on_claimed` now reads the
promise result raw: any successful result other than `false` counts as paid; `false` (the
registrar refunded) and failures reopen the link. `resolve_stuck_claim(public_key, paid)` (contract
account only, Claiming links only) settles links stuck by the old callback.

