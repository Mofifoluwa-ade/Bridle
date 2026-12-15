"use client";

import { useWallet } from "@/components/app/WalletProvider";
import { CONFIG } from "@/lib/config";

/** The contract account is the admin (the same test the nav uses for the Admin page). */
export function useIsAdmin(): boolean {
  const { accountId } = useWallet();
  return !!accountId && accountId === CONFIG.contractId;
}
