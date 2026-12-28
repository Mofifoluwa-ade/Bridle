"use client";

import { useState, useEffect, type ReactNode } from "react";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import Link from "next/link";
import { Btn, LinkBtn, Notice, Skeleton, STATUS } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { RailView } from "@/components/app/ChainRail";
import { StellarDashboard } from "@/components/app/stellar/StellarViews";
import { ElysiumDashboard } from "@/components/app/elysium/ElysiumViews";
import { useMyMandates, useProposalsFor } from "@/hooks/useMyData";
import { useNow } from "@/hooks/usePoll";
import { CONFIG } from "@/lib/config";
import {
  amountOf,
  money,
  nsToMs,
  shortAddr,
  spentToday,
  timeAgo,
  unitOfMandate,
  usdc,
} from "@/lib/format";
import { useAccountBalance } from "@/hooks/useNearBalance";
import type { Mandate, Proposal } from "@/lib/types";
import { MandateStatePill } from "@/components/app/MandateCard";
import { useRuleName } from "@/hooks/useRuleName";
import { TelegramPrompt } from "@/components/app/TelegramPrompt";
import { SetupStep } from "@/components/app/SetupStep";
import { ruleWords } from "@/lib/ruleWords";

const FILTERS = ["All", "Needs review", "Allowed", "Stopped"] as const;
type Filter = (typeof FILTERS)[number];
type Tone = "neutral" | "ok" | "warn" | "bad";

type ActivityItem = {
  id: string;
  timestamp: number;
  href: string;
  title: string;
  detail: string;
  statusLabel: string;
  tone: Tone;
};

const DOT: Record<Tone, string> = {
  neutral: "bg-ink/40 dark:bg-white/40",
  ok: "bg-accent dark:bg-[#46D9A4]",
  warn: "bg-amber-500",
  bad: "bg-bad",
};

const CHIP: Record<Tone, string> = {
  neutral:
    "border-line dark:border-dark-border text-mute dark:text-dark-mute",
  ok: "border-accent/30 bg-accent-tint/40 dark:bg-accent-tint/10 text-accent dark:text-[#46D9A4]",
  warn: "border-warn/30 bg-warn-tint/40 dark:bg-warn-tint/10 text-warn dark:text-[#FDB022]",
  bad: "border-bad/30 bg-bad-tint/40 dark:bg-bad-tint/10 text-bad dark:text-[#FDA29B]",
};

export default function Dashboard() {
  return <RailView near={<NearDashboard />} stellar={<StellarDashboard />} elysium={<ElysiumDashboard />} />;
}

function NearDashboard() {
  const { accountId, nearAccountId, evmAddress, walletKind, signIn, ready } = useWallet();
  const isAdmin = useIsAdmin();
  // NEAR RPC only understands NEAR accounts. An EVM signer has no NEAR balance to show.
  const walletBalance = useAccountBalance(nearAccountId);
  const now = useNow(5000);
  const liveMandates = useMyMandates();
  const liveProposals = useProposalsFor(liveMandates.data);

  const [filter, setFilter] = useState<Filter>("All");
  const [notification, setNotification] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(true);

  useEffect(() => {
    try {
      if (localStorage.getItem("bridle_hide_getting_started") === "true") setShowSetup(false);
    } catch {}
  }, []);

  const showNotification = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 4000);
  };

  const isContractConfigured = Boolean(CONFIG.contractId);

  const displayMandates: Mandate[] = liveMandates.data ?? [];
  const displayProposals: Proposal[] = liveProposals.data ?? [];

  const filteredProposals = displayProposals.filter((p) => {
    if (filter === "All") return true;
    if (filter === "Allowed")
      return p.status === "Ready" || p.status === "Signing" || p.status === "Executed";
    if (filter === "Stopped")
      return p.status === "Rejected" || p.status === "Cancelled" || p.status === "Vetoed" || p.status === "Expired";
    if (filter === "Needs review") return p.status === "Waiting" || p.status === "Flagged";
    return true;
  });

  const allowedCount = displayProposals.filter(
    (p) => p.status === "Ready" || p.status === "Signing" || p.status === "Executed"
  ).length;
  const reviewCount = displayProposals.filter(
    (p) => p.status === "Waiting" || p.status === "Flagged"
  ).length;
  const stoppedCount = displayProposals.filter(
    (p) => p.status === "Rejected" || p.status === "Cancelled" || p.status === "Vetoed" || p.status === "Expired"
  ).length;

  // "All" is the full timeline, including rule-created events, so its count must too.
  const counts: Record<Filter, number> = {
    All: displayProposals.length + displayMandates.length,
    "Needs review": reviewCount,
    Allowed: allowedCount,
    Stopped: stoppedCount,
  };

  const activityItems: ActivityItem[] = [
    ...(filter === "All"
      ? displayMandates.map((m) => ({
          id: `rule-${m.id}`,
          timestamp: nsToMs(m.created_at),
          href: `/app/mandates/${m.id}`,
          title: `Spending rule #${m.id} created`,
          detail: `Agent ${m.agent} · ${m.chains.join(" + ")}`,
          statusLabel: m.state === "Active" ? "Active rule" : "Stopped",
          tone: m.state === "Active" ? ("ok" as const) : ("bad" as const),
        }))
      : []),
    ...filteredProposals.map((p) => {
      const mandate = displayMandates.find((m) => m.id === p.mandate_id);
      const outcome = ruleWords(p.reason) || p.flag_reason || proposalStatusDetail(p.status);
      const status = STATUS[p.status];
      return {
        id: `proposal-${p.id}`,
        timestamp: nsToMs(p.created_at),
        href: `/app/proposals/${p.id}`,
        title: `Payment request · ${amountOf(p)}`,
        detail: `${p.chain} · to ${shortAddr(p.recipient, 12, 8)}${mandate && isAdmin ? ` · Rule #${mandate.id}` : ""}${outcome ? ` · ${outcome}` : ""}`,
        statusLabel: status.label,
        tone: status.tone,
      };
    }),
  ].sort((a, b) => b.timestamp - a.timestamp);

  const activeMandates = displayMandates.filter((m) => m.state === "Active" && nsToMs(m.expires_at) > now);
  const hasAgent = displayMandates.some((m) => Boolean(m.agent));
  const hasLimits = displayMandates.some(
    (m) => BigInt(m.per_tx_cap) > BigInt(0) && BigInt(m.daily_cap) >= BigInt(m.per_tx_cap)
  );
  const needsDepositMandates = activeMandates.filter(
    (m) => BigInt(m.bond_posted) < BigInt(m.bond)
  );
  const mineToDecide = displayProposals.filter(
    (p) => p.status === "Waiting" || p.status === "Flagged"
  );

  // Dashboard totals are USDC only; NEAR/USDG rules have their own unit.
  const usdcMandates = activeMandates.filter((m) => unitOfMandate(m) === "USDC");
  const spent = usdcMandates.reduce((a, m) => a + spentToday(m), BigInt(0));
  const cap = usdcMandates.reduce((a, m) => a + BigInt(m.daily_cap || "0"), BigInt(0));

  const isEvm = walletKind === "evm" && Boolean(evmAddress);
  const explorerUrl = isEvm
    ? `https://sepolia.basescan.org/address/${evmAddress}`
    : `${CONFIG.explorer}/address/${accountId}`;

  const focusReview = () => {
    setFilter("Needs review");
    requestAnimationFrame(() => {
      document.getElementById("activity")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const copyAddress = async () => {
    if (!accountId) return;
    try {
      await navigator.clipboard.writeText(accountId);
      showNotification("Wallet address copied.");
    } catch {
      showNotification("Could not copy the wallet address. Select it from your wallet menu.");
    }
  };

  const setupDone = [Boolean(accountId), displayMandates.length > 0, hasAgent, hasLimits].filter(Boolean).length;

  // Rules that can still act come first: a missing deposit, then live rules, then ended ones.
  const rank = (m: Mandate) => {
    if (m.state === "Revoked" || nsToMs(m.expires_at) <= now) return 2;
    if (BigInt(m.bond_posted) < BigInt(m.bond)) return 0;
    return 1;
  };
  const shownRules = [...displayMandates].sort((a, b) => rank(a) - rank(b) || b.id - a.id).slice(0, 4);
  const capPct = cap > BigInt(0) ? Number((spent * BigInt(1000)) / cap) / 10 : 0;

  return (
    <div className="space-y-5 animate-fade-in">
      {notification && (
        <div className="fixed bottom-5 left-4 right-4 z-50 sm:left-auto sm:right-6 sm:w-[380px]" role="status" aria-live="polite">
          <Notice tone="ok" title="Done">
            {notification}
          </Notice>
        </div>
      )}

      {/* Page header: one primary action, one secondary action. */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-tight tracking-[-0.03em] text-ink dark:text-white sm:text-[30px]">
            Dashboard
          </h1>
          <p className="mt-1 text-[13px] text-mute dark:text-dark-mute">
            What your agents can spend, and what they tried to.
          </p>
        </div>
        <div className="flex flex-none items-center gap-2">
          <Link
            id="tour-stress-test-btn"
            href="/app/agent"
            title="Try sending a test payment from your agent"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink dark:border-dark-border dark:bg-dark-card dark:text-white dark:hover:bg-dark-card-hover dark:focus-visible:outline-white"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m6 4 13 8-13 8z" />
            </svg>
            Test agent
          </Link>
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

      <TelegramPrompt hasRule={displayMandates.length > 0} />

      {isContractConfigured && liveMandates.error && (
        <DataError title="Could not load spending rules" onRetry={liveMandates.refresh}>
          {liveMandates.error}
        </DataError>
      )}

      {isContractConfigured && liveProposals.error && (
        <DataError title="Could not load payments" onRetry={liveProposals.refresh}>
          {liveProposals.error}
        </DataError>
      )}

      {showSetup && (!accountId || displayMandates.length === 0 || !hasAgent || !hasLimits) && (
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
                  <div className="h-full rounded-full bg-ink dark:bg-white" style={{ width: `${(setupDone / 4) * 100}%` }} />
                </div>
                <span className="text-xs text-mute dark:text-dark-mute">{setupDone} of 4 done</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowSetup(false);
                try {
                  localStorage.setItem("bridle_hide_getting_started", "true");
                } catch {}
              }}
              className="rounded-lg px-2 py-1 text-xs font-medium text-mute hover:bg-paper hover:text-ink dark:text-dark-mute dark:hover:bg-dark-card-hover dark:hover:text-white"
            >
              Hide
            </button>
          </div>
          <ol className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            <SetupStep
              done={Boolean(accountId)}
              title="Connect wallet"
              href="#"
              action="Connect wallet"
              onAction={!accountId ? signIn : undefined}
            />
            <SetupStep
              done={displayMandates.length > 0}
              title="Create a spending rule"
              href="/app/mandates/new"
              action="Create rule"
            />
            <SetupStep done={hasAgent} title="Choose an agent" href="/app/mandates/new" action="Choose agent" />
            <SetupStep done={hasLimits} title="Set spending limits" href="/app/mandates/new" action="Set limits" />
          </ol>
        </section>
      )}

      {/* Overview: the wallet on the left, today's position on the right. */}
      <section className="overflow-hidden rounded-2xl border border-line bg-white dark:border-dark-border dark:bg-dark-card">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <div className="p-5 sm:p-6">
            <p className="text-[13px] font-medium text-mute dark:text-dark-mute">
              {accountId ? (isEvm ? "EVM wallet" : "Wallet balance") : "Wallet"}
            </p>

            {accountId ? (
              <>
                {isEvm ? (
                  <div className="mt-3">
                    <div className="break-all font-mono text-xl font-semibold tracking-[-0.02em] text-ink dark:text-white sm:text-2xl">
                      {shortAddr(evmAddress ?? accountId, 14, 10)}
                    </div>
                    <p className="mt-2 max-w-md text-[13px] leading-relaxed text-mute dark:text-dark-mute">
                      Base and Robinhood payments are signed from this address. Token balances stay in your EVM wallet.
                    </p>
                  </div>
                ) : (
                  <div className="mt-2">
                    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                      <span className="text-[44px] font-semibold leading-none tracking-[-0.045em] text-ink tabular-nums dark:text-white sm:text-[52px]">
                        {walletBalance.loading && walletBalance.near === 0
                          ? "…"
                          : walletBalance.priceKnown
                            ? walletBalance.usd
                            : walletBalance.near}
                      </span>
                      {!(walletBalance.loading && walletBalance.near === 0) && !walletBalance.priceKnown && (
                        <span className="text-lg font-semibold text-mute dark:text-dark-mute">NEAR</span>
                      )}
                      {walletBalance.isUpdating && (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-mute dark:text-dark-mute">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent dark:bg-[#46D9A4]" />
                          Updating
                        </span>
                      )}
                    </div>
                    <p className="mt-2.5 text-[13px] text-mute dark:text-dark-mute">
                      {walletBalance.priceKnown ? `${walletBalance.near} NEAR. ` : ""}
                      Testnet tokens have no real monetary value.
                    </p>
                    {walletBalance.stale && (
                      <p className="mt-1 text-xs text-warn">
                        Showing an older balance.{" "}
                        <button type="button" onClick={walletBalance.refresh} className="underline hover:no-underline">
                          Retry
                        </button>
                      </p>
                    )}
                  </div>
                )}

                <div className="mt-5 flex flex-wrap items-center gap-2">
                  <Btn size="sm" variant="outline" onClick={copyAddress}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <rect x="9" y="9" width="12" height="12" rx="2" />
                      <path d="M5 15V5a2 2 0 0 1 2-2h10" />
                    </svg>
                    Copy address
                  </Btn>
                  <a
                    href={explorerUrl}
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
                <div className="text-2xl font-semibold tracking-[-0.03em] text-ink dark:text-white sm:text-3xl">
                  Connect your wallet
                </div>
                <p className="mt-2 max-w-md text-[13px] leading-relaxed text-mute dark:text-dark-mute">
                  Connect a NEAR or EVM testnet wallet to see balances, manage spending rules, and approve agent payments.
                </p>
                <Btn size="sm" onClick={signIn} disabled={!ready} className="mt-5">
                  {ready ? "Connect wallet" : "Loading wallet…"}
                </Btn>
              </div>
            )}
          </div>

          {/* Today */}
          <div className="border-t border-line bg-paper/60 p-5 dark:border-dark-border dark:bg-dark-bg/50 sm:p-6 lg:border-l lg:border-t-0">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-[13px] font-medium text-mute dark:text-dark-mute">USDC spent today</p>
              {usdcMandates.length > 0 && cap > BigInt(0) && (
                <span className="font-mono text-xs text-mute tabular-nums dark:text-dark-mute">{capPct.toFixed(capPct < 10 ? 1 : 0)}%</span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-x-2">
              <span className="text-[30px] font-semibold leading-none tracking-[-0.035em] text-ink tabular-nums dark:text-white">
                {usdcMandates.length > 0 ? usdc(spent).replace(/\s*USDC$/, "") : "0.00"}
              </span>
              <span className="text-[13px] text-mute dark:text-dark-mute">
                {!accountId
                  ? "Connect a wallet to see spend"
                  : usdcMandates.length === 0
                    ? "No active USDC rules"
                    : cap > BigInt(0)
                      ? `of ${usdc(cap)} allowed`
                      : "No daily cap set"}
              </span>
            </div>
            <div
              className="mt-3 h-1.5 overflow-hidden rounded-full bg-line dark:bg-dark-border"
              role="progressbar"
              aria-label="USDC spent today against the daily caps"
              aria-valuenow={Math.round(capPct)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className={`h-full rounded-full ${capPct >= 90 ? "bg-warn" : "bg-accent dark:bg-[#46D9A4]"}`}
                style={{ width: `${Math.min(100, capPct)}%` }}
              />
            </div>

            <dl className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-line bg-white px-3.5 py-3 dark:border-dark-border dark:bg-dark-card">
                <dt className="text-xs text-mute dark:text-dark-mute">Active rules</dt>
                <dd className="mt-1 text-[22px] font-semibold leading-tight tracking-[-0.02em] text-ink tabular-nums dark:text-white">
                  {liveMandates.loading && displayMandates.length === 0 ? "…" : activeMandates.length}
                </dd>
                <dd className={`mt-0.5 text-xs ${needsDepositMandates.length > 0 ? "text-warn" : "text-mute dark:text-dark-mute"}`}>
                  {needsDepositMandates.length > 0
                    ? `${needsDepositMandates.length} need${needsDepositMandates.length === 1 ? "s" : ""} a deposit`
                    : `${displayMandates.length} in total`}
                </dd>
              </div>
              <button
                type="button"
                onClick={focusReview}
                disabled={!accountId}
                className={`rounded-xl border px-3.5 py-3 text-left transition-colors disabled:cursor-default ${
                  mineToDecide.length > 0
                    ? "border-warn/40 bg-warn-tint/40 hover:bg-warn-tint/60 dark:bg-warn-tint/10"
                    : "border-line bg-white hover:border-rule dark:border-dark-border dark:bg-dark-card dark:hover:border-dark-mute"
                }`}
              >
                <span className="block text-xs text-mute dark:text-dark-mute">Needs your review</span>
                <span className={`mt-1 block text-[22px] font-semibold leading-tight tracking-[-0.02em] tabular-nums ${mineToDecide.length > 0 ? "text-warn" : "text-ink dark:text-white"}`}>
                  {mineToDecide.length}
                </span>
                <span className={`mt-0.5 block text-xs ${mineToDecide.length > 0 ? "font-medium text-warn" : "text-mute dark:text-dark-mute"}`}>
                  {mineToDecide.length > 0 ? "Review now" : "Nothing waiting"}
                </span>
              </button>
            </dl>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
        {/* Rules */}
        <section className="flex min-w-0 flex-col gap-3 lg:col-span-5" aria-labelledby="rules-title">
          <div className="flex min-w-0 flex-1 flex-col rounded-2xl border border-line bg-white dark:border-dark-border dark:bg-dark-card">
            <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-5">
              <div>
                <h2 id="rules-title" className="text-[17px] font-semibold tracking-[-0.01em] text-ink dark:text-white">
                  Spending rules
                </h2>
                <p className="mt-0.5 text-xs text-mute dark:text-dark-mute">
                  {liveMandates.loading && displayMandates.length === 0
                    ? "Loading your rules…"
                    : displayMandates.length === 0
                      ? "None yet"
                      : `${activeMandates.length} active of ${displayMandates.length}${liveMandates.error ? ". May be out of date." : ""}`}
                </p>
              </div>
              <Link
                href="/app/mandates"
                className="shrink-0 rounded-lg px-2 py-1 text-xs font-semibold text-ink hover:bg-paper dark:text-white dark:hover:bg-dark-card-hover"
              >
                {displayMandates.length > shownRules.length ? `See all ${displayMandates.length}` : "Manage"}
              </Link>
            </div>

            {liveMandates.loading && displayMandates.length === 0 ? (
              <div className="space-y-2 px-5 pb-5">
                <Skeleton className="h-16" />
                <Skeleton className="h-16" />
              </div>
            ) : displayMandates.length === 0 ? (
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
                {shownRules.map((m) => (
                  <RuleRow key={m.id} m={m} now={now} showId={isAdmin} />
                ))}
              </ul>
            )}
          </div>

          <Link
            href="/mcp"
            className="group flex items-center justify-between gap-3 rounded-2xl border border-line bg-white px-5 py-4 transition-colors hover:border-rule dark:border-dark-border dark:bg-dark-card dark:hover:border-dark-mute"
          >
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold text-ink dark:text-white">
                Connect your AI agent with MCP
              </span>
              <span className="mt-0.5 block text-xs text-mute dark:text-dark-mute">
                Setup steps, client config and the tools your agent can call
              </span>
            </span>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="flex-none text-mute transition-transform group-hover:translate-x-0.5 dark:text-dark-mute" aria-hidden>
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </Link>
        </section>

        {/* Activity */}
        <section id="activity" className="flex min-w-0 scroll-mt-20 flex-col lg:col-span-7" aria-labelledby="activity-title">
          <div className="flex min-w-0 flex-1 flex-col rounded-2xl border border-line bg-white dark:border-dark-border dark:bg-dark-card">
            <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-3 pt-5">
              <div>
                <h2 id="activity-title" className="text-[17px] font-semibold tracking-[-0.01em] text-ink dark:text-white">
                  Activity
                </h2>
                <p className="mt-0.5 text-xs text-mute dark:text-dark-mute">
                  {liveProposals.updatedAt
                    ? `Updated ${timeAgo(liveProposals.updatedAt, now)}`
                    : "Rule changes and payment requests"}
                </p>
              </div>

              <div
                className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-0.5 overflow-x-auto px-1 scrollbar-thin sm:mx-0 sm:w-auto sm:px-0"
                role="group"
                aria-label="Filter activity"
              >
                {FILTERS.map((tab) => {
                  const isActive = filter === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      aria-pressed={isActive}
                      className={`flex flex-none items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs transition-colors ${
                        isActive
                          ? "bg-ink font-semibold text-white dark:bg-white dark:text-ink"
                          : "text-mute hover:bg-paper hover:text-ink dark:text-dark-mute dark:hover:bg-dark-card-hover dark:hover:text-white"
                      }`}
                    >
                      {tab}
                      <span className={`font-mono text-[11px] tabular-nums ${isActive ? "opacity-70" : "text-faint dark:text-dark-mute"}`}>
                        {counts[tab]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="max-h-[520px] min-h-0 flex-1 overflow-y-auto border-t border-line scrollbar-thin dark:border-dark-border">
              {activityItems.length === 0 ? (
                <div className="mx-auto max-w-sm px-5 py-14 text-center text-[13px] text-mute dark:text-dark-mute">
                  {!accountId ? (
                    <div className="space-y-1.5">
                      <p className="font-semibold text-ink dark:text-white">Activity will appear here</p>
                      <p className="text-xs leading-relaxed">
                        Connect your wallet to see spending rules and payment requests in one timeline.
                      </p>
                    </div>
                  ) : liveProposals.loading ? (
                    "Loading payments…"
                  ) : liveProposals.error ? (
                    "Payments could not be loaded. See the error above."
                  ) : filter === "Needs review" ? (
                    "No payments need your review."
                  ) : filter === "Allowed" ? (
                    "No allowed payments yet."
                  ) : filter === "Stopped" ? (
                    "No stopped payments."
                  ) : (
                    <div className="space-y-1.5">
                      <p className="font-semibold text-ink dark:text-white">No activity yet</p>
                      <p className="text-xs leading-relaxed">
                        Create a spending rule and payment requests from your agent will show up here.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-line dark:divide-dark-border">
                  {activityItems.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        className="group grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 px-5 py-3.5 transition-colors hover:bg-paper/70 dark:hover:bg-dark-card-hover/60"
                      >
                        <span className={`mt-[7px] h-2 w-2 rounded-full ${DOT[item.tone]}`} aria-hidden />
                        <span className="min-w-0">
                          <span className="block truncate text-[13px] font-semibold text-ink dark:text-white" title={item.title}>
                            {item.title}
                          </span>
                          <span className="mt-0.5 block break-words text-xs leading-relaxed text-mute dark:text-dark-mute">
                            {item.detail}
                          </span>
                        </span>
                        <span className="flex flex-col items-end gap-1.5">
                          <span className={`inline-flex whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-semibold ${CHIP[item.tone]}`}>
                            {item.statusLabel}
                          </span>
                          <span className="whitespace-nowrap font-mono text-[11px] text-mute tabular-nums dark:text-dark-mute">
                            {timeAgo(item.timestamp, now)}
                          </span>
                        </span>
                      </Link>
                    </li>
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

/** One rule as a compact row: who, its state, and today's spend against the cap. */
function RuleRow({ m, now, showId }: { m: Mandate; now: number; showId: boolean }) {
  const name = useRuleName(m.id);
  const unit = unitOfMandate(m);
  const ended = m.state === "Revoked" || nsToMs(m.expires_at) <= now;
  const capV = BigInt(m.daily_cap);
  const spentV = spentToday(m);
  const pct = capV === BigInt(0) ? 0 : Number((spentV * BigInt(1000)) / capV) / 10;
  return (
    <li className="border-b border-line last:border-b-0 dark:border-dark-border">
      <Link
        href={`/app/mandates/${m.id}`}
        className="group block px-5 py-3.5 transition-colors hover:bg-paper/70 dark:hover:bg-dark-card-hover/60"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <span className="block truncate text-[13px] font-semibold text-ink dark:text-white">
              {name || m.agent}
            </span>
            <span className="mt-0.5 block truncate text-xs text-mute dark:text-dark-mute">
              {showId ? `Rule ${m.id} · ` : ""}
              {name ? `${m.agent} · ` : ""}
              {m.chains.join(" + ")}
            </span>
          </div>
          <MandateStatePill m={m} now={now} />
        </div>
        {!ended && (
          <div className="mt-2.5 flex items-center gap-3">
            <div className="h-1 flex-1 overflow-hidden rounded-full bg-line dark:bg-dark-border" aria-hidden>
              <div className="h-full rounded-full bg-accent dark:bg-[#46D9A4]" style={{ width: `${Math.min(100, pct)}%` }} />
            </div>
            <span className="whitespace-nowrap font-mono text-[11px] text-mute tabular-nums dark:text-dark-mute">
              {money(spentV, unit)} / {money(capV, unit)}
            </span>
          </div>
        )}
      </Link>
    </li>
  );
}


function DataError({
  title,
  children,
  onRetry,
}: {
  title: string;
  children: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/30 bg-warn-tint/20 px-3.5 py-2.5 text-xs text-ink dark:bg-warn-tint/10 dark:text-white">
      <p className="min-w-0">
        <strong>{title}:</strong> {children}
      </p>
      {onRetry && (
        <button type="button" onClick={onRetry} className="shrink-0 underline hover:no-underline">
          Retry
        </button>
      )}
    </div>
  );
}

function proposalStatusDetail(status: Proposal["status"]): string {
  switch (status) {
    case "Waiting":
      return "Paused for the owner review window";
    case "Flagged":
      return "Flagged for community review";
    case "Ready":
      return "Cleared by your spending rules";
    case "Signing":
      return "Execution is in progress";
    case "Executed":
      return "Execution completed";
    case "Rejected":
      return "Blocked by a spending rule";
    case "Cancelled":
      return "Cancelled";
    case "Vetoed":
      return "Vetoed by the owner";
    case "Expired":
      return "Review window expired";
  }
}
