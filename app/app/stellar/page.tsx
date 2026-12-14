"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useRail } from "@/components/app/ChainRail";

/**
 * Old entry point for the Stellar rail. The chain is now picked in the
 * sidebar, so this switches the app to Stellar and opens the rule form.
 */
export default function StellarPage() {
  const { setRail, ready } = useRail();
  const router = useRouter();
  useEffect(() => {
    if (!ready) return;
    setRail("stellar");
    router.replace("/app/mandates/new");
  }, [ready, setRail, router]);
  return null;
}
