"use client";

import { useState } from "react";
import { usePoll } from "@/hooks/usePoll";
import { CONFIG } from "@/lib/config";
import { countdown, formatNear, formatNearWithUsd } from "@/lib/format";
import { api } from "@/lib/near";
import type { Mandate, Proposal } from "@/lib/types";
import { Btn, Notice, inputCls } from "./ui";
import { useWallet } from "./WalletProvider";

/** Every action the connected account may take on one proposal. Shows only what applies. */
export function ProposalActions({ proposal: p, mandate: m, now, onDone, intent = null, hideConnect = false }: { proposal: Proposal; mandate: Mandate; now: number; onDone: () => void; intent?: "approve" | "block" | null; hideConnect?: boolean }) {
  const { accountId, call, signIn } = useWallet();
  const evmOwner = usePoll(`pevm${m.id}`, () => api.evmOwner(m.id));
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [flagging, setFlagging] = useState(false);

  const isOwner =
    accountId === m.owner ||
    Boolean(evmOwner.data && accountId && accountId.toLowerCase() === evmOwner.data.toLowerCase());
  const execAt = Number(BigInt(p.executable_at) / BigInt(1_000_000));
  const windowOpen = now < execAt;
  const run = async (key: string, method: string, args: Record<string, unknown>, deposit?: string) => {
    setBusy(key);
    setErr(null);
    try {
      await call({ method, args, deposit });
      onDone();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const bondYocto = (BigInt(m.bond) / BigInt(10)).toString();
  const canVeto = isOwner && ["Waiting", "Ready", "Flagged"].includes(p.status);
  const canResolve = isOwner && p.status === "Flagged";
  const due = m.pending_limits && now >= Number(BigInt(m.pending_limits.effective_at) / BigInt(1_000_000));
  const cap = BigInt(due ? m.pending_limits!.per_tx_cap : m.per_tx_cap);
  const overCap = BigInt(p.amount) > cap && (p.status === "Ready" || p.status === "Waiting") && m.state === "Active";
  const dailyCap = BigInt(due ? m.pending_limits!.daily_cap : m.daily_cap);
  const nowDay = BigInt(Math.floor(now / 86_400_000));
  const spentToday = BigInt(m.day_index) < nowDay ? 0n : BigInt(m.spent_today);
  const overDaily = spentToday > dailyCap && (p.status === "Ready" || p.status === "Waiting") && m.state === "Active";
  const overLimit = overCap || overDaily;
  const canOverride = accountId === m.owner && !evmOwner.loading && !evmOwner.data;
  const canExecute = (p.status === "Ready" || (p.status === "Waiting" && !windowOpen)) && m.state === "Active" && (!overLimit || canOverride);
  const canFlag = p.status === "Waiting" && windowOpen && accountId !== m.owner && accountId !== m.agent;
  // Held payments cannot be sent until the review timer ends. Show that to the owner instead of hiding the button.
  const holding = isOwner && p.status === "Waiting" && windowOpen && m.state === "Active" && (!overLimit || canOverride);
  const send = () => {
    if (overLimit && !window.confirm("This payment is above the rule's current limit. Send it anyway?")) return;
    run("exec", "execute", { proposal_id: p.id });
  };
  const canExpire = p.status === "Flagged" && !windowOpen;
  const canTimeout = p.status === "Signing" && p.chain !== "Near" && now >= execAt + 3600_000;

  if (!canVeto && !canResolve && !canExecute && !holding && !canFlag && !canExpire && !canTimeout && !overLimit) return null;
  if (!accountId) {
    if (hideConnect) return null;
    return (
      <div className="flex items-center gap-3">
        <Btn onClick={signIn}>Connect wallet to take action</Btn>
      </div>
    );
  }

  const ring = "ring-2 ring-offset-2 ring-accent dark:ring-[#46D9A4] dark:ring-offset-dark-bg";
  return (
    <div className="space-y-4">
      {isOwner && intent && (
        <Notice title={intent === "approve" ? "You opened this to approve it" : "You opened this to block it"}>
          Check the amount and recipient above, then press {intent === "approve" ? "Approve" : "Cancel payment"}. Nothing happens until you do.
        </Notice>
      )}
      <div className="flex flex-wrap gap-3">
        {canResolve && (
          <>
            <Btn variant="dangerSolid" busy={busy === "confirm"} onClick={() => run("confirm", "resolve_flag", { proposal_id: p.id, confirm: true })}>
              Confirm bad payment & reward reviewer
            </Btn>
            <Btn variant="outline" busy={busy === "dismiss"} onClick={() => run("dismiss", "resolve_flag", { proposal_id: p.id, confirm: false })}>
              Dismiss report & allow payment
            </Btn>
          </>
        )}
        {canVeto && (
          <Btn variant="danger" className={intent === "block" ? ring : ""} busy={busy === "veto"} onClick={() => run("veto", "veto", { proposal_id: p.id })}>
            Cancel payment
          </Btn>
        )}
        {canExecute && (
          <Btn variant="accent" className={intent === "approve" ? ring : ""} busy={busy === "exec"} onClick={send}>
            Approve & send payment
          </Btn>
        )}
        {holding && (
          <Btn variant="accent" className={intent === "approve" ? ring : ""} busy={busy === "exec"} onClick={send}>
            Approve & send now
          </Btn>
        )}
        {canExpire && (
          <Btn variant="outline" busy={busy === "expire"} onClick={() => run("expire", "expire_flag", { proposal_id: p.id })}>
            Close expired report
          </Btn>
        )}
        {canTimeout && (
          <Btn variant="outline" busy={busy === "timeout"} onClick={() => run("timeout", "timeout_signing", { proposal_id: p.id })}>
            Expire stuck signing
          </Btn>
        )}
        {canFlag && !flagging && (
          <Btn variant="outline" onClick={() => setFlagging(true)}>
            Report suspicious payment
          </Btn>
        )}
      </div>

      {canFlag && flagging && (
        <div className="rounded-2xl border border-line dark:border-dark-border bg-paper dark:bg-dark-card p-5 transition-colors">
          <p className="text-[15px] font-semibold text-ink dark:text-white">Why does this look suspicious?</p>
          <input className={inputCls} maxLength={280} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="One sentence explaining what looks wrong..." />
          <p className="mt-2 text-[14px] text-mute dark:text-dark-mute">
            You deposit {formatNearWithUsd(bondYocto)} in testnet tokens (not real money). If the owner agrees with you, you earn 40% of the agent's security deposit as a reward. If the owner dismisses your report, your deposit is given to the agent.
          </p>
          <div className="mt-4 flex gap-3">
            <Btn busy={busy === "flag"} disabled={!reason.trim()} onClick={() => run("flag", "flag", { proposal_id: p.id, reason: reason.trim() }, bondYocto)}>
              Deposit test tokens & submit report
            </Btn>
            <Btn variant="outline" onClick={() => setFlagging(false)}>
              Cancel
            </Btn>
          </div>
        </div>
      )}
      {holding && (
        <p className="text-[13px] text-mute dark:text-dark-mute">
          This payment is above your review threshold, so everyone else has to wait out the review timer ({countdown(execAt - now)} left) while watchers can report it. As the owner you can approve and send it now, or cancel it.
        </p>
      )}
      {overLimit && (
        <Notice tone="warn" title={overCap ? "Above the current per-payment limit" : "Above the current daily limit"}>
          {canOverride
            ? "The limit was lowered after this payment was proposed. Only you can send it."
            : "The limit was lowered after this payment was proposed, so it cannot be sent. The owner can cancel it or raise the limit."}
        </Notice>
      )}
      {err && <Notice tone="bad" title="That did not go through">{err}</Notice>}
      <p className="text-[13px] text-mute dark:text-dark-mute">Signed with {accountId} on NEAR testnet (no real money).</p>
    </div>
  );
}
