"use client";

import type { ReactNode } from "react";

/** Shared pieces of the owner Monitor page (NEAR and Stellar). */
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
    <div className="rounded-3xl border border-line bg-gradient-to-b from-accent-tint/70 via-white to-white p-5 shadow-xs dark:border-dark-border dark:from-accent-tint/10 dark:via-dark-card dark:to-dark-card sm:p-6">
      <h2 className="text-[17px] font-semibold text-ink dark:text-white">{title}</h2>
      <div className="mt-1 flex flex-wrap items-center gap-2 text-[14px] text-mute dark:text-dark-mute">
        {sub}
        {change !== null && (
          <span
            className={`rounded-full px-2 py-0.5 font-mono text-[12px] font-semibold ${
              change >= 0 ? "bg-accent-tint text-accent dark:bg-accent-tint/15 dark:text-accent-dark" : "bg-red-50 text-bad dark:bg-red-500/10"
            }`}
          >
            {change >= 0 ? "↑" : "↓"} {Math.abs(change).toFixed(1)}%
          </span>
        )}
      </div>
      <div className="mt-5">{chart}</div>
      <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5">
        {stats.map(([k, v]) => (
          <div key={k} className="min-w-0">
            <p className="font-mono text-[11px] uppercase tracking-label text-mute dark:text-dark-mute">{k}</p>
            <p className="mt-1 truncate text-[24px] font-light tracking-tight text-ink dark:text-white">{v}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Tile({ label, value, bad }: { label: string; value: number; bad?: boolean }) {
  return (
    <div className={`rounded-2xl border p-3.5 ${bad ? "border-bad/30 bg-red-50 dark:bg-red-500/10" : "border-line bg-paper/60 dark:border-dark-border dark:bg-dark-bg/60"}`}>
      <p className="font-mono text-[11px] uppercase tracking-label text-mute dark:text-dark-mute">{label}</p>
      <p className={`mt-1 text-[28px] font-semibold ${bad ? "text-bad" : "text-ink dark:text-white"}`}>{value}</p>
    </div>
  );
}

export function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="flex-none text-mute dark:text-dark-mute">{k}</dt>
      <dd className="min-w-0 text-right font-mono text-[13px] text-ink dark:text-white [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
