"use client";

import { useEffect, useState } from "react";
import { Btn, Card, LinkBtn, Notice, Pill, monoInputCls } from "@/components/app/ui";
import { useRail } from "@/components/app/ChainRail";
import { formatStroops, stellarEventAlert, type StellarPolicyEvent } from "@/lib/stellar/events";
import { STELLAR, usingSupersededContract } from "@/lib/stellar/config";
import { mandateStatus, roleOf, type MandateStatus, type StellarMandateView } from "@/lib/stellar/read";
import { forgetMandateId, saveMandateId } from "@/lib/stellar/saved";
import { shortAddr } from "@/lib/format";
import { useXlmBalance } from "@/hooks/useXlmBalance";

export const STATUS_TONE: Record<MandateStatus, "ok" | "warn" | "bad" | "neutral"> = {
  Active: "ok",
  Unfunded: "warn",
  Spent: "neutral",
  Expired: "neutral",
  Revoked: "bad",
};

export const xlm = (v: bigint | null) => (v === null ? "n/a" : `${formatStroops(v.toString())} XLM`);

/**
 * Header wallet control on the Stellar rail (testnet only). Connecting opens
 * Bridle's Connect wallet window on its Stellar tab, which lists every
 * supported Stellar wallet.
 */
export function StellarWalletButton() {
  const { stellarWalletState: s, connectStellarWallet, disconnectStellarWallet } = useRail();
  const pick = () => connectStellarWallet();
  const balance = useXlmBalance(s.status === "connected" ? s.address : null);
  if (s.status === "connected" || s.status === "wrong-network") {
    const ok = s.status === "connected";
    return (
      <div className="flex items-center gap-2">
        {ok ? (
          <button
            type="button"
            onClick={() => void pick()}
            className="hidden sm:inline-flex flex-none items-center gap-2 whitespace-nowrap rounded-full border border-line dark:border-dark-border bg-white dark:bg-dark-card px-3 py-1.5 font-mono text-[12px] text-ink dark:text-white shadow-2xs hover:border-ink/30 dark:hover:border-white/30"
            title={`${s.address} · ${balance.xlmFormatted} ≈ ${balance.usd}${balance.stale ? " (balance may be out of date)" : balance.priceKnown ? " (Market rate)" : " (price unavailable)"} · ${s.walletName} on Stellar testnet. Click to change wallet.`}
          >
            {shortAddr(s.address, 6, 4)}
            <span className="text-dim dark:text-dark-dim">·</span>
            <span className="font-semibold text-accent dark:text-[#46D9A4]">{balance.loading ? "…" : balance.xlmFormatted}</span>
            <span className="hidden text-mute dark:text-dark-mute text-[11px] font-sans lg:inline">({balance.usd})</span>
          </button>
        ) : (
          <Pill tone="bad">{s.walletName} not on testnet</Pill>
        )}
        <Btn size="sm" variant="outline" onClick={() => void disconnectStellarWallet()}>
          Disconnect
        </Btn>
      </div>
    );
  }
  return (
    <Btn size="sm" disabled={s.status === "unknown"} onClick={() => void pick()}>
      {s.status === "unknown" ? "Checking wallet" : "Connect wallet"}
    </Btn>
  );
}

export function StellarMandateCard({
  m,
  address,
  nowSeconds,
  tracked,
}: {
  m: StellarMandateView;
  address: string | null;
  nowSeconds: number;
  tracked: boolean;
}) {
  const status = mandateStatus(m, nowSeconds);
  const role = roleOf(m, address);
  const pct = m.totalCap > 0n ? Number((m.spent * 1000n) / m.totalCap) / 10 : 0;
  const daysLeft = Math.max(0, Math.ceil((m.expiry - nowSeconds) / 86_400));
  return (
    <Card className="space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[15px] font-semibold text-ink dark:text-white">Rule #{m.id}</span>
          {role && <Pill>{role === "owner" ? "You own it" : "You are the agent"}</Pill>}
        </div>
        <Pill tone={STATUS_TONE[status]}>{status}</Pill>
      </div>
      <div>
        <div className="flex justify-between text-[13px] text-mute dark:text-dark-mute">
          <span>
            Spent <span className="font-mono text-ink dark:text-white">{xlm(m.spent)}</span> of {xlm(m.totalCap)}
          </span>
          <span className="font-mono">{pct}%</span>
        </div>
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line dark:bg-dark-border">
          <div className="h-full rounded-full bg-accent dark:bg-[#46D9A4]" style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
        <Row k="Escrow" v={m.escrow === null ? "pooled (old contract)" : xlm(m.escrow)} />
        <Row k="Per payment" v={xlm(m.perTxCap)} />
        <Row k="Review above" v={m.reviewThreshold > 0n ? xlm(m.reviewThreshold) : "off"} />
        <Row k="Expires" v={status === "Expired" ? "expired" : `in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`} />
        <Row k="Agent" v={shortAddr(m.agent, 6, 4)} title={m.agent} />
        <Row k="Payees" v={m.payees.length === 1 ? shortAddr(m.payees[0], 6, 4) : `${m.payees.length} accounts`} title={m.payees.join("\n")} />
      </dl>
      <div className="flex flex-wrap gap-2">
        <LinkBtn size="sm" href={`/app/mandates/new?mandate=${m.id}#manage`}>
          Manage
        </LinkBtn>
        {tracked ? (
          <Btn size="sm" variant="outline" onClick={() => forgetMandateId(m.id)}>
            Stop tracking
          </Btn>
        ) : (
          <Btn size="sm" variant="outline" onClick={() => saveMandateId(m.id)}>
            Track
          </Btn>
        )}
      </div>
    </Card>
  );
}

function Row({ k, v, title }: { k: string; v: string; title?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-mute dark:text-dark-mute">{k}</dt>
      <dd className="truncate font-mono text-ink dark:text-white" title={title}>
        {v}
      </dd>
    </div>
  );
}

/** "Track mandate #" input; the contract has no owner index to list by. */
export function TrackMandate() {
  const [value, setValue] = useState("");
  const valid = /^\d+$/.test(value.trim());
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        saveMandateId(Number(value.trim()));
        setValue("");
      }}
    >
      <input
        className={`${monoInputCls} max-w-[160px]`}
        inputMode="numeric"
        placeholder="Rule number"
        aria-label="Rule number to track"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Btn size="sm" variant="outline" type="submit" disabled={!valid}>
        Track rule
      </Btn>
    </form>
  );
}

export function StellarEventRow({ ev }: { ev: StellarPolicyEvent }) {
  const alert = stellarEventAlert(ev, {
    appUrl: typeof window === "undefined" ? "" : window.location.origin,
    explorerTx: STELLAR.explorerTx,
    nowMs: 0,
  });
  // Same row as NEAR activity: a status dot, a title, a short detail.
  const tone =
    ev.kind === "mandate_revoked"
      ? "bg-bad"
      : ev.kind === "payment_approved"
        ? "bg-warn"
        : ev.kind === "unknown"
          ? "bg-line dark:bg-dark-border"
          : "bg-accent dark:bg-[#46D9A4]";
  return (
    <li>
      <a href={STELLAR.explorerTx(ev.txHash)} target="_blank" rel="noreferrer" className="group flex gap-3 py-3.5">
        <span className={`mt-1.5 h-2.5 w-2.5 flex-none rounded-full ${tone}`} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <span className="text-xs font-semibold text-ink group-hover:underline dark:text-white">
              {alert?.title ?? `Contract event${ev.mandateId !== null ? ` (rule #${ev.mandateId})` : ""}`}
            </span>
            <span className="font-mono text-[10px] text-mute dark:text-dark-mute">
              Ledger {ev.ledger} · {shortAddr(ev.txHash, 6, 4)}
            </span>
          </span>
          {alert?.summary && (
            <span className="mt-1 block break-words text-[11px] leading-relaxed text-mute dark:text-dark-mute">{alert.summary}</span>
          )}
        </span>
      </a>
    </li>
  );
}

export function StellarScopeNote() {
  return (
    <Notice tone="warn" title="Stellar testnet · test tokens only">
      Rules here are enforced on-chain by Bridle&apos;s Stellar contract{" "}
      <span className="font-mono" title={STELLAR.policyContract}>
        {shortAddr(STELLAR.policyContract, 6, 6)}
      </span>
      , paid in XLM. Each rule has its own escrow: the agent can only spend what its owner deposited
      into that rule.
    </Notice>
  );
}

/**
 * Shown on every Stellar page while the app still points at the first
 * bridle_policy deployment, whose pooled escrow any caller could drain.
 */
/** Slim one-line notice, the same weight as NEAR's. Details open on demand; dismissed per browser session. */
export function SupersededContractNotice() {
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    try {
      setHidden(window.sessionStorage.getItem("bridle:stellar-notice") === "1");
    } catch {}
  }, []);
  if (!usingSupersededContract() || hidden) return null;
  return (
    <div className="mb-3.5 rounded-xl border border-warn/30 bg-warn-tint/20 px-3.5 py-2 text-xs text-warn dark:bg-warn-tint/10">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex-none font-semibold">Notice:</span>
          <span className="truncate">Do not deposit XLM into a Stellar rule yet.</span>
          <button type="button" onClick={() => setOpen((v) => !v)} className="flex-none font-semibold underline underline-offset-2">
            {open ? "Hide" : "Why"}
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            setHidden(true);
            try {
              window.sessionStorage.setItem("bridle:stellar-notice", "1");
            } catch {}
          }}
          aria-label="Dismiss"
          className="flex h-9 w-9 flex-none items-center justify-center rounded text-[12px] text-mute hover:text-ink dark:hover:text-white"
        >
          ✕
        </button>
      </div>
      {open && (
        <p className="pb-1.5 text-[12.5px] leading-relaxed text-ink/80 dark:text-white/80">
          Bridle on Stellar still runs an older contract that does not keep each rule&apos;s escrow separate. Creating rules
          and looking around is fine; hold off on deposits until it is updated.
        </p>
      )}
    </div>
  );
}
