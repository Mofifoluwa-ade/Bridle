/**
 * What the owner page lists under "Recent changes" and "Still to do". Update it when work ships;
 * newest first. Plain words, no dates the code cannot check.
 */
export const RECENT: { title: string; detail: string }[] = [
  { title: "Passkey sign-in without typing", detail: "The Passkey tab is one button: the device lists its Bridle passkeys by account, and the chosen passkey says which NEAR or Stellar account it backs up." },
  { title: "Sends that fit the locked XLM", detail: "Stellar sends, payments, claim links and rule deposits now stop before signing when they would dip into the 1 XLM Stellar locks in every account, and say the most that can go." },
  { title: "Prices from Bridle's server", detail: "XLM, NEAR and ETH dollar values come from Bridle's own server first, so a phone network or region cannot hide them. With no price, the balance shows in XLM or NEAR." },
  { title: "Passkeys on Stellar", detail: "New Stellar accounts from a claim link can be backed up with a passkey, sign in with it, and sign every transaction with it, asking first." },
  { title: "Claim link cost fix", detail: "The cost shown before sending a NEAR claim link now always matches what is charged, whichever contract makes the link." },
  { title: "Passkeys on NEAR", detail: "New NEAR accounts from a claim link can be backed up with a passkey and used with no wallet. Money and safety changes ask for the passkey again." },
  { title: "Claim links in agent tools", detail: "The SDK and MCP server can read claim links on NEAR and Stellar: what happened to one, and the links an account made. Agents cannot make or cancel links." },
  { title: "Stellar claim links", detail: "Money waits in a small Stellar account only the link opens. The sender can take it back until it is claimed." },
  { title: "Links contract", detail: "NEAR claim links moved to links.bridle.testnet, with a 2-day expiry, refunds, and the 6 older links imported into its history." },
  { title: "Stellar contract v2", detail: "Fees, watchers and freeze on the Stellar policy contract, plus a history indexer on Supabase." },
];

export const TODO: { title: string; detail: string }[] = [
  { title: "Publish SDK and MCP 0.3.0", detail: "npm has 0.2.1, which has the Stellar tools but not get_claim_link, list_claim_links or the SDK's claim link readers." },
  { title: "Test passkeys on real devices", detail: "Run the claim, back up and sign-in steps on a phone and once in Firefox, on both chains." },
  { title: "Stellar claim link totals", detail: "Stellar links have no shared index, so this page cannot count them across senders yet." },
  { title: "Stellar rules on the hosted MCP endpoint", detail: "Agents on Stellar still need the local MCP server or the SDK." },
  { title: "Independent audit", detail: "The self-audit is published; no audit firm has reviewed the contracts." },
  { title: "Solana signing", detail: "Planned, not built." },
  { title: "Mainnet", detail: "Everything runs on testnets with test assets." },
];
