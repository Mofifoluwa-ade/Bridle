"use client";

import { useCallback, useEffect, useState } from "react";
import { useRail } from "@/components/app/ChainRail";
import { QrCode } from "@/components/app/QrCode";
import { Btn, Field, Label, Notice, monoInputCls } from "@/components/app/ui";
import { stellarClaimLink } from "@/lib/claimUrl";
import { cleanMemo } from "@/lib/request";
import { STELLAR } from "@/lib/stellar/config";
import { makeStellarLink, takeBackStellarLink } from "@/lib/stellar/linkFlow";
import { checkSpendable } from "@/lib/stellar/spendable";
import { LINK_RESERVE, MIN_LINK, closeOf, linkAmount, linksMadeBy, openLinksOf, savedStellarLinks, type LinkClose } from "@/lib/stellar/links";
import { formatXlm, parseXlm, shortStellar } from "@/lib/stellar/xlm";

/** The made link, with copy and QR, right under the button that made it. */
function MadeLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-2xl border border-accent/30 bg-accent-tint/40 p-4 sm:p-5 dark:border-accent-dark/30 dark:bg-accent-dark/5">
      <Label>Your claim link</Label>
      <p className="mt-3 break-all rounded-xl border border-line bg-paper p-3.5 font-mono text-[12.5px] leading-relaxed dark:border-dark-border dark:bg-dark-bg">{link}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <Btn
          size="sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            } catch {}
          }}
        >
          {copied ? "Copied" : "Copy link"}
        </Btn>
      </div>
      <div className="mt-5"><QrCode value={link} label="Claim link" filename="bridle-claim-link.png" /></div>
      <p className="mt-4 text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">Anyone with this link can claim the money until you take it back. Send it only to the person you mean to pay.</p>
    </div>
  );
}

/** Make a Stellar claim link from the connected wallet. */
export function StellarLinkForm({ address, onMade }: { address: string; onMade: () => void }) {
  const { stellarWallet, syncStellarWallet } = useRail();
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const amt = parseXlm(amount);
  const amtOk = amt !== null && amt >= MIN_LINK;

  const make = async () => {
    if (!amtOk) return;
    setBusy(true);
    setErr(null);
    setMade(null);
    try {
      const live = await syncStellarWallet();
      if (live.status === "connected" && live.address !== address) throw new Error(`Your wallet switched to ${shortStellar(live.address)}. Check the details, then try again. Nothing was sent.`);
      const tooMuch = await checkSpendable(STELLAR.horizon, address, amt!, LINK_RESERVE);
      if (tooMuch) throw new Error(tooMuch);
      const m = cleanMemo(memo);
      const r = await makeStellarLink(stellarWallet, address, amt!, m);
      setMade(stellarClaimLink(window.location.origin, r.secret, m));
      onMade();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not make the link. Nothing was sent.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Field label="Amount (XLM)" error={amount && !amtOk ? `Enter at least ${formatXlm(MIN_LINK)} XLM, up to 7 decimals.` : null}>
        <input className={monoInputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="10" />
      </Field>
      <Field label="Note (optional)" hint="Up to 140 characters.">
        <input className={monoInputCls} value={memo} maxLength={140} onChange={(e) => setMemo(e.target.value)} />
      </Field>
      {err && <Notice tone="bad" title="Not made">{err}</Notice>}
      <div>
        <Btn size="lg" busy={busy} disabled={!amtOk} onClick={make}>Create claim link</Btn>
        {amtOk && (
          <p className="mt-3 text-[13px] leading-relaxed text-mute dark:text-dark-mute">
            Your wallet will send {formatXlm(amt! + LINK_RESERVE)} XLM: {formatXlm(amt!)} XLM for the recipient plus a {formatXlm(LINK_RESERVE)} XLM deposit that Stellar needs to hold the link. The deposit comes back to you, less a tiny network fee, when the link is claimed or you take it back.
          </p>
        )}
      </div>
      {made && <MadeLink link={made} />}
    </>
  );
}

type Row = {
  id: string;
  amount: bigint;
  memo: string;
  createdAt: number | null;
  secret: string | null;
  open: boolean | null;
  close?: LinkClose | null;
};

/** This wallet's Stellar claim links: open ones from any device, history, and this browser's saved ones. */
export function StellarClaimLinks({ address, refreshKey }: { address: string | null; refreshKey: number }) {
  const { stellarWallet } = useRail();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const load = useCallback(async () => {
    const local = savedStellarLinks().filter((l) => !address || l.from === address);
    if (!address) {
      setRows([]);
      return;
    }
    let open: Awaited<ReturnType<typeof openLinksOf>> = [];
    let made: Awaited<ReturnType<typeof linksMadeBy>> = [];
    let reached = true;
    try {
      [open, made] = await Promise.all([openLinksOf(STELLAR.horizon, address), linksMadeBy(STELLAR.horizon, address)]);
    } catch {
      reached = false;
    }
    const byId = new Map<string, Row>();
    for (const m of made) byId.set(m.id, { id: m.id, amount: m.amount, memo: "", createdAt: m.createdAt, secret: null, open: null });
    for (const o of open) byId.set(o.id, { ...(byId.get(o.id) ?? { id: o.id, memo: "", createdAt: null, secret: null }), amount: linkAmount(o.balance), open: true });
    for (const l of local) {
      const r = byId.get(l.id);
      // A saved link Stellar does not know was never funded (the wallet was closed): skip it.
      if (!r) continue;
      byId.set(l.id, { ...r, memo: l.memo, secret: l.secret, createdAt: r.createdAt ?? l.createdAt });
    }
    const list = [...byId.values()].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)).slice(0, 30);
    // Closed ones: ask each link how it ended. A failed check shows "Checking", never a guess.
    const done = await Promise.all(
      list.map(async (r) => {
        if (r.open || !reached) return { ...r, open: reached ? r.open : null };
        try {
          return { ...r, open: false, close: await closeOf(STELLAR.horizon, r.id, address) };
        } catch {
          return { ...r, open: null };
        }
      }),
    );
    setRows(done);
  }, [address]);

  useEffect(() => {
    void load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [load, refreshKey]);

  if (!address || rows.length === 0) return null;

  const copy = async (r: Row) => {
    if (!r.secret) return;
    try {
      await navigator.clipboard.writeText(stellarClaimLink(window.location.origin, r.secret, r.memo));
      setCopied(r.id);
      setTimeout(() => setCopied(null), 1800);
    } catch {}
  };

  const takeBack = async (r: Row) => {
    setBusy(r.id);
    setNote(null);
    try {
      await takeBackStellarLink(stellarWallet, address, r.id);
      setNote("Taken back to your account.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not take it back.");
    } finally {
      setBusy(null);
      void load();
    }
  };

  const status = (r: Row) => {
    if (r.open === null) return { text: "Checking", cls: "bg-black/[0.06] text-mute dark:bg-white/10 dark:text-dark-mute" };
    if (r.open) return { text: "Waiting to be claimed", cls: "bg-warn/15 text-warn" };
    if (r.close?.state === "claimed") return { text: `Claimed by ${shortStellar(r.close.by)}`, cls: "bg-accent-tint text-accent" };
    if (r.close?.state === "taken-back") return { text: "Taken back", cls: "bg-black/[0.06] text-mute dark:bg-white/10 dark:text-dark-mute" };
    return { text: "Closed", cls: "bg-black/[0.06] text-mute dark:bg-white/10 dark:text-dark-mute" };
  };

  return (
    <section>
      <Label>Your claim links</Label>
      <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-white dark:divide-dark-border dark:border-dark-border dark:bg-dark-card">
        {rows.map((r) => {
          const s = status(r);
          return (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
              <div>
                <p className="font-mono text-[15px]">{formatXlm(r.amount)} XLM</p>
                <p className="text-[12.5px] text-mute dark:text-dark-mute">
                  {r.createdAt ? new Date(r.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Made with this wallet"}
                  {r.memo ? ` · ${r.memo}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${s.cls}`}>{s.text}</span>
                {r.close && (
                  <a className="text-[12.5px] text-mute underline underline-offset-2 dark:text-dark-mute" href={STELLAR.explorerTx(r.close.hash)} target="_blank" rel="noreferrer">View ↗</a>
                )}
                {r.open && (
                  <>
                    {r.secret && <Btn size="sm" variant="outline" onClick={() => copy(r)}>{copied === r.id ? "Copied" : "Copy link"}</Btn>}
                    <Btn size="sm" variant="outline" busy={busy === r.id} onClick={() => takeBack(r)}>Take it back</Btn>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {note && <p className="mt-3 text-[13.5px] text-mute dark:text-dark-mute">{note}</p>}
      <p className="mt-3 text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">
        Stellar links do not expire. Take the money back any time before it is claimed; it can only go back to the wallet that made the link. Your links and their history show here on any device, but the link itself can only be copied from the browser that made it. Anyone with a link can claim the money.
      </p>
    </section>
  );
}
