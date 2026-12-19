"use client";

import Link from "next/link";
import { useState } from "react";
import { AreaChart, ChartNote } from "@/components/app/charts";
import { Card, Empty, Skeleton } from "@/components/app/ui";
import { CardTitle, Row, StatCard, Tile } from "@/components/app/admin/parts";
import { STATUS_TONE, StellarEventRow } from "@/components/app/stellar/StellarParts";
import { useStellarPaused } from "@/hooks/usePaused";
import { useXlmPrice } from "@/hooks/useXlmBalance";
import type { Live } from "@/hooks/usePoll";
import { bucketDaily, cumulativeDaily, sum, windowChange } from "@/lib/adminStats";
import { shortAddr, timeAgo } from "@/lib/format";
import { STELLAR } from "@/lib/stellar/config";
import { stellarStats, xlmNumber, type StellarOverview } from "@/lib/stellar/admin";
import { formatStroops } from "@/lib/stellar/events";
import type { MandateStatus, StellarMandateView } from "@/lib/stellar/read";

const DAYS = 7;
const TONE_BAR = { ok: "bg-accent dark:bg-accent-dark", warn: "bg-warn", bad: "bg-bad", neutral: "bg-dim dark:bg-dark-dim" } as const;
const STATUS_ORDER: MandateStatus[] = ["Active", "Unfunded", "Frozen", "Spent", "Expired", "Revoked"];

export const xlmText = (v: bigint) => `${formatStroops(v.toString())} XLM`;
export function usdOf(xlm: number, price: number | null): string | null {
  if (price === null) return null;
  const usd = xlm * price;
  return usd >= 1000 ? `$${(usd / 1000).toFixed(1)}K` : `$${usd.toFixed(2)}`;
}

/** The Stellar half of the Monitor: rules in bridle_policy and recent contract activity. */
export function StellarMonitor({ live }: { live: Live<StellarOverview> }) {
  const price = useXlmPrice();
  const paused = useStellarPaused();
  const d = live.data;
  if (!d) {
    return live.error ? (
      <Card className="p-5 sm:p-6">
        <Empty title="Could not load Stellar">{live.error}</Empty>
      </Card>
    ) : (
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[340px]" />
        ))}
      </div>
    );
  }

  const now = Date.now();
  const s = stellarStats(d);
  const attention = uniqueRules([...s.attention.unfunded, ...s.attention.lowEscrow, ...s.attention.expiringSoon]);
  const xlmCount = (v: number) => `${v >= 1000 ? `${(v / 1000).toFixed(1)}K` : v.toFixed(v % 1 ? 2 : 0)} XLM`;
  const count = (v: number) => String(Math.round(v));
  const statusMax = Math.max(1, ...STATUS_ORDER.map((k) => s.byStatus[k]));
  const withUsd = (v: bigint) => {
    const usd = usdOf(xlmNumber(v), price);
    return usd ? `${xlmText(v)} ≈ ${usd}` : xlmText(v);
  };

  return (
    <div className="space-y-5">
      {d.truncated && <p className="text-xs text-mute dark:text-dark-mute">Showing the first {d.mandates.length} rules.</p>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-xs text-mute dark:text-dark-mute">
          <span className={`h-1.5 w-1.5 flex-none rounded-full ${live.error ? "bg-bad" : "bg-accent dark:bg-accent-dark"}`} aria-hidden />
          {live.error
            ? "Showing the last good data. Refresh failed."
            : live.updatedAt
              ? `Live from the Stellar contract · updated ${timeAgo(live.updatedAt, now)}`
              : "Loading contract data…"}
        </span>
        <button
          type="button"
          onClick={live.refresh}
          disabled={live.loading}
          className="h-9 rounded-xl border border-line px-3.5 text-[13px] font-semibold text-ink hover:bg-paper disabled:opacity-50 dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover"
        >
          {live.loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3 p-5 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <CardTitle>Needs attention</CardTitle>
            {attention.length > 0 ? (
              <span className="rounded-full border border-warn/30 bg-warn-tint/50 px-2 py-0.5 text-xs font-semibold text-warn dark:bg-warn-tint/10 dark:text-[#FDB022]">{attention.length} open</span>
            ) : (
              <span className="rounded-full border border-accent/25 bg-accent-tint/50 px-2 py-0.5 text-xs font-semibold text-accent dark:bg-accent-tint/10 dark:text-[#46D9A4]">All clear</span>
            )}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Tile label="Unfunded" value={s.attention.unfunded.length} />
            <Tile label="Low escrow" value={s.attention.lowEscrow.length} bad={s.attention.lowEscrow.length > 0} />
            <Tile label="Expiring in 3 days" value={s.attention.expiringSoon.length} />
          </div>
          {attention.length > 0 ? (
            <ul className="mt-4 divide-y divide-line dark:divide-dark-border">
              {attention.slice(0, 6).map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 py-2.5 text-[14px]">
                  <Link href={`/app/mandates/new?mandate=${m.id}#manage`} className="font-medium text-ink hover:underline dark:text-white">
                    Rule #{m.id} · {xlmText(m.totalCap)} cap
                  </Link>
                  <span className="text-right text-mute dark:text-dark-mute">{reasonFor(m, s)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-[14px] text-mute dark:text-dark-mute">Every active rule has escrow to pay from, and none expire in the next 3 days.</p>
          )}
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-[13.5px] font-semibold dark:border-dark-border">
            <Link href="/app/mandates" className="text-accent hover:underline dark:text-[#46D9A4]">
              Browse rules →
            </Link>
          </div>
        </Card>

        <Card className="lg:col-span-2 p-5 sm:p-6">
          <CardTitle>Contract</CardTitle>
          <dl className="mt-3 divide-y divide-line text-[14px] dark:divide-dark-border">
            <Row k="Contract">{shortAddr(STELLAR.policyContract, 10, 6)}</Row>
            <Row k="Network">Stellar testnet</Row>
            <Row k="Held in escrow">{withUsd(s.escrow)}</Row>
            <Row k="Owners · agents">{`${s.owners} · ${s.agents}`}</Row>
            <Row k="Latest ledger">{d.latestLedger ?? "unavailable"}</Row>
            <Row k="Emergency pause">
              {paused === "on" ? (
                <span className="font-semibold text-bad">On: payments, deposits and new rules are stopped</span>
              ) : paused === "off" ? (
                "Off"
              ) : paused === "unsupported" ? (
                "Not in this contract version"
              ) : (
                "unavailable"
              )}
            </Row>
          </dl>
          <a
            href={STELLAR.explorerContract(STELLAR.policyContract)}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1 text-[13.5px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
          >
            View contract on explorer ↗
          </a>
        </Card>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <StatCard
          title="Payments"
          sub={`Sent by agents, last ${DAYS} days`}
          change={windowChange(s.payments, 3)}
          chart={
            <AreaChart
              step
              series={[{ label: "Payments", data: bucketDaily(s.payments, DAYS), color: "text-accent dark:text-accent-dark", dot: "bg-accent dark:bg-accent-dark" }]}
              format={count}
            />
          }
          stats={[
            [`Last ${d.activityDays || DAYS} days`, String(s.payments.length)],
            ["Approvals given", String(s.approvals)],
            ["Largest payment", xlmText(s.largestPayment)],
            ["Revoked rules", String(s.revokes)],
          ]}
        />
        <StatCard
          title="Money moved"
          sub="XLM paid out, running total"
          change={windowChange(s.paid, 3)}
          chart={
            <AreaChart
              series={[{ label: "Paid", data: cumulativeDaily(s.paid, DAYS), color: "text-accent dark:text-accent-dark", dot: "bg-accent dark:bg-accent-dark" }]}
              format={xlmCount}
              extra={(i) => {
                const day = bucketDaily(s.paid, DAYS)[i].v;
                return day > 0 ? { label: "That day", value: xlmCount(day) } : null;
              }}
            />
          }
          stats={[
            ["Paid since launch", xlmText(s.spent)],
            ["At market rate", usdOf(xlmNumber(s.spent), price) ?? "—"],
            ["Deposited lately", xlmText(s.deposits)],
            ["Withdrawn lately", xlmText(s.withdrawals)],
          ]}
        />
        <StatCard
          title="Rules"
          sub="Created, running total"
          change={windowChange(s.created, 3)}
          chart={
            <AreaChart
              step
              series={[{ label: "Rules created", data: cumulativeDaily(s.created, DAYS), color: "text-ink dark:text-white", dot: "bg-ink dark:bg-white" }]}
              format={count}
              extra={(i) => {
                const day = bucketDaily(s.created, DAYS)[i].v;
                return day > 0 ? { label: "New that day", value: String(day) } : null;
              }}
            />
          }
          stats={[
            ["Since launch", String(s.rules)],
            ["Active now", String(s.byStatus.Active)],
            ["Waiting for a deposit", String(s.byStatus.Unfunded)],
            [`Last ${DAYS} days`, String(sum(s.created))],
          ]}
        />
      </div>
      {d.activityError ? (
        <p className="text-xs text-warn">Recent activity could not be read from Stellar, so the charts are empty. Rule numbers above are still live.</p>
      ) : (
        <ChartNote>
          {d.activityDays > 7
            ? `Activity comes from Bridle's saved history of the contract (${d.activityDays} days). The charts show the last ${DAYS} days.`
            : `Stellar keeps about a week of contract activity, so these charts cover the last ${d.activityDays} days. Totals since launch come from the rules themselves.`}
        </ChartNote>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2 p-5 sm:p-6">
          <CardTitle>Rules by status</CardTitle>
          <ul className="mt-4 space-y-4">
            {STATUS_ORDER.map((k) => (
              <li key={k}>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[14px] font-medium text-ink dark:text-white">{k}</span>
                  <span className="font-mono text-[13px] text-mute dark:text-dark-mute">{s.byStatus[k]}</span>
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-line/70 dark:bg-dark-border">
                  <div className={`h-full rounded-full ${TONE_BAR[STATUS_TONE[k]]}`} style={{ width: `${(s.byStatus[k] / statusMax) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <LatestActivity overview={d} />
      </div>
    </div>
  );
}

const PAGE = 15;

function LatestActivity({ overview }: { overview: StellarOverview }) {
  const [shown, setShown] = useState(PAGE);
  const rows = overview.events.slice(0, shown);
  return (
    <Card className="lg:col-span-3 p-5 sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <CardTitle>Latest activity</CardTitle>
        {overview.events.length > 0 && (
          <span className="font-mono text-[12px] text-mute dark:text-dark-mute">
            {rows.length} of {overview.events.length}
          </span>
        )}
      </div>
      {rows.length === 0 ? (
        <p className="mt-4 text-[14px] text-mute dark:text-dark-mute">No contract activity in the last {overview.activityDays || 1} days.</p>
      ) : (
        <ul className="mt-3 max-h-[560px] divide-y divide-line overflow-y-auto overscroll-contain pr-1 dark:divide-dark-border">
          {rows.map((ev) => (
            <StellarEventRow key={ev.id} ev={ev} />
          ))}
        </ul>
      )}
      {overview.events.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-3 text-[13.5px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
        >
          Show more
        </button>
      )}
    </Card>
  );
}

function uniqueRules(list: StellarMandateView[]) {
  const seen = new Set<number>();
  return list.filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
}

function reasonFor(m: StellarMandateView, s: ReturnType<typeof stellarStats>) {
  if (s.attention.unfunded.includes(m)) return "no escrow yet";
  if (s.attention.lowEscrow.includes(m)) return `escrow ${xlmText(m.escrow ?? 0n)}, below one payment`;
  return "expires within 3 days";
}
