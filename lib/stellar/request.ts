import { isStellarAccount, parseXlm } from "./xlm.ts";

/** Same rule as the NEAR request links: no control characters, 140 characters at most. */
function cleanMemo(s: string): string {
  return s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
}

/** A Stellar payment request in a link. Nothing here is trusted: the payer sees it and decides. */
export type StellarPayRequest = { to: string; amount: string; memo: string };

export function buildStellarRequestLink(origin: string, r: StellarPayRequest): string {
  const q = new URLSearchParams({ chain: "stellar", to: r.to.trim() });
  if (r.amount.trim()) q.set("amount", r.amount.trim());
  const memo = cleanMemo(r.memo);
  if (memo) q.set("memo", memo);
  return `${origin}/pay?${q.toString()}`;
}

export type ParsedStellarRequest =
  | { ok: true; to: string; amount: string | null; stroops: bigint | null; memo: string }
  | { ok: false; error: string };

export function parseStellarRequest(get: (k: string) => string | null): ParsedStellarRequest {
  const to = (get("to") ?? "").trim();
  const amount = (get("amount") ?? "").trim();
  if (!to) return { ok: false, error: "This link is missing the recipient." };
  if (!isStellarAccount(to)) return { ok: false, error: "The recipient in this link is not a valid Stellar account." };
  const memo = cleanMemo(get("memo") ?? "");
  if (!amount) return { ok: true, to, amount: null, stroops: null, memo };
  const stroops = parseXlm(amount);
  if (stroops === null || stroops <= 0n) return { ok: false, error: "The amount in this link is not valid." };
  return { ok: true, to, amount, stroops, memo };
}
