"use client";

import { CONFIG } from "@/lib/config";
import { pauseState, type PauseState } from "@/lib/near";
import { stellarPauseState } from "@/lib/stellar/read";
import { usePoll } from "./usePoll";

/** The NEAR contract's emergency pause, checked every minute. Null while unknown. */
export function usePaused(enabled = true): PauseState | null {
  const live = usePoll<PauseState>(enabled && CONFIG.contractId ? "near-paused" : null, pauseState, 60_000);
  return live.data;
}

/** The Stellar contract's emergency pause, checked every minute. Null while unknown. */
export function useStellarPaused(enabled = true): PauseState | null {
  const live = usePoll<PauseState>(enabled ? "stellar-paused" : null, stellarPauseState, 60_000);
  return live.data;
}
