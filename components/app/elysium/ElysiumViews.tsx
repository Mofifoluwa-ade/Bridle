"use client";

import { useState } from "react";
import { Btn, Card, Empty, Field, Label, LinkBtn, Notice, PageHeader, Skeleton, Stat, monoInputCls } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { useNow, usePoll } from "@/hooks/usePoll";
import { formatUnits, parseUnits, shortAddr } from "@/lib/format";
import { ELYSIUM, elysiumAddrUrl, elysiumConfigured } from "@/lib/elysium/config";
import {
  buildApproveCalldata,
  buildCreateMandateCalldata,
  buildExecuteCalldata,
  buildFundCalldata,
  buildProposePaymentCalldata,
  buildRevokeCalldata,
  buildVetoCalldata,
  buildWithdrawCalldata,
  getErc20Balance,
  getVaultMandate,
  getHypeBalance,
  getVaultPaused,
  listVaultMandatesFor,
  listVaultProposals,
  sendVaultTx,
  type Eip1193,
  type ElysiumMandate,
  type ElysiumProposal,
} from "@/lib/elysium/client";

function evmProvider(): Eip1193 | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { ethereum?: Eip1193 }).ethereum ?? null;
}

function VaultNotConfigured() {
  return (
    <Notice tone="warn" title="Elysium Policy Vault not deployed yet">
      <p className="text-xs leading-relaxed">
        Deploy <code>contract/evm/src/BridlePolicyVault.sol</code> to {ELYSIUM.name} (Chain ID <code>{ELYSIUM.chainId}</code>) and set{" "}
        <code>NEXT_PUBLIC_ELYSIUM_VAULT_CONTRACT</code> in your environment.
      </p>
    </Notice>
  );
}

function EvmConnectPrompt({ why }: { why: string }) {
  const { signIn, ready } = useWallet();
  return (
    <Card className="p-6">
      <Empty
        title="Connect an EVM wallet"
        action={
          <Btn onClick={signIn} disabled={!ready}>
            {ready ? "Connect EVM wallet" : "Loading wallet"}
          </Btn>
        }
      >
        {why}
      </Empty>
    </Card>
  );
}

const fmtTok = (v: bigint, dec = ELYSIUM.tokenDecimals, sym = ELYSIUM.tokenSymbol) =>
  `${formatUnits(v, dec)} ${sym}`;

export function ElysiumDashboard() {
  const { accountId, walletKind } = useWallet();
  const evmAddr = walletKind === "evm" ? accountId : null;
  const configured = elysiumConfigured();

  const hype = usePoll(evmAddr ? `elysium:hype:${evmAddr}` : null, () => getHypeBalance(evmAddr!));
  const tok = usePoll(
    evmAddr && ELYSIUM.tokenAddress ? `elysium:tok:${evmAddr}` : null,
    () => getErc20Balance(ELYSIUM.tokenAddress, evmAddr!)
  );
  const mandates = usePoll(
    configured && evmAddr ? `elysium:m:${evmAddr}` : null,
    () => listVaultMandatesFor(evmAddr)
  );
  const proposals = usePoll(configured ? "elysium:p" : null, () => listVaultProposals(25));

  const list = mandates.data ?? [];
  const pList = proposals.data ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        lead={`Independent EVM spending rules on ${ELYSIUM.name} (Chain ID ${ELYSIUM.chainId}).`}
        action={<LinkBtn href="/app/mandates/new">+ New rule</LinkBtn>}
      />

      {!configured && <VaultNotConfigured />}

      {!evmAddr ? (
        <EvmConnectPrompt why="Connect MetaMask, Rabby, or any EVM wallet to manage Elysium Policy Vault rules directly on-chain." />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card className="p-5">
              <Stat
                label="Wallet"
                value={shortAddr(evmAddr, 8, 6)}
                sub={`${ELYSIUM.name} · ${ELYSIUM.chainId}`}
              />
            </Card>
            <Card className="p-5">
              <Stat
                label={`${ELYSIUM.nativeSymbol} Gas`}
                value={hype.data !== undefined && hype.data !== null ? `${(Number(hype.data) / 1e18).toFixed(4)} ${ELYSIUM.nativeSymbol}` : "—"}
                sub="Native gas token"
              />
            </Card>
            <Card className="p-5">
              <Stat
                label={ELYSIUM.tokenAddress ? `${ELYSIUM.tokenSymbol} Balance` : "Active rules"}
                value={
                  ELYSIUM.tokenAddress
                    ? tok.data !== undefined && tok.data !== null
                      ? fmtTok(tok.data)
                      : "—"
                    : String(list.filter((m) => m.state === "Active").length)
                }
                sub={ELYSIUM.tokenAddress ? `${list.length} rules` : "EVM Policy Vault"}
              />
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <Label>Your Elysium rules</Label>
                <LinkBtn href="/app/mandates" variant="outline" size="sm">View all</LinkBtn>
              </div>
              {mandates.loading ? (
                <Skeleton className="h-24" />
              ) : list.length === 0 ? (
                <p className="text-sm text-mute">No rules yet on {ELYSIUM.name}. Create one to set caps and an agent.</p>
              ) : (
                <ul className="space-y-2.5">
                  {list.slice(0, 5).map((m) => (
                    <li key={m.id} className="flex items-center justify-between rounded-xl border border-line dark:border-dark-border px-3.5 py-2.5 text-sm">
                      <div>
                        <p className="font-semibold text-ink dark:text-white">Rule #{m.id}</p>
                        <p className="font-mono text-xs text-mute">Agent {shortAddr(m.agent, 6, 4)} · Escrow {fmtTok(m.balance)}</p>
                      </div>
                      <span className="font-mono text-xs text-accent dark:text-[#46D9A4]">{m.state}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="p-6 space-y-4">
              <div className="flex items-center justify-between">
                <Label>Recent vault payments</Label>
                <LinkBtn href="/app/watch" variant="outline" size="sm">Watch queue</LinkBtn>
              </div>
              {proposals.loading ? (
                <Skeleton className="h-24" />
              ) : pList.length === 0 ? (
                <p className="text-sm text-mute">No payments proposed on the vault yet.</p>
              ) : (
                <ul className="space-y-2.5">
                  {pList.slice(0, 5).map((p) => (
                    <li key={p.id} className="flex items-center justify-between rounded-xl border border-line dark:border-dark-border px-3.5 py-2.5 text-sm">
                      <div>
                        <p className="font-semibold text-ink dark:text-white">#{p.id} · {fmtTok(p.amount)}</p>
                        <p className="font-mono text-xs text-mute">Rule #{p.mandateId} → {shortAddr(p.recipient, 6, 4)}</p>
                      </div>
                      <span className="font-mono text-xs text-mute">{p.status}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export function ElysiumRules() {
  const { accountId, walletKind } = useWallet();
  const evmAddr = walletKind === "evm" ? accountId : null;
  const configured = elysiumConfigured();
  const mandates = usePoll(configured && evmAddr ? `elysium:rules:${evmAddr}` : null, () => listVaultMandatesFor(evmAddr));
  const [fundAmt, setFundAmt] = useState("10");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const runTx = async (key: string, to: string, data: `0x${string}`) => {
    const provider = evmProvider();
    if (!provider || !evmAddr) return;
    setBusy(key);
    setErr(null);
    try {
      await sendVaultTx(provider, evmAddr, to, data);
      mandates.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Transaction failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Spending rules"
        lead={`On-chain ERC-20 escrow rules enforced directly by BridlePolicyVault on ${ELYSIUM.name}.`}
        action={<LinkBtn href="/app/mandates/new">+ New rule</LinkBtn>}
      />
      {!configured && <VaultNotConfigured />}
      {err && <Notice tone="bad" title="Transaction failed">{err}</Notice>}
      {!evmAddr ? (
        <EvmConnectPrompt why="Connect an EVM wallet to view, fund, withdraw, or revoke your Elysium rules." />
      ) : mandates.loading ? (
        <Skeleton className="h-48" />
      ) : (mandates.data ?? []).length === 0 ? (
        <Card className="p-6">
          <Empty title="No Elysium rules yet" action={<LinkBtn href="/app/mandates/new">Create a rule</LinkBtn>}>
            Create a rule to give an agent bounded ERC-20 spending power on {ELYSIUM.name}.
          </Empty>
        </Card>
      ) : (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <Label>Fund / Withdraw amount ({ELYSIUM.tokenSymbol})</Label>
            <input className={`${monoInputCls} !w-32`} value={fundAmt} onChange={(e) => setFundAmt(e.target.value)} />
          </Card>
          {(mandates.data ?? []).map((m: ElysiumMandate) => {
            const isOwner = m.owner === evmAddr.toLowerCase();
            const rawAmt = parseUnits(fundAmt, ELYSIUM.tokenDecimals);
            const available = m.balance - m.held;
            return (
              <Card key={m.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink dark:text-white">Rule #{m.id} · {m.state}</p>
                    <p className="font-mono text-xs text-mute">
                      Agent: {shortAddr(m.agent, 8, 6)} · Token: {shortAddr(m.token, 8, 6)}
                    </p>
                  </div>
                  <div className="text-right font-mono text-xs">
                    <p className="text-ink dark:text-white font-semibold">Escrow: {fmtTok(m.balance)}</p>
                    <p className="text-mute">Available: {fmtTok(available)} · Held: {fmtTok(m.held)}</p>
                  </div>
                </div>
                <p className="text-xs text-mute">
                  Caps: {fmtTok(m.perTxCap)}/tx · {fmtTok(m.dailyCap)}/day · Review above {fmtTok(m.reviewThreshold)} ({m.challengeWindowS}s window)
                </p>
                {isOwner && ELYSIUM.vaultContract && (
                  <div className="flex flex-wrap gap-2 pt-2 border-t border-line dark:border-dark-border">
                    <Btn
                      size="sm"
                      variant="outline"
                      disabled={!rawAmt || rawAmt <= 0n}
                      busy={busy === `app-${m.id}`}
                      onClick={() => rawAmt && runTx(`app-${m.id}`, m.token, buildApproveCalldata(ELYSIUM.vaultContract, rawAmt))}
                    >
                      1. Approve {ELYSIUM.tokenSymbol}
                    </Btn>
                    <Btn
                      size="sm"
                      disabled={!rawAmt || rawAmt <= 0n || m.state !== "Active"}
                      busy={busy === `fund-${m.id}`}
                      onClick={() => rawAmt && runTx(`fund-${m.id}`, ELYSIUM.vaultContract, buildFundCalldata(m.id, rawAmt))}
                    >
                      2. Fund rule
                    </Btn>
                    <Btn
                      size="sm"
                      variant="outline"
                      disabled={!rawAmt || rawAmt <= 0n || rawAmt > available}
                      busy={busy === `wd-${m.id}`}
                      onClick={() => rawAmt && runTx(`wd-${m.id}`, ELYSIUM.vaultContract, buildWithdrawCalldata(m.id, rawAmt))}
                    >
                      Withdraw
                    </Btn>
                    {m.state === "Active" && (
                      <Btn
                        size="sm"
                        variant="outline"
                        busy={busy === `rev-${m.id}`}
                        onClick={() => runTx(`rev-${m.id}`, ELYSIUM.vaultContract, buildRevokeCalldata(m.id))}
                      >
                        Revoke
                      </Btn>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ElysiumNewMandate() {
  const { accountId, walletKind } = useWallet();
  const evmAddr = walletKind === "evm" ? accountId : null;
  const configured = elysiumConfigured();

  const [agent, setAgent] = useState("");
  const [token, setToken] = useState<string>(ELYSIUM.tokenAddress);
  const [recipient, setRecipient] = useState("");
  const [perTx, setPerTx] = useState("25");
  const [daily, setDaily] = useState("50");
  const [threshold, setThreshold] = useState("10");
  const [windowS, setWindowS] = useState("300");
  const [expiryDays, setExpiryDays] = useState("7");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const isAddr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s.trim());
  const p = parseUnits(perTx, ELYSIUM.tokenDecimals);
  const d = parseUnits(daily, ELYSIUM.tokenDecimals);
  const t = parseUnits(threshold, ELYSIUM.tokenDecimals);
  const valid =
    configured &&
    Boolean(evmAddr) &&
    isAddr(agent) &&
    agent.trim().toLowerCase() !== evmAddr?.toLowerCase() &&
    isAddr(token) &&
    isAddr(recipient) &&
    p !== null &&
    d !== null &&
    t !== null &&
    p > 0n &&
    d >= p &&
    t <= p;

  const submit = async () => {
    const provider = evmProvider();
    if (!valid || !provider || !evmAddr || !ELYSIUM.vaultContract) return;
    setBusy(true);
    setErr(null);
    setTxHash(null);
    try {
      const data = buildCreateMandateCalldata({
        agent: agent.trim(),
        token: token.trim(),
        allowlist: [recipient.trim()],
        perTxCap: p!,
        dailyCap: d!,
        reviewThreshold: t!,
        challengeWindowS: Number(windowS),
        expiryDays: Number(expiryDays),
      });
      const hash = await sendVaultTx(provider, evmAddr, ELYSIUM.vaultContract, data);
      setTxHash(hash);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create rule");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        title="New Elysium rule"
        lead={`Create a self-custodial ERC-20 policy rule on ${ELYSIUM.name} (${ELYSIUM.chainId}).`}
      />
      {!configured && <VaultNotConfigured />}
      {!evmAddr ? (
        <EvmConnectPrompt why="Connect an EVM wallet to sign and deploy your spending rule on Elysium." />
      ) : (
        <Card className="p-6 space-y-4">
          <Field label="Agent EVM address">
            <input className={monoInputCls} placeholder="0x..." value={agent} onChange={(e) => setAgent(e.target.value)} />
          </Field>
          <Field label={`ERC-20 Token address (${ELYSIUM.tokenSymbol})`}>
            <input className={monoInputCls} placeholder="0x..." value={token} onChange={(e) => setToken(e.target.value)} />
          </Field>
          <Field label="Approved recipient address">
            <input className={monoInputCls} placeholder="0x..." value={recipient} onChange={(e) => setRecipient(e.target.value)} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={`Per-payment cap (${ELYSIUM.tokenSymbol})`}>
              <input className={monoInputCls} value={perTx} onChange={(e) => setPerTx(e.target.value)} />
            </Field>
            <Field label={`Daily cap (${ELYSIUM.tokenSymbol})`}>
              <input className={monoInputCls} value={daily} onChange={(e) => setDaily(e.target.value)} />
            </Field>
            <Field label={`Review threshold (${ELYSIUM.tokenSymbol})`}>
              <input className={monoInputCls} value={threshold} onChange={(e) => setThreshold(e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Challenge window (seconds)">
              <input className={monoInputCls} value={windowS} onChange={(e) => setWindowS(e.target.value)} />
            </Field>
            <Field label="Expiry (days, 1–30)">
              <input className={monoInputCls} value={expiryDays} onChange={(e) => setExpiryDays(e.target.value)} />
            </Field>
          </div>
          {err && <Notice tone="bad" title="Could not create rule">{err}</Notice>}
          {txHash && (
            <Notice tone="ok" title="Rule submitted">
              <p className="font-mono text-xs break-all">Tx: {txHash}</p>
            </Notice>
          )}
          <Btn size="lg" disabled={!valid} busy={busy} onClick={submit}>
            Create rule on {ELYSIUM.name}
          </Btn>
        </Card>
      )}
    </div>
  );
}

export function ElysiumWatch() {
  const { accountId, walletKind } = useWallet();
  const evmAddr = walletKind === "evm" ? accountId : null;
  const nowSec = Math.floor(useNow(5000) / 1000);
  const configured = elysiumConfigured();
  const proposals = usePoll(configured ? "elysium:watch" : null, () => listVaultProposals(50));
  const ids = [...new Set((proposals.data ?? []).map((p) => p.mandateId))];
  const mandates = usePoll(ids.length ? `elysium:watch:m:${ids.join(",")}` : null, () => Promise.all(ids.map(getVaultMandate)));
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const act = async (key: string, data: `0x${string}`) => {
    const provider = evmProvider();
    if (!provider || !evmAddr || !ELYSIUM.vaultContract) return;
    setBusy(key);
    setErr(null);
    try {
      await sendVaultTx(provider, evmAddr, ELYSIUM.vaultContract, data);
      proposals.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Transaction failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Watch queue"
        lead={`Payments above a rule's threshold wait for their challenge window on ${ELYSIUM.name}.`}
      />
      {!configured && <VaultNotConfigured />}
      {err && <Notice tone="bad" title="Action failed">{err}</Notice>}
      {proposals.loading ? (
        <Skeleton className="h-48" />
      ) : (proposals.data ?? []).length === 0 ? (
        <Card className="p-6"><Empty title="No vault proposals yet">Payments proposed by agents on Elysium appear here.</Empty></Card>
      ) : (
        <div className="space-y-3">
          {(proposals.data ?? []).map((p: ElysiumProposal) => {
            const ready = p.status === "Waiting" && nowSec >= p.executableAt;
            const m = mandates.data?.find((x) => x?.id === p.mandateId);
            // Only the owner can send a payment above the current cap. A queued change that is due counts.
            const cap = m && (m.pendingLimits && nowSec >= m.pendingLimits.effectiveAt ? m.pendingLimits.perTxCap : m.perTxCap);
            const overCap = p.status === "Waiting" && cap != null && p.amount > cap;
            const isOwner = Boolean(m && evmAddr && m.owner.toLowerCase() === evmAddr.toLowerCase());
            const send = () => {
              if (overCap && !window.confirm("This payment is above the rule's current per-payment limit. Send it anyway?")) return;
              act(`e-${p.id}`, buildExecuteCalldata(p.id));
            };
            return (
              <Card key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-ink dark:text-white">Proposal #{p.id} · {fmtTok(p.amount)}</p>
                  <p className="font-mono text-xs text-mute">
                    Rule #{p.mandateId} → {shortAddr(p.recipient, 8, 6)} · {p.status}
                  </p>
                  {overCap && <p className="text-xs text-bad">Above the current per-payment limit. Only the rule&apos;s owner can send it.</p>}
                </div>
                {p.status === "Waiting" && evmAddr && (
                  <div className="flex gap-2">
                    <Btn size="sm" variant="outline" busy={busy === `v-${p.id}`} onClick={() => act(`v-${p.id}`, buildVetoCalldata(p.id))}>
                      Veto
                    </Btn>
                    {(!overCap || isOwner) && (
                      <Btn size="sm" busy={busy === `e-${p.id}`} onClick={send}>
                        {ready ? "Execute" : "Approve now"}
                      </Btn>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ElysiumTestAgent() {
  const { accountId, walletKind } = useWallet();
  const evmAddr = walletKind === "evm" ? accountId : null;
  const configured = elysiumConfigured();
  const [mandateId, setMandateId] = useState("1");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("5");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);

  const rawAmt = parseUnits(amount, ELYSIUM.tokenDecimals);
  const canSend = Boolean(configured && evmAddr && /^\d+$/.test(mandateId) && /^0x[0-9a-fA-F]{40}$/.test(recipient) && rawAmt && rawAmt > 0n);

  const send = async () => {
    const provider = evmProvider();
    if (!canSend || !provider || !evmAddr || !ELYSIUM.vaultContract) return;
    setBusy(true);
    setErr(null);
    setTxHash(null);
    try {
      const hash = await sendVaultTx(provider, evmAddr, ELYSIUM.vaultContract, buildProposePaymentCalldata(Number(mandateId), rawAmt!, recipient.trim()));
      setTxHash(hash);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Payment failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        title="Test agent payment"
        lead={`Call proposePayment directly on BridlePolicyVault (${ELYSIUM.name}) from the agent's EVM key.`}
      />
      {!configured && <VaultNotConfigured />}
      {!evmAddr ? (
        <EvmConnectPrompt why="Connect the agent's EVM wallet to propose a test payment." />
      ) : (
        <Card className="p-6 space-y-4">
          <Field label="Rule ID">
            <input className={monoInputCls} value={mandateId} onChange={(e) => setMandateId(e.target.value)} />
          </Field>
          <Field label="Recipient 0x address">
            <input className={monoInputCls} placeholder="0x..." value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} />
          </Field>
          <Field label={`Amount (${ELYSIUM.tokenSymbol})`}>
            <input className={monoInputCls} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          {err && <Notice tone="bad" title="Rejected by vault">{err}</Notice>}
          {txHash && <Notice tone="ok" title="Submitted"><p className="font-mono text-xs break-all">{txHash}</p></Notice>}
          <Btn size="lg" disabled={!canSend} busy={busy} onClick={send}>
            Propose payment
          </Btn>
        </Card>
      )}
    </div>
  );
}

export function ElysiumOverviewPage() {
  const paused = usePoll(elysiumConfigured() ? "elysium:paused" : null, () => getVaultPaused());
  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        title={ELYSIUM.name}
        lead="Independent EVM Policy Vault rail — rules, escrow, and settlement live natively on Elysium."
      />
      <Card className="p-6 space-y-3 text-sm">
        <div className="flex justify-between"><span className="text-mute">Chain ID</span><span className="font-mono">{ELYSIUM.chainId}</span></div>
        <div className="flex justify-between"><span className="text-mute">Native gas token</span><span className="font-mono">{ELYSIUM.nativeSymbol}</span></div>
        <div className="flex justify-between"><span className="text-mute">RPC</span><span className="font-mono text-xs">{ELYSIUM.rpc}</span></div>
        <div className="flex justify-between">
          <span className="text-mute">Vault contract</span>
          {ELYSIUM.vaultContract ? (
            <a href={elysiumAddrUrl(ELYSIUM.vaultContract)} target="_blank" rel="noreferrer" className="font-mono text-xs text-accent hover:underline">
              {shortAddr(ELYSIUM.vaultContract, 10, 8)} ↗
            </a>
          ) : (
            <span className="font-mono text-xs text-amber-500">Not configured</span>
          )}
        </div>
        <div className="flex justify-between">
          <span className="text-mute">State</span>
          <span className="font-mono text-xs">{paused.data ? "Paused" : "Active"}</span>
        </div>
      </Card>
    </div>
  );
}
