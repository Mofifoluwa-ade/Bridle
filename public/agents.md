# Bridle for agents

Bridle lets an AI agent spend within limits its owner signs once. A NEAR contract checks every payment. The agent proposes, the contract decides, and the owner keeps a veto.

Status: NEAR testnet, version 0.1. Base and Robinhood Chain signing through NEAR Chain Signatures verified end to end on testnet (USDC on Base Sepolia 2026-11-07, USDG on Robinhood Chain testnet 2026-12-02). Solana is planned, not built. A Stellar testnet rail is live too: the bridle_policy Soroban contract enforces the same kind of rule and pays XLM from each rule's own escrow. The local MCP server and the SDK also cover Stellar rules (stellar_get_rule, stellar_check_payment, stellar_pay); the hosted endpoint is NEAR-only for now. On testnet for now. Report "cleared" unless the proposal shows it was executed.

- App: https://usebridle.xyz
- Repo: https://github.com/Mofifoluwa-ade/Bridle
- Contract: `bridle.testnet` on NEAR testnet
- Stellar rail: https://usebridle.xyz/docs#stellar
- Behaviour guide for agents: https://usebridle.xyz/bridle-agent-skill.md

## Connect with MCP

The MCP server is available in two ways: a hosted remote endpoint at `https://usebridle.xyz/mcp` (OAuth 2.1 + PKCE; approve the AI app in Bridle, no key pasted into the client), or the local npm package `bridle-mcp` (Node 22.22.2+, stdio). To connect the hosted version, open https://usebridle.xyz/app/connect. A read-only connector at `https://usebridle.xyz/mcp/read` can look up rules, payments, receipts and claim links, and cannot make a payment.

Claude Desktop, Cursor and most MCP clients take this shape:

```json
{
  "mcpServers": {
    "bridle": {
      "command": "npx",
      "args": ["-y", "bridle-mcp"],
      "env": {
        "BRIDLE_CONTRACT": "bridle.testnet",
        "BRIDLE_AGENT_ACCOUNT": "your-agent.testnet",
        "BRIDLE_AGENT_KEY": "ed25519:..."
      }
    }
  }
}
```

Claude Code: `claude mcp add bridle -e BRIDLE_CONTRACT=bridle.testnet -e BRIDLE_AGENT_ACCOUNT=your-agent.testnet -e BRIDLE_AGENT_KEY=ed25519:... -- npx -y bridle-mcp`

To run from source instead: `git clone https://github.com/Mofifoluwa-ade/Bridle`, then `cd Bridle/mcp && npm install && npm run build`, and point `command` at `node` with the path to `mcp/dist/index.js`.

Without `BRIDLE_AGENT_ACCOUNT` and `BRIDLE_AGENT_KEY` the local server is read-only. The hosted OAuth connection is scoped to the owner-approved agent identity; neither connection exposes owner controls.

## Tools

| Tool | Use |
|---|---|
| `list_mandates` | Find the mandates that name you as the agent |
| `get_mandate` | Limits, what is left today, approved recipients |
| `check_payment` | Dry run: allowed, held for review, or blocked, and which rule. Sends nothing |
| `propose_payment` | Propose a payment. The contract decides. Needs the agent key |
| `get_proposal` | Where one proposal stands |
| `list_proposals` | Recent proposals for a mandate |
| `get_supported_networks` | Live testnet networks/assets and planned chains |
| `get_agent_status` | Agent identity, mandate counts and available permissions |
| `get_payment_receipt` | Destination transaction hash and explorer link after execution |
| `get_claim_link` | What happened to a claim link on NEAR or Stellar (waiting, claimed and by whom, taken back, expired). Read-only |
| `list_claim_links` | The claim links a NEAR account or Stellar address has made, with each one's outcome. Read-only |
| `stellar_get_rule` | A Stellar rule's caps, what is left, escrow, payees, expiry and any freeze |
| `stellar_check_payment` | Dry run on Stellar: allowed, review (owner approves first) or blocked. Sends nothing |
| `stellar_pay` | Pay XLM from the rule's escrow. The contract checks and pays in one transaction. Needs `BRIDLE_STELLAR_AGENT_SECRET` |

Stellar settings: `BRIDLE_STELLAR_AGENT_SECRET` (the agent account's `S...` seed, only for `stellar_pay`), and optionally `BRIDLE_STELLAR_CONTRACT`, `BRIDLE_STELLAR_RPC` and `BRIDLE_STELLAR_HORIZON` (for Stellar claim links). Stellar amounts are XLM decimals such as `2.5`. Stellar has no key limited to one contract call, so use a dedicated agent account holding only fee XLM. The Stellar tools ship in bridle-mcp and bridle-sdk 0.2.1 and later, the claim-link tools in 0.3.0 and later. Agents can read claim links but never make or cancel one: a link pays whoever opens it, outside any rule.

There are deliberately no tools to create, change, revoke or veto a mandate. Those are owner actions. An agent cannot widen its own limits.

## Amounts

The MCP takes decimal amounts in the chain's asset (USDC on Base, USDG on Robinhood, NEAR on Near): `18.50`. The raw contract call takes the smallest unit as an integer string: `"18500000"` (USDC and USDG have 6 decimals). Note the published npm `bridle-mcp` 0.1.1 predates Robinhood in its chain list; the hosted endpoint is current.

## Rules

- Recipients must be on the approved list. EVM addresses match without regard to letter case; never guess an address.
- A blocked proposal is recorded on-chain with the rule that stopped it, and the owner sees it. Prefer `check_payment` first.
- Do not retry a blocked payment with a different amount or address. Tell your owner.
- A payment above the review threshold waits out the challenge window and the owner can veto it. Do not resend it.

## The agent key

`propose_payment` is a NEAR transaction signed by the agent account. Use a function-call access key limited to `propose_payment` on the Bridle contract. It identifies the agent and cannot move funds. Posting the agent bond, when a mandate requires one, needs a deposit, which a function-call key cannot attach, so the agent account does that once in the app.

## Without MCP

Call `propose_payment` on the contract directly with `mandate_id`, `chain` (`Base`, `Robinhood` or `Near`), `asset` (`USDC`, `USDG` or `NEAR`), `amount` (smallest units, string) and `recipient`. See https://usebridle.xyz/docs.
