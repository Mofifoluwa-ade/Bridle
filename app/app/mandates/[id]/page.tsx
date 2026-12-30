"use client";

import { ChainSelect, ChainTag } from "@/components/app/ChainSelect";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { BaseAccountCard } from "@/components/app/BaseAccountCard";
import { ConfirmDialog } from "@/components/app/ConfirmDialog";
import { NeedsContract } from "@/components/app/Gate";
import { MandatePolicySummary, MandateStatePill } from "../../../../components/app/MandateCard";
import { ProposalRow } from "../../../../components/app/ProposalRow";
import { TxBanner } from "@/components/app/TxBanner";
import { Addr, Btn, Card, Empty, Field, Label, LinkBtn, NearAccountLink, Notice, PageHeader, Skeleton, monoInputCls } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { useNow, usePoll } from "@/hooks/usePoll";
import { CONFIG } from "@/lib/config";
import { countdown, duration, formatNear, formatNearWithUsd, money, nsToMs, parseNear, parseUnits, unitDecimals, unitOfMandate } from "@/lib/format";
import { api } from "@/lib/near";
import { useRuleName } from "@/hooks/useRuleName";
import { getRuleName, saveRuleName } from "@/lib/ruleNames";
import type { Chain } from "@/lib/types";

function RecipientRow({ chain, address }: { chain: Chain; address: string }) {
  const [copied, setCopied] = useState(false);
  const href =
    chain === "Base"
      ? `https://sepolia.basescan.org/address/${address}`
      : chain === "Robinhood"
        ? `https://explorer.testnet.chain.robinhood.com/address/${address}`
        : chain === "Near"
          ? `${CONFIG.explorer}/address/${address}`
          : null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl border border-line bg-paper/50 px-3.5 py-3 dark:border-dark-border dark:bg-white/[0.03]">
      <ChainTag chain={chain} size={26} name={false} className="flex-none" />
      <div className="min-w-[12rem] flex-1">
        <p className="text-[12px] text-mute dark:text-dark-mute">{chain === "Near" ? "NEAR" : chain}</p>
        <p className="break-all font-mono text-[13px] leading-snug text-ink dark:text-white" title={address}>{address}</p>
      </div>
      <div className="flex flex-none items-center gap-1.5">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(address);
              setCopied(true);
              setTimeout(() => setCopied(false), 1200);
            } catch {}
          }}
          className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-mute transition-colors hover:text-ink dark:border-dark-border dark:hover:text-white"
        >
          {copied ? "Copied" : "Copy"}
        </button>
        {href && (
          <a href={href} target="_blank" rel="noreferrer" className="rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-mute transition-colors hover:text-ink dark:border-dark-border dark:hover:text-white">
            View ↗
          </a>
        )}
      </div>
    </li>
  );
}

export default function MandatePage() {
  const id = Number(useParams<{ id: string }>()?.id);
  return (
    <NeedsContract>
      <Body id={id} />
    </NeedsContract>
  );
}

function Body({ id }: { id: number }) {
  const { accountId, nearAccountId, call, signIn, signMessageFull } = useWallet();
  const isAdmin = useIsAdmin();
  const now = useNow();
  const [recipientChain, setRecipientChain] = useState<Chain>("Base");
  const [recipientAddress, setRecipientAddress] = useState("");
  const m = usePoll(Number.isInteger(id) ? `m${id}` : null, () => api.mandate(id));
  const recipientChains = (m.data?.chains.filter((c) => c === "Base" || c === "Robinhood" || c === "Near") ?? []) as Array<"Base" | "Robinhood" | "Near">;
  const selectedRecipientChain: "Base" | "Robinhood" | "Near" = recipientChains.includes(recipientChain as "Base" | "Robinhood" | "Near") ? recipientChain as "Base" | "Robinhood" | "Near" : recipientChains[0] ?? "Base";
  const evmOwner = usePoll(Number.isInteger(id) ? `mevm${id}` : null, () => api.evmOwner(id));
  const props = usePoll(Number.isInteger(id) ? `mp${id}` : null, () => api.proposals(id, 50));
  const nearBal = usePoll(Number.isInteger(id) ? `mb${id}` : null, () => api.nearBalance(id));
  const registeredRecipient = usePoll(m.data && accountId === m.data.owner ? `agent-recipient:${m.data.agent}:${selectedRecipientChain}` : null, () => api.agentRecipient(m.data!.agent, selectedRecipientChain));
  const [fundAmt, setFundAmt] = useState("1");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState(false);
  const savedName = useRuleName(id);
  useEffect(() => setName(savedName), [savedName]);
  const [nameBusy, setNameBusy] = useState(false);
  const [nameNote, setNameNote] = useState<string | null>(null);

  if (!Number.isInteger(id) || id <= 0)
    return (
      <Card>
        <Empty title="That rule link is not valid" action={<LinkBtn href="/app/mandates">Browse rules</LinkBtn>}>
          Rule links look like <span className="font-mono">/app/mandates/12</span>.
        </Empty>
      </Card>
    );
  if (m.error)
    return (
      <div className="space-y-4">
        <Notice tone="bad" title="Could not read this rule">
          {m.error}
        </Notice>
        <div className="flex flex-wrap gap-3">
          <Btn onClick={m.refresh}>Try again</Btn>
          <LinkBtn href="/app/mandates">Back to rules</LinkBtn>
        </div>
      </div>
    );
  if (m.loading)
    return (
      <div className="space-y-5">
        <Skeleton className="h-20 rounded-2xl" />
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <Skeleton className="h-96 rounded-2xl" />
          <Skeleton className="h-64 rounded-2xl" />
        </div>
      </div>
    );
  if (!m.data) return <Card><Empty title="Spending rule not found" action={<LinkBtn href="/app/mandates">Back to rules</LinkBtn>}>There is no spending rule #{id} on this contract.</Empty></Card>;

  const mandate = m.data;
  const isOwner =
    accountId === mandate.owner ||
    Boolean(evmOwner.data && accountId && accountId.toLowerCase() === evmOwner.data.toLowerCase());
  const canRegisterRecipient = accountId === mandate.owner && !evmOwner.data;
  const isAgent = accountId === mandate.agent;
  const expired = nsToMs(mandate.expires_at) <= now;
  const pending = mandate.pending_limits;
  const unit = unitOfMandate(mandate);
  const pendingReady = pending && now >= nsToMs(pending.effective_at);

  const act = async (key: string, method: string, args: Record<string, unknown>, deposit?: string) => {
    setBusy(key);
    setErr(null);
    try {
      await call({ method, args, deposit });
      m.refresh();
      props.refresh();
      nearBal.refresh();
      registeredRecipient.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const missing = (BigInt(mandate.bond) - BigInt(mandate.bond_posted)).toString();

  const handleWithdrawEvm = async (chain: "Base" | "Robinhood", amount: string, recipient: string) => {
    const raw = parseUnits(amount, 6);
    if (!raw) throw new Error(`Invalid ${chain === "Robinhood" ? "USDG" : "USDC"} amount`);
    await act("wevm", "owner_withdraw_evm", {
      mandate_id: id,
      chain,
      amount: raw.toString(),
      recipient,
    });
  };

  return (
    <>
      <TxBanner what="Transaction" />
      <PageHeader
        title={name || (isAdmin ? `Rule #${mandate.id}` : "Spending rule")}
        lead={`${name && isAdmin ? `Rule #${mandate.id}. ` : ""}Created by ${mandate.owner} for AI agent ${mandate.agent}.`}
        action={<MandateStatePill m={mandate} now={now} />}
      />
      {nameNote && <p className="mb-3 text-[13px] text-mute dark:text-dark-mute">{nameNote}</p>}
      {err && <div className="mb-6"><Notice tone="bad" title="That did not go through">{err}</Notice></div>}

      <div className="mb-5 -mt-2">
        {renaming ? (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={async (e) => {
              e.preventDefault();
              setNameBusy(true);
              setNameNote(null);
              try {
                const out = await saveRuleName(nearAccountId, id, name, nearAccountId ? signMessageFull : null);
                setName(out.name);
                setNameNote(out.synced ? null : "Saved on this browser only.");
                setRenaming(false);
              } catch (e2) {
                setNameNote(e2 instanceof Error ? e2.message : "Could not save that name.");
              } finally {
                setNameBusy(false);
              }
            }}
          >
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="e.g. Rent agent" aria-label="Name for this rule" className="w-56 rounded-lg border border-line bg-white px-3 py-1.5 text-[14px] dark:border-dark-border dark:bg-dark-card" />
            <Btn size="sm" type="submit" busy={nameBusy}>Save name</Btn>
            <Btn size="sm" variant="outline" type="button" onClick={() => { setName(getRuleName(id, nearAccountId)); setRenaming(false); }}>Cancel</Btn>
          </form>
        ) : (
          <button type="button" onClick={() => setRenaming(true)} className="text-[13px] text-mute underline underline-offset-4 hover:text-ink dark:text-dark-mute dark:hover:text-white">
            {name ? "Rename" : "Give this rule a name"} <span className="no-underline">(saved to your wallet)</span>
          </button>
        )}
      </div>

      {!accountId && <div className="mb-6"><Notice title="You are viewing this rule in view-only mode"><button className="font-semibold text-ink underline" onClick={signIn}>Connect your wallet</button> to make changes.</Notice></div>}

      {mandate.state === "Active" && BigInt(missing) > BigInt(0) && (
        <div className="mb-6">
          {isAgent ? (
            <Notice tone="warn" title="Deposit security funds to start making payments (testnet NEAR)">
              <p>This rule requires {formatNearWithUsd(missing)} more in testnet NEAR from your agent account before any payments can be made (test tokens only).</p>
              <Btn className="mt-3" size="sm" busy={busy === "bond"} onClick={() => act("bond", "post_bond", { mandate_id: id }, missing)}>
                Deposit {formatNear(missing)} (testnet NEAR)
              </Btn>
            </Notice>
          ) : (
            <Notice tone="warn" title={`Awaiting security deposit from agent (${mandate.agent})`}>
              <p>
                This rule requires <strong>{formatNearWithUsd(missing)}</strong> in testnet NEAR collateral before the agent can execute payments.
              </p>
              <div className="mt-2.5 text-xs text-mute dark:text-dark-mute flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-line/60 dark:border-dark-border/60">
                <span>
                  {accountId ? (
                    <>
                      <span className="[overflow-wrap:anywhere]">You are signed in as <strong className="font-mono text-ink dark:text-white">{accountId}</strong> ({isOwner ? "Rule Owner" : "Viewer"}). The smart contract requires the deposit to be posted by the agent (<strong className="font-mono text-ink dark:text-white">{mandate.agent}</strong>). To deposit this bond, switch your wallet to <strong className="font-mono text-ink dark:text-white">{mandate.agent}</strong>.</span>
                    </>
                  ) : (
                    <>Sign in with the agent account (<strong className="font-mono">{mandate.agent}</strong>) to deposit this bond.</>
                  )}
                </span>
                <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400 font-medium shrink-0">
                  Awaiting {formatNear(missing)}
                </span>
              </div>
            </Notice>
          )}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6 min-w-0">
          <Card className="p-5 sm:p-7 md:p-8">
            <Label>Spending rules</Label>
            <dl className="mt-5 grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <Row k="Max per payment" v={money(mandate.per_tx_cap, unit)} />
              <Row k="Max per day" v={money(mandate.daily_cap, unit)} />
              <Row k="Pause payments above" v={money(mandate.cooling_threshold, unit)} />
              <Row k="Review delay" v={duration(mandate.challenge_window_s)} />
              <Row k="Blockchains" v={mandate.chains.join(", ")} />
              <Row k="Token" v={mandate.assets.join(", ")} />
              <Row k="Security deposit" v={`${formatNear(mandate.bond_posted)} of ${formatNearWithUsd(mandate.bond)}`} />
              <Row k={expired ? "Rule expired" : "Rule expires"} v={new Date(nsToMs(mandate.expires_at)).toLocaleString()} />
            </dl>
            <div className="mt-6 border-t border-line pt-6">
              <p className="mb-3 text-[15px] font-semibold">Approved recipients</p>
              {mandate.allowlist.length === 0 ? (
                <p className="text-[15px] text-mute">None added. All payments will be blocked.</p>
              ) : (
                <ul className="space-y-2">
                  {mandate.allowlist.map((r, i) => (
                    <RecipientRow key={i} chain={r.chain as Chain} address={r.address} />
                  ))}
                </ul>
              )}
            </div>
          </Card>

          {canRegisterRecipient && mandate.state === "Active" && recipientChains.length > 0 && (
            <Card className="p-5 sm:p-7 md:p-8">
              <Label>Agent receiving address</Label>
              <p className="mt-2 max-w-2xl text-sm text-mute dark:text-dark-mute">
                Register where {mandate.agent} receives payments on a chain. This only names a destination. Every payer must still approve that exact address in their own mandate; this rule grants no spending authority.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-[180px_1fr_auto] sm:items-end">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium text-mute">Chain</span>
                  <select value={selectedRecipientChain} onChange={(e) => setRecipientChain(e.target.value as Chain)} className={monoInputCls}>
                    {mandate.chains.filter((c) => c === "Base" || c === "Robinhood" || c === "Near").map((c) => <option key={c}>{c}</option>)}
                  </select>
                </label>
                <Field label="Destination address">
                  <input className={monoInputCls} value={recipientAddress} onChange={(e) => setRecipientAddress(e.target.value)} placeholder="Address on the selected chain" />
                </Field>
                  <Btn busy={busy === "register-agent"} disabled={!recipientAddress.trim()} onClick={async () => { await act("register-agent", "register_agent_recipient", { mandate_id: id, chain: selectedRecipientChain, address: recipientAddress.trim() }); setRecipientAddress(""); }}>
                  Register
                </Btn>
              </div>
              {registeredRecipient.data ? (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-paper/60 p-3.5 dark:border-dark-border dark:bg-white/[0.03]">
                  <div className="min-w-0"><p className="text-xs text-mute">Current {selectedRecipientChain} destination</p><p className="break-all font-mono text-sm">{registeredRecipient.data.address}</p></div>
                  <Btn variant="outline" size="sm" busy={busy === "unregister-agent"} onClick={() => act("unregister-agent", "unregister_agent_recipient", { mandate_id: id, chain: selectedRecipientChain })}>Remove</Btn>
                </div>
              ) : <p className="mt-3 text-xs text-mute">No receiving address registered for this chain.</p>}
            </Card>
          )}

          {pending && (
            <Notice tone="warn" title="Higher limits waiting to take effect">
              <p>
                New limits: Max {money(pending.per_tx_cap, unit)} per payment, {money(pending.daily_cap, unit)} per day, pause above {money(pending.cooling_threshold, unit)}, review delay {duration(pending.challenge_window_s)}.{" "}
                {pendingReady ? "The safety wait time has ended." : `Takes effect in ${countdown(nsToMs(pending.effective_at) - now)} (safety delay).`}
              </p>
              {pendingReady && (
                <Btn className="mt-3" size="sm" busy={busy === "apply"} onClick={() => act("apply", "apply_pending_limits", { mandate_id: id })}>
                  Apply now
                </Btn>
              )}
            </Notice>
          )}

          {isOwner && mandate.state === "Active" && (
            <Card className="p-5 sm:p-7 md:p-8">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <Label>Change limits</Label>
                  <p className="mt-2 text-xs sm:text-[15px] text-mute">Lowering limits applies immediately. Raising limits waits for the safety delay to protect your funds.</p>
                </div>
                {!edit && <Btn variant="outline" size="sm" onClick={() => setEdit(true)}>Change limits</Btn>}
              </div>
              {edit && <LimitsForm m={mandate} busy={busy === "limits"} onCancel={() => setEdit(false)} onSubmit={async (args) => { await act("limits", "update_limits", { mandate_id: id, ...args }); setEdit(false); }} />}
            </Card>
          )}

          <Card className="overflow-hidden">
            <div className="border-b border-line px-4 sm:px-6 py-4"><Label>Payments requested by agent</Label></div>
            {props.loading ? <div className="p-6"><Skeleton className="h-14" /></div> : props.error && !props.data ? (
              <div className="p-4 sm:p-6">
                <Notice tone="warn" title="Could not load payments for this rule">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span>The network did not answer. Payments may still exist on-chain.</span>
                    <Btn size="sm" variant="outline" onClick={props.refresh}>Try again</Btn>
                  </div>
                </Notice>
              </div>
            ) : (props.data ?? []).length === 0 ? (
              <Empty title="No payments yet">Your agent has not requested any payments under this rule yet.</Empty>
            ) : (
              (props.data ?? []).map((p) => <ProposalRow key={p.id} p={p} now={now} />)
            )}
          </Card>
        </div>

        <aside className="space-y-6 min-w-0">
          <Card className="p-5 sm:p-6">
            <Label>Daily budget</Label>
            {mandate.state !== "Active" || expired ? (
              <p className="mt-2 text-[13px] text-mute dark:text-dark-mute">
                This rule is {mandate.state === "Revoked" ? "stopped" : "expired"}, so these limits no longer allow payments.
              </p>
            ) : null}
            <MandatePolicySummary m={mandate} now={now} />
          </Card>
          {isOwner && mandate.state === "Active" && (
            <Card className="p-5 sm:p-6">
              <Label>Emergency freeze</Label>
              <p className="mt-2 text-xs sm:text-[15px] leading-relaxed text-mute">Stopping this rule immediately blocks your agent from making any more payments. This cannot be undone.</p>
              <Btn variant="danger" className="mt-4 w-full" busy={busy === "revoke"} onClick={() => setConfirmStop(true)}>
                Stop and freeze rule
              </Btn>
              <ConfirmDialog
                open={confirmStop}
                destructive
                title="Stop and freeze this rule?"
                confirmLabel="Stop and freeze"
                cancelLabel="Keep it running"
                busy={busy === "revoke"}
                onCancel={() => setConfirmStop(false)}
                onConfirm={async () => { await act("revoke", "revoke", { mandate_id: id }); setConfirmStop(false); }}
              >
                Your agent will be blocked from making any more payments right away. This cannot be undone.
              </ConfirmDialog>
            </Card>
          )}
          {isAgent && (mandate.state === "Revoked" || expired) && BigInt(mandate.bond_posted) > BigInt(0) && (
            <Card className="p-6">
              <Label>Security deposit</Label>
              <p className="mt-2 text-[15px] text-mute">You can take your {formatNear(mandate.bond_posted)} deposit back once no payments are in flight.</p>
              <Btn className="mt-4 w-full" variant="outline" busy={busy === "wd"} onClick={() => act("wd", "withdraw_bond", { mandate_id: id })}>Withdraw deposit</Btn>
            </Card>
          )}
          {unit === "NEAR" && (
            <Card className="p-5 sm:p-6">
              <Label>NEAR balance</Label>
              <p className="mt-3 font-mono text-[22px] font-medium tabular-nums">{nearBal.data ? formatNear(nearBal.data) : "…"}</p>
              <p className="mt-2 text-xs sm:text-[14px] leading-relaxed text-mute">
                Payments under this rule are paid from this balance. Only the owner can add to it or take it back; the agent cannot touch it.
              </p>
              {isOwner && (() => {
                const amt = parseNear(fundAmt);
                const bal = BigInt(nearBal.data ?? "0");
                const okAmt = amt !== null && amt > BigInt(0);
                return (
                  <div className="mt-4 space-y-3">
                    <Field label="Amount (NEAR)" error={fundAmt && !okAmt ? "Enter an amount above zero" : null}>
                      <input className={monoInputCls} inputMode="decimal" value={fundAmt} onChange={(e) => setFundAmt(e.target.value)} />
                    </Field>
                    <div className="flex flex-wrap gap-3">
                      <Btn size="sm" disabled={!okAmt} busy={busy === "fund"} onClick={() => act("fund", "fund_mandate", { mandate_id: id }, amt!.toString())}>Add NEAR</Btn>
                      <Btn size="sm" variant="outline" disabled={!okAmt || amt! > bal} busy={busy === "wnear"} onClick={() => act("wnear", "withdraw_near", { mandate_id: id, amount: amt!.toString() })}>Take back</Btn>
                    </div>
                  </div>
                );
              })()}
            </Card>
          )}
          {(mandate.chains.includes("Base") || mandate.chains.includes("Robinhood")) && (
            <BaseAccountCard
              mandate={mandate}
              isOwner={isOwner}
              onWithdrawEvm={handleWithdrawEvm}
              withdrawing={busy === "wevm"}
            />
          )}
          <Card className="p-6">
            <Label>Contract address</Label>
            <p className="mt-3 break-all"><NearAccountLink id={CONFIG.contractId} /></p>
          </Card>
        </aside>
      </div>
    </>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div>
      <dt className="text-[14px] text-mute">{k}</dt>
      <dd className="mt-0.5 font-mono text-[16px]">{v}</dd>
    </div>
  );
}

function LimitsForm({ m, busy, onSubmit, onCancel }: { m: import("@/lib/types").Mandate; busy: boolean; onSubmit: (a: Record<string, unknown>) => Promise<void>; onCancel: () => void }) {
  const dec = unitDecimals(unitOfMandate(m));
  const base = BigInt(10) ** BigInt(dec);
  const toDec = (v: string) => { const n = BigInt(v); const w = n / base; const fr = (n % base).toString().padStart(dec, "0").replace(/0+$/, ""); return fr ? `${w}.${fr}` : `${w}`; };
  const [perTx, setPerTx] = useState(toDec(m.per_tx_cap));
  const [daily, setDaily] = useState(toDec(m.daily_cap));
  const [th, setTh] = useState(toDec(m.cooling_threshold));
  const [win, setWin] = useState(String(m.challenge_window_s / 60));
  const p = parseUnits(perTx, dec), d = parseUnits(daily, dec), t = parseUnits(th, dec), w = Number(win) * 60;
  const error = !p || !d || t === null ? "Enter valid amounts" : d < p ? "Daily limit must be at least the per-payment limit" : t > p ? "Pause threshold cannot exceed the per-payment limit" : !(w >= 60 && w <= 86400) ? "Review time must be 1 to 1,440 minutes" : null;
  const loosens = !error && (p! > BigInt(m.per_tx_cap) || d! > BigInt(m.daily_cap) || t! > BigInt(m.cooling_threshold) || w < m.challenge_window_s);
  return (
    <div className="mt-6 space-y-5">
      <div className="grid gap-5 sm:grid-cols-4">
        <Field label="Max per payment"><input className={monoInputCls} value={perTx} onChange={(e) => setPerTx(e.target.value)} /></Field>
        <Field label="Max per day"><input className={monoInputCls} value={daily} onChange={(e) => setDaily(e.target.value)} /></Field>
        <Field label="Pause payments above"><input className={monoInputCls} value={th} onChange={(e) => setTh(e.target.value)} /></Field>
        <Field label="Review delay (min)"><input className={monoInputCls} value={win} onChange={(e) => setWin(e.target.value)} /></Field>
      </div>
      {error ? <p className="text-[14px] text-bad">{error}</p> : <p className="text-[14px] text-mute">{loosens ? `Raising limits takes effect after ${duration(m.challenge_window_s)} for safety.` : "Lowering limits applies immediately."}</p>}
      <div className="flex gap-3">
        <Btn busy={busy} disabled={!!error} onClick={() => onSubmit({ per_tx_cap: p!.toString(), daily_cap: d!.toString(), cooling_threshold: t!.toString(), challenge_window_s: w })}>Save limits</Btn>
        <Btn variant="outline" onClick={onCancel}>Cancel</Btn>
      </div>
    </div>
  );
}
