"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, Label } from "@/components/app/ui";
import { Row, Tile } from "@/components/app/admin/parts";
import { usePoll } from "@/hooks/usePoll";
import { watchPass } from "@/lib/adminPass";
import { RECENT, TODO } from "@/lib/admin/notes";
import { CONFIG } from "@/lib/config";
import { formatNear, shortAddr } from "@/lib/format";
import { linksOverview } from "@/lib/linkdrop";
import type { PasskeySummary } from "@/lib/passkey/summary";

/** Bridle-wide cards for the owner page: claim links, passkeys, recent changes and what is left. */
export function Overview() {
  return (
    <div className="space-y-5">
      <div className="grid gap-5 lg:grid-cols-2">
        <ClaimLinks />
        <Passkeys />
      </div>
      <div className="grid gap-5 lg:grid-cols-2">
        <NoteList label="Recent changes" items={RECENT} />
        <NoteList label="Still to do" items={TODO} />
      </div>
    </div>
  );
}

function ClaimLinks() {
  const { data, error } = usePoll(CONFIG.linksContract ? "admin-links" : null, linksOverview, 60_000);
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <Label>Claim links (NEAR)</Label>
        {data?.paused && <span className="font-mono text-[11px] uppercase tracking-label text-bad">Paused</span>}
      </div>
      {error && !data && <p className="mt-3 text-[13px] text-bad">Could not read {CONFIG.linksContract}.</p>}
      {!data && !error && <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">Loading…</p>}
      {data && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Made" value={data.stats.created} />
            <Tile label="Claimed" value={data.stats.claimed} />
            <Tile label="Taken back" value={data.stats.cancelled} />
            <Tile label="Imported" value={data.stats.imported} />
          </div>
          <dl className="mt-5 space-y-2 text-[14px]">
            <Row k="Waiting to be claimed">{formatNear(data.stats.held)}</Row>
            <Row k="Claim fee">{formatNear(data.claimFee)}</Row>
            <Row k="Fees collected">{formatNear(data.fees)}</Row>
            <Row k="Contract">{CONFIG.linksContract}</Row>
          </dl>
          {data.recent.length > 0 && (
            <ul className="mt-5 space-y-1.5 text-[13px]">
              {data.recent.map((l) => (
                <li key={l.key} className="flex justify-between gap-3 text-mute dark:text-dark-mute">
                  <span className="truncate">{shortAddr(l.sender)}</span>
                  <span className="font-mono text-ink dark:text-white">{formatNear(l.amount)}</span>
                  <span>{l.state}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-[12.5px] text-mute dark:text-dark-mute">Stellar claim links are not counted here: they have no shared index yet.</p>
        </>
      )}
    </Card>
  );
}

function Passkeys() {
  const [data, setData] = useState<PasskeySummary | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [locked, setLocked] = useState(true);

  const load = useCallback(async (token: string) => {
    setErr(null);
    try {
      const res = await fetch("/api/insight/passkeys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error ?? "Could not load");
      setData(j as PasskeySummary);
    } catch (e) {
      setData(null);
      setErr(e instanceof Error ? e.message : "Could not load");
    }
  }, []);

  useEffect(
    () =>
      watchPass((t) => {
        setLocked(!t);
        if (t) void load(t);
        else setData(null);
      }),
    [load],
  );

  return (
    <Card className="p-5 sm:p-6">
      <Label>Passkeys</Label>
      {locked && <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">Counts of passkey backups on both chains. Unlock with the owner passphrase on the NEAR tab to view them.</p>}
      {err && <p className="mt-3 text-[13px] text-bad">{err}</p>}
      {data && (
        <>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Tile label="Passkeys" value={data.passkeys} />
            <Tile label="NEAR accounts" value={data.accounts.near} />
            <Tile label="Stellar accounts" value={data.accounts.stellar} />
          </div>
          <dl className="mt-5 space-y-2 text-[14px]">
            <Row k="Added this week">{data.addedWeek}</Row>
            <Row k="Used to sign in this week">{data.usedWeek}</Row>
            <Row k="Never used to sign in">{data.neverUsed}</Row>
            <Row k="Last added">{data.lastAdded ? new Date(data.lastAdded).toLocaleString() : "None yet"}</Row>
          </dl>
          <p className="mt-4 text-[12.5px] text-mute dark:text-dark-mute">Counts only. Bridle cannot open the backups.</p>
        </>
      )}
    </Card>
  );
}

function NoteList({ label, items }: { label: string; items: { title: string; detail: string }[] }) {
  return (
    <Card className="p-5 sm:p-6">
      <Label>{label}</Label>
      <ul className="mt-4 space-y-3.5">
        {items.map((i) => (
          <li key={i.title}>
            <p className="text-[14.5px] font-semibold text-ink dark:text-white">{i.title}</p>
            <p className="mt-0.5 text-[13.5px] leading-relaxed text-mute dark:text-dark-mute">{i.detail}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}
