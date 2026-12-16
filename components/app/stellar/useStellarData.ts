"use client";

import { useEffect, useState } from "react";
import { useStellarAddress } from "@/components/app/ChainRail";
import { usePoll } from "@/hooks/usePoll";
import type { StellarPolicyEvent } from "@/lib/stellar/events";
import { readMandates, recentStellarEvents, type StellarMandateView } from "@/lib/stellar/read";
import { SAVED_EVENT, savedMandateIds } from "@/lib/stellar/saved";
import { fetchStoredStellarEvents, mergeEvents } from "@/lib/stellar/historyClient";

/** Tracked mandate ids in this browser, kept in sync across components. */
export function useSavedMandateIds(): number[] {
  const [ids, setIds] = useState<number[]>([]);
  useEffect(() => {
    const sync = () => setIds(savedMandateIds());
    sync();
    window.addEventListener(SAVED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SAVED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return ids;
}

/** Tracked mandates plus the connected Stellar wallet account's own, live. */
export function useStellarMandates() {
  const ids = useSavedMandateIds();
  const address = useStellarAddress();
  const key = `stellar-mandates:${ids.join(",")}:${address ?? "-"}`;
  const live = usePoll<StellarMandateView[]>(key, () => readMandates({ ids, scanFor: address }), 30_000);
  return { ...live, address, trackedIds: ids };
}

/** Recent bridle_policy events (newest first), live. */
export function useStellarEvents() {
  return usePoll<StellarPolicyEvent[]>(
    "stellar-events",
    async () => {
      const [live, stored] = await Promise.all([
        recentStellarEvents({ appUrl: typeof window === "undefined" ? "" : window.location.origin }),
        fetchStoredStellarEvents({ limit: 300 }),
      ]);
      return mergeEvents(stored, live);
    },
    30_000,
  );
}
