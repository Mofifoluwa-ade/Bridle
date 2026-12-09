"use client";

import { useEffect, useState } from "react";
import { allowDespiteSignal, getConsent, insightBlocked, onConsentChange, setConsent, type Consent } from "@/lib/insight/client";
import { countingOptedOut, setCountingOptOut } from "@/lib/track";

const btn =
  "mt-3 h-11 rounded-xl border border-line px-4 text-sm font-semibold text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover";

/** The visitor's two choices, on the privacy page: anonymous counting, and the opt-in visitor insight. */
export function CountingToggle() {
  const [off, setOff] = useState<boolean | null>(null);
  const [insight, setInsight] = useState<Consent>(null);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    setOff(countingOptedOut());
    setBlocked(insightBlocked());
    setInsight(getConsent());
    return onConsentChange(() => {
      setBlocked(insightBlocked());
      setInsight(getConsent());
    });
  }, []);

  if (off === null) return null;
  return (
    <div className="mt-10 grid max-w-3xl gap-4">
      <div className="rounded-2xl border border-line p-5 dark:border-dark-border">
        <h2 className="text-lg font-semibold text-ink dark:text-white">Anonymous counting</h2>
        <p className="mt-2 text-sm leading-7 text-mute dark:text-dark-mute">
          Anonymous counting is <strong className="text-ink dark:text-white">{off ? "off" : "on"}</strong> in this browser.
        </p>
        <button
          type="button"
          onClick={() => {
            setCountingOptOut(!off);
            setOff(!off);
          }}
          className={btn}
        >
          {off ? "Turn counting on" : "Turn counting off"}
        </button>
      </div>

      <div className="rounded-2xl border border-line p-5 dark:border-dark-border">
        <h2 className="text-lg font-semibold text-ink dark:text-white">Visitor insight</h2>
        <p className="mt-2 text-sm leading-7 text-mute dark:text-dark-mute">
          {blocked ? (
            <>Your browser sends Do Not Track or Global Privacy Control, so visitor insight is <strong className="text-ink dark:text-white">off</strong> unless you choose to allow it.</>
          ) : (
            <>
              Visitor insight is <strong className="text-ink dark:text-white">{insight === "yes" ? "on" : "off"}</strong> in this browser
              {insight === null ? " (you have not chosen yet)" : ""}. Turning it off deletes this browser&apos;s record and its cookie.
            </>
          )}
        </p>
        {blocked ? (
          <button type="button" onClick={allowDespiteSignal} className={btn}>
            Allow visitor insight anyway
          </button>
        ) : (
          <button type="button" onClick={() => setConsent(insight === "yes" ? "no" : "yes")} className={btn}>
            {insight === "yes" ? "Turn visitor insight off and delete my record" : "Allow visitor insight"}
          </button>
        )}
      </div>
    </div>
  );
}
