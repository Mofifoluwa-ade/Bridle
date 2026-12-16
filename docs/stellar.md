# Stellar rail

Stellar is a Bridle execution rail, visible in the app by default on
testnet (`NEXT_PUBLIC_STELLAR_ENABLED=false` to hide it). The policy core stays on
NEAR; on Stellar the `bridle_policy` Soroban contract enforces the same
mandate rules on-chain: per-transaction cap, total cap, payee allowlist,
expiry, review threshold with one-time owner approval, and instant revoke.
The agent never holds the funds — the owner deposits them into the
mandate's own escrow in the contract, and the agent can only draw that
mandate's escrow, inside its rules.

Honest scope: testnet only, not audited, and the paid-endpoint leg is a
plain Stellar Asset Contract (SAC) transfer through the policy contract,
**not** a live x402 facilitator integration. x402 is the intended caller.

Contract source and demo: https://github.com/Mofifoluwa-ade/bridle-stellar
Testnet deployment (version 2): `CCZRQSU3XTSUMBQSOMHYRJOEW5VCL5XR3OWWUM4A237ZDSW5HFL5IQHM`,
admin `GBU2SQRGJ3UGKANUFYCRNTVSVBBSHBQ7GCR7JGWFUAVDGJCHD5GV7YM7`, deployed
16 Dec 2026 from `bridle-stellar` main at `1323bd3` (wasm hash
`f566449ded833ced0e3883f99027309e8c0ee5792ddfa81c1ebbbdc2d4f7cbdd`). It is the
default in `lib/stellar/config.ts`; `NEXT_PUBLIC_STELLAR_POLICY_CONTRACT`
overrides it. Code changes now go through `upgrade`, so the id stays fixed.

Retired deployments, which the app no longer points at:
- `CDJA762…ORJZ` (version 1, per-rule escrow). Its rules stay on chain; an
  owner can still `revoke` and `withdraw` them with the Stellar CLI.
- `CDEG2CH…` (first deployment, pooled escrow).

Contract version 2 adds an admin set at deploy, `pause` / `unpause` (revoke and withdraw keep
working), in-place `upgrade`, and two-step admin hand-over. The app reads `is_paused` (`stellarPauseState()` in
`lib/stellar/read.ts`): every Stellar page shows a notice while paused,
and the admin Stellar monitor shows the pause state. Against version 1 it
reports "Not in this contract version".

Version 2 also adds fees and watchers. `set_fee` (admin, at most 1%)
applies to rules created afterwards; each rule stores its `fee_bps`. The
fee is paid from escrow on top of the payment and is not counted toward the
caps. Owners can `set_watchers` (up to 5, freeze length 1 minute to 7 days);
a watcher can `freeze` the rule (status "Frozen", agent payments refused
with `Frozen`), and the owner can `unfreeze`. The app reads `fee_bps`,
`watchers`, `hold_secs` and `frozen_until` when present and defaults them
for version 1 rules. Manage rule has watcher, lift-freeze and freeze
controls; rule cards show watchers, a freeze end time and the fee rate.

## What is wired in this repo

- `lib/stellar/config.ts` — flag, testnet RPC/Horizon, policy contract id.
- `lib/stellar/transport.ts` — typed argument encoding (Address/i128/u64/
  Vec<Address> in contract order) and the submit state machine
  (building → simulating → simulated → awaiting-signature → submitting →
  submitted → confirmed/failed; unsigned, submitted and confirmed are
  distinct, a poll timeout stays submitted).
- `lib/stellar/sdk.ts` — Soroban RPC transport on `@stellar/stellar-sdk`
  (dynamically imported, so it stays out of the initial bundle): build,
  simulate + assemble, submit, poll `getTransaction` to finality.
- `lib/stellar/wallet.ts` — signer interface + Stellar Wallets Kit
  implementation (`@creit.tech/stellar-wallets-kit`, dynamically imported,
  browser-only). Connect opens the kit's picker listing every wallet in
  `defaultModules()` (Varial, formerly Freighter; xBull, Albedo, Lobstr, Rabet, Hana,
  Klever, OneKey, Bitget, MetaMask and more; ones not installed show an
  install link). The kit remembers the picked wallet in localStorage, so
  returning owners reconnect silently. States: not-connected / connected /
  wrong-network (only for wallets that report their network) / error;
  signing is refused off testnet or with the wrong account. Message
  signing (SEP-53, for Telegram linking) needs a wallet that supports it;
  Albedo does not, and the app says so. Hex signatures (Bitget) are
  normalised to base64.
- `lib/stellar/events.ts` + `scripts/stellar-watcher.mts`
  (`npm run watcher:stellar`, `--once` variant) — executor/watcher polling
  of RPC `getEvents` for the policy contract: mandate_created /
  payment_made / payment_approved / mandate_revoked / deposited /
  withdrawn, dedupe by event id,
  cursor persisted in `.stellar-watcher-state.json`, alerts shaped as the
  existing `WatcherAlert` (`stellar_event` kind) for the same
  Telegram/Discord/webhook dispatcher as the NEAR watcher. Read-only.
- `lib/stellar/mandate.ts` — TypeScript mirror of the contract checks
  (same error names/codes, same check order) plus invocation builders
  (`create_mandate`, `deposit`, `propose_payment`, `approve_payment`,
  `revoke`, `withdraw_unspent`) with exact contract argument names and signer role.
- `scripts/stellar.test.mts` — `npm run test:stellar`.
- App UI: a chain switcher in the sidebar (NEAR | Stellar, replacing the
  static "NEAR testnet · v0.1" line; `?chain=stellar` deep link; choice
  saved per browser) reconfigures the whole app
  (`components/app/ChainRail.tsx`). On Stellar the sidebar shows
  Dashboard, Spending rules, Create new rule, Watch, Send a payment, Request a
  payment, Test your agent and Connect an agent; the header shows
  "Stellar testnet" and a Connect wallet button (wallet name, change and disconnect once connected). Proposals stay
  NEAR-only and send you back to the dashboard on Stellar.
  - `/app/send`: a plain XLM transfer on the native Stellar Asset Contract
    (`transfer(from, to, amount)`), signed in the wallet. Not a rule payment.
  - `/app/request`: a `/pay?chain=stellar&to=G…&amount=…&memo=…` link and QR
    code. `/pay` shows the payer the request and signs one XLM transfer.
  - `/app/agent`: simulates `propose_payment` as the rule's agent (nothing is
    signed), and, when the connected wallet is the agent, sends it for real.
  - `/app/connect`: makes an agent keypair in the browser (kept only there),
    funds it with Friendbot, links to a rule for it, and copies the local MCP
    setup. The hosted MCP endpoint is NEAR-only.
  - `/app`: Stellar dashboard: wallet, mandate/escrow/spent totals, mandate
    cards, recent contract activity.
  - `/app/mandates`: Stellar mandate cards (status, spent vs cap, escrow,
    caps, expiry) with Manage and track-by-id.
  - `/app/mandates/new`: `components/app/StellarMandateForm.tsx`: validates
    owner/agent/payee and caps, tests a payment locally, previews the
    `create_mandate` JSON and, with a Stellar wallet on testnet, signs & submits
    create_mandate, deposit and withdraw_unspent (owner), propose_payment
    (agent), approve_payment and revoke (owner). Without a wallet it stays
    preview + CLI, and says so.
  - `/app/watch`: live contract events, for your mandates and the whole
    contract.
  - `lib/stellar/read.ts`: read-only `get_mandate` simulations (null
    source account, no wallet needed), mandate scan for the connected
    wallet, recent events. `lib/stellar/saved.ts`: mandate ids remembered in
    this browser (the contract has no by-owner index). They only speed up the
    lookup: the app shows a rule only when the connected account owns it, is
    its agent or watches it, so rules made by another wallet in the same
    browser never show, and nothing shows with no wallet connected.
  - `/app/stellar` now just switches to Stellar and opens the rule form.
  - The rest of the app follows the chain too:
    - `/app/settings`: Stellar testnet banner; Telegram alerts linked with
      the connected Stellar wallet (SEP-53 signed message; the bot then messages the owner on
      each payment from their Stellar rules); connection (policy
      contract, Soroban RPC, wallet with change/disconnect, account, explorer links); status
      (RPC reachable, latest ledger, escrow model, rules tracked here).
    - Getting-started guide and spotlight tour: Stellar steps (connect
      a Stellar wallet, create a rule, fund its escrow, watch payments) from
      `lib/tour.ts`, with checklist progress kept per chain.
    - Stellar dashboard: a "Your first run" checklist like the NEAR one.
    - Sidebar Docs and `/app/docs` open `/docs#stellar`, a Stellar page in
      the public docs (escrow, methods, error codes, alerts, limits). The
      Status page lists the Stellar rail.
  - User-facing pages carry no developer instructions (env vars, CLI,
    scripts); those belong in the MCP / SDK docs and this file.
  - Any new page or copy must handle both chains: add it to
    `lib/rail.ts` if it has a Stellar version, or it gets the
    "switch to NEAR" notice.

Stellar is deliberately not in the NEAR contract's Chain enum — its
mandate lives in the Soroban contract. The contract re-checks every rule
on-chain regardless of what this client code previews or simulates.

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
# NEXT_PUBLIC_STELLAR_ENABLED=true   (default; false hides the rail)
```

Then create a mandate and fund it with `deposit --mandate_id <id>
--amount <stroops>` (from the app: "Deposit into escrow (owner)"). Never
transfer the asset to the contract address directly: only `deposit`
credits a mandate, and a direct transfer is stuck. Run the demo script
in bridle-stellar (`scripts/demo.sh`) to verify caps/payee/threshold/
revoke revert as expected, and that a stranger cannot withdraw another
mandate's escrow, before enabling the flag anywhere public.

Known MVP limits: one asset per mandate. A new mandate pays nothing
until its owner deposits; the owner can `withdraw_unspent` from its
escrow at any time, including after revoke or expiry. Mandates are
persistent entries kept alive ~30 days from last use. Hardware wallets
(Ledger, Trezor) and WalletConnect are not in the picker yet: they need
extra kit configuration.

## History store

Soroban RPC keeps contract events for about 7 days. `lib/stellar/history.ts`
copies every `bridle_policy` event into Supabase (`supabase/stellar_events.sql`:
`bridle_stellar_events` plus a per-contract cursor in `bridle_stellar_cursor`).
`/api/stellar/index` (Bearer `CRON_SECRET`) runs the copy; the scheduled
workflow `.github/workflows/telegram-alerts.yml` calls it every 5 minutes.
It resumes from the saved RPC cursor and, if RPC has dropped that cursor,
restarts from the oldest ledger RPC still holds. Rows are keyed by event
id, so re-runs and overlaps are harmless. `/api/stellar/history`
(`?mandate=&limit=&before=`) serves stored events; the Watch page and the
admin Stellar monitor merge them with live RPC events, so activity older
than a week stays visible. With storage unset everything falls back to live
RPC only.

## Claim links

Stellar claim links use no contract. `lib/stellar/links.ts` builds the
transactions and `lib/stellar/linkFlow.ts` signs and submits them through
Horizon.

- **Make.** The app generates a fresh keypair in the browser. The sender's
  wallet signs one transaction with the memo `Bridle claim link`. It opens
  that account with the amount plus a 2 XLM deposit (`LINK_RESERVE`). It
  adds the sender as a second signer and sets the account's home domain to
  `usebridle.xyz`. The link's own key co-signs, since the transaction
  changes its account. The secret key goes in the link after the `#`, and a
  copy is saved in the browser (`bridle.stellar.links`).
- **Claim.** The link's key signs. It pays the amount to the claimer's
  address, or opens that account if it is new, which needs at least 1 XLM.
  It then removes the sender as a signer and merges the link account back
  into the sender. The claimer needs no wallet and no XLM.
- **Take back.** The sender's wallet signs as the link account's signer:
  remove that signer, then merge the account back into the sender. There is
  no expiry.
- **History.** Open links are the accounts the sender signs for with that
  home domain (Horizon `/accounts?signer=`). Past links are the sender's
  `create_account` operations under the memo. How each one closed comes
  from the link account's last merge.

The sender's cost is the amounts sent plus network fees: the deposit comes
back each time. The minimum link is 1 XLM, so the recipient can always open
a new account.
