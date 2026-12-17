/** Owner-only totals over the passkey table. Takes rows without keys or blobs. */
export type PasskeyStatRow = { account: string; created_at: string; last_used_at: string | null };

export type PasskeySummary = {
  passkeys: number;
  accounts: { near: number; stellar: number };
  addedWeek: number;
  usedWeek: number;
  neverUsed: number;
  lastAdded: string | null;
};

const WEEK = 7 * 24 * 3600 * 1000;
const isStellar = (a: string) => /^G[A-Z2-7]{55}$/.test(a);

export function summarizePasskeys(rows: PasskeyStatRow[], now: number): PasskeySummary {
  const near = new Set<string>();
  const stellar = new Set<string>();
  let addedWeek = 0;
  let usedWeek = 0;
  let neverUsed = 0;
  let lastAdded: string | null = null;
  for (const r of rows) {
    (isStellar(r.account) ? stellar : near).add(r.account);
    const added = Date.parse(r.created_at);
    if (now - added < WEEK) addedWeek++;
    if (!r.last_used_at) neverUsed++;
    else if (now - Date.parse(r.last_used_at) < WEEK) usedWeek++;
    if (!lastAdded || added > Date.parse(lastAdded)) lastAdded = r.created_at;
  }
  return { passkeys: rows.length, accounts: { near: near.size, stellar: stellar.size }, addedWeek, usedWeek, neverUsed, lastAdded };
}
