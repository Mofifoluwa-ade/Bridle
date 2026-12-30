# Bridle on EVM: Base and Robinhood Chain

Status note: phases 1-4 below are built. Base USDC verified end to end on testnet 2026-11-07, Robinhood Chain testnet USDG verified 2026-12-02, EVM owners and the app chain selector shipped. Agent-to-agent payments resolve a recipient address from an owner-registered identity, then use only the payer's mandate and allowlist. Registration currently uses the direct NEAR owner flow; EVM-owner-signed registration is not implemented. Elysium remains in a separate open PR; it is not part of the deployed rail. Solana (phase 5) is planned, not built. Sections below are the design record; where they say "to confirm" or "before we build", read them as history.

Status: design, revised after review. Step 1 (chain config) is in PR #75.
Scope: bring the Bridle spending rule to Base, Robinhood Chain and other EVM chains, then Solana. The first version of this document recommended a standalone vault per chain. After review the recommendation changed: NEAR stays the hub and becomes invisible, and the vault is a later option. Solana follows the same adapter shape and gets its own design.

## 1. What we are porting

On NEAR, one contract holds every rule (a "mandate") and decides every payment. The agent holds only a function-call key that can call `propose_payment`. The contract checks the rule, then either rejects the payment, holds it for the owner, or signs it (for other chains, through Chain Signatures).

The rule has these parts today (see `sdk/src/types.ts`, `sdk/src/policy.ts`):

| Part | What it does |
| --- | --- |
| Chains and assets | Which networks and tokens the agent may use |
| Approved recipients | Only listed addresses can be paid |
| Per-payment cap, daily cap | Hard limits. The daily counter resets at 00:00 UTC |
| Review threshold and window | Payments above the threshold wait. The owner can veto, or the timer releases them |
| Agent bond, flag and veto by reviewers | Community watch over held payments |
| Instant tightening, delayed loosening | Narrowing a rule is immediate. Widening waits |
| Expiry, revoke, freeze | The owner can end or pause the rule at any time |
| Status vocabulary | Rejected, Waiting, Ready, Flagged, Cancelled, Vetoed, Expired, Signing, Executed |

The goal on EVM is the same promise: the agent proposes, the contract decides, the owner keeps the veto.

## 2. Two architectures, and how they differ

Before adding more chains, keep these two designs distinct because they have different signing paths and different trust assumptions:

1. **NEAR as the hub + Chain Signatures (current path, PR #75).**
   - The NEAR contract holds the rule, daily counter, and hold queue.
   - An agent holds a NEAR function-call key (`propose_payment` only).
   - For EVM chains (Base, Robinhood Chain), the NEAR contract builds the unsigned EIP-1559 transfer and asks NEAR Chain Signatures (`v1.signer-prod`) to sign it. The derived `0x` address is the same on every EVM chain.
   - **Trust assumption:** NEAR liveness, the MPC signing network, and the destination chain's RPC/sequencer.
2. **Native EVM Policy Vault (later self-custody path, Section 5).**
   - The rule and the funds live on the same EVM chain inside a Solidity vault contract, so **no signing network is needed** — a payment is an ordinary ERC-20 transfer made by the vault.
   - **No function-call keys:** an EVM key can call anything, so the agent key must hold nothing of value (gas dust only), and the vault must be the only contract that moves funds.
   - **Different wallet and proof story:** EVM needs wallet connection (`wagmi`) and EIP-191 or SIWE (EIP-4361) proofs for things like the Telegram link, plus log reading (`getLogs`) instead of NEAR view polling.
   - **Trust assumption:** the EVM chain/sequencer and the vault contract itself (no NEAR or MPC dependency, but each chain has its own vault and daily cap).

## 3. Chain facts

**Base.** Mature EVM L2. USDC is the settlement asset we already use. ERC-4337 infrastructure and Safe are widely deployed. Coinbase also ships Spend Permissions for Base Accounts (see section 7).

**Robinhood Chain** (facts below are from public pages, dated mid 2026, and need a re-check before we build):
- Chain ID 4663 on mainnet, 46630 on testnet. Arbitrum Orbit L2 (Nitro), settling to Ethereum. Gas is paid in ETH. ([UniswapX playbook](https://github.com/Uniswap/UniswapX/blob/main/playbook/chains/robinhood.md), [DeFi Prime](https://defiprime.com/robinhood-chain))
- Standard Solidity deploys unchanged. Canonical Permit2, Multicall3 and the Arachnid CREATE2 deployer are present (UniswapX playbook).
- One centralised sequencer run by or for Robinhood, with no public mempool. Blocks are produced on demand, with multi-minute idle gaps seen (UniswapX playbook). Our time windows must read `block.timestamp` and tolerate gaps.
- ERC-4337 is described as supported (DeFi Prime). The UniswapX playbook does not list an EntryPoint or Safe deployment, so we treat both as unconfirmed.
- No USDC address was listed. The only stablecoin named was USDG. The asset list must be per chain and configurable, never a hardcoded USDC.
- Mainnet public RPC and explorer URLs were not confirmed in the sources I read. Confirm against Robinhood's docs.
- Stock Tokens are tokenised debt securities with country restrictions. Out of scope for payments.

## 4. Options considered

**H. NEAR as the hub (recommended first).** The existing contract keeps every rule and every counter. A new EVM chain is a configuration entry: chain id, token, RPC. The signing path already builds the EIP-1559 transfer, and the mandate's derived `0x` address is the same on every EVM chain, because the derivation path does not include the chain. Users can later sign with MetaMask or a passkey and never see NEAR. The relayer pays NEAR gas.

Why it comes first:
- **One daily cap across all chains.** The counter lives in one place, so an agent cannot spend $100 on Base and another $100 on Robinhood Chain.
- **Reuses what is built and tested.** No new contract per chain to audit.
- **Solana fits the same shape**: the MPC signer also supports Ed25519, so the same rule can cover it (to verify before building).

What it costs, honestly:
- **EVM owners are a larger change than chain config.** The owner is a NEAR account today. Accepting an EIP-712 signature needs `ecrecover`, a nonce, the chain id and the contract address in the signed message, and a redeploy.
- **Funds sit at an MPC-controlled address.** Withdrawal goes through the NEAR contract (`owner_withdraw_evm`). NEAR being live, and the MPC network being honest, are dependencies. This is the one trust assumption the product already declares.
- **The derived address pays its own gas**, so it needs a little ETH on each chain.

The options below were compared when the vault was the lead idea. They now describe the later "self-custody" path.

| | A. Policy Vault (own contract) | B. Allowance mode | C. ERC-7579 module on a smart account |
| --- | --- | --- | --- |
| Where the money sits | In a vault the owner funds | In the owner's own wallet, pulled with `transferFrom` | In the owner's smart account |
| Needs a smart account | No | No | Yes (Safe via Safe7579, Kernel, Nexus and others) |
| Needs 4337 EntryPoint on the chain | No | No | Usually yes |
| Fidelity to the NEAR design | Closest | Close | Close, with more moving parts |
| Owner can always take funds out | Yes, `withdraw` | Yes, they never left | Yes, uninstall module |
| Main risk | Bug in vault holds the deposit | Bug in vault can reach the whole approved allowance | Module bug plus account bug surface |
| Chain support | Anywhere with CREATE2 | Anywhere | Only where the account stack exists |

Recommendation among these three, if and when we add a native path: **A**, then **B**, then **C**.
- A has no dependency on an account standard or on infrastructure we have not confirmed on Robinhood Chain. It deploys to the same address on both chains with CREATE2.
- B is the same rule engine with a different funding source, so it is a small step after A.
- C suits people who already live in a smart account and want the rule inside it. It is a larger piece of work and the right fit once A has proved the rule engine.

Why not session keys on a validator module: a validator lets the agent sign user operations, and policy is then enforced by what the validator allows. An executor-style contract that only exposes `proposePayment` gives the agent far less surface, and it matches how Bridle already works.

## 5. Design of the Policy Vault (option A, later)

**Deployment.** One immutable implementation, plus a factory that creates a minimal-proxy clone per owner. No upgrade keys, no admin. One owner's bug cannot touch another's funds. The factory emits `RuleCreated`.

**Roles.**
- Owner: sets and tightens the rule, funds and withdraws, vetoes, revokes, freezes.
- Agent: a single address. It can only call `proposePayment`.
- Anyone: can `release` a held payment after its window, and can `flag` with a bond (phase 2).

**Rule storage.** `chainId` is implicit (the vault lives on one chain). Stored per rule: agent, allowed token list, approved recipients, per-payment cap, daily cap, review threshold, review window, expiry, state, pending limits with an effective time, and the day counter.

**`proposePayment(token, amount, recipient)`.** Same order of checks as the NEAR contract (revoked, expired, token, recipient, zero amount, per-payment cap, daily cap), then:
- at or below the review threshold: transfer now, status Executed;
- above it: store a pending payment, status Waiting, executable after the window.

**Owner and public calls.** `veto(id)`, `release(id)` once `executableAt` has passed, `tighten(...)` (instant), `scheduleLoosen(...)` and `applyLoosen()` (after the delay), `revoke()`, `freeze()`, `withdraw(token, amount)`, `fund(token, amount)`.

**Transfers.** SafeERC20 only. Checks, effects, then interaction. Reentrancy guard on every external entry. Pull rather than push is not possible for a payment, so the recipient is always a plain transfer target and the token is on an allowlist.

**Events.** `PaymentProposed`, `PaymentExecuted`, `PaymentHeld`, `PaymentVetoed`, `PaymentReleased`, `RuleTightened`, `LoosenScheduled`, `RuleRevoked`. These carry the same field names as the NEAR `Proposal`, so one reader can serve both chains.

**What is deliberately different from NEAR in v1 on EVM.**
- No reviewer bond and community flagging at first. The owner veto and the timer come first. Flagging is phase 2, because it needs its own economic design.
- Allowlisted recipients are compared as 20-byte addresses, so the case-sensitivity issue fixed for NEAR (#67) does not exist here.
- Tokens that take fees on transfer, rebase or have a blocklist (USDC can blocklist) are handled by reading balances before and after, and by documenting the blocklist risk.

## 6. SDK: the chain adapter

Today `Bridle` talks to NEAR directly. Split it into a thin core and one adapter per chain family. The rule maths (`policy.ts`) stays shared, since it describes the rule, not the chain.

```ts
type ChainRef = { family: "near" | "evm" | "solana"; id: string }; // evm: "8453", "4663"

interface PolicyAdapter {
  chain: ChainRef;
  rule(id: string): Promise<Mandate>;
  rules(agent?: string): Promise<Mandate[]>;
  propose(id: string, p: PaymentRequest): Promise<Proposal>;   // agent key
  proposal(id: string): Promise<Proposal>;
  proposals(ruleId: string, limit?: number): Promise<Proposal[]>;
  // owner side, used by the app, never by the SDK's agent path
  veto(proposalId: string): Promise<void>;
  release(proposalId: string): Promise<void>;
}
```

Notes:
- Rule and proposal ids become strings, because an EVM vault address plus a counter is not a number.
- The status vocabulary stays the same on every chain, so the app, Telegram alerts and the watcher bot stay chain neutral.
- `check()` keeps mirroring the contract. A conformance test runs the same cases against each adapter, as the sync test does for the MCP server today.

## 7. Existing building blocks and how we would relate to them

- **Coinbase Spend Permissions (Base).** Gives a spender an allowance per period against a Base Account. It is the right tool for subscriptions and simple allowances. It does not express an approved-recipient list, a review window or a veto, which are the heart of Bridle. I could not retrieve the contract reference while writing this, so check the details before relying on them. Bridle can sit beside it, not on top of it.
- **ERC-7579 hooks.** The standard defines hooks with `preCheck` and `postCheck` that can block an execution, but it leaves the spending logic and the calldata decoding to the module author ([EIP-7579](https://eips.ethereum.org/EIPS/eip-7579)). That is the shape option C would use.
- **Safe with a roles module.** Good for allowlists and caps on an existing Safe. Rolling windows and a held-payment queue would still be ours to build.

## 8. App, alerts and proofs

- Wallet connection for EVM next to the NEAR wallet, and a rule list that shows the chain on every card.
- Telegram link proof: add an EIP-191 flow beside NEP-413. The message format and the 10 minute freshness check carry over.
- Watcher and alert job: read vault logs per chain (`getLogs` with a stored block cursor), then reuse the same alert builder and Approve and Block links.
- The Approve and Block links open the proposal page, where the owner signs the veto in their wallet. That stays true.

## 9. Security and testing

- Foundry fuzz and invariant tests:
  - total paid in a UTC day never exceeds the daily cap;
  - no payment to an address outside the allowlist, ever;
  - a revoked, expired or frozen rule never pays;
  - the owner can always withdraw what is not held;
  - loosening never takes effect before its delay.
- Fork tests against the real USDC on Base. A mock for Robinhood Chain until its stable asset is confirmed.
- Independent review before mainnet. Cap the funds a vault may hold on day one.
- Document the trust assumptions in the app's honest-edges page: the owner key, the agent key (gas dust only), the token's own admin powers, and on Robinhood Chain the single sequencer.

## 10. Phases

1. **Chain config & USDG activation** (PR #75). A per-chain table in the contract (chain id, token, asset), the executor broadcasting per chain, and SDK and MCP treating Robinhood as an EVM chain using the official Robinhood Chain testnet USDG token (`0x7E955252E15c84f5768B83c41a71F9eba181802F`, 6 decimals). Source-code activation in the repo is distinct from live contract deployment: the contract must be rebuilt and redeployed to `bridle.testnet` before on-chain payments succeed.
2. **Deploy & verify Robinhood testnet.** Rebuild and deploy the updated contract to `bridle.testnet`, fund a mandate's derived address with a little testnet ETH and USDG, and verify an end-to-end payment.
3. **EVM owners.** EIP-712 owner signatures verified on NEAR, a nonce, replay protection, and a relayer for NEAR gas. Then MetaMask users never need a NEAR wallet.
4. **App.** A chain selector, one `0x` address shown with balances per chain, and EVM wallet connection and the EIP-191 proof for Telegram.
5. **Solana.** Ed25519 signing and a transfer builder, under the same rule and the same counter.
6. **Self-custody mode.** The Policy Vault (section 5), then allowance mode, then the 7579 module, for people who want the guarantee on their own chain.
7. **Parity features.** Reviewer flagging and anything else the vault path needs.

## 11. Open questions

1. ~~Which stable asset does Robinhood Chain use?~~ Answered: USDG, 6 decimals, address in phase 1 above.
2. Is the mainnet RPC and explorer public yet, and what are the rate limits?
3. Are the ERC-4337 EntryPoint and Safe deployed there, and which versions? (Only matters for option C.)
4. Should a vault hold a single token or several? Several is more flexible. One is simpler to audit.
5. Who pays gas for the agent's `proposePayment`: the agent's own dust balance, or a relayer we run? A relayer is friendlier and adds a service to trust.
6. ~~NEAR hub or a vault per chain?~~ Decided: NEAR hub first, vault later as an option.
7. Do we require an audit before any mainnet deployment, or allow a capped beta?
