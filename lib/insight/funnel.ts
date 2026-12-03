/** Pure funnel maths for the admin page. Later stages come from public contract data, so they cannot be faked. */
import type { Mandate, Proposal } from "@/lib/types";
import type { Summary } from "./shared";

export type FunnelStep = { label: string; n: number };

export function insightFunnel(s: Pick<Summary, "visitors" | "recent" | "people">, mandates: Mandate[], proposals: Proposal[]): FunnelStep[] {
  const accounts = new Set(s.recent.map((r) => r.account));
  const owned = new Map<number, string>();
  const created = new Set<string>();
  const ready = new Set<string>();
  for (const m of mandates) {
    if (!accounts.has(m.owner)) continue;
    owned.set(m.id, m.owner);
    created.add(m.owner);
    try {
      if (BigInt(m.bond_posted) >= BigInt(m.bond)) ready.add(m.owner);
    } catch {}
  }
  const paid = new Set<string>();
  for (const p of proposals) {
    const owner = owned.get(p.mandate_id);
    if (owner && p.status === "Executed") paid.add(owner);
  }
  return [
    { label: "Visited (allowed insight)", n: s.visitors },
    { label: "Connected a wallet", n: s.people },
    { label: "Created a rule", n: created.size },
    { label: "Rule ready (bond posted)", n: ready.size },
    { label: "First payment executed", n: paid.size },
  ];
}

/** How many rules each recent account owns, for the people table. */
export function rulesByOwner(mandates: Mandate[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const m of mandates) out.set(m.owner, (out.get(m.owner) ?? 0) + 1);
  return out;
}
