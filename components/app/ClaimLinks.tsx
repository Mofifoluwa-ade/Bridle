"use client";

import { useCallback, useEffect, useState } from "react";
import { formatNear } from "@/lib/format";
import { CONFIG } from "@/lib/config";
import { api } from "@/lib/near";
import { useWallet } from "./WalletProvider";
import { claimLink, claimToAccount, keyBalance, loadDrops, markCancelled, removeDrop } from "@/lib/linkdrop";
import { Btn, Label } from "./ui";

type Row = {
  publicKey: string;
  amount: string;
  memo: string;
  createdAt: number | null;
  secret: string | null;
  /** When the contract stops letting the link be claimed (ms), if it holds the link. */
  expiresAt: number | null;
  waiting: boolean | null;
  /** The sender took it back from this browser. */
  cancelled?: boolean;
};

const LINK_TTL_MS = 2 * 24 * 3_600_000;

/** What a link that is no longer waiting turned into, as far as this browser can tell. */
function closedLabel(d: Row, now: number): string {
  if (d.cancelled) return "Taken back";
  // After the 2 days anyone can trigger the refund, so an old closed link may have gone back to you.
  if (d.createdAt && now - d.createdAt > LINK_TTL_MS) return "Claimed or refunded";
  return "Claimed";
}

function leftLabel(ms: number, now: number): string {
  const left = ms - now;
  if (left <= 0) return "Expired";
  const h = Math.floor(left / 3_600_000);
  return h >= 24 ? `Expires in ${Math.floor(h / 24)}d ${h % 24}h` : h >= 1 ? `Expires in ${h}h` : "Expires in under 1h";
}

/** Claim links this browser has made, and whether each is still waiting to be claimed. */
export function ClaimLinks({ accountId, refreshKey }: { accountId: string | null; refreshKey: number }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const { call } = useWallet();

  const load = useCallback(async () => {
    // The contract is the source of truth for this wallet's links: it survives a cleared
    // browser or another device. This browser adds the secret, so the link can be copied again.
    const local = loadDrops();
    let onChain: Awaited<ReturnType<typeof api.claimsBy>> | null = null;
    if (accountId) {
      try {
        onChain = await api.claimsBy(accountId);
      } catch {
        onChain = null; // an older contract has no list; fall back to this browser's links
      }
    }
    const chainRows: Row[] = (onChain ?? [])
      .filter((e) => e.state === "Pending" || e.state === "Open")
      .map((e) => {
        const d = local.find((x) => x.publicKey === e.key);
        return {
          publicKey: e.key,
          amount: d?.amount ?? e.amount,
          memo: d?.memo ?? "",
          createdAt: d?.createdAt ?? null,
          secret: d?.secret ?? null,
          expiresAt: Math.floor(Number(BigInt(e.expires_at) / BigInt(1_000_000))),
          waiting: true,
        };
      });
    const seen = new Set(chainRows.map((r) => r.publicKey));
    // Links this browser made that the contract does not list: older links on the legacy
    // linkdrop, or ones already claimed. Only this wallet's (or unattributed) ones show.
    const rest = local.filter((d) => !seen.has(d.publicKey) && (!accountId || !d.from || d.from === accountId));
    // A failed check must not read as "Claimed": keep the last known answer, or show "Checking".
    const checked = await Promise.all(
      rest.map(async (d) => {
        const base = { publicKey: d.publicKey, amount: d.amount, memo: d.memo, createdAt: d.createdAt, secret: d.secret, expiresAt: null, cancelled: d.cancelled };
        try {
          return { ...base, waiting: (await keyBalance(d.publicKey)) !== null } as Row;
        } catch {
          return { ...base, waiting: undefined as unknown as boolean | null } as Row;
        }
      }),
    );
    setRows((prev) => [...chainRows, ...checked.map((c) => (c.waiting === undefined ? { ...c, waiting: prev.find((r) => r.publicKey === c.publicKey)?.waiting ?? null } : c))]);
  }, [accountId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load, refreshKey]);

  if (rows.length === 0) return null;

  const copy = async (d: Row) => {
    if (!d.secret) return;
    try {
      await navigator.clipboard.writeText(claimLink(window.location.origin, d.secret, d.memo));
      setCopied(d.publicKey);
      setTimeout(() => setCopied(null), 1800);
    } catch {}
  };

  const reclaim = async (d: Row) => {
    if (!accountId) return;
    setBusy(d.publicKey);
    setNote(null);
    markCancelled(d.publicKey);
    try {
      if (d.expiresAt !== null) {
        // The contract holds this link: the sender cancels it with the wallet, no secret needed.
        await call({ to: CONFIG.contractId, method: "cancel_claim", args: { public_key: d.publicKey }, deposit: "0", gas: "80000000000000" });
      } else if (d.secret) {
        await claimToAccount(d.secret, accountId);
      } else {
        throw new Error("This link's key is not saved in this browser.");
      }
      setNote("Taken back to your account.");
    } catch (e) {
      setNote(e instanceof Error ? e.message : "Could not take it back.");
    } finally {
      setBusy(null);
      load();
    }
  };

  return (
    <section>
      <Label>Your claim links</Label>
      <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-white dark:divide-dark-border dark:border-dark-border dark:bg-dark-card">
        {rows.map((d) => (
          <li key={d.publicKey} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 p-4">
            <div>
              <p className="font-mono text-[15px]">{formatNear(d.amount)}</p>
              <p className="text-[12.5px] text-mute dark:text-dark-mute">
                {d.createdAt ? new Date(d.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Made with this wallet"}
                {d.memo ? ` · ${d.memo}` : ""}
                {d.expiresAt ? ` · ${leftLabel(d.expiresAt, Date.now())}` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2.5 py-1 text-[12px] font-medium ${d.waiting ? "bg-warn/15 text-warn" : d.waiting === false && d.cancelled ? "bg-black/[0.06] text-mute dark:bg-white/10 dark:text-dark-mute" : "bg-accent-tint text-accent"}`}>
                {d.waiting === null ? "Checking" : d.waiting ? "Waiting to be claimed" : closedLabel(d, Date.now())}
              </span>
              {d.waiting === false && (
                <Btn size="sm" variant="outline" onClick={() => { removeDrop(d.publicKey); load(); }}>Remove</Btn>
              )}
              {d.waiting && (
                <>
                  {d.secret && <Btn size="sm" variant="outline" onClick={() => copy(d)}>{copied === d.publicKey ? "Copied" : "Copy link"}</Btn>}
                  <Btn size="sm" variant="outline" busy={busy === d.publicKey} disabled={!accountId} onClick={() => reclaim(d)}>Cancel and take it back</Btn>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      {note && <p className="mt-3 text-[13.5px] text-mute dark:text-dark-mute">{note}</p>}
      <p className="mt-3 text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">
        Links last 2 days. After that the money goes back to the wallet that made them. Your wallet's links are listed here on any device, but the link itself can only be copied from the browser that made it, so copy it before you leave. Anyone with a link can claim the money.
      </p>
    </section>
  );
}
