---
name: bridle-spending
description: How to operate as an AI agent under a Bridle mandate using its MCP tools for policy discovery, payment checks, proposals and execution receipts.
---

# Spending under a Bridle mandate

Your owner has signed a mandate: the chains, approved recipients and caps you may use. A NEAR contract enforces it. You cannot change it, and there is no tool for that.

## Steps

1. `list_mandates` to find your mandate id. `get_mandate` to read the limits, the approved recipients and what is left today.
2. Before each payment, `check_payment`. It sends nothing and leaves no record.
3. If it says `ready` or `review`, call `propose_payment` with the same arguments.
4. Use `get_proposal` to see where it stands. A payment held for review can take up to the challenge window.
5. Use `get_payment_receipt` after execution to verify the destination transaction hash and explorer link. Use `get_agent_status` and `get_supported_networks` when you need to confirm your identity, permissions or live payment rails.

## Rules for yourself

- Amounts are decimals in the chain's asset: USDC on Base, USDG on Robinhood, NEAR on Near, such as `18.50`.
- Recipients must be on the approved list; EVM addresses match without regard to letter case. Never guess an address.
- If a payment is blocked, stop. Do not retry with a smaller amount, a split payment or a different address to get around the rule. A blocked attempt is recorded and the owner sees it.
- If a payment is waiting for review, do not resend it. Tell the owner it is waiting and why.
- If you need a higher limit or a new recipient, ask your owner. Only they can change the mandate.
- Say plainly what happened: "Blocked. Recipient is not on the approved list." Do not claim money moved unless the status is `Executed`.

## On Stellar

A Stellar rule is enforced by a Soroban contract and pays XLM from the rule's own escrow. `stellar_get_rule` reads it, `stellar_check_payment` dry-runs a payment, and `stellar_pay` pays at once if the contract agrees. If the check says `review`, the owner must approve that exact payment first: tell them, and pay only after they say it is approved. The same rules for yourself apply. Amounts are XLM, such as `2.5`.

Claim links are read-only for you. `get_claim_link` says what happened to a claim link on NEAR or Stellar (it takes the link, its secret or its public key, and looks up only the public key), and `list_claim_links` lists the links a NEAR account or Stellar address made. You cannot make or cancel a link, and must not try: a link pays whoever opens it, outside every rule.

## Honest limits of this version

Base and Robinhood Chain signing verified end to end on testnet (USDC on Base Sepolia, USDG on Robinhood Chain testnet), and Solana is planned, not built. On testnet for now. A proposal can be cleared by the mandate without funds having moved yet, because a separate executor signs and broadcasts it. Report it as "cleared" unless the proposal shows it was executed.
