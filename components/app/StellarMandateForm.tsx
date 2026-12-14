"use client";

import { useMemo, useState } from "react";
import { Btn, Card, Field, Label, Notice, Pill, monoInputCls } from "@/components/app/ui";
import { ChainLogo } from "@/components/ChainLogo";
import { STELLAR } from "@/lib/stellar/config";
import {
  approvePaymentInvocation,
  createMandateInvocation,
  depositInvocation,
  evaluatePayment,
  proposePaymentInvocation,
  revokeInvocation,
  validateMandate,
  withdrawUnspentInvocation,
  type StellarInvocation,
  type StellarMandateInput,
} from "@/lib/stellar/mandate";
import { createSdkTransport } from "@/lib/stellar/sdk";
import { submitInvocation, type TxState } from "@/lib/stellar/transport";
import { useRail } from "@/components/app/ChainRail";
import { saveMandateId } from "@/lib/stellar/saved";

/** Stellar account ids are 56 chars, G + base32. Contract ids start with C. */
export const isStellarAccount = (s: string) => /^G[A-Z2-7]{55}$/.test(s.trim());

/** Parse an XLM amount (7 decimals) into stroops. Null when invalid. */
export function parseXlm(s: string): bigint | null {
  const t = s.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(frac.padEnd(7, "0") || "0");
}

const short = (s: string) => (s.length > 14 ? `${s.slice(0, 8)}…${s.slice(-6)}` : s);

/**
 * Stellar rail mandate form.
 *
 * Stellar is a separate rail from the NEAR policy core: the mandate lives
 * in the `bridle_policy` Soroban contract on Stellar testnet, not in the
 * NEAR contract (whose Chain enum has no Stellar). This form validates
 * against the same rules the contract enforces, previews the exact
 * invocation, and — when Freighter is installed and on testnet — builds,
 * simulates, signs and submits it via Soroban RPC, reporting each phase
 * honestly (unsigned/simulated/submitted/confirmed/failed). Without a
 * wallet it stays preview-only with the CLI runbook in docs/stellar.md.
 * Nothing here fakes a success.
 */

const PHASE_LABEL: Record<TxState["phase"], string> = {
  idle: "Not started",
  building: "Building transaction (unsigned)…",
  simulating: "Simulating on testnet RPC (unsigned)…",
  simulated: "Simulation passed — still unsigned",
  "awaiting-signature": "Waiting for wallet signature…",
  submitting: "Submitting signed transaction…",
  submitted: "Submitted — waiting for final status (not confirmed yet)",
  confirmed: "Confirmed on Stellar testnet",
  failed: "Failed — nothing was confirmed",
};
export function StellarMandateForm({ initialMandateId = "" }: { initialMandateId?: string } = {}) {
  const [owner, setOwner] = useState("");
  const [agent, setAgent] = useState("");
  const [payee, setPayee] = useState("");
  const [perTx, setPerTx] = useState("10");
  const [total, setTotal] = useState("100");
  const [threshold, setThreshold] = useState("25");
  const [days, setDays] = useState("30");
  const [testAmount, setTestAmount] = useState("5");
  const [escrowAmount, setEscrowAmount] = useState("100");
  const [copied, setCopied] = useState(false);
  const [mandateId, setMandateId] = useState(initialMandateId);
  // One Freighter connection for the whole app (header, dashboard, this form).
  const { stellarWallet: wallet, stellarWalletState: walletState, connectStellarWallet } = useRail();
  const [tx, setTx] = useState<TxState>({ phase: "idle" });
  const transport = useMemo(
    () => createSdkTransport({ rpcUrl: STELLAR.rpc, networkPassphrase: STELLAR.networkPassphrase }),
    [],
  );

  const connectedAddress =
    walletState.status === "connected" ? walletState.address : null;
  const busy = !["idle", "confirmed", "failed", "submitted"].includes(tx.phase);

  async function connectWallet() {
    const w = await connectStellarWallet();
    if (w.status === "connected" && !owner) setOwner(w.address);
  }

  async function runInvocation(inv: StellarInvocation, expectedSigner: string, role: string) {
    if (!connectedAddress) return;
    if (connectedAddress !== expectedSigner) {
      setTx({
        phase: "failed",
        method: inv.method,
        failedAt: "idle",
        error: `Connected wallet ${short(connectedAddress)} is not the ${role} (${short(expectedSigner)}). Connect the ${role} wallet to sign ${inv.method}. Nothing was submitted.`,
      });
      return;
    }
    setTx({ phase: "idle", method: inv.method });
    const end = await submitInvocation({
      transport,
      signer: wallet,
      invocation: inv,
      source: connectedAddress,
      networkPassphrase: STELLAR.networkPassphrase,
      onState: setTx,
    });
    if (end.phase === "confirmed" && inv.method === "create_mandate" && end.returnValue) {
      setMandateId(end.returnValue);
      // Track it so the Stellar dashboard and rules list show it.
      if (/^\d+$/.test(end.returnValue)) saveMandateId(Number(end.returnValue));
    }
  }

  const input: StellarMandateInput | null = useMemo(() => {
    const per = parseXlm(perTx);
    const tot = parseXlm(total);
    const thr = threshold.trim() === "" ? 0n : parseXlm(threshold);
    const d = Number(days);
    if (per === null || tot === null || thr === null || !Number.isFinite(d) || d <= 0) return null;
    return {
      owner: owner.trim(),
      agent: agent.trim(),
      asset: STELLAR.nativeAsset,
      perTxCap: per,
      totalCap: tot,
      payees: payee.trim() ? [payee.trim()] : [],
      expiry: Math.floor(Date.now() / 1000) + Math.floor(d) * 86_400,
      reviewThreshold: thr,
    };
  }, [owner, agent, payee, perTx, total, threshold, days]);

  const addressErrors = [
    owner && !isStellarAccount(owner) ? "Owner must be a Stellar account (G…, 56 chars)." : null,
    agent && !isStellarAccount(agent) ? "Agent must be a Stellar account (G…, 56 chars)." : null,
    payee && !isStellarAccount(payee) ? "Payee must be a Stellar account (G…, 56 chars)." : null,
  ].filter(Boolean) as string[];

  const validation = input ? validateMandate(input, Math.floor(Date.now() / 1000)) : null;
  const ready =
    !!input && addressErrors.length === 0 &&
    isStellarAccount(owner) && isStellarAccount(agent) && isStellarAccount(payee) &&
    validation?.ok === true;

  const invocation = ready && input ? createMandateInvocation(STELLAR.policyContract, input) : null;

  const test = useMemo(() => {
    if (!input) return null;
    const amt = parseXlm(testAmount);
    if (amt === null) return { ok: false as const, error: "InvalidAmount" as const };
    // Escrow is per mandate on-chain: assume the escrow amount below has
    // been deposited into this mandate (an unfunded mandate pays nothing).
    return evaluatePayment(
      { ...input, spent: 0n, revoked: false, escrow: parseXlm(escrowAmount) ?? 0n },
      payee.trim(),
      amt,
      Math.floor(Date.now() / 1000),
    );
  }, [input, testAmount, escrowAmount, payee]);

  return (
    <div className="space-y-5">
      <Card className="space-y-4 p-5 sm:p-7">
        <div className="flex flex-wrap items-center gap-3">
          <ChainLogo chain="stellar" size={28} />
          <div className="min-w-0">
            <p className="text-[17px] font-semibold text-ink dark:text-white">Stellar testnet</p>
            <p className="text-sm text-mute dark:text-dark-mute">
              Mandate enforced by the <span className="font-mono">bridle_policy</span> Soroban
              contract, in native XLM. Separate from the NEAR policy core.
            </p>
          </div>
          <span className="ml-auto flex gap-2">
            <Pill tone="warn">Testnet only</Pill>
            <Pill>{STELLAR.enabled ? "Rail visible" : "Rail hidden by flag"}</Pill>
          </span>
        </div>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-mute dark:text-dark-mute">Policy contract</dt>
            <dd className="font-mono text-[13px] text-ink dark:text-white" title={STELLAR.policyContract}>
              {short(STELLAR.policyContract)}
            </dd>
          </div>
          <div>
            <dt className="text-mute dark:text-dark-mute">Asset</dt>
            <dd className="font-mono text-[13px] text-ink dark:text-white" title={STELLAR.nativeAsset}>
              XLM SAC · {short(STELLAR.nativeAsset)}
            </dd>
          </div>
          <div>
            <dt className="text-mute dark:text-dark-mute">RPC</dt>
            <dd className="font-mono text-[13px] text-ink dark:text-white">{STELLAR.rpc}</dd>
          </div>
          <div>
            <dt className="text-mute dark:text-dark-mute">Signing in app</dt>
            <dd className="text-ink dark:text-white">
              Freighter on testnet, when installed — otherwise preview + CLI
            </dd>
          </div>
        </dl>
        <Notice tone="warn" title="Testnet only, no fake activation">
          This validates your mandate against the contract rules and builds the exact
          invocation. With Freighter connected on testnet it simulates, asks the wallet
          to sign, submits, and only reports confirmed when the RPC does. Without a
          wallet it is preview-only. The contract owner deploys and signs.
        </Notice>
      </Card>

      <Card className="space-y-5 p-5 sm:p-7">
        <Label>Stellar mandate</Label>
        <Field label="Owner Stellar account" help="Signs create_mandate, approve_payment and revoke.">
          <input className={monoInputCls} value={owner} onChange={(e) => setOwner(e.target.value.trim())} placeholder="G…" spellCheck={false} autoCapitalize="none" />
        </Field>
        <Field label="Agent Stellar account" help="Can only propose payments inside these rules.">
          <input className={monoInputCls} value={agent} onChange={(e) => setAgent(e.target.value.trim())} placeholder="G…" spellCheck={false} autoCapitalize="none" />
        </Field>
        <Field label="Approved payee" help="The only destination the agent may pay under this mandate.">
          <input className={monoInputCls} value={payee} onChange={(e) => setPayee(e.target.value.trim())} placeholder="G…" spellCheck={false} autoCapitalize="none" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Max per payment (XLM)">
            <input className={monoInputCls} inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} />
          </Field>
          <Field label="Total cap (XLM)">
            <input className={monoInputCls} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
          </Field>
          <Field label="Review threshold (XLM)" help="Above this, owner one-time approval is required. Blank = off.">
            <input className={monoInputCls} inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
          </Field>
          <Field label="Expires in (days)">
            <input className={monoInputCls} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
          </Field>
        </div>
        {addressErrors.map((e) => (
          <p key={e} className="text-sm text-bad">{e}</p>
        ))}
        {validation && !validation.ok && (
          <p className="text-sm text-bad" role="status">
            Contract would reject this mandate: {validation.error}
          </p>
        )}
        {ready && (
          <p className="text-sm text-accent dark:text-[#46D9A4]" role="status">
            Mandate passes the contract checks. Invocation preview below.
          </p>
        )}
      </Card>

      <Card className="space-y-4 p-5 sm:p-7">
        <Label>Test a payment against this mandate</Label>
        <Field label="Test amount (XLM)" help="Evaluated locally with the contract check order: revoked, expired, amount, per-tx cap, total cap, payee, review, escrow. Assumes the escrow amount below is deposited.">
          <input className={monoInputCls} inputMode="decimal" value={testAmount} onChange={(e) => setTestAmount(e.target.value)} />
        </Field>
        {test && (
          <p className={`text-sm font-medium ${test.ok ? "text-accent dark:text-[#46D9A4]" : "text-bad"}`} role="status">
            {test.ok
              ? "Allowed: within every limit."
              : test.error === "NeedsReview"
                ? "Needs owner approval first (above review threshold)."
                : test.error === "InsufficientEscrow"
                  ? "Blocked: this mandate's escrow does not cover it. Deposit more first."
                  : `Blocked on-chain: ${test.error}`}
          </p>
        )}
      </Card>


      <Card className="space-y-4 p-5 sm:p-7">
        <Label>Wallet &amp; submission</Label>
        {walletState.status === "unknown" && (
          <p className="text-sm text-mute dark:text-dark-mute" role="status">Checking for Freighter…</p>
        )}
        {walletState.status === "not-installed" && (
          <Notice tone="warn" title="Freighter not detected">
            No Stellar wallet was detected in this browser, so nothing can be signed here.
            Install Freighter, switch it to Testnet, and reload — or use the invocation
            preview below with the CLI runbook in <span className="font-mono">docs/stellar.md</span>.
          </Notice>
        )}
        {walletState.status === "not-connected" && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-mute dark:text-dark-mute">
              Freighter is installed but not connected to Bridle yet.
            </p>
            <Btn size="sm" onClick={() => void connectWallet()}>Connect Freighter</Btn>
          </div>
        )}
        {walletState.status === "wrong-network" && (
          <Notice tone="bad" title="Wallet is not on Stellar testnet">
            Connected as <span className="font-mono">{short(walletState.address)}</span>, but the
            wallet network passphrase is not testnet. Switch Freighter to Testnet — signing is
            refused until then.
          </Notice>
        )}
        {walletState.status === "error" && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-bad" role="status">Wallet error: {walletState.error}</p>
            <Btn size="sm" variant="outline" onClick={() => void connectWallet()}>Retry connect</Btn>
          </div>
        )}
        {walletState.status === "connected" && (
          <p className="text-sm text-ink dark:text-white" role="status">
            Connected <span className="font-mono">{short(walletState.address)}</span> on Stellar
            testnet. The connected account must be the owner to create/approve/revoke, and the
            agent to propose a payment.
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Btn
            disabled={!invocation || !connectedAddress || busy}
            busy={busy && tx.method === "create_mandate"}
            onClick={() => invocation && void runInvocation(invocation, owner.trim(), "owner")}
          >
            Sign &amp; submit create_mandate
          </Btn>
          {!connectedAddress && (
            <p className="self-center text-sm text-mute dark:text-dark-mute">
              Connect Freighter to enable signing; preview/CLI below always works.
            </p>
          )}
        </div>
        {tx.phase !== "idle" && (
          <div className="space-y-1 text-sm" role="status">
            <p className={tx.phase === "failed" ? "font-medium text-bad" : "font-medium text-ink dark:text-white"}>
              {tx.method ? <span className="font-mono">{tx.method}</span> : null} {PHASE_LABEL[tx.phase]}
              {tx.phase === "failed" && tx.failedAt ? ` (stopped at: ${tx.failedAt})` : ""}
            </p>
            {tx.hash && (
              <p className="text-mute dark:text-dark-mute">
                Tx{" "}
                <a className="font-mono underline" href={STELLAR.explorerTx(tx.hash)} target="_blank" rel="noreferrer">
                  {short(tx.hash)}
                </a>
              </p>
            )}
            {tx.phase === "confirmed" && tx.returnValue && (
              <p className="text-mute dark:text-dark-mute">
                Contract returned: <span className="font-mono">{tx.returnValue}</span>
                {tx.method === "create_mandate"
                  ? " (your mandate id — deposit into its escrow below before the agent can pay)"
                  : tx.method === "deposit" || tx.method === "withdraw_unspent"
                    ? " (escrow left, in stroops)"
                    : ""}
              </p>
            )}
            {tx.error && <p className="text-bad">{tx.error}</p>}
          </div>
        )}
      </Card>

      <Card className="space-y-4 p-5 sm:p-7">
        <span id="manage" className="block scroll-mt-24" aria-hidden />
        <Label>Existing mandate actions</Label>
        <Field label="Mandate id" help="From create_mandate's return value. Propose signs as the agent; deposit, withdraw, approve and revoke sign as the owner. Payment amount/payee come from the form above (test amount).">
          <input className={monoInputCls} inputMode="numeric" value={mandateId} onChange={(e) => setMandateId(e.target.value.trim())} placeholder="0" />
        </Field>
        <Field label="Escrow amount (XLM)" help="A new mandate starts with an empty escrow: the agent can pay nothing until the owner deposits. Escrow belongs to this mandate only and can be withdrawn by its owner at any time.">
          <input className={monoInputCls} inputMode="decimal" value={escrowAmount} onChange={(e) => setEscrowAmount(e.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-3">
          <Btn
            size="sm"
            disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || !parseXlm(escrowAmount)}
            onClick={() =>
              void runInvocation(
                depositInvocation(STELLAR.policyContract, Number(mandateId), parseXlm(escrowAmount) ?? 0n),
                owner.trim(),
                "owner",
              )
            }
          >
            Deposit into escrow (owner)
          </Btn>
          <Btn
            size="sm"
            variant="outline"
            disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || !parseXlm(escrowAmount)}
            onClick={() =>
              void runInvocation(
                withdrawUnspentInvocation(STELLAR.policyContract, Number(mandateId), parseXlm(escrowAmount) ?? 0n),
                owner.trim(),
                "owner",
              )
            }
          >
            Withdraw from escrow (owner)
          </Btn>
        </div>
        <div className="flex flex-wrap gap-3">
          <Btn
            size="sm"
            variant="outline"
            disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || parseXlm(testAmount) === null || !isStellarAccount(payee)}
            onClick={() =>
              void runInvocation(
                proposePaymentInvocation(STELLAR.policyContract, Number(mandateId), payee.trim(), parseXlm(testAmount) ?? 0n),
                agent.trim(),
                "agent",
              )
            }
          >
            Propose payment (agent)
          </Btn>
          <Btn
            size="sm"
            variant="outline"
            disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || parseXlm(testAmount) === null || !isStellarAccount(payee)}
            onClick={() =>
              void runInvocation(
                approvePaymentInvocation(STELLAR.policyContract, Number(mandateId), payee.trim(), parseXlm(testAmount) ?? 0n),
                owner.trim(),
                "owner",
              )
            }
          >
            Approve payment (owner)
          </Btn>
          <Btn
            size="sm"
            variant="outline"
            disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId)}
            onClick={() =>
              void runInvocation(revokeInvocation(STELLAR.policyContract, Number(mandateId)), owner.trim(), "owner")
            }
          >
            Revoke mandate (owner)
          </Btn>
        </div>
      </Card>

      <Card className="space-y-3 p-5 sm:p-7">
        <div className="flex items-center justify-between gap-3">
          <Label>create_mandate invocation preview</Label>
          <Btn
            size="sm"
            variant="outline"
            disabled={!invocation}
            onClick={() => {
              if (!invocation) return;
              void navigator.clipboard?.writeText(JSON.stringify(invocation, null, 2));
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy JSON"}
          </Btn>
        </div>
        <pre className="overflow-x-auto rounded-xl border border-line bg-paper p-4 font-mono text-[12.5px] leading-relaxed text-ink dark:border-dark-border dark:bg-dark-bg dark:text-white">
          {invocation
            ? JSON.stringify(invocation, null, 2)
            : "Fill owner, agent and payee with valid Stellar accounts and valid caps to preview the exact invocation."}
        </pre>
        <p className="text-sm text-mute dark:text-dark-mute">
          Signer: owner. Submit with Freighter above, or copy this JSON and use the CLI
          runbook in <span className="font-mono">docs/stellar.md</span>. Plain SAC transfer
          through the policy contract — not a live x402 facilitator.
        </p>
      </Card>
    </div>
  );
}
