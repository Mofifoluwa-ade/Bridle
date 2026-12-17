/**
 * What the owner page lists under "Recent changes" and "Still to do". Update it when work ships;
 * newest first. Plain words, no dates the code cannot check.
 */
export const RECENT: { title: string; detail: string }[] = [
  { title: "Passkeys on Stellar", detail: "New Stellar accounts from a claim link can be backed up with a passkey, sign in with it, and sign every transaction with it, asking first." },
  { title: "Claim link cost fix", detail: "The cost shown before sending a NEAR claim link now always matches what is charged, whichever contract makes the link." },
  { title: "Passkeys on NEAR", detail: "New NEAR accounts from a claim link can be backed up with a passkey and used with no wallet. Money and safety changes ask for the passkey again." },
  { title: "Claim links in agent tools", detail: "The SDK and MCP server can make and read claim links on NEAR and Stellar." },
  { title: "Stellar claim links", detail: "Money waits in a small Stellar account only the link opens. The sender can take it back until it is claimed." },
  { title: "Links contract", detail: "NEAR claim links moved to links.bridle.testnet, with a 2-day expiry, refunds, and the 6 older links imported into its history." },
  { title: "Stellar contract v2", detail: "Fees, watchers and freeze on the Stellar policy contract, plus a history indexer on Supabase." },
];

export const TODO: { title: string; detail: string }[] = [
  { title: "Publish SDK and MCP 0.3.0", detail: "bridle-sdk and bridle-mcp on npm still lag main, so agents miss the claim link and Stellar tools." },
  { title: "Test passkeys on real devices", detail: "Run the claim, back up and sign-in steps on a phone and once in Firefox, on both chains." },
  { title: "Stellar claim link totals", detail: "Stellar links have no shared index, so this page cannot count them across senders yet." },
  { title: "Stellar rules on the hosted MCP endpoint", detail: "Agents on Stellar still need the local MCP server or the SDK." },
  { title: "Independent audit", detail: "The self-audit is published; no audit firm has reviewed the contracts." },
  { title: "Solana signing", detail: "Planned, not built." },
  { title: "Mainnet", detail: "Everything runs on testnets with test assets." },
];
