"use client";

import { Card, Empty, Label, LinkBtn, Notice, PageHeader, Skeleton, Stat } from "@/components/app/ui";
import { useNow } from "@/hooks/usePoll";
import { mandateStatus } from "@/lib/stellar/read";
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
            ? "Connected on testnet. Mandates you own or act as agent for are found automatically."
            : "Connect Freighter on testnet to find your mandates and sign. Reading works without a wallet."}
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
            title="No Stellar mandates yet"
            action={
              <LinkBtn href="/app/mandates/new" variant="primary">
                Create a Stellar rule
              </LinkBtn>
            }
          >
            Create one, connect the owner or agent wallet, or track an existing mandate by its id.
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
          No contract activity in the last 3 days{mandateIds ? " for your mandates" : ""}.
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
        lead="Your agents' spending rules on Stellar testnet, enforced by the bridle_policy Soroban contract."
        action={
          <LinkBtn href="/app/mandates/new" variant="primary">
            Create a rule
          </LinkBtn>
        }
      />
      <div className="space-y-6">
        <WalletLine address={address} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Mandates" value={rows.length} sub="tracked or yours" />
          <Stat label="Active" value={active} sub="funded and in date" />
          <Stat label="In escrow" value={formatShort(escrow)} sub="XLM, across mandates" />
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
        lead="Stellar mandates: per-payment and total caps, approved payees, expiry and review, enforced on-chain."
        action={
          <LinkBtn href="/app/mandates/new" variant="primary">
            Create new rule
          </LinkBtn>
        }
      />
      <div className="space-y-5">
        <Card className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <p className="text-[14px] text-mute dark:text-dark-mute">
            Have a mandate id from someone else or another browser? Track it here.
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
        lead="Every mandate created, funded, paid, approved, withdrawn or revoked on the policy contract, live from Stellar testnet."
      />
      <div className="space-y-6">
        {mine.length > 0 && (
          <section className="space-y-3">
            <Label>Your mandates</Label>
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
