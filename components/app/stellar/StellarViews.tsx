"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Btn, Card, Empty, FilterMenu, Label, LinkBtn, Notice, PageHeader, Pill, Skeleton, Stat } from "@/components/app/ui";
import { SetupStep } from "@/components/app/SetupStep";
import { TelegramPrompt } from "@/components/app/TelegramPrompt";
import { useRail } from "@/components/app/ChainRail";
import { useNow, usePoll } from "@/hooks/usePoll";
import { useXlmBalance, useXlmPrice } from "@/hooks/useXlmBalance";
import { STELLAR } from "@/lib/stellar/config";
import { shortAddr } from "@/lib/format";
import { mandateStatus, roleOf, type StellarMandateView } from "@/lib/stellar/read";
import {
  StellarEventRow,
  STATUS_TONE,
  StellarMandateCard,
  TrackMandate,
  xlm,
} from "./StellarParts";
import { useStellarEvents, useStellarMandates } from "./useStellarData";

function useNowSeconds() {
  return Math.floor(useNow(15_000) / 1000);
}

type RuleFilter = "All" | "Active" | "Needs deposit" | "Inactive";

function ruleMatches(m: StellarMandateView, filter: RuleFilter, now: number): boolean {
  const s = mandateStatus(m, now);
  if (filter === "Active") return s === "Active";
  if (filter === "Needs deposit") return s === "Unfunded";
  if (filter === "Inactive") return s === "Revoked" || s === "Expired" || s === "Spent";
  return true;
}

/** Same card as NEAR's Watch list: a labelled header with a count, then rows or a clear state. */
function Activity({ title, limit, mandateIds }: { title: string; limit?: number; mandateIds?: number[] | null }) {
  const { data, error, loading, refresh } = useStellarEvents();
  const rows = (data ?? []).filter((e) => !mandateIds || (e.mandateId !== null && mandateIds.includes(e.mandateId)));
  return (
    <Card className="overflow-hidden min-w-0">
      <div className="flex items-center justify-between border-b border-line dark:border-dark-border px-4 sm:px-6 py-4">
        <Label>{title}</Label>
        <span className="font-mono text-[12px] text-mute dark:text-dark-mute">
          {loading && !data ? "checking…" : error && !data ? "not loaded" : `${rows.length} event${rows.length === 1 ? "" : "s"}`}
        </span>
      </div>
      {loading && !data ? (
        <div className="space-y-3 p-4 sm:p-6" aria-busy="true">
          <Skeleton className="h-14 rounded-2xl" />
          <Skeleton className="h-14 rounded-2xl" />
        </div>
      ) : error && !data ? (
        <div className="p-4 sm:p-6">
          <Notice tone="warn" title="Could not load Stellar activity">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>The network did not answer. This is not the same as nothing happening. It will retry on its own.</span>
              <Btn size="sm" variant="outline" onClick={refresh}>
                Try again
              </Btn>
            </div>
          </Notice>
        </div>
      ) : rows.length === 0 ? (
        <Empty title={mandateIds ? "No activity on your rules yet" : "No activity yet"}>
          Rules created, funded, paid, approved, withdrawn or revoked in the last 3 days show up here.
        </Empty>
      ) : (
        <ul className="divide-y divide-line px-4 dark:divide-dark-border sm:px-6">
          {rows.slice(0, limit ?? rows.length).map((ev) => (
            <StellarEventRow key={ev.id} ev={ev} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** "Your first run" checklist, the same card as the NEAR dashboard's. */
function FirstRun({ rows, address }: { rows: StellarMandateView[]; address: string | null }) {
  const { connectStellarWallet } = useRail();
  const [show, setShow] = useState(false);
  useEffect(() => {
    try {
      setShow(localStorage.getItem("bridle_hide_getting_started") !== "true");
    } catch {
      setShow(true);
    }
  }, []);
  const owned = address ? rows.filter((m) => roleOf(m, address) === "owner") : [];
  const steps = [Boolean(address), owned.length > 0, owned.some((m) => (m.escrow ?? 0n) > 0n)];
  const done = steps.filter(Boolean).length;
  if (!show || done === steps.length) return null;
  return (
    <section
      className="rounded-2xl border border-line bg-white p-4 dark:border-dark-border dark:bg-dark-card sm:p-5"
      aria-labelledby="setup-title"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="setup-title" className="text-[15px] font-semibold text-ink dark:text-white">
            Get an agent ready to pay
          </h2>
          <div className="mt-2 flex items-center gap-2.5">
            <div className="h-1.5 w-28 overflow-hidden rounded-full bg-line dark:bg-dark-border" aria-hidden>
              <div className="h-full rounded-full bg-ink dark:bg-white" style={{ width: `${(done / steps.length) * 100}%` }} />
            </div>
            <span className="text-xs text-mute dark:text-dark-mute">
              {done} of {steps.length} done
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => {
            setShow(false);
            try {
              localStorage.setItem("bridle_hide_getting_started", "true");
            } catch {}
          }}
          className="rounded-lg px-2 py-1 text-xs font-medium text-mute hover:bg-paper hover:text-ink dark:text-dark-mute dark:hover:bg-dark-card-hover dark:hover:text-white"
        >
          Hide
        </button>
      </div>
      <ol className="mt-4 grid gap-2 sm:grid-cols-3">
        <SetupStep
          done={steps[0]}
          title="Connect wallet"
          href="#"
          action="Connect wallet"
          onAction={!address ? () => void connectStellarWallet() : undefined}
        />
        <SetupStep done={steps[1]} title="Create a spending rule" href="/app/mandates/new" action="Create rule" />
        <SetupStep done={steps[2]} title="Fund its escrow" href="/app/mandates" action="Deposit XLM" />
      </ol>
    </section>
  );
}

/** /app on the Stellar rail: the same layout as the NEAR dashboard. */
export function StellarDashboard() {
  const now = useNowSeconds();
  const { data, error, loading, address } = useStellarMandates();
  const { stellarWalletState: w, connectStellarWallet } = useRail();
  const balance = useXlmBalance(address);
  const events = useStellarEvents();
  const [copied, setCopied] = useState(false);
  const rows = data ?? [];
  const active = rows.filter((m) => mandateStatus(m, now) === "Active");
  const unfunded = rows.filter((m) => mandateStatus(m, now) === "Unfunded");
  const escrow = rows.reduce((s, m) => s + (m.escrow ?? 0n), 0n);
  const spent = rows.reduce((s, m) => s + m.spent, 0n);
  const cap = rows.reduce((s, m) => s + m.totalCap, 0n);
  const mine = rows.map((m) => m.id);
  const activity = (events.data ?? []).filter((e) => e.mandateId !== null && mine.includes(e.mandateId)).slice(0, 8);
  const linked = w.status === "connected" || w.status === "wrong-network";

  const copyAddress = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {}
  };

  // Rules that can still act come first: a missing deposit, then live rules, then ended ones.
  const rankOf = (m: StellarMandateView) => {
    const s = mandateStatus(m, now);
    return s === "Unfunded" ? 0 : s === "Active" ? 1 : 2;
  };
  const shownRules = [...rows].sort((a, b) => rankOf(a) - rankOf(b) || b.id - a.id).slice(0, 4);
  const capPct = cap > 0n ? Number((spent * 1000n) / cap) / 10 : 0;

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-ink dark:text-white sm:text-[30px]">Dashboard</h1>
          <p className="mt-1 text-[13px] text-mute dark:text-dark-mute">What your agents can spend, and what they did.</p>
        </div>
        <div className="flex flex-none items-center gap-2">
          <Link
            id="tour-new-mandate-btn"
            href="/app/mandates/new"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-ink px-3.5 text-[13px] font-semibold text-white transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink dark:bg-white dark:text-ink dark:focus-visible:outline-white"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
            New rule
          </Link>
        </div>
      </div>

      <TelegramPrompt hasRule={Boolean(address) && rows.some((m) => roleOf(m, address) === "owner")} />

      {error && (
        <Notice tone="bad" title="Could not load spending rules">
          {error}
        </Notice>
      )}

      <FirstRun rows={rows} address={address} />

      {/* Overview: the wallet on the left, the rules' position on the right. */}
      <section className="overflow-hidden rounded-2xl border border-line bg-white dark:border-dark-border dark:bg-dark-card">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="p-5 sm:p-6">
            <p className="text-[13px] font-medium text-mute dark:text-dark-mute">{linked ? `${w.walletName} balance` : "Wallet"}</p>
            {linked ? (
              <>
                <div className="mt-2 min-w-0">
                  {w.status === "wrong-network" ? (
                    <div className="text-2xl font-semibold tracking-[-0.03em] text-bad sm:text-3xl">Switch to testnet</div>
                  ) : (
                    <div className="text-[44px] font-semibold leading-none tracking-[-0.045em] text-ink tabular-nums dark:text-white sm:text-[52px]">
                      {balance.loading ? "…" : balance.priceKnown ? balance.usd : balance.xlmFormatted}
                    </div>
                  )}
                  <p className="mt-2.5 text-[13px] text-mute dark:text-dark-mute">
                    {w.status === "wrong-network"
                      ? `${w.walletName} is on another network. Switch it to Testnet to sign.`
                      : balance.raw === "0"
                        ? "This account has no test XLM yet. Fund it with Friendbot to create and fund rules."
                        : `${balance.priceKnown ? `${balance.xlmFormatted}. ` : ""}Testnet tokens have no real monetary value.`}
                  </p>
                  {balance.stale && (
                    <p className="mt-1 text-xs text-warn">
                      Showing an older balance.{" "}
                      <button type="button" onClick={balance.refresh} className="underline hover:no-underline">
                        Retry
                      </button>
                    </p>
                  )}
                </div>
                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <Btn size="sm" variant="outline" onClick={() => void copyAddress()}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <rect x="9" y="9" width="12" height="12" rx="2" />
                      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
                    </svg>
                    {copied ? "Copied" : "Copy address"}
                  </Btn>
                  <a
                    href={STELLAR.explorerAccount(w.address)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-9 items-center gap-1 rounded-xl px-2.5 text-[13px] font-semibold text-ink hover:bg-paper dark:text-white dark:hover:bg-dark-card-hover"
                  >
                    View on explorer
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M7 17 17 7M8 7h9v9" />
                    </svg>
                  </a>
                </div>
              </>
            ) : (
              <div className="mt-2">
                <div className="text-2xl font-semibold tracking-[-0.03em] text-ink dark:text-white sm:text-3xl">Connect your wallet</div>
                <p className="mt-2 max-w-md text-[13px] leading-relaxed text-mute dark:text-dark-mute">
                  Connect a Stellar testnet wallet to see your balance, manage spending rules, and approve agent payments.
                </p>
                <Btn size="sm" onClick={() => void connectStellarWallet()} disabled={w.status === "unknown"} className="mt-5">
                  {w.status === "unknown" ? "Loading wallet…" : "Connect wallet"}
                </Btn>
              </div>
            )}
          </div>

          <div className="border-t border-line bg-paper/60 p-5 dark:border-dark-border dark:bg-dark-bg/50 sm:p-6 lg:border-l lg:border-t-0">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[13px] font-medium text-mute dark:text-dark-mute">XLM spent</p>
              {cap > 0n && <span className="font-mono text-xs text-mute tabular-nums dark:text-dark-mute">{capPct.toFixed(capPct < 10 ? 1 : 0)}%</span>}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
              <span className="text-[30px] font-semibold leading-none tracking-[-0.035em] text-ink tabular-nums dark:text-white">
                {xlm(spent).replace(/\s*XLM$/, "")}
              </span>
              <span className="text-[13px] text-mute dark:text-dark-mute">
                {rows.length > 0 ? `of ${xlm(cap)} allowed in total` : "No Stellar rules yet"}
              </span>
            </div>
            <div
              className="mt-3 h-1.5 overflow-hidden rounded-full bg-line dark:bg-dark-border"
              role="progressbar"
              aria-label="XLM spent against the total caps"
              aria-valuenow={Math.round(capPct)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className={`h-full rounded-full ${capPct >= 90 ? "bg-warn" : "bg-accent dark:bg-[#46D9A4]"}`} style={{ width: `${Math.min(100, capPct)}%` }} />
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-line bg-white px-3.5 py-3 dark:border-dark-border dark:bg-dark-card">
                <dt className="text-xs text-mute dark:text-dark-mute">Active rules</dt>
                <dd className="mt-1 text-[22px] font-semibold leading-tight tracking-[-0.02em] text-ink tabular-nums dark:text-white">
                  {loading && rows.length === 0 ? "…" : active.length}
                </dd>
                <dd className={`mt-0.5 text-xs ${unfunded.length > 0 ? "text-warn" : "text-mute dark:text-dark-mute"}`}>
                  {unfunded.length > 0 ? `${unfunded.length} need${unfunded.length === 1 ? "s" : ""} a deposit` : `${rows.length} in total`}
                </dd>
              </div>
              <div className="rounded-xl border border-line bg-white px-3.5 py-3 dark:border-dark-border dark:bg-dark-card">
                <dt className="text-xs text-mute dark:text-dark-mute">In escrow</dt>
                <dd className="mt-1 truncate text-[22px] font-semibold leading-tight tracking-[-0.02em] text-ink tabular-nums dark:text-white">
                  {xlm(escrow).replace(/\s*XLM$/, "")}
                </dd>
                <dd className="mt-0.5 text-xs text-mute dark:text-dark-mute">XLM agents can still spend</dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Rules */}
        <section className="flex min-w-0 flex-col gap-3 lg:col-span-5" aria-labelledby="rules-title">
          <div className="flex min-w-0 flex-col rounded-2xl border border-line bg-white dark:border-dark-border dark:bg-dark-card">
            <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
              <div>
                <h2 id="rules-title" className="text-[17px] font-semibold tracking-[-0.01em] text-ink dark:text-white">Spending rules</h2>
                <p className="mt-0.5 text-xs text-mute dark:text-dark-mute">
                  {loading && rows.length === 0 ? "Loading your rules…" : rows.length === 0 ? "None yet" : `${active.length} active of ${rows.length}`}
                </p>
              </div>
              <Link href="/app/mandates" className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-ink hover:bg-paper dark:text-white dark:hover:bg-dark-card-hover">
                {rows.length > shownRules.length ? `See all ${rows.length}` : "Manage"}
              </Link>
            </div>
            {loading && rows.length === 0 ? (
              <div className="space-y-2 px-5 pb-5">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : !address ? (
              <div className="mx-5 mb-5 rounded-xl border border-dashed border-rule px-4 py-8 text-center dark:border-dark-border">
                <p className="text-[13px] font-semibold text-ink dark:text-white">Connect a wallet to see your rules</p>
                <p className="mx-auto mt-1 max-w-[260px] text-xs leading-relaxed text-mute dark:text-dark-mute">
                  Only rules your account owns, runs as the agent or watches show here.
                </p>
                <Btn variant="outline" size="sm" className="mt-4" onClick={() => void connectStellarWallet()}>
                  Connect wallet
                </Btn>
              </div>
            ) : rows.length === 0 ? (
              <div className="mx-5 mb-5 rounded-xl border border-dashed border-rule px-4 py-8 text-center dark:border-dark-border">
                <p className="text-[13px] font-semibold text-ink dark:text-white">No spending rules yet</p>
                <p className="mx-auto mt-1 max-w-[260px] text-xs leading-relaxed text-mute dark:text-dark-mute">
                  A rule caps what your agent can spend, where, and to whom.
                </p>
                <LinkBtn href="/app/mandates/new" variant="outline" size="sm" className="mt-4">
                  Create your first rule
                </LinkBtn>
              </div>
            ) : (
              <ul className="border-t border-line dark:border-dark-border">
                {shownRules.map((m) => {
                  const status = mandateStatus(m, now);
                  const ended = status === "Revoked" || status === "Expired";
                  const pct = m.totalCap > 0n ? Number((m.spent * 1000n) / m.totalCap) / 10 : 0;
                  return (
                    <li key={m.id} className="border-b border-line last:border-b-0 dark:border-dark-border">
                      <Link
                        href={`/app/mandates/new?mandate=${m.id}#manage`}
                        className="group block px-5 py-3.5 transition-colors hover:bg-paper/70 dark:hover:bg-dark-card-hover/60"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <span className="block truncate font-mono text-[13px] font-medium text-ink dark:text-white" title={m.agent}>
                              {shortAddr(m.agent, 8, 6)}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-mute dark:text-dark-mute">
                              Rule {m.id} · {xlm(m.perTxCap)} max per payment
                            </span>
                          </div>
                          <Pill tone={STATUS_TONE[status]}>{status}</Pill>
                        </div>
                        {!ended && (
                          <div className="mt-2.5 flex items-center gap-3">
                            <div className="h-1 flex-1 overflow-hidden rounded-full bg-line dark:bg-dark-border" aria-hidden>
                              <div className="h-full rounded-full bg-accent dark:bg-[#46D9A4]" style={{ width: `${Math.min(100, pct)}%` }} />
                            </div>
                            <span className="whitespace-nowrap font-mono text-[11px] text-mute tabular-nums dark:text-dark-mute">
                              {xlm(m.spent)} / {xlm(m.totalCap)}
                            </span>
                          </div>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <Link
            href="/mcp"
            className="group flex items-center justify-between gap-3 rounded-2xl border border-line bg-white px-5 py-4 transition-colors hover:border-rule dark:border-dark-border dark:bg-dark-card dark:hover:border-dark-mute"
          >
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-ink dark:text-white">Connect your AI agent</span>
              <span className="mt-0.5 block text-xs text-mute dark:text-dark-mute">How agents pay under a Stellar rule</span>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-none text-mute transition-transform group-hover:translate-x-0.5 dark:text-dark-mute" aria-hidden>
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
        </section>

        {/* Activity */}
        <section id="activity" className="flex min-w-0 scroll-mt-20 flex-col lg:col-span-7" aria-labelledby="activity-title">
          <div className="flex min-w-0 flex-col rounded-2xl border border-line bg-white dark:border-dark-border dark:bg-dark-card">
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-3 pt-5">
              <div>
                <h2 id="activity-title" className="text-[17px] font-semibold tracking-[-0.01em] text-ink dark:text-white">Activity</h2>
                <p className="mt-0.5 text-xs text-mute dark:text-dark-mute">Payments and rule changes on your rules</p>
              </div>
              <Link href="/app/watch" className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-ink hover:bg-paper dark:text-white dark:hover:bg-dark-card-hover">
                See all
              </Link>
            </div>
            <div className="max-h-[520px] overflow-y-auto border-t border-line px-5 scrollbar-thin dark:border-dark-border">
              {activity.length === 0 ? (
                <div className="mx-auto max-w-sm py-14 text-center text-[13px] text-mute dark:text-dark-mute">
                  {events.loading && !events.data ? (
                    "Loading activity…"
                  ) : events.error ? (
                    <div className="space-y-2.5">
                      <p className="font-semibold text-ink dark:text-white">Activity is not loading right now</p>
                      <p className="text-xs leading-relaxed">The network did not answer. Your rules are not affected.</p>
                      <Btn size="sm" variant="outline" onClick={events.refresh}>
                        Try again
                      </Btn>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <p className="font-semibold text-ink dark:text-white">
                        {address || rows.length > 0 ? "No activity yet" : "Activity will appear here"}
                      </p>
                      <p className="text-xs leading-relaxed">
                        {address || rows.length > 0
                          ? "Payments and rule changes from the last 3 days show up here."
                          : "Connect your wallet to see spending rules and payments in one timeline."}
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-line dark:divide-dark-border">
                  {activity.map((ev) => (
                    <StellarEventRow key={ev.id} ev={ev} />
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

/** /app/mandates on the Stellar rail. Same layout as NEAR's rules page. */
export function StellarRules() {
  const now = useNowSeconds();
  const { connectStellarWallet, stellarWalletState } = useRail();
  const { data, error, loading, refresh, address, trackedIds } = useStellarMandates();
  const price = useXlmPrice();
  const [filter, setFilter] = useState<RuleFilter>("All");
  const [search, setSearch] = useState("");
  const rows = data ?? [];
  const counts = {
    all: rows.length,
    active: rows.filter((m) => ruleMatches(m, "Active", now)).length,
    needsDeposit: rows.filter((m) => ruleMatches(m, "Needs deposit", now)).length,
    inactive: rows.filter((m) => ruleMatches(m, "Inactive", now)).length,
  };
  const live = rows.filter((m) => mandateStatus(m, now) !== "Revoked" && mandateStatus(m, now) !== "Expired");
  const escrow = live.reduce((t, m) => t + (m.escrow ?? 0n), 0n);
  const spent = rows.reduce((t, m) => t + m.spent, 0n);
  const usd = (v: bigint) => (price ? ` ≈ $${((Number(v) / 1e7) * price).toLocaleString(undefined, { maximumFractionDigits: 2 })}` : "");
  const q = search.trim().toLowerCase();
  const shown = rows.filter(
    (m) =>
      ruleMatches(m, filter, now) &&
      (!q || String(m.id).includes(q) || m.agent.toLowerCase().includes(q) || m.payees.some((p) => p.toLowerCase().includes(q))),
  );
  const connecting = stellarWalletState.status === "unknown";

  return (
    <div className="space-y-5 animate-fade-in">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-[-0.02em] text-ink dark:text-white">Spending rules</h1>
          <p className="text-xs sm:text-sm text-mute dark:text-dark-mute mt-0.5">
            Manage per-payment and total caps, approved payees, and review triggers for your AI agents.
          </p>
        </div>
        <Link
          href="/app/mandates/new"
          aria-label="New rule"
          className="sm:hidden inline-flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-accent text-white shadow-sm"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden><path d="M12 5v14M5 12h14" /></svg>
        </Link>
        <LinkBtn href="/app/mandates/new" variant="accent" size="sm" className="hidden sm:inline-flex shadow-xs">
          + New rule
        </LinkBtn>
      </div>

      {!address && (
        <div className="rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-semibold text-ink dark:text-white">Connect a wallet to see your rules</p>
            <p className="text-mute dark:text-dark-mute mt-0.5">
              Connect your Stellar testnet account to view and manage your on-chain agent spending rules.
            </p>
          </div>
          <Btn size="sm" onClick={() => void connectStellarWallet()} disabled={connecting} className="shrink-0">
            {connecting ? "Loading wallet…" : "Connect wallet"}
          </Btn>
        </div>
      )}

      {error && (
        <Notice tone="bad" title="Could not load your spending rules">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>The network did not answer. Your rules may still be active on-chain.</span>
            <Btn size="sm" variant="outline" onClick={refresh}>
              Try again
            </Btn>
          </div>
        </Notice>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Stat
          label="Active spending rules"
          value={`${counts.active} active`}
          sub={
            counts.needsDeposit > 0
              ? `${counts.needsDeposit} rule${counts.needsDeposit === 1 ? "" : "s"} waiting for an escrow deposit`
              : `${counts.all} total rule${counts.all === 1 ? "" : "s"} configured`
          }
          badge={
            counts.needsDeposit > 0 ? (
              <Pill tone="warn">{counts.needsDeposit} needs deposit</Pill>
            ) : counts.active > 0 ? (
              <Pill tone="ok">Active</Pill>
            ) : (
              <Pill tone="neutral">None active</Pill>
            )
          }
        />
        <Stat label="In escrow" value={xlm(escrow)} sub={`Held for your agents' payments${usd(escrow)}`} />
        <Stat label="Total spent" value={xlm(spent)} sub={`Paid out under your rules${usd(spent)}`} />
      </div>

      <Card className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute dark:text-dark-mute" aria-hidden>
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by agent, payee or rule #"
              aria-label="Search rules"
              className="h-10 w-full rounded-xl border border-line dark:border-dark-border bg-paper/60 dark:bg-dark-bg/60 pl-9 pr-8 text-[14px] text-ink dark:text-white placeholder:text-dim dark:placeholder:text-dark-dim focus:border-ink dark:focus:border-white focus:outline-none transition-colors"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-mute hover:text-ink dark:hover:text-white text-xs"
              >
                ✕
              </button>
            )}
          </div>
          <FilterMenu
            value={filter}
            onChange={setFilter}
            label="Filter"
            options={[
              { id: "All", label: "All rules", count: counts.all },
              { id: "Active", label: "Active", count: counts.active },
              { id: "Needs deposit", label: "Needs deposit", count: counts.needsDeposit },
              { id: "Inactive", label: "Inactive", count: counts.inactive },
            ]}
          />
        </div>

        {loading && !data ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
            <Skeleton className="h-44 rounded-2xl" />
            <Skeleton className="h-44 rounded-2xl" />
          </div>
        ) : error && !data ? (
          <p className="pt-2 text-center text-[13px] text-mute dark:text-dark-mute">Your rules will appear here once the network responds.</p>
        ) : shown.length === 0 ? (
          <div className="py-10 text-center">
            <Empty
              title={
                search
                  ? "No matching spending rules found"
                  : !address && rows.length === 0
                    ? "Connect to see your rules"
                    : filter !== "All"
                      ? `No ${filter.toLowerCase()} rules`
                      : "No spending rules created yet"
              }
            >
              {search
                ? `No rules match "${search}". Try clearing your search.`
                : !address && rows.length === 0
                  ? "Connect your Stellar testnet account to view and manage your on-chain agent spending rules."
                  : filter === "Needs deposit"
                    ? "None of your rules are waiting for an escrow deposit."
                    : "Set spending limits and approved payees so your AI agent can pay safely."}
            </Empty>
            <div className="mt-4">
              {search ? (
                <Btn size="sm" variant="outline" onClick={() => setSearch("")}>
                  Clear search
                </Btn>
              ) : !address && rows.length === 0 ? (
                <Btn size="sm" onClick={() => void connectStellarWallet()} disabled={connecting}>
                  {connecting ? "Loading wallet…" : "Connect wallet"}
                </Btn>
              ) : (
                <LinkBtn href="/app/mandates/new" variant="accent" size="sm">
                  + Create spending rule
                </LinkBtn>
              )}
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
            {shown.map((m) => (
              <StellarMandateCard key={m.id} m={m} address={address} nowSeconds={now} tracked={trackedIds.includes(m.id)} />
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2 border-t border-line pt-4 text-xs text-mute dark:border-dark-border dark:text-dark-mute sm:flex-row sm:items-center sm:justify-between">
          <span>Have a rule number from someone else or another browser? Track it here.</span>
          <TrackMandate />
        </div>
      </Card>
    </div>
  );
}

/** /app/watch on the Stellar rail. Same layout as NEAR's Community Watch. */
export function StellarWatch() {
  const { data } = useStellarMandates();
  const mine = (data ?? []).map((m) => m.id);
  return (
    <>
      <PageHeader
        title="Community Watch"
        lead="Every Stellar rule created, funded, paid, approved, withdrawn or revoked, live from Stellar testnet. Anyone can look."
      />
      <div className="mb-4 rounded-xl border border-line dark:border-dark-border bg-paper/60 dark:bg-dark-card/60 p-3 sm:p-3.5 text-xs flex flex-wrap items-center gap-2 text-mute dark:text-dark-mute">
        <span className="font-mono text-[10.5px] uppercase px-2 py-0.5 rounded-full bg-accent-tint dark:bg-accent-tint/15 text-accent dark:text-[#46D9A4] border border-accent/25 font-semibold">
          Testnet Watcher
        </span>
        <span className="text-ink dark:text-white font-medium">Free testnet environment</span>
        <span className="text-dim dark:text-dark-dim">·</span>
        <span className="text-amber-600 dark:text-amber-400 font-medium">Everything here uses test XLM only (no real money).</span>
      </div>
      <div className="space-y-5">
        {mine.length > 0 && <Activity title="Your rules" mandateIds={mine} />}
        <Activity title="Whole contract" />
      </div>
    </>
  );
}
