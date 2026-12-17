/**
 * For a Stellar account, "this key belongs to the account" means the account's own (master) key
 * can still sign for it on its own: not switched off, and heavy enough for the account's medium
 * threshold, which covers payments and contract calls. That is the key a Bridle claim gives you.
 */
export type HorizonAccountLite = {
  id: string;
  thresholds?: { low_threshold?: number; med_threshold?: number; high_threshold?: number };
  signers?: { key: string; weight: number }[];
} | null;

export function masterKeyControls(a: HorizonAccountLite, account: string): boolean {
  if (!a || a.id !== account) return false;
  const master = a.signers?.find((s) => s.key === account)?.weight ?? 0;
  const med = a.thresholds?.med_threshold ?? 0;
  return master > 0 && master >= med;
}

/** Read the account from Horizon. Null when it is not open. Throws on a network failure. */
export async function loadHorizonAccount(horizon: string, account: string, f: typeof fetch = fetch): Promise<HorizonAccountLite> {
  const res = await f(`${horizon.replace(/\/$/, "")}/accounts/${account}`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Horizon ${res.status}`);
  return (await res.json()) as HorizonAccountLite;
}
