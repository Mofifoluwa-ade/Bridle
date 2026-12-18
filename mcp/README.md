# bridle-mcp

An MCP server that lets an AI agent work inside a Bridle spending mandate: read its limits, check a payment, and propose one.

It is deliberately small. The contract is the authority, and this server is a thin, honest layer over it.

## Tools

| Tool | What it does |
|---|---|
| `list_mandates` | Mandates that name this agent |
| `get_mandate` | Caps, what is left today, review threshold, approved recipients |
| `check_payment` | Dry run: `ready`, `review` or `blocked`, and the rule. Sends nothing, leaves no record |
| `propose_payment` | Sends `propose_payment` as the agent. The contract decides |
| `get_proposal` / `list_proposals` | Status and reason |
| `get_supported_networks` | Live testnet networks/assets and planned chains |
| `get_agent_status` | Agent identity, mandate counts and available permissions |
| `get_payment_receipt` | Destination transaction hash and explorer link after execution |
| `get_claim_link` | What happened to a claim link on NEAR or Stellar: waiting, claimed and by whom, taken back, expired or failed. Takes the link, its secret or its public key; only the public key is looked up |
| `list_claim_links` | The claim links a NEAR account or Stellar address has made, newest first, with each one's outcome |
| `stellar_get_rule` | A Stellar rule's caps, what is left, escrow, review threshold, payees, expiry and any freeze |
| `stellar_check_payment` | Dry run on Stellar: `allowed`, `review` or `blocked`, and the rule. Sends nothing |
| `stellar_pay` | Pays XLM from the rule's escrow as the agent. The contract checks and pays in one transaction |

**Not exposed, on purpose:** create, update, revoke, veto, flag, bond withdrawal. An agent must not be able to widen its own limits. A test fails if a tool like that is ever added.

## Connect without installing anything

Owners can connect an AI app to the hosted Bridle MCP endpoint at `https://usebridle.xyz/mcp` from [Connect your agent](https://usebridle.xyz/app/connect). Bridle uses OAuth 2.1 with PKCE: the owner approves the app in Bridle, and the app receives a scoped agent token. No private key is pasted into the AI chat or connector settings. The endpoint exposes the same agent-only tool surface as the local server. The personal `/mcp/<token>` link remains an advanced fallback and should be treated like a password.

A separate read-only connector lives at `https://usebridle.xyz/mcp/read`. It serves only lookups (`list_mandates`, `get_mandate`, `list_proposals`, `get_proposal`, `get_payment_receipt`, `get_supported_networks`, `get_claim_link`, `list_claim_links`). Its OAuth sign-in carries the owner's account name and no key, so it cannot sign or send anything.

## Run

```bash
BRIDLE_CONTRACT=bridle.testnet npx -y bridle-mcp   # speaks MCP over stdio
# Stellar tools need 0.2.1 or later, claim-link tools 0.3.0 or later.
```

Most clients launch it for you from their config (see below). From source:

```bash
cd mcp && npm install && npm run build
BRIDLE_CONTRACT=bridle.testnet node dist/index.js
```

| Variable | Needed | Meaning |
|---|---|---|
| `BRIDLE_CONTRACT` | yes | NEAR account the contract is deployed to |
| `BRIDLE_RPC` | no | Defaults to `https://test.rpc.fastnear.com` |
| `BRIDLE_EXPLORER` | no | Defaults to `https://testnet.nearblocks.io` |
| `BRIDLE_AGENT_ACCOUNT` | for `propose_payment` | The agent's NEAR account |
| `BRIDLE_AGENT_KEY` | for `propose_payment` | `ed25519:...` secret key for that account |

| `BRIDLE_STELLAR_CONTRACT` | no | The `bridle_policy` contract (`C...`). Defaults to Bridle's testnet contract |
| `BRIDLE_STELLAR_RPC` | no | Defaults to `https://soroban-testnet.stellar.org` |
| `BRIDLE_STELLAR_HORIZON` | no | For Stellar claim links. Defaults to `https://horizon-testnet.stellar.org` |
| `BRIDLE_STELLAR_AGENT_SECRET` | for `stellar_pay` | `S...` secret seed of the rule's agent account |

Without the agent account and key, the server is read-only. A Stellar-only agent can leave `BRIDLE_CONTRACT` unset if it sets any `BRIDLE_STELLAR_*` variable; then only the Stellar tools are offered.

## The Stellar agent key

Stellar has no key that is limited to one contract call, so `BRIDLE_STELLAR_AGENT_SECRET` controls the whole agent account. Give the agent its own account, holding only enough XLM for network fees. The rule's escrow sits in the contract, not in that account, so the key can only spend escrow within the rule's limits. The secret is read once at start-up and never written to output or logs.

Client config examples are in [public/agents.md](../public/agents.md).

## The agent key

Use a function-call access key limited to `propose_payment` on the Bridle contract. It identifies the agent and cannot move funds. The key is read from the environment only when a payment is proposed, and is never written to output or logs.

## Amounts

Tools take decimal amounts in the chain's asset: USDC on Base, USDG on Robinhood, NEAR on Near (`18.50`). The contract takes smallest units (`"18500000"`). The server converts, and echoes both the decimal amount and the contract's status.

## How `check_payment` relates to the contract

`src/policy.ts` mirrors the checks in `contract/src/lib.rs` `propose_payment`, in the same order, using the chain's own clock for day rollover and expiry. The contract is the authority. If the two ever disagree, the contract wins, so a `ready` from `check_payment` is a prediction and not a guarantee.

## Honest limits

- Stellar payments settle in the same transaction as the check, so `stellar_pay` returns the final hash. Stellar runs on testnet only, in XLM.

- Base and Robinhood Chain signing have been verified end to end on testnet and Solana is planned, but a separate executor signs and broadcasts each payment, so the tools say "cleared" until the proposal shows it was executed.
- Tested against a mock NEAR RPC, including a signed `propose_payment`, and since run against the live testnet contract. On Base Sepolia, a USDC transfer has run end to end through NEAR Chain Signatures (7 Nov 2026), and native NEAR payments have been tested on `bridle.testnet` (9 Nov 2026). On testnet for now; no mainnet funds are involved.

## Develop

```bash
npm test      # builds, then runs the unit tests and the stdio end-to-end tests
```
