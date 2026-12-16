/** XLM amounts: 7 decimals (stroops). Shared by the Stellar pages. */
export const isStellarAccount = (s: string) => /^G[A-Z2-7]{55}$/.test(s.trim());

/** Parse an XLM amount into stroops. Null when invalid. */
export function parseXlm(s: string): bigint | null {
  const t = s.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0") || "0");
}

export function formatXlm(stroops: bigint): string {
  const neg = stroops < 0n;
  const a = neg ? -stroops : stroops;
  const w = a / 10_000_000n;
  const f = (a % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${w}${f ? "." + f : ""}`;
}

export const shortStellar = (s: string) => (s.length > 14 ? `${s.slice(0, 6)}…${s.slice(-6)}` : s);
