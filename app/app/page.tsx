"use client";

import { useState, useEffect, type ReactNode } from "react";
import Link from "next/link";
import { Btn, LinkBtn, Notice, Skeleton, STATUS } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { RailView } from "@/components/app/ChainRail";
import { StellarDashboard } from "@/components/app/stellar/StellarViews";
import { useMyMandates, useProposalsFor } from "@/hooks/useMyData";
import { useNow } from "@/hooks/usePoll";
import { CONFIG } from "@/lib/config";
import {
  amountOf,
  duration,
  nsToMs,
  shortAddr,
  spentToday,
  timeAgo,
  unitOfMandate,
  usdc,
} from "@/lib/format";
import { useAccountBalance } from "@/hooks/useNearBalance";
import type { Mandate, Proposal } from "@/lib/types";
import { Budget, MandateStatePill } from "@/components/app/MandateCard";
import { TelegramPrompt } from "@/components/app/TelegramPrompt";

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
  warn: "border-warn/30 bg-warn-tint/40 dark:bg-warn-tint/10 text-warn",
  bad: "border-bad/30 bg-bad-tint/40 dark:bg-bad-tint/10 text-bad",
};

export default function Dashboard() {
  return <RailView near={<NearDashboard />} stellar={<StellarDashboard />} />;
}

function NearDashboard() {
  const { accountId, nearAccountId, evmAddress, walletKind, signIn, ready } = useWallet();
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
      const outcome = p.reason || p.flag_reason || proposalStatusDetail(p.status);
      const status = STATUS[p.status];
      return {
        id: `proposal-${p.id}`,
        timestamp: nsToMs(p.created_at),
        href: `/app/proposals/${p.id}`,
        title: `Payment request · ${amountOf(p)}`,
        detail: `${p.chain} · to ${shortAddr(p.recipient, 12, 8)}${mandate ? ` · Rule #${mandate.id}` : ""}${outcome ? ` · ${outcome}` : ""}`,
        statusLabel: status.label,
        tone: status.tone,
      };
    }),
  ].sort((a, b) => b.timestamp - a.timestamp);

  const activeMandates = displayMandates.filter((m) => m.state === "Active");
  const hasAgent = displayMandates.some((m) => Boolean(m.agent));
  const hasLimits = displayMandates.some(
    (m) => BigInt(m.per_tx_cap) > BigInt(0) && BigInt(m.daily_cap) >= BigInt(m.per_tx_cap)
  );
  const needsDepositMandates = activeMandates.filter(
    (m) => BigInt(m.bond_posted) < BigInt(m.bond)
  );
  const readyMandates = activeMandates.filter(
    (m) => BigInt(m.bond_posted) >= BigInt(m.bond)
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

  return (
    <div className="space-y-4 sm:space-y-5 animate-fade-in">
      {notification && (
        <div className="fixed bottom-5 left-4 right-4 z-50 sm:left-auto sm:right-6 sm:w-[380px]" role="status" aria-live="polite">
          <Notice tone="ok" title="Notice">
            {notification}
          </Notice>
        </div>
      )}

      {/* Page header: one primary action, one secondary action. */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-ink dark:text-white sm:text-2xl">
            Dashboard
          </h1>
          <p className="mt-0.5 text-xs text-mute dark:text-dark-mute">
            Spending rules and live payment activity for your agents.
          </p>
        </div>
        <div className="flex flex-none items-center gap-2">
          <Link
            id="tour-stress-test-btn"
            href="/app/agent"
            aria-label="Test your agent"
            title="Try sending a test payment from your agent"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-white px-3 text-xs font-semibold text-ink shadow-2xs transition-all hover:bg-paper dark:border-dark-border dark:bg-dark-card dark:text-white dark:hover:bg-dark-card-hover sm:px-3.5"
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="m5 3 14 9-14 9z" />
            </svg>
            Test agent
          </Link>
          <Link
            id="tour-new-mandate-btn"
            href="/app/mandates/new"
            aria-label="New rule"
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-ink px-3 text-xs font-semibold text-white shadow-sm transition-all hover:opacity-90 dark:bg-white dark:text-ink sm:px-3.5"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
            New rule
          </Link>
        </div>
      </div>

      <TelegramPrompt hasRule={displayMandates.length > 0} />

      {!isContractConfigured && (
        <DataError title="Live data not connected">
          Contract address is not configured.
        </DataError>
      )}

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
          className="rounded-2xl border border-line bg-white p-4 shadow-sm dark:border-dark-border dark:bg-dark-card sm:p-5"
          aria-labelledby="setup-title"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-wider text-accent dark:text-[#46D9A4]">
                Your first run
              </p>
              <h2 id="setup-title" className="mt-1 text-base font-semibold text-ink dark:text-white">
                Get an agent ready to pay safely
              </h2>
              <p className="mt-1 text-xs text-mute dark:text-dark-mute">
                {setupDone} of 4 steps complete. Come back to this checklist any time.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowSetup(false);
                try {
                  localStorage.setItem("bridle_hide_getting_started", "true");
                } catch {}
              }}
              className="text-xs text-mute hover:text-ink dark:hover:text-white"
            >
              Dismiss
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

      {/* Wallet overview */}
      <section className="overflow-hidden rounded-2xl border border-line bg-white shadow-sm dark:border-dark-border dark:bg-dark-card">
        <div className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-medium text-mute dark:text-dark-mute">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-line bg-paper dark:border-dark-border dark:bg-dark-bg">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <rect x="3" y="5" width="18" height="14" rx="2" />
                  <path d="M3 10h18M16 15h2" />
                </svg>
              </span>
              {accountId ? (isEvm ? "EVM wallet" : "NEAR wallet") : "Wallet"}
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-mute dark:border-dark-border dark:bg-dark-bg dark:text-dark-mute">
              <span className="h-1.5 w-1.5 rounded-full bg-accent dark:bg-[#46D9A4]" />
              {isEvm ? "Base + Robinhood · testnet" : `NEAR ${CONFIG.network}`}
            </span>
          </div>

          {accountId ? (
            <>
              {isEvm ? (
                <div className="mt-4">
                  <div className="break-all font-mono text-xl font-semibold tracking-[-0.02em] text-ink dark:text-white sm:text-2xl">
                    {shortAddr(evmAddress ?? accountId, 14, 10)}
                  </div>
                  <p className="mt-2 max-w-xl text-xs leading-relaxed text-mute dark:text-dark-mute">
                    Base and Robinhood payments are signed from this address. Token balances stay in your EVM wallet.
                  </p>
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-4xl font-semibold leading-none tracking-[-0.045em] text-ink tabular-nums dark:text-white sm:text-5xl">
                      {walletBalance.loading && walletBalance.near === 0 ? "Loading…" : walletBalance.usd}
                    </div>
                    <p className="mt-2 text-xs text-mute dark:text-dark-mute">
                      {walletBalance.isUpdating
                        ? `Updating balance… · ${walletBalance.near} NEAR`
                        : `≈ ${walletBalance.near} NEAR · Testnet tokens have no real monetary value`}
                    </p>
                    {walletBalance.stale && (
                      <p className="mt-1 text-[11px] text-warn">
                        Showing an older balance.{" "}
                        <button type="button" onClick={walletBalance.refresh} className="underline hover:no-underline">
                          Retry
                        </button>
                      </p>
                    )}
                  </div>
                  {walletBalance.isUpdating && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-accent dark:text-[#46D9A4]">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent dark:bg-[#46D9A4]" />
                      Updating
                    </span>
                  )}
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <Btn
                  size="sm"
                  variant={mineToDecide.length > 0 ? "primary" : "outline"}
                  onClick={focusReview}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                    <path d="M9 11l3 3 8-8" />
                    <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
                  </svg>
                  Review proposals
                  {mineToDecide.length > 0 && (
                    <span className="ml-0.5 rounded-full bg-warn px-1.5 py-0.5 text-[10px] font-bold leading-none text-white">
                      {mineToDecide.length}
                    </span>
                  )}
                </Btn>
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
                  className="inline-flex min-h-9 items-center gap-1 rounded-xl px-2 text-[13px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
                >
                  View on explorer ↗
                </a>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-mute dark:text-dark-mute">
                <span>Connected as</span>
                <span className="min-w-0 font-mono text-ink [overflow-wrap:anywhere] dark:text-white">{accountId}</span>
                <span aria-hidden>·</span>
                <span>{isEvm ? "EVM signer" : `NEAR ${CONFIG.network}`}</span>
              </div>
            </>
          ) : (
            <div className="mt-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <div className="text-2xl font-semibold tracking-[-0.03em] text-ink dark:text-white sm:text-3xl">
                  Connect your wallet
                </div>
                <p className="mt-2 max-w-lg text-xs leading-relaxed text-mute dark:text-dark-mute">
                  Connect a NEAR or EVM testnet wallet to see balances, manage spending rules, and approve agent payments.
                </p>
              </div>
              <Btn size="sm" onClick={signIn} disabled={!ready} className="shrink-0">
                {ready ? "Connect wallet" : "Loading wallet…"}
              </Btn>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 border-t border-line bg-paper/50 dark:border-dark-border dark:bg-dark-bg/40 sm:grid-cols-3">
          <div className="p-4 sm:px-5">
            <div className="text-[10px] font-mono uppercase tracking-wider text-mute dark:text-dark-mute">
              Active rules
            </div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-ink tabular-nums dark:text-white">
              {liveMandates.loading && displayMandates.length === 0 ? "—" : activeMandates.length}
            </div>
            <p className="mt-0.5 text-[11px] text-mute dark:text-dark-mute">
              {!accountId
                ? "Connect wallet to see rules"
                : needsDepositMandates.length > 0
                  ? `${needsDepositMandates.length} awaiting agent deposit`
                  : `${displayMandates.length} rule${displayMandates.length === 1 ? "" : "s"} total`}
            </p>
          </div>
          <button
            type="button"
            onClick={focusReview}
            disabled={!accountId}
            className="border-t border-line p-4 text-left transition-colors hover:bg-paper disabled:cursor-default disabled:hover:bg-transparent dark:border-dark-border dark:hover:bg-dark-bg/60 dark:disabled:hover:bg-transparent sm:border-l sm:border-t-0 sm:px-5"
          >
            <div className="text-[10px] font-mono uppercase tracking-wider text-mute dark:text-dark-mute">
              Needs your review
            </div>
            <div
              className={`mt-1 text-xl font-semibold tracking-tight tabular-nums ${
                mineToDecide.length > 0 ? "text-warn" : "text-ink dark:text-white"
              }`}
            >
              {mineToDecide.length}
            </div>
            <p className="mt-0.5 text-[11px] text-mute dark:text-dark-mute">
              {!accountId
                ? "Connect wallet to review payments"
                : mineToDecide.length > 0
                  ? "Tap to review paused payments"
                  : "Nothing waiting right now"}
            </p>
          </button>
          <div className="border-t border-line p-4 dark:border-dark-border sm:border-l sm:border-t-0 sm:px-5">
            <div className="text-[10px] font-mono uppercase tracking-wider text-mute dark:text-dark-mute">
              USDC spent today
            </div>
            <div className="mt-1 text-xl font-semibold tracking-tight text-ink tabular-nums dark:text-white">
              {usdcMandates.length > 0 ? usdc(spent) : "—"}
            </div>
            <p className="mt-0.5 text-[11px] text-mute dark:text-dark-mute">
              {!accountId
                ? "Connect wallet to see spend"
                : usdcMandates.length === 0
                  ? "No USDC rules active"
                  : cap > BigInt(0)
                    ? `of ${usdc(cap)} across ${usdcMandates.length} USDC rule${usdcMandates.length === 1 ? "" : "s"}`
                    : "No USDC daily cap configured"}
            </p>
          </div>
        </div>
      </section>

      {mineToDecide.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warn/30 bg-warn-tint/20 p-3 text-xs dark:bg-warn-tint/10">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-semibold text-warn">Needs your review</span>
            <span className="text-ink dark:text-white">
              {mineToDecide.length} payment{mineToDecide.length > 1 ? "s" : ""} paused so you can approve or cancel.
            </span>
          </div>
          <button
            type="button"
            onClick={focusReview}
            className="font-medium text-warn underline hover:opacity-85"
          >
            Review paused payments →
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* Rules */}
        <section className="flex min-w-0 flex-col gap-3 lg:col-span-5">
          <div className="flex min-w-0 flex-col rounded-2xl border border-line bg-white p-4 text-ink shadow-sm dark:border-dark-border dark:bg-dark-card dark:text-dark-text sm:p-5">
            <div className="flex items-center justify-between gap-3 border-b border-line pb-3 dark:border-dark-border">
              <div>
                <h2 className="text-base font-semibold text-ink dark:text-white sm:text-[17px]">
                  Spending rules
                </h2>
                <p className="text-[11.5px] text-mute dark:text-dark-mute">
                  Limits and controls for your agents
                </p>
              </div>
              <Link
                href="/app/mandates"
                className="shrink-0 text-xs font-semibold text-accent hover:underline dark:text-[#46D9A4]"
              >
                Manage rules →
              </Link>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-mute dark:text-dark-mute">
              <span>
                <span className="font-semibold text-ink dark:text-white">{activeMandates.length}</span> active
              </span>
              <span className={needsDepositMandates.length > 0 ? "text-warn" : ""}>
                <span className="font-semibold">{needsDepositMandates.length}</span> need deposit
              </span>
              <span>
                <span className="font-semibold text-ink dark:text-white">{displayMandates.length}</span> total
              </span>
            </div>

            {liveMandates.loading && displayMandates.length === 0 ? (
              <div className="mt-3 space-y-2">
                <Skeleton className="h-24" />
                <Skeleton className="h-24" />
              </div>
            ) : displayMandates.length === 0 ? (
              <div className="mt-3 rounded-xl border border-dashed border-line px-4 py-6 text-center dark:border-dark-border">
                <p className="text-xs font-semibold text-ink dark:text-white">No spending rules yet</p>
                <p className="mt-1 text-[11px] leading-relaxed text-mute dark:text-dark-mute">
                  Create a rule to cap what your agent can spend and where.
                </p>
                <LinkBtn href="/app/mandates/new" variant="primary" size="sm" className="mt-3">
                  Create your first rule
                </LinkBtn>
              </div>
            ) : (
              displayMandates.slice(0, 3).map((m) => (
                <Link
                  key={m.id}
                  href={`/app/mandates/${m.id}`}
                  className="group mt-2.5 block rounded-xl border border-line bg-white p-3.5 transition-colors hover:border-rule dark:border-dark-border dark:bg-dark-card dark:hover:border-dark-mute"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono text-[9.5px] uppercase tracking-wider text-mute dark:text-dark-mute">
                        Rule #{m.id}
                      </span>
                      <span className="mt-0.5 block truncate text-xs font-semibold text-ink group-hover:underline dark:text-white">
                        {m.agent}
                      </span>
                    </div>
                    <MandateStatePill m={m} now={now} />
                  </div>
                  <div className="mt-3">
                    <Budget m={m} />
                  </div>
                  <p className="mt-2 text-[10.5px] text-mute dark:text-dark-mute">
                    {m.chains.join(" + ")} · {duration(m.challenge_window_s)} review window
                  </p>
                </Link>
              ))
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-mute dark:text-dark-mute">
              <span>
                {liveMandates.loading
                  ? "Updating rule summary…"
                  : liveMandates.error
                    ? "Rule summary may be out of date."
                    : displayMandates.length === 0
                      ? "No spending rules created yet."
                      : `${readyMandates.length} funded · ${needsDepositMandates.length} awaiting deposit`}
              </span>
              {displayMandates.length > 3 && (
                <Link href="/app/mandates" className="shrink-0 font-semibold text-accent hover:underline dark:text-[#46D9A4]">
                  +{displayMandates.length - 3} more
                </Link>
              )}
            </div>

            <Link
              href="/mcp"
              className="group mt-4 flex items-center justify-between gap-3 rounded-xl border border-accent/25 bg-accent-tint/20 px-3.5 py-3 dark:bg-accent-tint/10"
            >
              <span>
                <span className="block text-xs font-semibold text-ink dark:text-white">
                  Connect your AI agent with MCP
                </span>
                <span className="mt-0.5 block text-[11px] text-mute dark:text-dark-mute">
                  Setup steps, client config, and the six available tools
                </span>
              </span>
              <span className="text-sm text-accent transition-transform group-hover:translate-x-0.5 dark:text-[#46D9A4]" aria-hidden>
                →
              </span>
            </Link>
          </div>
        </section>

        {/* Activity */}
        <section id="activity" className="flex min-w-0 scroll-mt-20 flex-col lg:col-span-7">
          <div className="flex min-w-0 flex-col rounded-2xl border border-line bg-white p-4 text-ink shadow-sm dark:border-dark-border dark:bg-dark-card dark:text-dark-text sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-line pb-3.5 dark:border-dark-border">
              <div>
                <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-mute dark:text-dark-mute">
                  Activity
                </span>
                <h2 className="text-base font-semibold tracking-[-0.01em] text-ink dark:text-white sm:text-[17px]">
                  What happened
                </h2>
                <p className="mt-0.5 text-[10.5px] text-mute dark:text-dark-mute">
                  {liveProposals.updatedAt
                    ? `Updated ${timeAgo(liveProposals.updatedAt, now)} · newest first`
                    : "Rule changes and payment requests, newest first."}
                </p>
              </div>

              <div className="flex w-full items-center gap-1 overflow-x-auto rounded-full border border-line bg-paper p-1 text-xs scrollbar-thin dark:border-dark-border dark:bg-dark-bg sm:w-auto">
                {FILTERS.map((tab) => {
                  const isActive = filter === tab;
                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      aria-pressed={isActive}
                      className={`flex flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 py-1.5 text-xs transition-all duration-150 ${
                        isActive
                          ? "bg-white font-semibold text-ink shadow-xs dark:bg-dark-card dark:text-white"
                          : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
                      }`}
                    >
                      <span>{tab}</span>
                      <span className={`font-mono text-[10px] ${isActive ? "text-ink dark:text-white" : "text-dim dark:text-dark-dim"}`}>
                        {counts[tab]}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="-mx-4 max-h-[420px] overflow-y-auto scrollbar-thin sm:-mx-5 sm:px-5">
              {activityItems.length === 0 ? (
                <div className="mx-auto max-w-sm px-4 py-14 text-center text-xs text-mute dark:text-dark-mute">
                  {!accountId ? (
                    <div className="space-y-1.5">
                      <p className="text-[13px] font-semibold text-ink dark:text-white">
                        Activity will appear here
                      </p>
                      <p className="leading-relaxed">
                        Connect your wallet to see spending rules and payment requests in one chronological view.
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
                      <p className="text-[13px] font-semibold text-ink dark:text-white">
                        No activity yet
                      </p>
                      <p className="leading-relaxed">
                        Create a spending rule and new payment requests will show up here.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-line dark:divide-dark-border">
                  {activityItems.map((item, index) => (
                    <li key={item.id}>
                      <Link
                        href={item.href}
                        style={{ animationDelay: `${index * 30}ms` }}
                        className="group flex gap-3 py-3.5"
                      >
                        <span className={`mt-1.5 h-2.5 w-2.5 flex-none rounded-full ${DOT[item.tone]}`} aria-hidden />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                            <span className="text-xs font-semibold text-ink group-hover:underline dark:text-white">
                              {item.title}
                            </span>
                            <span className="font-mono text-[10px] text-mute dark:text-dark-mute">
                              {timeAgo(item.timestamp, now)}
                            </span>
                          </span>
                          <span className="mt-1 block break-words text-[11px] leading-relaxed text-mute dark:text-dark-mute">
                            {item.detail}
                          </span>
                          <span className={`mt-1.5 inline-flex rounded-full border px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide ${CHIP[item.tone]}`}>
                            {item.statusLabel}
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

function SetupStep({
  done,
  title,
  href,
  action,
  onAction,
}: {
  done: boolean;
  title: string;
  href: string;
  action: string;
  onAction?: () => void;
}) {
  return (
    <li className="flex min-w-0 items-center gap-2.5 rounded-xl border border-line bg-paper/50 p-3 dark:border-dark-border dark:bg-dark-bg/40">
      <span
        className={`flex h-5 w-5 flex-none items-center justify-center rounded-full text-[10px] font-bold ${
          done
            ? "bg-accent text-white"
            : "border border-line text-mute dark:border-dark-border dark:text-dark-mute"
        }`}
        aria-label={done ? "Complete" : "Not complete"}
      >
        {done ? "✓" : ""}
      </span>
      <span className="min-w-0 flex-1">
        <span
          className={`block truncate text-[11px] font-semibold ${
            done ? "text-mute line-through dark:text-dark-mute" : "text-ink dark:text-white"
          }`}
        >
          {title}
        </span>
        {done ? (
          <span className="mt-0.5 block text-[10px] text-mute dark:text-dark-mute">Done</span>
        ) : onAction ? (
          <button
            type="button"
            onClick={onAction}
            className="mt-0.5 text-[10px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
          >
            {action} →
          </button>
        ) : (
          <Link
            href={href}
            className="mt-0.5 inline-block text-[10px] font-semibold text-accent hover:underline dark:text-[#46D9A4]"
          >
            {action} →
          </Link>
        )}
      </span>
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
