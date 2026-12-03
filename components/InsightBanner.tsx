"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { captureAttribution, getConsent, insightVisit, onConsentChange, setConsent } from "@/lib/insight/client";

/**
 * Asks once whether Bridle may remember this browser and the wallet account it connects.
 * Nothing is stored or sent before "Allow". Hidden for visitors whose browser says Do Not Track.
 */
export function InsightBanner() {
  const path = usePathname();
  const [undecided, setUndecided] = useState(false);

  useEffect(() => {
    captureAttribution();
    setUndecided(getConsent() === null);
    insightVisit();
    return onConsentChange(() => setUndecided(getConsent() === null));
  }, []);

  if (!undecided || path.startsWith("/api") || path.startsWith("/app/admin")) return null;

  return (
    <section
      aria-label="Visitor insight"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl rounded-2xl border border-line bg-white p-4 shadow-lg dark:border-dark-border dark:bg-dark-card sm:inset-x-auto sm:left-6"
    >
      <p className="text-[14px] leading-6 text-ink dark:text-white">
        Help us see who uses Bridle? If you allow, we set one first-party cookie and note your wallet account and which link brought you here. No ads, no third parties.{" "}
        <Link href="/privacy" className="underline underline-offset-2">
          Details
        </Link>
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setConsent("yes")}
          className="h-11 rounded-xl bg-ink px-5 text-[14px] font-semibold text-white dark:bg-white dark:text-ink"
        >
          Allow
        </button>
        <button
          type="button"
          onClick={() => setConsent("no")}
          className="h-11 rounded-xl border border-line px-5 text-[14px] font-semibold text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover"
        >
          No thanks
        </button>
      </div>
    </section>
  );
}
