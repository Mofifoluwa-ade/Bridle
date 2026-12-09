"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  allowDespiteSignal,
  captureAttribution,
  getConsent,
  insightBlocked,
  insightVisit,
  onConsentChange,
  setConsent,
} from "@/lib/insight/client";

/**
 * Asks once whether Bridle may remember this browser and the wallet account it connects.
 * Nothing is stored or sent before "Allow". Hidden for visitors whose browser says Do Not Track.
 */
export function InsightBanner() {
  const path = usePathname();
  const [undecided, setUndecided] = useState(false);
  const [note, setNote] = useState(false);

  useEffect(() => {
    captureAttribution();
    try {
      setNote(insightBlocked() && !localStorage.getItem("bridle_insight_note"));
    } catch {}
    setUndecided(getConsent() === null);
    insightVisit();
    return onConsentChange(() => setUndecided(getConsent() === null));
  }, []);

  if (note && !path.startsWith("/api") && !path.startsWith("/app/admin")) {
    return (
      <section
        aria-label="Visitor insight"
        className="fixed inset-x-4 bottom-4 z-50 mx-auto max-w-xl rounded-2xl border border-line bg-white p-4 shadow-lg dark:border-dark-border dark:bg-dark-card sm:inset-x-auto sm:left-6"
      >
        <p className="text-[14px] leading-6 text-ink dark:text-white">
          Your browser sends Do Not Track or Global Privacy Control, so we set
          no cookie unless you choose to. Nothing about you is recorded. If you
          want to help us see which links bring wallets here, you can allow one
          first-party cookie anyway.{" "}
          <Link
            href="/privacy"
            className="inline-block py-2 underline underline-offset-2"
          >
            Details
          </Link>
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.setItem("bridle_insight_note", "1");
              } catch {}
              setNote(false);
            }}
            className="h-11 rounded-xl border border-line px-5 text-[14px] font-semibold text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover"
          >
            Got it
          </button>
          <button
            type="button"
            onClick={() => {
              try {
                localStorage.setItem("bridle_insight_note", "1");
              } catch {}
              setNote(false);
              allowDespiteSignal();
            }}
            className="h-11 rounded-xl px-4 text-[14px] font-semibold text-mute underline underline-offset-2 hover:text-ink dark:text-dark-mute dark:hover:text-white"
          >
            Allow anyway
          </button>
        </div>
      </section>
    );
  }

  if (!undecided || path.startsWith("/api") || path.startsWith("/app/admin"))
    return null;

  return (
    <section
      aria-label="Visitor insight"
      className="fixed inset-x-3 bottom-3 z-50 mx-auto flex max-w-3xl flex-col gap-3 rounded-2xl border border-line bg-white p-3.5 shadow-lg dark:border-dark-border dark:bg-dark-card sm:inset-x-auto sm:left-6 sm:flex-row sm:items-center sm:gap-4"
    >
      <p className="text-[13.5px] leading-5 text-ink dark:text-white">
        Allow one first-party cookie so we can see which links bring wallets
        here? No ads, no third parties.{" "}
        <Link
          href="/privacy"
          className="inline-block py-2 underline underline-offset-2"
        >
          Details
        </Link>
      </p>
      <div className="flex flex-none gap-2">
        <button
          type="button"
          onClick={() => setConsent("yes")}
          className="h-11 flex-1 rounded-xl bg-ink px-5 text-[14px] font-semibold text-white dark:bg-white dark:text-ink sm:flex-none"
        >
          Allow
        </button>
        <button
          type="button"
          onClick={() => setConsent("no")}
          className="h-11 flex-1 rounded-xl border border-line px-5 text-[14px] font-semibold text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover sm:flex-none"
        >
          No thanks
        </button>
      </div>
    </section>
  );
}
