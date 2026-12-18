# Bridle (read-only): listing text

## Name
Bridle (read-only)

## Server URL
https://usebridle.xyz/mcp/read

## Short description
See your Bridle spending rules, the payments made under them, receipts and claim links. Read-only: it cannot move money.

## Long description
Bridle lets people set spending rules for AI agents on testnet: which chains, which recipients, and how much per payment and per day. This connector lets Claude read that activity for you.

Ask Claude what rules you have and how much is left today, what happened to a recent payment, where its receipt is, or whether someone has claimed a link you sent.

The connector only reads. It has no tool that prepares, signs or sends a transaction, and it cannot create, change or stop a rule. When you connect it, you approve it in Bridle with your wallet, and Bridle gives Claude your account name only, never a key. Everything it shows is public on the chain.

Bridle runs on testnet (NEAR testnet, Base Sepolia, Robinhood Chain testnet and Stellar testnet), so amounts have no real value.

## Tools
| Tool | What it does |
| --- | --- |
| list_mandates | The rules an account owns or is named in, with state and limits |
| get_mandate | One rule's caps, what is left today, review threshold and approved recipients |
| list_proposals | Recent payments under a rule, with status and reason |
| get_proposal | One payment's status and reason |
| get_payment_receipt | Transaction hash and explorer link for a finished payment |
| get_supported_networks | Networks and assets Bridle covers |
| get_claim_link | What happened to a claim link on NEAR or Stellar |
| list_claim_links | The claim links an account has made |

Every tool is marked read-only.

## Authentication
OAuth 2.1 with PKCE and dynamic client registration. The user approves in Bridle at /app/authorize/read. Access tokens last one hour; refresh tokens up to 90 days. Tokens carry an account name only.

## Example prompts
- What Bridle rules do I have, and how much can still be spent today?
- Did my last payment under rule 2 go through? Show me the receipt.
- Has anyone claimed the links I sent this week?

## Links
- Product: https://usebridle.xyz
- Docs: https://usebridle.xyz/mcp
- Privacy: https://usebridle.xyz/privacy
- Source: https://github.com/Mofifoluwa-ade/Bridle
