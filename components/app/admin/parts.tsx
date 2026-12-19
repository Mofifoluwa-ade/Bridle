"use client";

import type { ReactNode } from "react";

/** Shared pieces of the owner Monitor page (NEAR and Stellar). */

/** A card's own heading: sentence case, set in the sans, never a mono caps label. */
export function CardTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink dark:text-white">{children}</h2>;
}

/** A heading that opens a group of cards. */
export function SectionHead({ title, lead, right }: { title: string; lead?: string; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 pt-3">
      <div className="min-w-0">
        <h2 className="text-[19px] font-semibold tracking-[-0.02em] text-ink dark:text-white">{title}</h2>
        {lead && <p className="mt-0.5 text-[13px] text-mute dark:text-dark-mute">{lead}</p>}
      </div>
      {right}
    </div>
  );
}

/** Up or down against the earlier window. The word carries the meaning, the colour backs it up. */
export function Change({ value, suffix = "" }: { value: number; suffix?: string }) {
  const up = value >= 0;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${
        up
          ? "border-accent/25 bg-accent-tint/50 text-accent dark:bg-accent-tint/10 dark:text-accent-dark"
          : "border-bad/25 bg-bad-tint/50 text-bad dark:bg-bad-tint/10 dark:text-[#FDA29B]"
      }`}
    >
      {up ? "Up" : "Down"} {Math.abs(value).toFixed(1)}%{suffix}
    </span>
  );
}

export function StatCard({
  title,
  sub,
  change,
  chart,
  stats,
}: {
  title: string;
  sub: string;
  change: number | null;
  chart: ReactNode;
  stats: [string, string][];
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-3xl border border-line bg-white dark:border-dark-border dark:bg-dark-card">
      <div className="p-5 pb-0 sm:p-6 sm:pb-0">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>{title}</CardTitle>
            <p className="mt-0.5 text-[13px] text-mute dark:text-dark-mute">{sub}</p>
          </div>
          {change !== null && <Change value={change} />}
        </div>
        <div className="mt-5">{chart}</div>
      </div>
      <dl className="mt-5 grid grid-cols-2 border-t border-line dark:border-dark-border">
        {stats.map(([k, v], i) => (
          <div
            key={k}
            className={`min-w-0 px-5 py-4 sm:px-6 ${i % 2 === 1 ? "border-l border-line dark:border-dark-border" : ""} ${i >= 2 ? "border-t border-line dark:border-dark-border" : ""}`}
          >
            <dt className="truncate text-xs text-mute dark:text-dark-mute">{k}</dt>
            <dd className="mt-1 truncate text-[22px] font-semibold leading-tight tracking-[-0.02em] text-ink tabular-nums dark:text-white">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Tile({ label, value, bad }: { label: string; value: number; bad?: boolean }) {
  return (
    <div
      className={`rounded-xl border px-3.5 py-3 ${
        bad ? "border-bad/30 bg-bad-tint/50 dark:bg-bad-tint/10" : "border-line bg-paper/60 dark:border-dark-border dark:bg-dark-bg/60"
      }`}
    >
      <p className="truncate text-xs text-mute dark:text-dark-mute">{label}</p>
      <p className={`mt-1 text-[26px] font-semibold leading-tight tracking-[-0.02em] tabular-nums ${bad ? "text-bad dark:text-[#FDA29B]" : "text-ink dark:text-white"}`}>
        {value}
      </p>
    </div>
  );
}

export function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="flex-none text-mute dark:text-dark-mute">{k}</dt>
      <dd className="min-w-0 text-right font-mono text-[13px] text-ink dark:text-white [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
