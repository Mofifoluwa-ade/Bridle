"use client";

import Link from "next/link";
import { notFound } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AreaChart, ChartNote, Funnel, StackedBars } from "@/components/app/charts";
import { Card, Empty, PageHeader, Skeleton, STATUS, StatusPill } from "@/components/app/ui";
import { AdminUnlock } from "@/components/app/AdminUnlock";
import { CardTitle, Change, Row, SectionHead, StatCard, Tile } from "@/components/app/admin/parts";
import { watchPass } from "@/lib/adminPass";
import { PeopleInsight } from "@/components/app/PeopleInsight";
import { McpCallers } from "@/components/app/McpCallers";
import { useWallet } from "@/components/app/WalletProvider";
import { usePoll, type Live } from "@/hooks/usePoll";
import { useRail } from "@/components/app/ChainRail";
import { ChainLogo } from "@/components/ChainLogo";
import { StellarMonitor } from "@/components/app/admin/StellarMonitor";
import { Overview } from "@/components/app/admin/Overview";
import { useNearPrice } from "@/hooks/useNearBalance";
import { useXlmPrice } from "@/hooks/useXlmBalance";
import { STELLAR } from "@/lib/stellar/config";
import { isStellarAdmin, loadStellarOverview, stellarStats, xlmNumber, type StellarOverview } from "@/lib/stellar/admin";
import type { Rail } from "@/lib/rail";
import {
  STUCK_SIGNING_MS,
  bucketDaily,
  cumulativeDaily,
  outcomeBuckets,
  executableMs,
  paymentEvents,
  proposalMs,
  ruleEvents,
  sum,
  volumeEvents,
  windowChange,
} from "@/lib/adminStats";
import { CONFIG } from "@/lib/config";
import { amountOf, formatNear, shortAddr, timeAgo } from "@/lib/format";
import { api, contractBalance, pauseState } from "@/lib/near";
import { fetchStats, trackingConfigured, type DailyRow, type TrackEvent } from "@/lib/track";
import { DAY_MS, dayStart, type DayPoint } from "@/lib/adminStats";
import type { Mandate, Proposal, ProposalStatus } from "@/lib/types";

const MAX_PROPOSALS = 1000;
const MAX_MANDATES = 300;

/** Outcome bars follow each status's own tone, so Blocked/Flagged do not look like Sent. */
const TONE_BAR: Record<(typeof STATUS)[ProposalStatus]["tone"], string> = {
  ok: "bg-accent dark:bg-accent-dark",
  warn: "bg-warn",
  bad: "bg-bad",
  neutral: "bg-dim dark:bg-dark-dim",
};

async function loadAll() {
  const counts = await api.counts();
  const proposals: Proposal[] = [];
  for (let from = 0; from < Math.min(counts.proposals, MAX_PROPOSALS); from += 100) {
    const page = await api.proposalsPage(from, 100);
    proposals.push(...page);
    if (page.length < 100) break;
  }
  const ids = Array.from({ length: Math.min(counts.mandates, MAX_MANDATES) }, (_, i) => counts.mandates - i);
  const mandates: Mandate[] = [];
  for (let i = 0; i < ids.length; i += 20) {
    const got = await Promise.all(ids.slice(i, i + 20).map((id) => api.mandate(id).catch(() => null)));
    mandates.push(...got.filter((m): m is Mandate => !!m));
  }
  const [config, balance, paused] = await Promise.all([
    api.config().catch(() => null),
    contractBalance().catch(() => null),
    pauseState().catch(() => null),
  ]);
  return { counts, proposals, mandates, config, balance, paused, truncated: counts.proposals > MAX_PROPOSALS };
}

type NearData = Awaited<ReturnType<typeof loadAll>>;

export default function Admin() {
  const { accountId, ready } = useWallet();
  const { rail, stellarWalletState } = useRail();
  const nearAdmin = ready && !!CONFIG.contractId && accountId === CONFIG.contractId;
  const stellarAdmin = stellarWalletState.status === "connected" && isStellarAdmin(stellarWalletState.address);
  // The Stellar wallet is only restored on the Stellar rail; wait for it there.
  const stellarPending = rail === "stellar" && stellarWalletState.status === "unknown";
  // Everyone except the NEAR contract account and the Stellar deployer gets the
  // ordinary 404, as if the page did not exist. Wait for wallets to restore first
  // so the owner is not turned away on a slow load.
  if (ready && !nearAdmin && !stellarAdmin && !stellarPending) notFound();
  if (!nearAdmin && !stellarAdmin) {
    return (
      <div className="grid gap-4 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[340px]" />
        ))}
      </div>
    );
  }
  return (
    <>
      <PageHeader title="Monitor" lead="How Bridle is doing on-chain: activity, money moved, and anything that needs attention." />
      <Monitor />
    </>
  );
}

function Monitor() {
  const { rail } = useRail();
  const [chain, setChain] = useState<Rail>(rail);
  useEffect(() => setChain(rail), [rail]);
  const near = usePoll(CONFIG.contractId ? "admin" : null, loadAll, 30_000);
  const stellar = usePoll(STELLAR.enabled ? "admin-stellar" : null, () => loadStellarOverview(), 60_000);
  const tabs: { id: Rail; label: string }[] = [
    { id: "near", label: "NEAR" },
    ...(STELLAR.enabled ? [{ id: "stellar" as const, label: "Stellar" }] : []),
  ];
  const tabBar =
    tabs.length > 1 ? (
      <div role="tablist" aria-label="Chain" className="inline-flex rounded-xl border border-line bg-white p-1 dark:border-dark-border dark:bg-dark-card">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={chain === t.id}
            onClick={() => setChain(t.id)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${
              chain === t.id ? "bg-ink text-white dark:bg-white dark:text-ink" : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
            }`}
          >
            <ChainLogo chain={t.id} size={14} label={false} />
            {t.label}
          </button>
        ))}
      </div>
    ) : null;
  return (
    <div className="space-y-5">
      <AllChains
        near={{ data: near.data, error: near.error, off: !CONFIG.contractId }}
        stellar={{ data: stellar.data, error: stellar.error, off: false }}
      />

      <SectionHead title="By chain" lead="Live contract data, one chain at a time." right={tabBar} />
      {chain === "stellar" ? (
        <StellarMonitor live={stellar} />
      ) : CONFIG.contractId ? (
        <Body live={near} />
      ) : (
        <Card className="p-5 sm:p-6">
          <Empty title="NEAR is not connected">This version of Bridle has no NEAR contract configured.</Empty>
        </Card>
      )}

      <SectionHead title="Visitors and people" lead="Anonymous counts and opted-in accounts. Unlock with your owner passphrase." />
      <AdminUnlock />
      <Visitors />
      <McpCallers />
      {near.data && <PeopleInsight mandates={near.data.mandates} proposals={near.data.proposals} />}

      <SectionHead title="Across Bridle" lead="Claim links, passkeys, recent changes and what is left to do." />
      <Overview />
    </div>
  );
}

/** One line per chain, plus a total, so the whole of Bridle reads at a glance. */
type ChainLoad<T> = { data: T | null; error: string | null; off: boolean };

function AllChains({ near: nearLoad, stellar: stellarLoad }: { near: ChainLoad<NearData>; stellar: ChainLoad<StellarOverview> }) {
  const near = nearLoad.data;
  const stellar = stellarLoad.data;
  const { price: nearPrice } = useNearPrice();
  const xlmPrice = useXlmPrice();
  const nowMs = Date.now();
  const n = near
    ? (() => {
        const usdc = sum(volumeEvents(near.proposals, "USD"));
        const nearVol = sum(volumeEvents(near.proposals, "NEAR"));
        const stuck = near.proposals.filter((p) => p.status === "Signing" && nowMs - executableMs(p) > STUCK_SIGNING_MS).length;
        const open = near.proposals.filter((p) => p.status === "Waiting" || p.status === "Ready" || p.status === "Flagged").length;
        return {
          rules: near.counts.mandates,
          active: near.mandates.filter((m) => m.state === "Active" && BigInt(m.expires_at) / 1_000_000n > BigInt(nowMs)).length,
          payments: near.proposals.filter((p) => p.status === "Executed").length,
          usd: nearPrice === null && nearVol > 0 ? null : usdc + nearVol * (nearPrice ?? 0),
          native: `${usdc.toFixed(2)} USDC${nearVol > 0 ? ` + ${nearVol.toFixed(2)} NEAR` : ""}`,
          attention: stuck + open,
        };
      })()
    : null;
  const st = stellar
    ? (() => {
        const s = stellarStats(stellar);
        const ids = new Set([...s.attention.unfunded, ...s.attention.lowEscrow, ...s.attention.expiringSoon].map((m) => m.id));
        const paid = xlmNumber(s.spent);
        return {
          rules: s.rules,
          active: s.byStatus.Active,
          payments: s.payments.length,
          usd: xlmPrice === null ? (paid > 0 ? null : 0) : paid * xlmPrice,
          native: `${paid.toLocaleString("en-US", { maximumFractionDigits: 2 })} XLM`,
          attention: ids.size,
        };
      })()
    : null;
  const rows = [
    { chain: "near" as const, name: "NEAR", d: n, load: nearLoad },
    ...(STELLAR.enabled ? [{ chain: "stellar" as const, name: "Stellar", d: st, load: stellarLoad }] : []),
  ];
  // Totals wait only for chains that are still loading; a chain that is off or failed counts as nothing.
  const pending = rows.some((r) => !r.d && !r.load.off && !r.load.error);
  const total = (k: "rules" | "active" | "payments" | "attention") => rows.reduce((a, r) => a + (r.d ? r.d[k] : 0), 0);
  const allLoaded = !pending;
  const totalUsd = rows.some((r) => r.d && r.d.usd === null) ? null : rows.reduce((a, r) => a + (r.d?.usd ?? 0), 0);
  const usd = (v: number | null) => (v === null ? "—" : v >= 1000 ? `$${(v / 1000).toFixed(1)}K` : `$${v.toFixed(2)}`);
  const cell = "px-5 py-3 text-right font-mono text-[13px] tabular-nums text-ink dark:text-white";
  const head = "px-5 py-2.5 text-xs font-medium text-mute dark:text-dark-mute";
  const kpis: { k: string; v: string; warn?: boolean; title?: string }[] = [
    { k: "Rules", v: allLoaded ? String(total("rules")) : "…" },
    { k: "Active now", v: allLoaded ? String(total("active")) : "…" },
    { k: "Payments sent", v: allLoaded ? String(total("payments")) : "…" },
    { k: "Money moved", v: allLoaded ? usd(totalUsd) : "…" },
    { k: "Needs attention", v: allLoaded ? String(total("attention")) : "…", warn: allLoaded && total("attention") > 0 },
  ];
  return (
    <section className="overflow-hidden rounded-3xl border border-line bg-white dark:border-dark-border dark:bg-dark-card" aria-labelledby="all-chains">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-5 sm:px-6">
        <h2 id="all-chains" className="text-[15px] font-semibold tracking-[-0.01em] text-ink dark:text-white">
          All chains
        </h2>
        <span className="text-xs text-mute dark:text-dark-mute">Money at market rate. Testnet tokens.</span>
      </div>
      <dl className="mt-4 grid grid-cols-2 border-t border-line dark:border-dark-border sm:grid-cols-5">
        {kpis.map((x, idx) => (
          <div
            key={x.k}
            className={`min-w-0 px-5 py-4 sm:px-6 sm:py-5 ${idx > 0 ? "sm:border-l" : ""} ${idx % 2 === 1 ? "border-l" : ""} ${idx >= 2 ? "border-t sm:border-t-0" : ""} border-line dark:border-dark-border ${idx === 4 ? "col-span-2 sm:col-span-1" : ""}`}
          >
            <dt className="truncate text-xs text-mute dark:text-dark-mute">{x.k}</dt>
            <dd className={`mt-1 truncate text-[28px] font-semibold leading-tight tracking-[-0.03em] tabular-nums ${x.warn ? "text-warn dark:text-[#FDB022]" : "text-ink dark:text-white"}`}>
              {x.v}
            </dd>
          </div>
        ))}
      </dl>
      <div className="overflow-x-auto border-t border-line bg-paper/50 dark:border-dark-border dark:bg-dark-bg/40">
        <table className="w-full min-w-[560px] border-collapse">
          <thead>
            <tr className="border-b border-line dark:border-dark-border">
              <th className={`${head} text-left`}>Chain</th>
              <th className={`${head} text-right`}>Rules</th>
              <th className={`${head} text-right`}>Active</th>
              <th className={`${head} text-right`}>Payments sent</th>
              <th className={`${head} text-right`}>Money moved</th>
              <th className={`${head} text-right`}>Needs attention</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line dark:divide-dark-border">
            {rows.map((r) => (
              <tr key={r.chain}>
                <td className="px-5 py-3 text-[14px] font-medium text-ink dark:text-white">
                  <span className="inline-flex items-center gap-2">
                    <ChainLogo chain={r.chain} size={16} label={false} />
                    {r.name}
                  </span>
                </td>
                {r.d ? (
                  <>
                    <td className={cell}>{r.d.rules}</td>
                    <td className={cell}>{r.d.active}</td>
                    <td className={cell}>
                      {r.d.payments}
                      {r.chain === "stellar" && <span className="text-mute dark:text-dark-mute">*</span>}
                    </td>
                    <td className={cell} title={r.d.native}>
                      {usd(r.d.usd)}
                    </td>
                    <td className={`${cell} ${r.d.attention > 0 ? "!text-warn dark:!text-[#FDB022]" : ""}`}>{r.d.attention}</td>
                  </>
                ) : (
                  <td colSpan={5} className="px-5 py-3 text-right text-[13px] text-mute dark:text-dark-mute">
                    {r.load.off ? "Not set up" : r.load.error ? "Could not load" : "Loading…"}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {STELLAR.enabled && (
        <p className="border-t border-line px-5 py-3 text-xs leading-relaxed text-mute dark:border-dark-border dark:text-dark-mute sm:px-6">
          * Stellar keeps about a week of activity, so its payment count covers the last {stellar?.activityDays || 6} days. Money moved is since launch on both chains. Hover a figure for the token amounts.
        </p>
      )}
    </section>
  );
}

function Body({ live }: { live: Live<NearData> }) {
  const d = live.data;
  if (!d) {
    return live.error ? (
      <Card className="p-5 sm:p-6">
        <Empty title="Could not load">{live.error}</Empty>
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
  const pay = paymentEvents(d.proposals);
  const usdc = volumeEvents(d.proposals, "USD");
  const nearVol = volumeEvents(d.proposals, "NEAR");
  const rules = ruleEvents(d.mandates);
  const activeRules = d.mandates.filter((m) => m.state === "Active" && BigInt(m.expires_at) / 1_000_000n > BigInt(now)).length;
  const executed = d.proposals.filter((p) => p.status === "Executed").length;
  const blocked = d.proposals.filter((p) => p.status === "Rejected").length;
  const revoked = d.mandates.filter((m) => m.state === "Revoked").length;

  const stuck = d.proposals.filter((p) => p.status === "Signing" && now - executableMs(p) > STUCK_SIGNING_MS);
  const waiting = d.proposals.filter((p) => p.status === "Waiting" || p.status === "Ready").length;
  const flagged = d.proposals.filter((p) => p.status === "Flagged").length;

  const money = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(1)}K` : `$${v.toFixed(v % 1 ? 2 : 0)}`);
  const count = (v: number) => String(Math.round(v));

  const byStatus = new Map<ProposalStatus, { n: number; last: number }>();
  for (const p of d.proposals) {
    const cur = byStatus.get(p.status) ?? { n: 0, last: 0 };
    byStatus.set(p.status, { n: cur.n + 1, last: Math.max(cur.last, proposalMs(p)) });
  }
  const statusRows = [...byStatus.entries()].sort((a, b) => b[1].n - a[1].n);
  const biggest = Math.max(1, ...statusRows.map(([, v]) => v.n));

  return (
    <div className="space-y-5">
      {d.truncated && (
        <p className="text-xs text-mute dark:text-dark-mute">Showing the newest {MAX_PROPOSALS} of {d.counts.proposals} payments.</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex items-center gap-2 text-xs text-mute dark:text-dark-mute">
          <span
            className={`h-1.5 w-1.5 flex-none rounded-full ${live.error ? "bg-bad" : "bg-accent dark:bg-accent-dark"}`}
            aria-hidden
          />
          {live.error
            ? "Showing the last good data. Refresh failed."
            : live.updatedAt
              ? `Live from the contract · updated ${timeAgo(live.updatedAt, now)}`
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
            {stuck.length + waiting + flagged > 0 ? (
              <span className="rounded-full border border-warn/30 bg-warn-tint/50 px-2 py-0.5 text-xs font-semibold text-warn dark:bg-warn-tint/10 dark:text-[#FDB022]">
                {stuck.length + waiting + flagged} open
              </span>
            ) : (
              <span className="rounded-full border border-accent/25 bg-accent-tint/50 px-2 py-0.5 text-xs font-semibold text-accent dark:bg-accent-tint/10 dark:text-[#46D9A4]">All clear</span>
            )}
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Tile label="Stuck signing" value={stuck.length} bad={stuck.length > 0} />
            <Tile label="Held for review" value={waiting} />
            <Tile label="Flagged" value={flagged} bad={flagged > 0} />
          </div>
          {stuck.length > 0 ? (
            <ul className="mt-4 divide-y divide-line dark:divide-dark-border">
              {stuck.slice(0, 6).map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-[14px]">
                  <Link href={`/app/proposals/${p.id}`} className="font-medium text-ink hover:underline dark:text-white">
                    Payment #{p.id} · {amountOf(p)}
                  </Link>
                  <span className="text-mute dark:text-dark-mute">waiting {timeAgo(executableMs(p), now).replace(" ago", "")} · run the executor</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-[14px] text-mute dark:text-dark-mute">Nothing is stuck. Every payment past its review window has been signed.</p>
          )}
          <div className="mt-4 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-4 text-[13.5px] font-semibold dark:border-dark-border">
            {(waiting > 0 || flagged > 0) && (
              <Link href="/app/watch" className="text-accent hover:underline dark:text-[#46D9A4]">
                Review paused payments →
              </Link>
            )}
            <Link href="/app/mandates" className="text-accent hover:underline dark:text-[#46D9A4]">
              Browse rules →
            </Link>
          </div>
        </Card>

        <Card className="lg:col-span-2 p-5 sm:p-6">
          <CardTitle>Contract</CardTitle>
          <dl className="mt-3 divide-y divide-line text-[14px] dark:divide-dark-border">
            <Row k="Account">{CONFIG.contractId}</Row>
            <Row k="Balance">{d.balance ? formatNear(d.balance) : "unavailable"}</Row>
            <Row k="Executor">{d.config ? shortAddr(d.config.executor, 10, 6) : "unavailable"}</Row>
            <Row k="Flag bond">{d.config ? `1/${d.config.flag_bond_divisor} of the cap` : "unavailable"}</Row>
            <Row k="Emergency pause">
              {d.paused === "on" ? (
                <span className="font-semibold text-bad">On: payments and new rules are stopped</span>
              ) : d.paused === "off" ? (
                "Off"
              ) : d.paused === "unsupported" ? (
                "Needs the contract upgrade"
              ) : (
                "unavailable"
              )}
            </Row>
          </dl>
          <a
            href={`${CONFIG.explorer}/address/${CONFIG.contractId}`}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex items-center gap-1 text-[13.5px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
          >
            View account on explorer ↗
          </a>
        </Card>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-3">
        <StatCard
          title="Payments"
          sub="Requested, last 30 days"
          change={windowChange(pay)}
          chart={
            <StackedBars
              data={outcomeBuckets(d.proposals, 30)}
              series={[
                { label: "Sent", dot: "bg-accent dark:bg-accent-dark", bar: "bg-accent dark:bg-accent-dark" },
                { label: "Blocked", dot: "bg-bad", bar: "bg-bad" },
                { label: "In progress", dot: "bg-[#E5A93C]", bar: "bg-[#E5A93C]" },
                { label: "Stopped", dot: "bg-dim dark:bg-dark-dim", bar: "bg-dim dark:bg-dark-dim" },
              ]}
            />
          }
          stats={[
            ["Since launch", String(d.counts.proposals)],
            ["Sent", String(executed)],
            ["Blocked by rules", String(blocked)],
            ["Last 30 days", String(sum(bucketDaily(pay, 30)))],
          ]}
        />
        <StatCard
          title="Money moved"
          sub="USDC sent, running total"
          change={windowChange(usdc)}
          chart={
            <AreaChart
              series={[{ label: "Total sent", data: cumulativeDaily(usdc, 30), color: "text-accent dark:text-accent-dark", dot: "bg-accent dark:bg-accent-dark" }]}
              format={money}
              extra={(i) => {
                const day = bucketDaily(usdc, 30)[i].v;
                return day > 0 ? { label: "That day", value: money(day) } : null;
              }}
            />
          }
          stats={[
            ["USDC since launch", money(sum(usdc))],
            ["NEAR sent", `${sum(nearVol).toFixed(2)} Ⓝ`],
            ["Largest payment", money(usdc.reduce((m, x) => Math.max(m, x.v), 0))],
            ["Average payment", usdc.length ? money(sum(usdc) / usdc.length) : "$0"],
          ]}
        />
        <StatCard
          title="Rules"
          sub="Created, running total"
          change={windowChange(rules)}
          chart={
            <AreaChart
              step
              series={[{ label: "Rules created", data: cumulativeDaily(rules, 30), color: "text-ink dark:text-white", dot: "bg-ink dark:bg-white" }]}
              format={count}
              extra={(i) => {
                const day = bucketDaily(rules, 30)[i].v;
                return day > 0 ? { label: "New that day", value: String(day) } : null;
              }}
            />
          }
          stats={[
            ["Since launch", String(d.counts.mandates)],
            ["Active now", String(activeRules)],
            ["Revoked", String(revoked)],
            ["Last 30 days", String(sum(bucketDaily(rules, 30)))],
          ]}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-2 p-5 sm:p-6">
          <CardTitle>Payments by outcome</CardTitle>
          <ul className="mt-4 space-y-4">
            {statusRows.map(([status, v]) => (
              <li key={status}>
                <div className="flex items-center justify-between gap-3">
                  <StatusPill status={status} />
                  <span className="font-mono text-[13px] text-mute dark:text-dark-mute">
                    {v.n} · {timeAgo(v.last, now)}
                  </span>
                </div>
                <div className="mt-2 h-1.5 rounded-full bg-line/70 dark:bg-dark-border">
                  <div className={`h-full rounded-full ${TONE_BAR[STATUS[status].tone]}`} style={{ width: `${(v.n / biggest) * 100}%` }} />
                </div>
              </li>
            ))}
            {statusRows.length === 0 && <li className="text-[14px] text-mute dark:text-dark-mute">No payments yet.</li>}
          </ul>
        </Card>

        <LatestPayments proposals={d.proposals} now={now} />
      </div>

      <p className="text-xs text-mute dark:text-dark-mute">
        Refreshes every 30 seconds. Chain numbers come from public contract data. For stuck payments, run the executor (<span className="font-mono">npm run once</span> in <span className="font-mono">executor/</span>).
      </p>
    </div>
  );
}




type VisitEvent = TrackEvent;

const seriesFor = (rows: DailyRow[], event: VisitEvent, days: number): DayPoint[] => {
  // The database counts in UTC days; line them up with the local days the chain charts use.
  const end = dayStart(Date.now());
  const start = end - (days - 1) * DAY_MS;
  const out: DayPoint[] = Array.from({ length: days }, (_, i) => ({ t: start + i * DAY_MS, v: 0 }));
  for (const r of rows) {
    if (r.event !== event) continue;
    const idx = Math.round((new Date(`${r.day}T12:00:00`).getTime() - start) / DAY_MS);
    if (idx >= 0 && idx < days) out[idx].v += r.n;
  }
  return out;
};

const totalOf = (s: DayPoint[]) => s.reduce((a, x) => a + x.v, 0);

const PAGE = 15;

/** Newest first. Scrolls inside the card and loads more on demand, so it stays tidy as payments pile up. */
function LatestPayments({ proposals, now }: { proposals: Proposal[]; now: number }) {
  const [shown, setShown] = useState(PAGE);
  const rows = proposals.slice(0, shown);
  return (
    <Card className="lg:col-span-3 p-5 sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <CardTitle>Latest payments</CardTitle>
        {proposals.length > 0 && (
          <span className="font-mono text-[12px] text-mute dark:text-dark-mute">
            {rows.length} of {proposals.length}
          </span>
        )}
      </div>
      <ul className="mt-3 max-h-[560px] divide-y divide-line overflow-y-auto overscroll-contain pr-1 dark:divide-dark-border">
        {rows.map((p) => (
          <li key={p.id}>
            <Link href={`/app/proposals/${p.id}`} className="flex items-center justify-between gap-3 py-3 hover:opacity-80">
              <span className="min-w-0">
                <span className="block text-[14.5px] font-medium text-ink dark:text-white">
                  {amountOf(p)} · Rule #{p.mandate_id}
                </span>
                <span className="block truncate font-mono text-[12px] text-mute dark:text-dark-mute">
                  {p.chain} · {shortAddr(p.recipient, 10, 6)} · {timeAgo(proposalMs(p), now)}
                </span>
              </span>
              <span className="flex-none">
                <StatusPill status={p.status} />
              </span>
            </Link>
          </li>
        ))}
        {proposals.length === 0 && <li className="py-3 text-[14px] text-mute dark:text-dark-mute">No payments yet.</li>}
      </ul>
      {shown < proposals.length && (
        <button
          type="button"
          onClick={() => setShown((n) => n + PAGE)}
          className="mt-3 h-11 w-full rounded-xl border border-line text-[14px] font-semibold text-ink hover:bg-paper dark:border-dark-border dark:text-white dark:hover:bg-dark-card-hover"
        >
          Show {Math.min(PAGE, proposals.length - shown)} more
        </button>
      )}
    </Card>
  );
}

function Visitors() {
  const [rows, setRows] = useState<DailyRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (t: string) => {
    setBusy(true);
    setErr(null);
    try {
      setRows(await fetchStats(t, 30));
    } catch (e) {
      setRows(null);
      setErr(e instanceof Error ? e.message : "Could not load");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(
    () =>
      watchPass((t) => {
        if (t) void load(t);
        else {
          setRows(null);
          setErr(null);
        }
      }),
    [load],
  );

  if (!trackingConfigured) {
    return (
      <Card className="p-5 sm:p-6">
        <CardTitle>Visitors</CardTitle>
        <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">
          Visitor counting is off. Set <span className="font-mono">NEXT_PUBLIC_SUPABASE_URL</span> and <span className="font-mono">NEXT_PUBLIC_SUPABASE_ANON_KEY</span> in Vercel and redeploy.
        </p>
      </Card>
    );
  }

  if (!rows) {
    return (
      <Card className="p-5 sm:p-6">
        <CardTitle>Visitors</CardTitle>
        <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">
          Anonymous daily counts of visits, wallet connects and MCP calls. Unlock with your owner passphrase above to view them.
        </p>
        {err && <p className="mt-2 text-[13px] text-bad">{err}</p>}
      </Card>
    );
  }

  // Counting only began on the first day that has a row, so don't draw 30 days of nothing before it.
  const firstDay = rows.length ? rows.reduce((m, r) => (r.day < m ? r.day : m), rows[0].day) : null;
  const sinceDays = firstDay ? Math.round((dayStart(Date.now()) - new Date(`${firstDay}T12:00:00`).getTime()) / DAY_MS) + 1 : 1;
  const days = Math.min(30, Math.max(7, sinceDays));
  const site = seriesFor(rows, "site_view", days);
  const app = seriesFor(rows, "app_view", days);
  const wallet = seriesFor(rows, "wallet_connect", days);
  const authorize = seriesFor(rows, "authorize_open", days);
  const mcp = seriesFor(rows, "mcp_call", days);
  const last7 = (s: DayPoint[]) => totalOf(s.slice(-7));
  const best = site.reduce((m, x) => (x.v > m.v ? x : m), site[0]);
  const siteChange = days >= 14 ? halfChange(site) : null;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-3xl border border-line bg-white p-5 dark:border-dark-border dark:bg-dark-card sm:p-6 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>Traffic</CardTitle>
              <p className="mt-0.5 text-[13px] text-mute dark:text-dark-mute">Page loads, last {days} days</p>
            </div>
            {siteChange !== null && <Change value={siteChange} suffix=" vs earlier half" />}
          </div>
          <div className="mt-5">
            <AreaChart
              height={190}
              format={(v) => String(Math.round(v))}
              series={[
                { label: "Site", data: site, color: "text-ink dark:text-white", dot: "bg-ink dark:bg-white" },
                { label: "App", data: app, color: "text-accent dark:text-accent-dark", dot: "bg-accent dark:bg-accent-dark" },
              ]}
            />
          </div>
          <div className="mt-6 grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
            {(
              [
                ["Site today", String(site[site.length - 1].v)],
                ["App today", String(app[app.length - 1].v)],
                ["Site, 7 days", String(last7(site))],
                ["Best site day", best && best.v > 0 ? `${best.v} · ${new Date(best.t).toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : "none yet"],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="min-w-0">
                <p className="text-xs text-mute dark:text-dark-mute">{k}</p>
                <p className="mt-1 truncate text-[22px] font-semibold tracking-[-0.02em] text-ink tabular-nums dark:text-white">{v}</p>
              </div>
            ))}
          </div>
        </div>

        <Card className="p-5 sm:p-6">
          <CardTitle>Visitor journey</CardTitle>
          <p className="mt-2 mb-5 text-[13px] text-mute dark:text-dark-mute">Last {days} days, step by step.</p>
          <Funnel
            steps={[
              { label: "Site visits", n: totalOf(site) },
              { label: "App visits", n: totalOf(app) },
              { label: "Wallets connected", n: totalOf(wallet) },
              { label: "Authorize opened", n: totalOf(authorize) },
              { label: "MCP calls", n: totalOf(mcp) },
            ]}
          />
          <ChartNote>These are page loads and calls, not people. Nothing identifies a visitor, so one person can count more than once.</ChartNote>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {(
          [
            ["Wallet connects", "Fresh connections", wallet],
            ["Authorize opened", "Agent sign-in pages", authorize],
            ["MCP calls", "Agent requests", mcp],
          ] as [string, string, DayPoint[]][]
        ).map(([title, sub, s]) => (
          <Card key={title} className="p-5 sm:p-6">
            <div className="flex items-baseline justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-ink dark:text-white">{title}</h3>
                <p className="text-[13px] text-mute dark:text-dark-mute">{sub}</p>
              </div>
              <p className="text-[26px] font-semibold tracking-[-0.02em] text-ink tabular-nums dark:text-white">{totalOf(s)}</p>
            </div>
            <div className="mt-4">
              <StackedBars
                height={72}
                data={s.map((d) => ({ t: d.t, parts: [d.v] }))}
                series={[{ label: title, dot: "bg-accent dark:bg-accent-dark", bar: "bg-accent dark:bg-accent-dark" }]}
              />
            </div>
            <p className="mt-3 text-xs text-mute dark:text-dark-mute">
              Today {s[s.length - 1].v} · 7 days {last7(s)}
            </p>
          </Card>
        ))}
      </div>

      <p className="text-xs text-mute dark:text-dark-mute">
        Counting began {firstDay ? new Date(`${firstDay}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "today"}, so there is nothing before that day. Each page load or call adds 1 to a daily total.
      </p>
    </div>
  );
}

/** Change of the later half of the window against the earlier half. */
function halfChange(s: DayPoint[]): number | null {
  const mid = Math.floor(s.length / 2);
  const prev = totalOf(s.slice(0, mid));
  const cur = totalOf(s.slice(mid));
  return prev === 0 ? null : ((cur - prev) / prev) * 100;
}
