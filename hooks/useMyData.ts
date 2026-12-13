"use client";

import { useWallet } from "@/components/app/WalletProvider";
import { api } from "@/lib/near";
import type { Mandate, Proposal } from "@/lib/types";
import { usePoll } from "./usePoll";

export function useMyMandates() {
  const { accountId } = useWallet();
  const isEvm = Boolean(accountId && /^0x[0-9a-fA-F]{40}$/.test(accountId));
  return usePoll<Mandate[]>(
    accountId ? `m:${accountId}` : null,
    () => (isEvm ? api.mandatesForEvm(accountId!) : api.mandatesFor(accountId!))
  );
}

/** Proposals for the given mandates, newest first. */
export function useProposalsFor(mandates: Mandate[] | null) {
  const ids = mandates?.map((m) => m.id) ?? [];
  const key = mandates ? `p:${ids.join(",")}` : null;
  return usePoll<Proposal[]>(key, async () => {
    if (ids.length === 0) return [];
    // A few at a time: one burst per rule is what trips public-RPC rate limits.
    const lists: Proposal[][] = [];
    for (let i = 0; i < ids.length; i += 3) {
      lists.push(...(await Promise.all(ids.slice(i, i + 3).map((id) => api.proposals(id, 50)))));
    }
    return lists.flat().sort((a, b) => b.id - a.id);
  });
}
