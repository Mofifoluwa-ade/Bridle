"use client";

import { useMemo, useState } from "react";
import { Btn, Card, Field, Label, Notice, Pill, monoInputCls } from "@/components/app/ui";
import { ChainLogo } from "@/components/ChainLogo";
import { STELLAR } from "@/lib/stellar/config";
import {
  createMandateInvocation,
  evaluatePayment,
  validateMandate,
  type StellarMandateInput,
} from "@/lib/stellar/mandate";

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
 * against the same rules the contract enforces and previews the exact
 * `create_mandate` invocation. Signing/submission from the app is not
 * wired yet — the owner submits the invocation with their Stellar wallet
 * or the CLI runbook in docs/stellar.md. Nothing here fakes a success.
 */
export function StellarMandateForm() {
  const [owner, setOwner] = useState("");
  const [agent, setAgent] = useState("");
  const [payee, setPayee] = useState("");
  const [perTx, setPerTx] = useState("10");
  const [total, setTotal] = useState("100");
  const [threshold, setThreshold] = useState("25");
  const [days, setDays] = useState("30");
  const [testAmount, setTestAmount] = useState("5");
  const [copied, setCopied] = useState(false);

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
    return evaluatePayment(
      { ...input, spent: 0n, revoked: false },
      payee.trim(),
      amt,
      Math.floor(Date.now() / 1000),
    );
  }, [input, testAmount, payee]);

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
            <dd className="text-ink dark:text-white">Not wired yet — preview only, submit via wallet/CLI</dd>
          </div>
        </dl>
        <Notice tone="warn" title="Preview, not a fake activation">
          This validates your mandate against the contract rules and builds the exact
          invocation. It does not sign or submit anything. Deploy/config state above is
          testnet; the contract owner deploys and signs.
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
        <Field label="Test amount (XLM)" help="Evaluated locally with the contract check order: revoked, expired, amount, per-tx cap, total cap, payee, review.">
          <input className={monoInputCls} inputMode="decimal" value={testAmount} onChange={(e) => setTestAmount(e.target.value)} />
        </Field>
        {test && (
          <p className={`text-sm font-medium ${test.ok ? "text-accent dark:text-[#46D9A4]" : "text-bad"}`} role="status">
            {test.ok
              ? "Allowed: within every limit."
              : test.error === "NeedsReview"
                ? "Needs owner approval first (above review threshold)."
                : `Blocked on-chain: ${test.error}`}
          </p>
        )}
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
          Signer: owner. Submit with a Stellar wallet or the CLI runbook in{" "}
          <span className="font-mono">docs/stellar.md</span>. Plain SAC transfer through the
          policy contract — not a live x402 facilitator.
        </p>
      </Card>
    </div>
  );
}
