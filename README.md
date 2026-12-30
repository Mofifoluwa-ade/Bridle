<div align="center">

# Bridle

### Steer your agents, don't trust them. Policy-bound autonomous payments across chains without key custody.

[Status](#status-what-works-today) • [Try it](#try-it) • [The Mandate](#mandate-specification) • [Proposal Lifecycle](#proposal-lifecycle) • [Threat Model](#threat-model) • [Trust Assumptions](#trust-assumptions) • [Local](#local)

**Chain:** NEAR (testnet) • **Targets:** Base and Robinhood Chain (EVM) now, Solana planned • **Policy enforcement:** On-chain contract • **Status:** policy layer live on testnet, Base USDC transfer signed through NEAR Chain Signatures and sent on Base Sepolia

</div>

---

An AI agent that holds a private key is one prompt injection away from an empty wallet. An agent gated behind manual human approval for every single action is no longer autonomous. 

**Bridle removes the private key while preserving the autonomy.** 

The owner defines a spending mandate once and signs it on NEAR. The agent receives zero keys and never signs transactions. When the agent needs to pay for an API, compute, or an external tool, it provides only four high-level parameters. The Bridle contract verifies policy limits. The contract builds the destination transaction bytes and asks NEAR Chain Signatures to sign them, so neither the agent nor the executor ever touches calldata. Base and Robinhood Chain are built; Solana is not. See [Status](#status-what-works-today).

---

## Why Bridle Matters

* **AI as the engine, humans as the steering wheel.** As framed in Vitalik's model of human-AI collaboration: the agent performs continuous multi-chain execution within established boundaries, while the human sets the policy once and steers at the edges.
* **Cryptographic policy over counterparty trust.** Instead of trusting the agent's intent or reasoning, the owner verifies a hard contract policy. The contract builds the raw payload so prompt injections cannot smuggle arbitrary calldata or drain wallets.
* **Delayed loosening, instant tightening.** Tightening a cap or revoking an agent takes effect immediately. Loosening a cap or adding a recipient requires a challenge window delay—ensuring a compromised session cannot flash-drain funds.
* **Game-theoretic human veto ("On Collusion").** Over-threshold proposals require an agent bond and enter a cooling challenge window. Independent watchers can flag suspicious transactions for a slash reward, but the economic design prevents self-collusion farming (40% watcher / 30% owner / 30% burn).

---

## Three Surfaces, One Policy Core

The contract is the single source of truth. Every spending proposal passes through strict on-chain checks. By design, Chain Signatures only signs for a derived address after those checks pass.

| Surface | Role | Technology |
| --- | --- | --- |
| **Contract** | Enforces mandates, checks caps, manages bond locks and slashes. Requests Chain Signatures signatures for Base and Robinhood Chain, verified on testnet. | NEAR smart contract (`bridle.testnet`) |
| **Agent Interface** | Check and propose payments through MCP, including direct agent-to-agent payments under the payer's mandate. | MCP server in [`mcp/`](mcp/README.md) |
| **Monitor & App** | Mandate builder, live execution feed, watcher interface, and one-tap owner veto/revoke. | Next.js (App Router), TypeScript, Tailwind CSS |

---

## Status: what works today

| Piece | State |
| --- | --- |
| Mandate rules, caps, allowlist, daily reset, loosening delay, revoke | Working on NEAR testnet, covered by contract unit tests |
| Challenge window, watcher flags, bonds, 40/30/30 slashing, veto | Working on NEAR testnet |
| Agent proposals (`propose_payment`) and blocked-with-reason records | Working on NEAR testnet |
| Web app: sentence-based mandate builder, live feed, watcher view | Working, reads the contract directly over RPC |
| MCP server for agents (nine tools: policy reads, dry-run, proposals, network discovery, agent status and receipts; local stdio + hosted OAuth endpoint) | Working, tested against a mock chain |
| Base USDC transfer through NEAR Chain Signatures | Working on testnet. The contract builds the EIP-1559 transfer, asks `v1.signer-prod.testnet` to sign it, and the [executor](executor/README.md) broadcasts it. Verified offline (bytes checked against viem, addresses against chainsig.js). **Run end to end on testnet (2026-11-07):** the mandate's derived address `0x2832B357267F8AC932fc07C33a3BB9F4edbca0d5` sent USDC on Base Sepolia, signed by the MPC network, no agent key involved. Transaction [`0x4e00…d88d`](https://sepolia.basescan.org/tx/0x4e000aa199e98ad81942804abd2abe6a172724344b761c3e338e93e496e0d88d). The test executor was the contract account itself; a separate executor account is the intended setup. |
| Robinhood Chain USDG transfer through NEAR Chain Signatures | Working on testnet (verified 2026-12-02) |
| Claim links held by the Bridle contract, 2-day expiry | Built and unit-tested; ships with the next contract deploy (see Limitations) |
| Solana signing (Ed25519) | Not built |
| NEAR Intents | Not used |

Everything targets testnets. Nothing here moves real money.

## Try it

You need Node 22.22.2+ and Rust (for the contract tests).

1. `npm install && npm run dev`, then open http://localhost:3000.
2. Open **/app/mandates/new** and type a rule such as `Up to $50 a day, to two approved recipients. Pause anything over $20.` Press **Apply to rules** and see the form fill in. Nothing is sent until you sign with a wallet.
3. `npm run test:sentence` runs the parser checks.
4. `cd contract && cargo test` runs the policy tests (caps, allowlist, window, flags and slashing, loosening, revoke).
5. `cd mcp && npm install && npm test` runs the agent tool tests, including a check that no owner actions are exposed.
6. `cd executor && npm install && npm test` runs the signing-flow tests. To send a real Base Sepolia transfer, follow [executor/README.md](executor/README.md).

To run against a deployed contract, set `NEXT_PUBLIC_BRIDLE_CONTRACT` (see [contract/README.md](contract/README.md)).

## Hackathon disclosure

Built for the NEAR HACKATHON window. Every commit in this repository is from 2026-10-28 onward, after the 2026-10-19 announcement; there is no earlier baseline and no earlier version of Bridle on another chain.

* Libraries: Next.js, React, Tailwind, near-api-js, NEAR wallet selector, near-sdk (Rust), the MCP TypeScript SDK, zod.
* Much of the code was written with AI assistance (Claude Code). Behaviour is covered by the tests above.
* Product name, copy and visuals are original.

## Mandate Specification

A **Mandate** is the primary governance object the owner signs on NEAR. Every proposal the agent submits is validated against these parameters:

| Field | Type | Default | Validation & Rules |
| --- | --- | --- | --- |
| `owner` | NEAR Account | Signer | Must sign creation and manual veto calls. |
| `agent` | NEAR Account | Required | Designated agent identifier. One agent per mandate in v1. |
| `chains` | List | `Base`, `Near` | Target execution chains with adapter support. |
| `assets` | Per-chain list | `USDC` | Stablecoins only, matched by contract address or mint. |
| `recipients` | Per-chain allowlist | Deny all | Non-empty allowlist. Address format checked per target chain. |
| `per_tx_cap` | Amount | 25 USDC | Maximum allowed spend per individual proposal. Must be $\le$ daily cap. |
| `daily_cap` | Amount | 50 USDC | Maximum cumulative spend per UTC day (resets at 00:00 UTC). |
| `cooling_threshold` | Amount | 20 USDC | Amounts strictly above this require an agent bond and enter the challenge window. |
| `challenge_window` | Seconds | 600s (10m) | Delay period during which watchers or owners can flag/veto over-threshold proposals. |
| `bond` | NEAR | 1 NEAR | Bond required from agent before queuing an over-threshold proposal. |
| `expiry` | Timestamp | 7 days | Maximum mandate duration before mandatory re-signing (max 30 days). |
| `state` | Enum | `Active` | `Active` or `Revoked`. Revocation immediately freezes all pending proposals. |

### Core Invariants Enforced by the Contract
1. **Smallest Unit Arithmetic:** All amounts are parsed as integers in the token's smallest unit (e.g. 6 decimals for USDC). No floating point and no reliance on price oracles.
2. **Deny-by-Default:** An empty recipient allowlist prevents any spending.
3. **Asymmetric Rule Changes:** Tightening a limit or removing a recipient executes instantaneously. Loosening a cap or expanding allowlists is delayed by one challenge window.
4. **Instant Revocation:** Revoking a mandate instantly voids any unexecuted proposals.
5. **Fail-Closed Silence:** If an over-threshold proposal is flagged and the owner takes no action, the proposal expires unexecuted. The system favors a missed payment over a fraudulent spend.

---

## Proposal Lifecycle

```
  [Agent: propose_payment]
             |
             v
   +--------------------+
   | Contract Policy    | -----> Exceeds Cap / Invalid Recipient ---> [REJECTED]
   | Check Against      |
   | Active Mandate     |
   +--------------------+
             |
             +--- Amount <= Cooling Threshold ---> [READY: marked for signing]
             |
             +--- Amount > Cooling Threshold (Requires Agent Bond)
                       |
                       v
            +-----------------------+
            | Challenge Window      | <--- Watcher Flag / Owner Veto
            | (e.g. 10 Minutes)     |
            +-----------------------+
                       |
         +-------------+-------------+
         |                           |
    [No Flags]                  [Flagged]
         |                           |
         v                           v
  [Anyone Calls Execute]     Owner reviews flag:
  [Marked for signing]      - Confirmed: Agent slashed (40% watcher, 30% owner, 30% burn)
                             - Dismissed: Watcher bond forfeited to agent
                             - Silent: Proposal expires unexecuted
```

### Agent Tool Schema
The agent never constructs raw blockchain transactions, signs payloads, or interacts with private keys. Its tool interface is restricted to four declarative fields:

```json
{
  "name": "propose_payment",
  "description": "Propose a stablecoin payment. The mandate decides whether it is allowed.",
  "input_schema": {
    "type": "object",
    "properties": {
      "chain": { "type": "string", "enum": ["Base", "Robinhood", "Near"] },
      "asset": { "type": "string", "enum": ["USDC", "USDG", "NEAR"] },
      "amount": { "type": "string", "description": "Integer in the token's smallest unit" },
      "recipient": { "type": "string", "description": "Recipient address on the destination chain" }
    },
    "required": ["chain", "asset", "amount", "recipient"]
  }
}
```

Because the adapter on NEAR builds the destination calldata directly, prompt-injected or compromised agents cannot smuggle unauthorized instructions, switch destinations, or call arbitrary smart contracts.

---

## Threat Model

| Threat Scenario | Covered? | Defense & Guarantees |
| --- | :---: | --- |
| **Prompt-injected agent tries to drain funds** | **Yes** | Per-transaction and daily caps reject excessive spending immediately at the contract level. |
| **Agent tries to send to unauthorized wallet** | **Yes** | Strict allowlist match required per destination chain; unknown recipients rejected on propose. |
| **Agent tries to smuggle malicious calldata** | **Yes** | Agent submits 4 fields only. The contract builds transaction bytes deterministically. |
| **Stolen owner session attempts to widen limits** | **Partly** | Limit increases are delayed by a challenge window; revocation remains instant. |
| **Owner allowlist contains a malicious address** | **No** | Policy enforcement is only as sound as the owner's chosen allowlist. |
| **Colluding agent and watcher attempt slash farming** | **Yes** | Slashing burns 30% and routes 30% to the owner; watcher receives at most 40%, making farming net-negative. |
| **Destination execution failure / out of gas** | **Operational** | Derived addresses require native gas on destination chains; proposals failing execution are tracked. |
| **Underlying MPC / consensus vulnerability** | **No** | Trust inherited directly from NEAR consensus and the Chain Signatures MPC threshold network. |

### Trust Assumptions Stated Plainly
1. **NEAR Consensus:** Settlement, mandate storage, and timekeeper for UTC daily cap resets and challenge windows.
2. **Chain Signatures MPC Network:** Threshold ECDSA signing for the derived Base address. Ed25519 signing for Solana is not built yet.
3. **The executor:** The executor account asks for the signature, broadcasts the transaction and reports the result. It cannot change the payload or the recipient, because the contract builds the transaction. It can, however, delay a payment or report it wrongly (see the first limitation below).
4. **Destination RPC broadcasters:** Broadcast liveness for signed transactions (cannot alter payloads or divert funds).

### Hosted agent connector
Instead of running `bridle-mcp` locally, an owner can press **Connect an agent** in the app. Signing one wallet message creates a personal agent (the same wallet makes the same agent on any computer). The owner sends it 0.1 NEAR for gas, then adds `https://<host>/mcp` as a connector in an AI app. The app opens Bridle's approval page (OAuth 2.1 with PKCE and dynamic client registration), the owner approves, and the app gets a one-hour token it refreshes for up to 90 days. There is no key to copy. The connector exposes only the agent tools (list rules, read limits, check a payment, propose a payment). Creating, changing, funding, stopping and vetoing rules stay in the owner's wallet.

Notes on the design:
* **Stateless.** Codes and tokens are AES-GCM sealed with `MCP_TOKEN_SECRET`; Bridle keeps no sign-in list. To cut an app off, make a new agent, or rotate the secret to sign everyone out.
* **Redirects are allowlisted** to Claude, ChatGPT and local tools. Other apps cannot register.
* **Bridle's server sees the agent key** whenever the connector is used. A leaked token can only propose payments inside the limits of the rules that name that agent. The agent is derived from a signature of a fixed message, so never sign that message on a site you do not trust.
* **Advanced:** `/mcp/<token>` is a personal link for apps that cannot sign in. Create a **scoped link** on the Connect page: the browser adds a function-call access key to the agent account restricted on-chain to `propose_payment` on the Bridle contract (0.1 NEAR allowance), and the link (`bk2_…`) carries only that key, so a leak cannot drain the agent's gas or bond. Rotating the scoped link deletes the old key and kills every copy at once. Legacy `bk_…` links carry the full-access key and still work, but anyone holding one can sign anything as the agent — treat them as passwords and replace them with scoped links. OAuth approvals seal the scoped key when one exists.
* The tool logic is copied from `mcp/src` into `lib/agentmcp` by `npm run sync:mcp`.

### Known Limitations (v1)
Bridle is a testnet project. There is no bug bounty yet. One may be planned in the future, but not now.

* **On testnet for now.** The signer, chain IDs (Base Sepolia, Robinhood Chain testnet), token addresses and gas caps are fixed in the contract. Elysium is in a separate open PR and is not part of the deployed rail. Agent-to-agent payments are implemented in this source but are not yet deployed; they use the payer's mandate and direct registered destination and do not confer authority on the recipient.
* **Transfers only.** Base USDC, Robinhood Chain USDG and native NEAR payments are supported. Solana proposals are checked against the rule, but Solana signing is not built, so they cannot be executed.
* **EVM allowlist matching ignores letter case** (Base and Robinhood recipients are stored lowercase); NEAR and Solana addresses match exactly.
* **The daily cap resets on the UTC day**, not on a rolling window. Payments that pass the rule count toward the cap even if they are never executed.
* **Caps are in token units**, not dollars. There is no price oracle.
* **Claim links are held by the Bridle contract.** The link key can only claim that one link; the sender can cancel before it is claimed. Bridle keeps 0.01 NEAR per link for storage and claim gas, plus the claim fee. Links expire after 2 days; after that anyone can trigger the refund to the sender. Links made earlier on the standard NEAR linkdrop still claim.
* **The executor is a single account.** A separate, monitored executor is the intended setup. There is no redundancy yet.

---

## Project Structure

```
.
├── app/                   # Next.js App Router: landing, /docs, /how-it-works, /app (dashboard, mandate builder, watcher)
├── components/            # Hero, MandateCard, HowItWorks, Faq, Nav, Footer and the rest of the site
├── lib/                   # Contract client (near.ts), config, types, sentence parser (sentence.ts)
├── contract/              # NEAR smart contract (Rust, near-sdk) with unit tests and deploy script
├── mcp/                   # MCP server for agents: read limits, check a payment, propose one
├── executor/              # Gets a Base payment signed via Chain Signatures, broadcasts it, reports it
├── public/                # llms.txt, agents.md, agent skill file, brand assets
├── scripts/               # Parser tests
└── SPEC.txt               # Technical specification and economics
```

---

## Local Development

Ensure dependencies are installed and run the Next.js development server:

```bash
npm install
npm run dev        # Starts local server at http://localhost:3000
npm run typecheck  # Validates TypeScript types across the codebase
npm run build      # Produces optimized production bundle
```

---

## Guardrails & Principles

* **Real enforcement only:** Never fake or mock an authorized spend. Policies are absolute.
* **Fail-closed:** If an over-threshold action is contested or unacknowledged, funds stay put.
* **Minimal agent authority:** The agent is an untrusted proposer, never a keyholder.
* **Brand identity:** Monochrome foundation (`#0E1116` ink, `#F6F7F9` paper) accented with forest green (`#0A7C59`). Clean typography using Instrument Sans and JetBrains Mono.

---

## For agents (MCP)

`mcp/` holds an MCP server so an agent can read its limits, check a payment and propose one. Owner actions are deliberately not exposed. See [mcp/README.md](mcp/README.md) and [public/agents.md](public/agents.md). `public/llms.txt` points agents to both.

---

## License

MIT. See [LICENSE](LICENSE).
