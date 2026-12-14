"use client";

import { useEffect, useState } from "react";
import { Card, Empty, Label, LinkBtn, Notice, PageHeader, Skeleton, Stat } from "@/components/app/ui";
import { SetupStep } from "@/components/app/SetupStep";
import { TelegramPrompt } from "@/components/app/TelegramPrompt";
import { useRail } from "@/components/app/ChainRail";
import { useNow } from "@/hooks/usePoll";
import { mandateStatus, roleOf, type StellarMandateView } from "@/lib/stellar/read";
import {
  StellarEventRow,
  StellarMandateCard,
  StellarScopeNote,
  StellarWalletButton,
  TrackMandate,
  xlm,
} from "./StellarParts";
import { useStellarEvents, useStellarMandates } from "./useStellarData";

function useNowSeconds() {
  return Math.floor(useNow(15_000) / 1000);
}

function WalletLine({ address }: { address: string | null }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
      <div className="min-w-0">
        <Label>Stellar wallet</Label>
        <p className="mt-1 text-[14px] text-mute dark:text-dark-mute">
          {address
            ? "Connected on testnet. Rules you own or act as agent for are found automatically."
            : "Connect Freighter on testnet to find your rules and sign. You can look around without a wallet."}
        </p>
      </div>
      <StellarWalletButton />
    </Card>
  );
}

function MandateList({ limit }: { limit?: number }) {
  const now = useNowSeconds();
  const { data, error, loading, address, trackedIds } = useStellarMandates();
  const rows = data ?? [];
  if (loading && !data) {
    return (
      <div className="grid gap-4 lg:grid-cols-2">
        <Skeleton className="h-56" />
        <Skeleton className="h-56" />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      {error && (
        <Notice tone="bad" title="Could not read the Stellar contract">
          {error}
        </Notice>
      )}
      {rows.length === 0 && !error ? (
        <Card>
          <Empty
            title="No Stellar rules yet"
            action={
              <LinkBtn href="/app/mandates/new" variant="primary">
                Create a Stellar rule
              </LinkBtn>
            }
          >
            Create one, connect the owner or agent wallet, or track an existing rule by its number.
          </Empty>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {rows.slice(0, limit ?? rows.length).map((m) => (
            <StellarMandateCard key={m.id} m={m} address={address} nowSeconds={now} tracked={trackedIds.includes(m.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function Activity({ limit, mandateIds }: { limit?: number; mandateIds?: number[] | null }) {
  const { data, error, loading } = useStellarEvents();
  const rows = (data ?? []).filter((e) => !mandateIds || (e.mandateId !== null && mandateIds.includes(e.mandateId)));
  return (
    <Card className="p-5 sm:p-6">
      {error && <p className="mb-2 text-sm text-bad">Could not load events: {error}</p>}
      {loading && !data ? (
        <Skeleton className="h-24" />
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-[14px] text-mute dark:text-dark-mute">
          No contract activity in the last 3 days{mandateIds ? " for your rules" : ""}.
        </p>
      ) : (
        <ul className="divide-y divide-line dark:divide-dark-border">
          {rows.slice(0, limit ?? rows.length).map((ev) => (
            <StellarEventRow key={ev.id} ev={ev} />
          ))}
        </ul>
      )}
    </Card>
  );
}

/** "Your first run" checklist, the Stellar counterpart of the NEAR dashboard's. */
function FirstRun({ rows, address }: { rows: StellarMandateView[]; address: string | null }) {
  const { stellarWalletState, connectStellarWallet } = useRail();
  const [show, setShow] = useState(false);
  useEffect(() => {
    try {
      setShow(localStorage.getItem("bridle_hide_getting_started") !== "true");
    } catch {
      setShow(true);
    }
  }, []);
  const owned = address ? rows.filter((m) => roleOf(m, address) === "owner") : [];
  const steps = [
    Boolean(address),
    owned.length > 0,
    owned.some((m) => (m.escrow ?? 0n) > 0n),
  ];
  const done = steps.filter(Boolean).length;
  if (!show || done === steps.length) return null;
  return (
    <section
      className="rounded-2xl border border-line bg-white p-4 shadow-sm dark:border-dark-border dark:bg-dark-card sm:p-5"
      aria-labelledby="stellar-setup-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-wider text-accent dark:text-[#46D9A4]">Your first run</p>
          <h2 id="stellar-setup-title" className="mt-1 text-base font-semibold text-ink dark:text-white">
            Get an agent ready to pay safely on Stellar
          </h2>
          <p className="mt-1 text-xs text-mute dark:text-dark-mute">
            {done} of {steps.length} steps complete. Come back to this checklist any time.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setShow(false);
            try {
              localStorage.setItem("bridle_hide_getting_started", "true");
            } catch {}
          }}
          className="text-xs text-mute hover:text-ink dark:hover:text-white"
        >
          Dismiss
        </button>
      </div>
      <ol className="mt-4 grid gap-2 sm:grid-cols-3">
        <SetupStep
          done={steps[0]}
          title="Connect Freighter"
          href={stellarWalletState.status === "not-installed" ? "https://www.freighter.app/" : "#"}
          action={stellarWalletState.status === "not-installed" ? "Install Freighter" : "Connect wallet"}
          onAction={
            stellarWalletState.status === "not-connected" || stellarWalletState.status === "error"
              ? () => void connectStellarWallet()
              : undefined
          }
        />
        <SetupStep done={steps[1]} title="Create a spending rule" href="/app/mandates/new" action="Create rule" />
        <SetupStep done={steps[2]} title="Fund its escrow" href="/app/mandates" action="Deposit XLM" />
      </ol>
    </section>
  );
}

/** /app on the Stellar rail. */
export function StellarDashboard() {
  const now = useNowSeconds();
  const { data, address } = useStellarMandates();
  const rows = data ?? [];
  const active = rows.filter((m) => mandateStatus(m, now) === "Active").length;
  const escrow = rows.reduce((s, m) => s + (m.escrow ?? 0n), 0n);
  const spent = rows.reduce((s, m) => s + m.spent, 0n);
  return (
    <>
      <PageHeader
        title="Stellar dashboard"
        lead="Your agents' spending rules on Stellar testnet, enforced on-chain."
        action={
          <LinkBtn id="tour-new-mandate-btn" href="/app/mandates/new" variant="primary">
            Create a rule
          </LinkBtn>
        }
      />
      <div className="space-y-6">
        <FirstRun rows={rows} address={address} />
        <TelegramPrompt hasRule={Boolean(address) && rows.some((m) => roleOf(m, address) === "owner")} />
        <WalletLine address={address} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Rules" value={rows.length} sub="tracked or yours" />
          <Stat label="Active" value={active} sub="funded and in date" />
          <Stat label="In escrow" value={formatShort(escrow)} sub="XLM, across rules" />
          <Stat label="Spent" value={formatShort(spent)} sub="XLM, by agents" />
        </div>
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <Label>Spending rules</Label>
            <LinkBtn href="/app/mandates" size="sm">
              View all
            </LinkBtn>
          </div>
          <MandateList limit={4} />
        </section>
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <Label>Recent activity</Label>
            <LinkBtn href="/app/watch" size="sm">
              Open activity
            </LinkBtn>
          </div>
          <Activity limit={6} />
        </section>
        <StellarScopeNote />
      </div>
    </>
  );
}

/** /app/mandates on the Stellar rail. */
export function StellarRules() {
  return (
    <>
      <PageHeader
        title="Spending rules"
        lead="Your Stellar rules: per-payment and total caps, approved payees, expiry and review, enforced on-chain."
        action={
          <LinkBtn href="/app/mandates/new" variant="primary">
            Create new rule
          </LinkBtn>
        }
      />
      <div className="space-y-5">
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <p className="text-[14px] text-mute dark:text-dark-mute">
            Have a rule number from someone else or another browser? Track it here.
          </p>
          <TrackMandate />
        </Card>
        <MandateList />
      </div>
    </>
  );
}

/** /app/watch on the Stellar rail. */
export function StellarWatch() {
  const { data } = useStellarMandates();
  const mine = (data ?? []).map((m) => m.id);
  return (
    <>
      <PageHeader
        title="Stellar activity"
        lead="Every Stellar rule created, funded, paid, approved, withdrawn or revoked, live from Stellar testnet."
      />
      <div className="space-y-6">
        {mine.length > 0 && (
          <section className="space-y-3">
            <Label>Your rules</Label>
            <Activity mandateIds={mine} />
          </section>
        )}
        <section className="space-y-3">
          <Label>Whole contract</Label>
          <Activity />
        </section>
      </div>
    </>
  );
}

function formatShort(stroops: bigint): string {
  const s = xlm(stroops).replace(" XLM", "");
  return s.length > 10 ? Number(s).toLocaleString(undefined, { maximumFractionDigits: 2 }) : s;
}
