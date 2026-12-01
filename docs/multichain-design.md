# Bridle on EVM: Base and Robinhood Chain

Status: design, for review. No contract code yet.
Scope: bring the Bridle spending rule to Base and Robinhood Chain (both EVM) without needing NEAR to sign. Solana follows the same adapter shape and gets its own design.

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

## 2. What is different on EVM

- **No signing network needed.** The rule and the money live on the same chain, so there is no Chain Signatures step. A payment is an ordinary token transfer made by the contract.
- **No function-call keys.** An EVM key can call anything. The agent key must therefore hold nothing of value (gas dust only), and the contract must be the only thing that can move funds.
- **A different wallet and proof story.** The app today signs with a NEAR wallet and proves ownership with NEP-413. EVM needs wallet connection (wagmi or similar) and EIP-191 or SIWE (EIP-4361) proofs for things like the Telegram link.
- **Events instead of view polling.** Proposals will be read from contract logs. The watcher bot and the alert job need a log reader per chain.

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

| | A. Policy Vault (own contract) | B. Allowance mode | C. ERC-7579 module on a smart account |
| --- | --- | --- | --- |
| Where the money sits | In a vault the owner funds | In the owner's own wallet, pulled with `transferFrom` | In the owner's smart account |
| Needs a smart account | No | No | Yes (Safe via Safe7579, Kernel, Nexus and others) |
| Needs 4337 EntryPoint on the chain | No | No | Usually yes |
| Fidelity to the NEAR design | Closest | Close | Close, with more moving parts |
| Owner can always take funds out | Yes, `withdraw` | Yes, they never left | Yes, uninstall module |
| Main risk | Bug in vault holds the deposit | Bug in vault can reach the whole approved allowance | Module bug plus account bug surface |
| Chain support | Anywhere with CREATE2 | Anywhere | Only where the account stack exists |

Recommendation: ship **A** first, then **B**, then **C**.
- A has no dependency on an account standard or on infrastructure we have not confirmed on Robinhood Chain. It deploys to the same address on both chains with CREATE2.
- B is the same rule engine with a different funding source, so it is a small step after A.
- C suits people who already live in a smart account and want the rule inside it. It is a larger piece of work and the right fit once A has proved the rule engine.

Why not session keys on a validator module: a validator lets the agent sign user operations, and policy is then enforced by what the validator allows. An executor-style contract that only exposes `proposePayment` gives the agent far less surface, and it matches how Bridle already works.

## 5. Design of the Policy Vault (option A)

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

1. **Design review** (this document). Decide the open questions below.
2. **Testnet prototype.** Vault and factory on Base Sepolia and Robinhood testnet (46630). Per-payment cap, daily cap, approved recipients, review window, veto, revoke. Foundry tests. Same CREATE2 address on both.
3. **SDK and watcher.** Chain adapter, EVM reader, conformance tests, Telegram alerts for EVM proposals.
4. **App.** EVM wallet, rule creation on Base, the chain shown on every card.
5. **Delayed loosening, expiry, freeze, reviewer flagging.** Reaching parity with NEAR.
6. **Allowance mode (B).** Then the 7579 module (C).

## 11. Open questions

1. Which stable asset does Robinhood Chain use for payments, and at what address? (USDC, USDG or something else.)
2. Is the mainnet RPC and explorer public yet, and what are the rate limits?
3. Are the ERC-4337 EntryPoint and Safe deployed there, and which versions? (Only matters for option C.)
4. Should a vault hold a single token or several? Several is more flexible. One is simpler to audit.
5. Who pays gas for the agent's `proposePayment`: the agent's own dust balance, or a relayer we run? A relayer is friendlier and adds a service to trust.
6. Do we keep NEAR as the cross-chain signer for people who want one rule across several chains, or move those people to one vault per chain? Leaning towards keeping both.
7. Do we require an audit before any mainnet deployment, or allow a capped beta?
