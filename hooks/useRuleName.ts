"use client";

import { useEffect, useState } from "react";
import { useWallet } from "@/components/app/WalletProvider";
import { RULE_NAMES_EVENT, getRuleName, syncRuleNames } from "@/lib/ruleNames";

/** A rule's saved name: this browser's copy first, then the wallet's saved names from the server. */
export function useRuleName(id: number): string {
  const { nearAccountId } = useWallet();
  const [name, setName] = useState("");
  useEffect(() => {
    const read = () => setName(getRuleName(id, nearAccountId));
    read();
    let alive = true;
    if (nearAccountId) void syncRuleNames(nearAccountId).then(() => alive && read());
    window.addEventListener(RULE_NAMES_EVENT, read);
    return () => {
      alive = false;
      window.removeEventListener(RULE_NAMES_EVENT, read);
    };
  }, [id, nearAccountId]);
  return name;
}
