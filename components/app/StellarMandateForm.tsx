"use client";

import { useMemo, useState } from "react";
import { Btn, Card, Field, Label, Notice, Pill, monoInputCls } from "@/components/app/ui";
import { stellarErrorText } from "@/lib/stellar/errorText";
import { ChainLogo } from "@/components/ChainLogo";
import { STELLAR } from "@/lib/stellar/config";
import { formatStroops } from "@/lib/stellar/events";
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
 * invocation, and — when a Stellar wallet is connected on testnet — builds,
 * simulates, signs and submits it via Soroban RPC, reporting each phase
 * honestly (unsigned/simulated/submitted/confirmed/failed). Copy is for
 * owners, not developers: no method names, RPC or CLI on screen.
 * Nothing here fakes a success.
 */

const PHASE_LABEL: Record<TxState["phase"], string> = {
  idle: "Not started",
  building: "preparing…",
  simulating: "checking it with Stellar…",
  simulated: "check passed, not signed yet",
  "awaiting-signature": "waiting for you to sign in your wallet…",
  submitting: "sending…",
  submitted: "sent, waiting for Stellar to confirm",
  confirmed: "done, confirmed on Stellar testnet",
  failed: "did not go through, nothing changed",
};

/** What each step is called on screen. */
const ACTION_LABEL: Record<string, string> = {
  create_mandate: "Create rule",
  deposit: "Deposit",
  withdraw_unspent: "Withdraw",
  propose_payment: "Test payment",
  approve_payment: "Approval",
  revoke: "Revoke",
};
export function StellarMandateForm({ initialMandateId = "" }: { initialMandateId?: string } = {}) {
  const [agent, setAgent] = useState("");
  const [payee, setPayee] = useState("");
  const [perTx, setPerTx] = useState("10");
  const [total, setTotal] = useState("100");
  const [threshold, setThreshold] = useState("25");
  const [days, setDays] = useState("30");
  const [testAmount, setTestAmount] = useState("5");
  const [escrowAmount, setEscrowAmount] = useState("100");
  const [mandateId, setMandateId] = useState(initialMandateId);
  // One Stellar wallet connection for the whole app (header, dashboard, this form).
  const { stellarWallet: wallet, stellarWalletState: walletState, connectStellarWallet } = useRail();
  const [tx, setTx] = useState<TxState>({ phase: "idle" });
  const transport = useMemo(
    () => createSdkTransport({ rpcUrl: STELLAR.rpc, networkPassphrase: STELLAR.networkPassphrase }),
    [],
  );

  const connectedAddress =
    walletState.status === "connected" ? walletState.address : null;
  // The owner is always the connected wallet: it is the account that signs to
  // create, fund, approve and revoke, so there is nothing to type.
  const owner = connectedAddress ?? "";
  const busy = !["idle", "confirmed", "failed", "submitted"].includes(tx.phase);

  async function connectWallet() {
    await connectStellarWallet();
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
              Your agent&apos;s limits are enforced on-chain on Stellar, paid in XLM.
            </p>
          </div>
          <span className="ml-auto flex gap-2">
            <Pill tone="warn">Testnet only</Pill>
          </span>
        </div>
        <Notice tone="warn" title="Test tokens only">
          You sign each step in your Stellar wallet. A step only shows as done once Stellar testnet confirms it.
        </Notice>
      </Card>

      <Card className="space-y-5 p-5 sm:p-7">
        <Label>Spending rule</Label>
        <Field label="Your Stellar account (owner)" help="Your connected wallet. It signs to create, fund, approve and revoke this rule.">
          {walletState.status === "connected" || walletState.status === "wrong-network" ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-paper px-4 py-3 dark:border-dark-border dark:bg-dark-bg">
              <div className="min-w-0">
                <p className="font-mono text-[13px] text-ink [overflow-wrap:anywhere] dark:text-white">{walletState.address}</p>
                <p className={`mt-0.5 text-xs ${walletState.status === "connected" ? "text-mute dark:text-dark-mute" : "text-bad"}`}>
                  {walletState.status === "connected"
                    ? `From ${walletState.walletName}, your connected wallet`
                    : `${walletState.walletName} is not on Stellar testnet. Switch it to Testnet to sign.`}
                </p>
              </div>
              <Btn size="sm" variant="outline" onClick={() => void connectWallet()}>
                Change wallet
              </Btn>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-line px-4 py-3 dark:border-dark-border">
              <p className="text-sm text-mute dark:text-dark-mute">
                {walletState.status === "unknown" ? "Checking for a connected wallet…" : "Connect your Stellar wallet. Its account becomes the owner."}
              </p>
              <Btn size="sm" disabled={walletState.status === "unknown"} onClick={() => void connectWallet()}>
                Connect wallet
              </Btn>
            </div>
          )}
        </Field>
        <Field label="Agent Stellar account" help="The account your agent pays from. It can only pay inside these limits.">
          <input className={monoInputCls} value={agent} onChange={(e) => setAgent(e.target.value.trim())} placeholder="G…" spellCheck={false} autoCapitalize="none" />
        </Field>
        <Field label="Approved payee" help="The only account the agent may pay under this rule.">
          <input className={monoInputCls} value={payee} onChange={(e) => setPayee(e.target.value.trim())} placeholder="G…" spellCheck={false} autoCapitalize="none" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Max per payment (XLM)">
            <input className={monoInputCls} inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} />
          </Field>
          <Field label="Total cap (XLM)">
            <input className={monoInputCls} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
          </Field>
          <Field label="Review threshold (XLM)" help="Payments above this need your one-time approval. Leave blank to turn it off.">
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
            {stellarErrorText(validation.error)}
          </p>
        )}
        {ready && (
          <p className="text-sm text-accent dark:text-[#46D9A4]" role="status">
            This rule passes every check.
          </p>
        )}
      </Card>

      <Card className="space-y-4 p-5 sm:p-7">
        <Label>Try a payment against this rule</Label>
        <Field label="Test amount (XLM)" help="Checked here, the same way Stellar would, as if the escrow amount below were deposited. Nothing is sent.">
          <input className={monoInputCls} inputMode="decimal" value={testAmount} onChange={(e) => setTestAmount(e.target.value)} />
        </Field>
        {test && (
          <p className={`text-sm font-medium ${test.ok ? "text-accent dark:text-[#46D9A4]" : "text-bad"}`} role="status">
            {test.ok
              ? "Allowed: within every limit."
              : test.error === "NeedsReview"
                ? "Needs owner approval first (above review threshold)."
                : test.error === "InsufficientEscrow"
                  ? "Blocked: this rule's escrow does not cover it. Deposit more first."
                  : `Blocked. ${stellarErrorText(test.error)}`}
          </p>
        )}
      </Card>


      <Card className="space-y-4 p-5 sm:p-7">
        <Label>Create on Stellar</Label>
        {walletState.status === "unknown" && (
          <p className="text-sm text-mute dark:text-dark-mute" role="status">Checking for a connected wallet…</p>
        )}
        {walletState.status === "not-connected" && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-sm text-mute dark:text-dark-mute">
              Connect a Stellar wallet to sign. Pick from Varial (Freighter), xBull, Lobstr, Albedo and more.
            </p>
            <Btn size="sm" onClick={() => void connectWallet()}>Connect wallet</Btn>
          </div>
        )}
        {walletState.status === "wrong-network" && (
          <Notice tone="bad" title="Wallet is not on Stellar testnet">
            Connected as <span className="font-mono">{short(walletState.address)}</span>, but
            {walletState.walletName} is on another network. Switch it to Testnet to sign.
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
            testnet. Sign with the owner account to create, fund, approve or revoke, and with the
            agent account to send a test payment.
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Btn
            disabled={!invocation || !connectedAddress || busy}
            busy={busy && tx.method === "create_mandate"}
            onClick={() => invocation && void runInvocation(invocation, owner.trim(), "owner")}
          >
            Create rule
          </Btn>
          {!connectedAddress && (
            <p className="self-center text-sm text-mute dark:text-dark-mute">
              Connect a Stellar wallet to create this rule.
            </p>
          )}
        </div>
        {tx.phase !== "idle" && (
          <div className="space-y-1 text-sm" role="status">
            <p className={tx.phase === "failed" ? "font-medium text-bad" : "font-medium text-ink dark:text-white"}>
              {tx.method ? `${ACTION_LABEL[tx.method] ?? "Transaction"}: ` : ""}
              {PHASE_LABEL[tx.phase]}
            </p>
            {tx.hash && (
              <p className="text-mute dark:text-dark-mute">
                Transaction{" "}
                <a className="font-mono underline" href={STELLAR.explorerTx(tx.hash)} target="_blank" rel="noreferrer">
                  {short(tx.hash)}
                </a>
              </p>
            )}
            {tx.phase === "confirmed" && tx.returnValue && (
              <p className="text-mute dark:text-dark-mute">
                {tx.method === "create_mandate"
                  ? `Rule #${tx.returnValue} created. Deposit into its escrow below before the agent can pay.`
                  : tx.method === "deposit" || tx.method === "withdraw_unspent"
                    ? `Escrow now: ${formatStroops(tx.returnValue)} XLM.`
                    : null}
              </p>
            )}
            {tx.error && <p className="text-bad">{tx.error}</p>}
          </div>
        )}
      </Card>

      <Card className="space-y-4 p-5 sm:p-7">
        <span id="manage" className="block scroll-mt-24" aria-hidden />
        <Label>Manage a rule</Label>
        <Field label="Rule number" help="Shown when the rule was created, and on its card. Deposit, withdraw, approve and revoke are signed by the owner; a test payment is signed by the agent, using the test amount and payee above.">
          <input className={monoInputCls} inputMode="numeric" value={mandateId} onChange={(e) => setMandateId(e.target.value.trim())} placeholder="0" />
        </Field>
        <Field label="Escrow amount (XLM)" help="A new rule starts with an empty escrow: the agent can pay nothing until you deposit. The escrow belongs to this rule only, and you can withdraw what is left at any time.">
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
            Deposit into escrow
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
            Withdraw from escrow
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
            Send test payment (agent)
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
            Approve this payment
          </Btn>
          <Btn
            size="sm"
            variant="outline"
            disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId)}
            onClick={() =>
              void runInvocation(revokeInvocation(STELLAR.policyContract, Number(mandateId)), owner.trim(), "owner")
            }
          >
            Revoke rule
          </Btn>
        </div>
      </Card>

    </div>
  );
}
