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

## Stellar

```ts
import { BridleStellar } from "bridle-sdk";

const stellar = new BridleStellar({ agentSecret: process.env.BRIDLE_STELLAR_AGENT_SECRET });
const verdict = await stellar.check(2, "GA2P…", "1.5"); // XLM, not stroops
if (verdict.outcome === "allowed") {
  const paid = await stellar.pay(2, "GA2P…", "1.5");
  console.log(paid.tx_hash, paid.explorer);
}
```

| Method | What it does | Needs the agent secret |
| --- | --- | --- |
| `summary(id)` | Caps, what is left, escrow, review threshold, payees, expiry, any freeze | No |
| `rule(id)` | The raw rule, amounts in stroops | No |
| `check(id, payee, amount)` | Dry run: `allowed`, `review` (owner approves first) or `blocked` | No |
| `pay(id, payee, amount)` | Pays from the rule's escrow. Throws before sending if it would be blocked | Yes |

Stellar has no key limited to one contract call, so give the agent its own account with only enough XLM for fees. The escrow stays in the contract. Defaults to Bridle's testnet contract; pass `contract` and `rpc` to change them.

## Claim links (read-only)

```ts
import { BridleLinks } from "bridle-sdk";

const links = new BridleLinks();
const one = await links.get("https://usebridle.xyz/claim#ed25519:…"); // or the secret, or the public key
console.log(one.status, one.claimed_by);
const mine = await links.listBy("maya.testnet");
const onStellar = await links.listBy("GABC…"); // a Stellar address: its Stellar claim links
```

`get` derives the public key and looks up only that; the secret is never sent. There is no way to make or cancel a link here: a link pays whoever opens it, outside any rule. Stellar links (`…/claim?chain=stellar#S…`, the secret, or the link account `G…`) are read from Horizon. Defaults to `links.bridle.testnet` and Stellar testnet; pass `contract`, `rulesContract`, `rpc` and `horizon` to change them.

## Good to know

- `check()` mirrors the contract's checks so an agent can ask first. If the two ever disagree, the contract wins.
- A payment over the rule's review threshold waits for the owner. `waitFor()` returns the current state if the timer outlasts your timeout.
- Use a function-call key that can only call `propose_payment` on the Bridle contract. Never give an agent a full-access key.
- On testnet for now, including Stellar. Solana is planned and not payable.

MIT licensed. Part of [Bridle](https://github.com/Mofifoluwa-ade/Bridle).
