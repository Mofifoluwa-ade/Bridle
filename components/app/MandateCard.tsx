"use client";

import Link from "next/link";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { useRuleName } from "@/hooks/useRuleName";
import { duration, formatNear, money, nsToMs, spentToday, unitOfMandate } from "@/lib/format";
import type { Mandate } from "@/lib/types";
import { Card, Label, Pill } from "./ui";

export function MandateStatePill({ m, now }: { m: Mandate; now: number }) {
  if (m.state === "Revoked") return <Pill tone="bad">Stopped</Pill>;
  if (nsToMs(m.expires_at) <= now) return <Pill>Expired</Pill>;
  if (BigInt(m.bond_posted) < BigInt(m.bond))
    return <Pill tone="warn">Needs deposit</Pill>;
  return <Pill tone="ok">Active</Pill>;
}

/** Remaining daily budget, as a bar. */
export function Budget({ m, now }: { m: Mandate; now: number }) {
  const unit = unitOfMandate(m);
  const ended = m.state === "Revoked" || nsToMs(m.expires_at) <= now;
  const cap = BigInt(m.daily_cap);
  const spent = spentToday(m);
  const pct =
    cap === BigInt(0) ? 0 : Number((spent * BigInt(1000)) / cap) / 10;
  return (
    <div>
      <div className="flex items-baseline justify-between text-ink dark:text-white">
        <span className="font-mono text-[15px] font-medium">{money(spent, unit)}</span>
        <span className="text-[13px] text-mute dark:text-dark-mute">
          {ended
            ? `${m.state === "Revoked" ? "Stopped" : "Expired"}: nothing more can be spent`
            : `of ${money(cap, unit)} allowed today`}
        </span>
      </div>
      <div
        className={`mt-2 h-2 overflow-hidden rounded-full border border-line dark:border-dark-border ${ended ? "" : "bg-paper dark:bg-dark-bg"}`}
        role="progressbar"
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Daily budget used"
      >
        <div
          className={`h-full rounded-full transition-all duration-300 ${ended ? "bg-mute/35 dark:bg-dark-mute/40" : "bg-accent dark:bg-[#46D9A4]"}`}
          style={{ width: ended ? "100%" : `${Math.min(100, pct)}%` }}
        />
      </div>
    </div>
  );
}

/** A plain-language view of the controls that decide whether a payment proceeds. */
export function MandatePolicySummary({ m, now }: { m: Mandate; now: number }) {
  const unit = unitOfMandate(m);
  const cap = BigInt(m.daily_cap);
  const spent = spentToday(m);
  // An expired or stopped rule cannot pay anything, whatever its daily cap.
  const ended = m.state === "Revoked" || nsToMs(m.expires_at) <= now;
  const remaining = ended ? BigInt(0) : cap > spent ? cap - spent : BigInt(0);
  // The bar shows what is left today, matching its "Available today" label:
  // full when nothing has been spent, empty once the daily cap is used up.
  const pct = cap === BigInt(0) ? 0 : Number((remaining * BigInt(1000)) / cap) / 10;

  return (
    <div className="mt-4 rounded-xl border border-line dark:border-dark-border bg-paper/60 dark:bg-dark-bg/50 p-3.5">
      <div className="flex items-center justify-between gap-3">
        <span className="text-[11px] font-medium text-mute dark:text-dark-mute">Available today</span>
        <span className={`font-mono text-[12px] font-semibold ${ended ? "text-mute dark:text-dark-mute" : "text-ink dark:text-white"}`}>
          {ended ? `${money(remaining, unit)} · ${m.state === "Revoked" ? "stopped" : "expired"}` : money(remaining, unit)}
        </span>
      </div>
      <div className={`mt-2 h-2 overflow-hidden rounded-full border border-line dark:border-dark-border ${ended ? "" : "bg-white dark:bg-dark-card"}`} role="progressbar" aria-valuenow={Math.min(100, Math.round(pct))} aria-valuemin={0} aria-valuemax={100} aria-label="Daily allowance left">
        {/* An ended rule gets a solid grey bar, so it reads as switched off rather than empty. */}
        <div
          className={`h-full rounded-full ${ended ? "bg-mute/35 dark:bg-dark-mute/40" : "bg-accent dark:bg-[#46D9A4]"}`}
          style={{ width: ended ? "100%" : `${Math.min(100, pct)}%` }}
        />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 text-[11px]">
        <div>
          <p className="text-mute dark:text-dark-mute">Per payment</p>
          <p className="mt-0.5 font-mono font-medium text-ink dark:text-white">Up to {money(m.per_tx_cap, unit)}</p>
        </div>
        <div>
          <p className="text-mute dark:text-dark-mute">Pause above</p>
          <p className="mt-0.5 font-mono font-medium text-ink dark:text-white">Above {money(m.cooling_threshold, unit)}</p>
        </div>
      </div>
      <p className="mt-2 text-[10.5px] leading-relaxed text-mute dark:text-dark-mute">
        Payments must go to an approved recipient. Requests above the threshold pause for the {duration(m.challenge_window_s)} review window.
      </p>
    </div>
  );
}

export function MandateCard({
  m,
  now,
  viewer,
  compact = false,
}: {
  m: Mandate;
  now: number;
  viewer: string;
  compact?: boolean;
}) {
  const isAdmin = useIsAdmin();
  const name = useRuleName(m.id);
  return (
    <Link href={`/app/mandates/${m.id}`} className="block group">
      <Card
        className={`${
          compact ? "p-4 sm:p-5 rounded-2xl" : "p-6 sm:p-7"
        } transition-all duration-200 hover:border-rule dark:hover:border-dark-mute hover:shadow-md`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <Label>{isAdmin ? `Rule #${m.id}` : "Spending rule"}</Label>
            <p className={`mt-1 text-[14.5px] sm:text-[15px] font-semibold text-ink dark:text-white truncate max-w-[200px] sm:max-w-[280px] ${name ? "" : "font-mono"}`}>
              {name || m.agent}
            </p>
            {name && <p className="font-mono text-[11.5px] text-mute dark:text-dark-mute truncate max-w-[200px] sm:max-w-[280px]">{m.agent}</p>}
            <p className="text-[12px] text-mute dark:text-dark-mute">
              {viewer === m.owner ? "Your rule" : "Assigned to your agent"}
            </p>
          </div>
          <MandateStatePill m={m} now={now} />
        </div>

        <div className={compact ? "mt-3" : "mt-5"}>
          <MandatePolicySummary m={m} now={now} />
        </div>

        <dl
          className={`${
            compact ? "mt-3.5 pt-3 text-[12.5px]" : "mt-6 pt-4 text-[13.5px]"
          } grid grid-cols-3 gap-2 border-t border-line dark:border-dark-border`}
        >
          <div>
            <dt className="text-mute dark:text-dark-mute text-[11px]">Review delay</dt>
            <dd className="mt-0.5 font-mono font-medium text-ink dark:text-white">
              {duration(m.challenge_window_s)}
            </dd>
          </div>
        </dl>

        <p className={`${compact ? "mt-2.5 text-[11.5px]" : "mt-4 text-[12.5px]"} text-mute dark:text-dark-mute truncate`}>
          Deposit: {formatNear(m.bond_posted)} of {formatNear(m.bond)} •{" "}
          {m.chains.join(" + ")}
        </p>
      </Card>
    </Link>
  );
}
