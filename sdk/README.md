# bridle-sdk

Use a Bridle spending rule from code. Read the limits, ask "would this be allowed?", and propose a payment as the agent. The contract decides every payment. This package has no way to change a rule, widen a limit or veto a payment, and that is on purpose.

```bash
npm install bridle-sdk
```

Needs Node 22.22.2 or newer. The examples use NEAR testnet.

## Quick start

```ts
import { Bridle } from "bridle-sdk";

const bridle = new Bridle({
  contract: "bridle.testnet",
  agentAccount: "my-agent.testnet", // only needed for pay()
  agentKey: process.env.BRIDLE_AGENT_KEY, // "ed25519:..." limited to propose_payment
});

const rule = await bridle.rule(2);
console.log(`${rule.remainingToday} ${rule.unit} left today`);

// A dry run. Writes nothing on-chain.
const check = await bridle.check(2, { chain: "Base", amount: "5", recipient: "0x…" });
if (check.outcome === "blocked") {
  console.log("Stopped:", check.reason); // tell your owner; do not retry with a different address
} else {
  const proposal = await bridle.pay(2, { chain: "Base", amount: "5", recipient: "0x…" });
  const done = await bridle.waitFor(proposal.id);
  console.log(done.status, done.tx_hash);
}
```

## Methods

| Method | What it does | Needs the agent key |
| --- | --- | --- |
| `rule(id)` | Limits, what is left today, approved recipients, expiry | No |
| `rules(account?)` | Every rule that names this account as the agent | No |
| `check(id, payment)` | Dry run: `ready`, `review` (held for the owner) or `blocked` with the rule that stopped it | No |
| `pay(id, payment)` | Proposes the payment. The contract accepts, holds or rejects it. A rejection comes back as a proposal with `status: "Rejected"`, not as an error | Yes |
| `proposal(id)` / `proposals(ruleId, limit?)` | Read proposals, newest first | No |
| `waitFor(proposalId, opts?)` | Polls until the proposal is final or the time runs out | No |

A payment is `{ chain: "Base" | "Robinhood" | "Near", amount: "18.50", recipient, asset? }`. Amounts are plain decimals in the asset (USDC on Base, USDG on Robinhood, NEAR on Near), never smallest units.

## Good to know

- `check()` mirrors the contract's checks so an agent can ask first. If the two ever disagree, the contract wins.
- A payment over the rule's review threshold waits for the owner. `waitFor()` returns the current state if the timer outlasts your timeout.
- Use a function-call key that can only call `propose_payment` on the Bridle contract. Never give an agent a full-access key.
- On testnet for now. Solana is planned and not payable.

MIT licensed. Part of [Bridle](https://github.com/Mofifoluwa-ade/Bridle).
