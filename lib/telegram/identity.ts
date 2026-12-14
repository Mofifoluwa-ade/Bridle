/**
 * Who a Telegram chat gets alerts for, on every chain Bridle runs on.
 *
 * A link is stored under one key per account:
 *   NEAR account          -> "alice.testnet"            (unchanged, so old links keep working)
 *   EVM wallet (owner)    -> "evm:0xabc…" (lowercase)
 *   Stellar account       -> "stellar:GABC…"
 * The keys cannot collide: NEAR accounts never contain ":".
 */
export type AlertChain = "near" | "evm" | "stellar";

const NEAR_ACCOUNT = /^([a-z\d]+[-_])*[a-z\d]+(\.([a-z\d]+[-_])*[a-z\d]+)*$/;
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const STELLAR_ACCOUNT = /^G[A-Z2-7]{55}$/;

export const isChain = (c: unknown): c is AlertChain => c === "near" || c === "evm" || c === "stellar";

export function validId(chain: AlertChain, id: unknown): id is string {
  if (typeof id !== "string") return false;
  if (chain === "near") return id.length >= 2 && id.length <= 64 && NEAR_ACCOUNT.test(id);
  if (chain === "evm") return EVM_ADDRESS.test(id);
  return STELLAR_ACCOUNT.test(id);
}

export function linkKey(chain: AlertChain, id: string): string {
  if (chain === "evm") return `evm:${id.toLowerCase()}`;
  if (chain === "stellar") return `stellar:${id}`;
  return id;
}

export function parseLinkKey(key: string): { chain: AlertChain; id: string } {
  if (key.startsWith("evm:")) return { chain: "evm", id: key.slice(4) };
  if (key.startsWith("stellar:")) return { chain: "stellar", id: key.slice(8) };
  return { chain: "near", id: key };
}

const short = (s: string, head: number, tail: number) => (s.length > head + tail + 1 ? `${s.slice(0, head)}…${s.slice(-tail)}` : s);

/** How the bot names a linked account in a chat. */
export function describeLinkKey(key: string): string {
  const { chain, id } = parseLinkKey(key);
  if (chain === "evm") return `${short(id, 6, 4)} (EVM wallet)`;
  if (chain === "stellar") return `${short(id, 5, 4)} (Stellar)`;
  return `${id} (NEAR)`;
}
