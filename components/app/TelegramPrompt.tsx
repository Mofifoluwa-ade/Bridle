"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useTelegram } from "@/hooks/useTelegram";

const KEY = "bridle:tg-prompt-dismissed";

/** A one-line nudge on the dashboard (NEAR or Stellar). Shows only when alerts are available, the owner has a rule, and Telegram is not connected for the wallet on that chain. */
export function TelegramPrompt({ hasRule }: { hasRule: boolean }) {
  const tg = useTelegram();
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    try {
      setDismissed(localStorage.getItem(KEY) === "1");
    } catch {
      setDismissed(false);
    }
  }, []);
  if (dismissed || !hasRule || tg.available !== true || tg.linked !== false) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-paper/60 px-4 py-3 text-[13.5px] dark:border-dark-border dark:bg-dark-card/60">
      <p className="text-ink dark:text-white">
        <span className="font-semibold">Get a Telegram message</span>{" "}
        {tg.who?.chain === "stellar" ? "each time your agent pays from your rules." : "when your agent needs a decision."}
      </p>
      <div className="flex items-center gap-2">
        <Link href="/app/settings#notifications" className="inline-flex min-h-11 items-center rounded-lg bg-ink px-3 text-xs font-semibold text-white hover:opacity-90 dark:bg-white dark:text-ink">
          Set up
        </Link>
        <button
          type="button"
          onClick={() => {
            setDismissed(true);
            try {
              localStorage.setItem(KEY, "1");
            } catch {}
          }}
          className="min-h-11 rounded-lg px-3 text-xs font-medium text-mute underline-offset-2 hover:text-ink hover:underline dark:text-dark-mute dark:hover:text-white"
          aria-label="Hide this"
        >
          Not now
        </button>
      </div>
    </div>
  );
}
