/** Browser side of the Stellar history store: older events than RPC keeps. Empty when storage is off. */
import type { StellarPolicyEvent } from "./events.ts";

export async function fetchStoredStellarEvents(
  args: { mandateId?: number; limit?: number } = {},
  fetchFn: typeof fetch = fetch,
): Promise<StellarPolicyEvent[]> {
  const q = new URLSearchParams();
  if (args.mandateId !== undefined) q.set("mandate", String(args.mandateId));
  q.set("limit", String(args.limit ?? 500));
  try {
    const res = await fetchFn(`/api/stellar/history?${q}`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return [];
    const body = (await res.json()) as { events?: StellarPolicyEvent[] };
    return Array.isArray(body.events) ? body.events : [];
  } catch {
    return [];
  }
}

/** Merge stored and live events: one entry per id, newest first. */
export function mergeEvents(...lists: StellarPolicyEvent[][]): StellarPolicyEvent[] {
  const byId = new Map<string, StellarPolicyEvent>();
  for (const list of lists) for (const e of list) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => b.ledger - a.ledger || b.id.localeCompare(a.id));
}
