"use client";

import { useCallback, useEffect, useState } from "react";
import { Btn, Card, inputCls } from "@/components/app/ui";
import { CardTitle, Row, Tile } from "@/components/app/admin/parts";
import { usePoll } from "@/hooks/usePoll";
import { watchPass } from "@/lib/adminPass";
import type { Note, NoteKind } from "@/lib/admin/notes";
import { CONFIG } from "@/lib/config";
import { formatNear, shortAddr } from "@/lib/format";
import { linksOverview } from "@/lib/linkdrop";
import type { PasskeySummary } from "@/lib/passkey/summary";

/** Bridle-wide cards for the owner page: claim links, passkeys, recent changes and what is left. */
export function Overview() {
  return (
    <div className="space-y-5">
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <ClaimLinks />
        <Passkeys />
      </div>
      <Notes />
    </div>
  );
}

function ClaimLinks() {
  const { data, error } = usePoll(CONFIG.linksContract ? "admin-links" : null, linksOverview, 60_000);
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <CardTitle>Claim links (NEAR)</CardTitle>
        {data?.paused && <span className="text-xs font-medium text-bad">Paused</span>}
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
          <dl className="mt-4 divide-y divide-line text-[14px] dark:divide-dark-border">
            <Row k="Waiting to be claimed">{formatNear(data.stats.held)}</Row>
            <Row k="Claim fee">{formatNear(data.claimFee)}</Row>
            <Row k="Fees collected">{formatNear(data.fees)}</Row>
            <Row k="Contract">{CONFIG.linksContract}</Row>
          </dl>
          {data.recent.length > 0 && (
            <ul className="mt-5 space-y-1.5 text-[13px]">
              {data.recent.map((l) => (
                <li key={l.key} className="grid grid-cols-[minmax(0,1fr)_auto_5.5rem] items-baseline gap-3 text-mute dark:text-dark-mute">
                  <span className="truncate">{shortAddr(l.sender)}</span>
                  <span className="text-right font-mono tabular-nums text-ink dark:text-white">{formatNear(l.amount)}</span>
                  <span className="text-right">{l.state}</span>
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
      <CardTitle>Passkeys</CardTitle>
      {locked && <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">Counts of passkey backups on both chains. Unlock with the owner passphrase in Visitors and people to view them.</p>}
      {err && <p className="mt-3 text-[13px] text-bad">{err}</p>}
      {data && (
        <>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Tile label="Passkeys" value={data.passkeys} />
            <Tile label="NEAR accounts" value={data.accounts.near} />
            <Tile label="Stellar accounts" value={data.accounts.stellar} />
          </div>
          <dl className="mt-4 divide-y divide-line text-[14px] dark:divide-dark-border">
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

/** "Recent changes" and "Still to do": stored in Supabase, so adding or removing needs no redeploy. */
function Notes() {
  const [token, setToken] = useState<string | null>(null);
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const call = useCallback(async (t: string, body: Record<string, unknown>) => {
    setErr(null);
    const res = await fetch("/api/insight/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: t, ...body }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      setErr(typeof j.error === "string" ? j.error : "Could not load the lists.");
      return false;
    }
    setNotes(j.notes as Note[]);
    return true;
  }, []);

  useEffect(
    () =>
      watchPass((t) => {
        setToken(t);
        if (t) void call(t, { action: "list" });
        else setNotes(null);
      }),
    [call],
  );

  const lists: { kind: NoteKind; label: string }[] = [
    { kind: "recent", label: "Recent changes" },
    { kind: "todo", label: "Still to do" },
  ];
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      {lists.map(({ kind, label }) => (
        <NoteList
          key={kind}
          kind={kind}
          label={label}
          items={notes?.filter((n) => n.kind === kind) ?? null}
          locked={!token}
          err={err}
          add={(title, detail) => (token ? call(token, { action: "add", kind, title, detail }) : Promise.resolve(false))}
          remove={(id) => (token ? call(token, { action: "remove", id }) : Promise.resolve(false))}
        />
      ))}
    </div>
  );
}

function NoteList({
  kind,
  label,
  items,
  locked,
  err,
  add,
  remove,
}: {
  kind: NoteKind;
  label: string;
  items: Note[] | null;
  locked: boolean;
  err: string | null;
  add: (title: string, detail: string) => Promise<boolean>;
  remove: (id: number) => Promise<boolean>;
}) {
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState<number | "add" | null>(null);

  const submit = async () => {
    if (!title.trim() || busy) return;
    setBusy("add");
    if (await add(title, detail)) {
      setTitle("");
      setDetail("");
    }
    setBusy(null);
  };

  return (
    <Card className="p-5 sm:p-6">
      <CardTitle>{label}</CardTitle>
      {locked && <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">Unlock with the owner passphrase in Visitors and people to see and edit this list.</p>}
      {err && !locked && <p className="mt-3 text-[13px] text-bad">{err}</p>}
      {!locked && !items && !err && <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">Loading…</p>}
      {items && (
        <>
          {items.length === 0 && <p className="mt-3 text-[14px] text-mute dark:text-dark-mute">{kind === "todo" ? "Nothing left to do." : "Nothing here yet."}</p>}
          <ul className="mt-4 space-y-3.5">
            {items.map((i) => (
              <li key={i.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[14.5px] font-semibold text-ink dark:text-white">{i.title}</p>
                  {i.detail && <p className="mt-0.5 text-[13.5px] leading-relaxed text-mute dark:text-dark-mute">{i.detail}</p>}
                </div>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={async () => {
                    setBusy(i.id);
                    await remove(i.id);
                    setBusy(null);
                  }}
                  aria-label={`Remove ${i.title}`}
                  className="flex-none text-[12.5px] text-mute underline-offset-2 hover:text-bad hover:underline disabled:opacity-50 dark:text-dark-mute"
                >
                  {busy === i.id ? "Removing…" : "Remove"}
                </button>
              </li>
            ))}
          </ul>
          <form
            className="mt-5 space-y-2.5 border-t border-line pt-4 dark:border-dark-border"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <input className={inputCls} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder={kind === "todo" ? "Something still to do" : "Something that shipped"} aria-label="Title" />
            <textarea className={`${inputCls} min-h-[64px]`} value={detail} maxLength={600} onChange={(e) => setDetail(e.target.value)} placeholder="Detail (optional)" aria-label="Detail" />
            <Btn size="sm" disabled={!title.trim()} busy={busy === "add"}>
              Add
            </Btn>
          </form>
        </>
      )}
    </Card>
  );
}
