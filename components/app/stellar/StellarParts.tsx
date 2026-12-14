"use client";

import { useState } from "react";
import { Btn, Card, LinkBtn, Notice, Pill, monoInputCls } from "@/components/app/ui";
import { useRail } from "@/components/app/ChainRail";
import { formatStroops, stellarEventAlert, type StellarPolicyEvent } from "@/lib/stellar/events";
import { STELLAR, usingSupersededContract } from "@/lib/stellar/config";
import { mandateStatus, roleOf, type MandateStatus, type StellarMandateView } from "@/lib/stellar/read";
import { forgetMandateId, saveMandateId } from "@/lib/stellar/saved";
import { shortAddr } from "@/lib/format";

const STATUS_TONE: Record<MandateStatus, "ok" | "warn" | "bad" | "neutral"> = {
  Active: "ok",
  Unfunded: "warn",
  Spent: "neutral",
  Expired: "neutral",
  Revoked: "bad",
};

export const xlm = (v: bigint | null) => (v === null ? "n/a" : `${formatStroops(v.toString())} XLM`);

/** Header wallet control on the Stellar rail (Freighter, testnet only). */
export function StellarWalletButton() {
  const { stellarWalletState: s, connectStellarWallet } = useRail();
  const [busy, setBusy] = useState(false);
  if (s.status === "connected") {
    return (
      <span
        className="hidden sm:inline-flex flex-none items-center gap-2 whitespace-nowrap rounded-full border border-line dark:border-dark-border bg-white dark:bg-dark-card px-3 py-1.5 font-mono text-[12px] text-ink dark:text-white shadow-2xs"
        title={`${s.address} · Freighter on Stellar testnet`}
      >
        {shortAddr(s.address, 6, 4)}
        <span className="text-dim dark:text-dark-dim">·</span>
        <span className="font-semibold text-accent dark:text-[#46D9A4]">Freighter</span>
      </span>
    );
  }
  if (s.status === "wrong-network") {
    return <Pill tone="bad">Freighter not on testnet</Pill>;
  }
  if (s.status === "not-installed") {
    return (
      <a
        href="https://www.freighter.app/"
        target="_blank"
        rel="noreferrer"
        className="text-[12.5px] font-semibold text-mute underline underline-offset-4 hover:text-ink dark:text-dark-mute dark:hover:text-white"
      >
        Install Freighter
      </a>
    );
  }
  return (
    <Btn
      size="sm"
      busy={busy}
      disabled={s.status === "unknown"}
      onClick={async () => {
        setBusy(true);
        try {
          await connectStellarWallet();
        } finally {
          setBusy(false);
        }
      }}
    >
      {s.status === "unknown" ? "Checking wallet" : "Connect Freighter"}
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
          <span className="font-mono text-[15px] font-semibold text-ink dark:text-white">Mandate #{m.id}</span>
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
        placeholder="Mandate id"
        aria-label="Mandate id to track"
        value={value}
        onChange={(e) => setValue(e.target.value)}
      />
      <Btn size="sm" variant="outline" type="submit" disabled={!valid}>
        Track mandate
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
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3.5">
      <div className="min-w-0">
        <p className="text-[14.5px] font-semibold text-ink dark:text-white">
          {alert?.title ?? `Contract event${ev.mandateId !== null ? ` (mandate #${ev.mandateId})` : ""}`}
        </p>
        {alert?.summary && <p className="mt-0.5 text-[13.5px] text-mute dark:text-dark-mute">{alert.summary}</p>}
      </div>
      <a
        href={STELLAR.explorerTx(ev.txHash)}
        target="_blank"
        rel="noreferrer"
        className="flex-none font-mono text-[12px] text-mute underline underline-offset-4 hover:text-ink dark:text-dark-mute dark:hover:text-white"
      >
        Ledger {ev.ledger} · {shortAddr(ev.txHash, 6, 4)}
      </a>
    </li>
  );
}

export function StellarScopeNote() {
  return (
    <Notice tone="warn" title="Stellar testnet · test tokens only">
      Mandates here live in the <span className="font-mono">bridle_policy</span> Soroban contract{" "}
      <span className="font-mono" title={STELLAR.policyContract}>
        {shortAddr(STELLAR.policyContract, 6, 6)}
      </span>
      , paid in native XLM. Each mandate has its own escrow: the agent can only spend what its owner deposited
      into that mandate.
    </Notice>
  );
}

/**
 * Shown on every Stellar page while the app still points at the first
 * bridle_policy deployment, whose pooled escrow any caller could drain.
 */
export function SupersededContractNotice() {
  if (!usingSupersededContract()) return null;
  return (
    <div className="mb-6">
      <Notice tone="bad" title="Old, unsafe Stellar contract configured">
        This app points at the first <span className="font-mono">bridle_policy</span> deployment, which pooled every
        rule&apos;s escrow so any caller could pay it out. Do not deposit into it. Deploy the current contract and set{" "}
        <span className="font-mono">NEXT_PUBLIC_STELLAR_POLICY_CONTRACT</span> to its id.
      </Notice>
    </div>
  );
}
