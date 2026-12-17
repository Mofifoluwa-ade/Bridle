"use client";

import { useMemo, useState } from "react";
import { Btn, Card, Field, HelpButton, HelpDropdown, HelpGuideMenu, Label, Notice, monoInputCls } from "@/components/app/ui";
import { stellarErrorText } from "@/lib/stellar/errorText";
import { STELLAR } from "@/lib/stellar/config";
import { checkSpendable, nativeOutflow } from "@/lib/stellar/spendable";
import { formatStroops } from "@/lib/stellar/events";
import {
  approvePaymentInvocation,
  createMandateInvocation,
  depositInvocation,
  evaluatePayment,
  proposePaymentInvocation,
  revokeInvocation,
  setWatchersInvocation,
  freezeInvocation,
  unfreezeInvocation,
  MAX_WATCHERS,
  validateMandate,
  withdrawUnspentInvocation,
  type StellarInvocation,
  type StellarMandateInput,
} from "@/lib/stellar/mandate";
import { createSdkTransport } from "@/lib/stellar/sdk";
import { submitInvocation, type TxState } from "@/lib/stellar/transport";
import { useRail } from "@/components/app/ChainRail";
import { saveMandateId } from "@/lib/stellar/saved";

export { isStellarAccount, parseXlm } from "@/lib/stellar/xlm";
import { isStellarAccount, parseXlm } from "@/lib/stellar/xlm";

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

type Step = 0 | 1 | 2;

const STEPS = [
  { title: "Agent & recipients", description: "Choose who can request payments and where funds may go." },
  { title: "Spending limits", description: "Set hard caps that constrain every payment." },
  { title: "Review & test", description: "Try sample payments, inspect the policy, then sign when ready." },
];

const STEP_GUIDES = [
  [
    { title: "Owner", description: <p>Your connected Stellar wallet. It creates the rule and is the only account that can fund, approve or revoke it.</p> },
    { title: "Agent Stellar account", description: <p>The Stellar testnet account your AI agent pays from. It can only request payments that satisfy this rule.</p> },
    { title: "Approved recipient", description: <p>The only account the agent may pay. Payments to any other account are blocked on-chain.</p> },
  ],
  [
    { title: "Spending caps", description: <p>The per-payment cap limits any single payment. The total cap limits everything the agent spends under this rule.</p> },
    { title: "Review pause", description: <p>Payments above your threshold wait for your one-time approval before they can go through.</p> },
  ],
  [
    { title: "Sample payment", description: <p>Checks a payment against your draft in the browser. Nothing is sent.</p> },
    { title: "Sign and fund", description: <p>Sign with your wallet to create the rule, then deposit XLM into its escrow so the agent can pay.</p> },
  ],
];

/** What each step is called on screen. */
const ACTION_LABEL: Record<string, string> = {
  create_mandate: "Create rule",
  deposit: "Deposit",
  withdraw_unspent: "Withdraw",
  propose_payment: "Test payment",
  approve_payment: "Approval",
  revoke: "Revoke",
};
export function StellarMandateForm({ initialMandateId = "", initialAgent = "" }: { initialMandateId?: string; initialAgent?: string } = {}) {
  const [agent, setAgent] = useState(initialAgent);
  const [payee, setPayee] = useState("");
  const [perTx, setPerTx] = useState("10");
  const [total, setTotal] = useState("100");
  const [threshold, setThreshold] = useState("25");
  const [days, setDays] = useState("30");
  const [testAmount, setTestAmount] = useState("5");
  const [escrowAmount, setEscrowAmount] = useState("100");
  const [watchersText, setWatchersText] = useState("");
  const [holdHours, setHoldHours] = useState("24");
  const [mandateId, setMandateId] = useState(initialMandateId);
  const [step, setStep] = useState<Step>(0);
  const [touched, setTouched] = useState(false);
  const [manageOpen, setManageOpen] = useState(!!initialMandateId);
  // One Stellar wallet connection for the whole app (header, dashboard, this form).
  const { stellarWallet: wallet, stellarWalletState: walletState, connectStellarWallet, syncStellarWallet } = useRail();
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
  const showManage = manageOpen || mandateId !== "";
  const busy = !["idle", "confirmed", "failed", "submitted"].includes(tx.phase);

  async function connectWallet() {
    await connectStellarWallet();
  }

  async function runInvocation(inv: StellarInvocation, expectedSigner: string, role: string) {
    if (!connectedAddress) return;
    // The person may have switched accounts in their wallet since connecting.
    const live = await syncStellarWallet();
    const liveAddress = live.status === "connected" || live.status === "wrong-network" ? live.address : connectedAddress;
    if (liveAddress !== connectedAddress) {
      setTx({
        phase: "failed",
        method: inv.method,
        failedAt: "idle",
        error: `Your wallet switched to account ${short(liveAddress)}. Bridle now uses it${inv.method === "create_mandate" ? " as the owner" : ""}. Check the details, then try again. Nothing was submitted.`,
      });
      return;
    }
    if (connectedAddress !== expectedSigner) {
      setTx({
        phase: "failed",
        method: inv.method,
        failedAt: "idle",
        error: `Connected wallet ${short(connectedAddress)} is not the ${role} (${short(expectedSigner)}). Switch to the ${role} account in your wallet to sign this step. Nothing was submitted.`,
      });
      return;
    }
    const out = nativeOutflow(inv, STELLAR.nativeAsset, STELLAR.policyContract);
    const tooMuch = out === null ? null : await checkSpendable(STELLAR.horizon, connectedAddress, out);
    if (tooMuch) {
      setTx({ phase: "failed", method: inv.method, failedAt: "idle", error: tooMuch });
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

  const step0Done = isStellarAccount(agent) && isStellarAccount(payee);
  const step1Done = (() => {
    const per = parseXlm(perTx);
    const tot = parseXlm(total);
    const thr = threshold.trim() === "" ? 0n : parseXlm(threshold);
    const d = Number(days);
    return per !== null && tot !== null && thr !== null && per > 0n && tot > 0n && per <= tot && Number.isInteger(d) && d > 0;
  })();
  const canContinue = step === 0 ? step0Done : step === 1 ? step1Done : true;
  const isStepAccessible = (i: Step) => i === 0 || (i === 1 && step0Done) || (i === 2 && step0Done && step1Done);
  const next = () => {
    setTouched(true);
    if (canContinue) setStep((s) => (s + 1) as Step);
  };

  const show = (field: "agent" | "payee" | "perTx" | "total" | "threshold" | "days"): string | null => {
    if (!touched) return null;
    switch (field) {
      case "agent":
        return isStellarAccount(agent) ? null : "Enter the agent's Stellar account (G…, 56 characters).";
      case "payee":
        if (!isStellarAccount(payee)) return "Enter a Stellar account (G…, 56 characters).";
        return payee === agent ? "The payee cannot be the agent itself." : null;
      case "perTx": {
        const v = parseXlm(perTx);
        if (v === null || v <= 0n) return "Enter an XLM amount above 0.";
        const t = parseXlm(total);
        return t !== null && v > t ? "Cannot be more than the total cap." : null;
      }
      case "total": {
        const v = parseXlm(total);
        return v === null || v <= 0n ? "Enter an XLM amount above 0." : null;
      }
      case "threshold":
        return threshold.trim() === "" || parseXlm(threshold) !== null ? null : "Enter an XLM amount, or leave it blank.";
      case "days": {
        const d = Number(days);
        return Number.isInteger(d) && d > 0 ? null : "Enter a whole number of days.";
      }
    }
  };

  const thr = threshold.trim() === "" ? 0n : parseXlm(threshold);
  const xlm = (v: bigint | null) => (v === null ? "—" : `${formatStroops(v.toString())} XLM`);
  const testResult = !test
    ? { tone: "neutral" as const, text: "Fill in the limits to try a payment." }
    : test.ok
      ? { tone: "neutral" as const, text: "Allowed: within every limit." }
      : test.error === "NeedsReview"
        ? { tone: "warn" as const, text: "Needs your approval first: it is above the review threshold." }
        : test.error === "InsufficientEscrow"
          ? { tone: "bad" as const, text: "Blocked: this rule's escrow does not cover it. Deposit more first." }
          : { tone: "bad" as const, text: `Blocked. ${stellarErrorText(test.error)}` };

  const createBtn = (size: "lg" | "md", full: boolean) =>
    connectedAddress ? (
      <Btn
        variant="accent"
        size={size}
        className={full ? "w-full" : undefined}
        disabled={!invocation || busy}
        busy={busy && tx.method === "create_mandate"}
        onClick={() => invocation && void runInvocation(invocation, owner, "owner")}
      >
        Save and activate rule
      </Btn>
    ) : (
      <Btn
        variant="accent"
        size={size}
        className={full ? "w-full" : undefined}
        disabled={walletState.status === "unknown"}
        onClick={() => void connectWallet()}
      >
        {walletState.status === "unknown" ? "Checking wallet…" : walletState.status === "wrong-network" ? "Switch wallet to Testnet" : "Connect wallet to create rule"}
      </Btn>
    );

  return (
    <div className="grid gap-6 lg:gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-5">
        {walletState.status !== "connected" && (
          <div className="rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <p className={`font-semibold ${walletState.status === "wrong-network" || walletState.status === "error" ? "text-bad" : "text-ink dark:text-white"}`}>
                {walletState.status === "wrong-network" ? "Wallet is not on Stellar testnet" : walletState.status === "error" ? "Wallet error" : "Preview mode"}
              </p>
              <p className="text-mute dark:text-dark-mute mt-0.5">
                {walletState.status === "wrong-network"
                  ? `${walletState.walletName} is on another network. Switch it to Testnet to sign this rule.`
                  : walletState.status === "error"
                    ? walletState.error
                    : "Configure your rule limits, payee, and safety settings below. Connect a Stellar wallet when you are ready to sign and activate this rule on-chain."}
              </p>
            </div>
            <Btn size="sm" onClick={() => void connectWallet()} disabled={walletState.status === "unknown"} className="shrink-0">
              {walletState.status === "unknown" ? "Checking wallet…" : walletState.status === "error" ? "Try again" : walletState.status === "wrong-network" ? "Change wallet" : "Connect wallet"}
            </Btn>
          </div>
        )}

        <Card className="p-4 sm:p-5">
          <div className="grid grid-cols-3 gap-2">
            {STEPS.map((item, i) => {
              const isCurrent = step === i;
              const isAccessible = isStepAccessible(i as Step);
              const isCompleted = (i === 0 && step0Done) || (i === 1 && step1Done);
              return (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => (isAccessible ? setStep(i as Step) : setTouched(true))}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    isCurrent
                      ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink shadow-sm"
                      : isAccessible
                        ? "border-line bg-white text-ink hover:border-ink/50 dark:border-dark-border dark:bg-dark-card dark:text-white"
                        : "border-line/60 bg-paper/50 text-mute/60 dark:border-dark-border/50 dark:bg-dark-card/30 dark:text-dark-mute/50 cursor-not-allowed opacity-60"
                  }`}
                  aria-disabled={!isAccessible}
                  title={!isAccessible ? `Complete Step 0${i} to unlock ${item.title}` : item.title}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="block font-mono text-[10px] uppercase tracking-wider opacity-75">Step 0{i + 1}</span>
                    <span className="font-mono text-[9px] uppercase tracking-wider font-semibold">
                      {isCurrent ? "Active" : isCompleted ? "Done" : !isAccessible ? "Locked" : ""}
                    </span>
                  </div>
                  <span className="mt-1 block text-xs sm:text-sm font-semibold truncate">{item.title}</span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm text-mute dark:text-dark-mute">
            <p>{STEPS[step].description}</p>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <HelpGuideMenu buttonLabel={`Step 0${step + 1} Guide`} guides={STEP_GUIDES[step]} />
            </div>
          </div>
          {step === 0 && !step0Done && touched && (
            <p className="mt-2 text-bad font-medium text-xs">Complete the agent & payee accounts to unlock Step 02</p>
          )}
          {step === 1 && !step1Done && touched && (
            <p className="mt-2 text-bad font-medium text-xs">Fill in valid spending limits to unlock Step 03</p>
          )}
        </Card>

        {step === 0 && (
          <>
            <Card className="space-y-5 p-5 sm:p-7">
              <div className="flex items-center justify-between">
                <Label>01 · Agent account</Label>
              </div>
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
              <Field label="Agent Stellar account" help="The account your AI agent pays from. It can only request payments that satisfy this rule." error={show("agent")}>
                <input className={monoInputCls} value={agent} onChange={(e) => setAgent(e.target.value.trim())} placeholder="G…" spellCheck={false} autoCapitalize="none" />
              </Field>
              <p className="text-xs text-mute dark:text-dark-mute">
                Need a rule on Base, Robinhood Chain or NEAR? Switch chain to NEAR in the sidebar.
              </p>
            </Card>

            <Card className="space-y-4 p-5 sm:p-7">
              <div className="flex items-center gap-2">
                <Label>02 · Approved recipient</Label>
                <HelpButton
                  content="Your agent can only send XLM to the account on this list. Any other destination is blocked by the Stellar contract."
                  title="Recipient Whitelist"
                />
              </div>
              <Field label="Payee Stellar account" help="The only account the agent may pay under this rule." error={show("payee")}>
                <input className={monoInputCls} value={payee} onChange={(e) => setPayee(e.target.value.trim())} placeholder="G…" spellCheck={false} autoCapitalize="none" />
              </Field>
            </Card>
          </>
        )}

        {step === 1 && (
          <>
            <Card className="space-y-5 p-5 sm:p-7">
              <div className="flex items-center justify-between">
                <Label>03 · Spending limits</Label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Max per payment (XLM)" help="The largest single payment the agent can make." error={show("perTx")}>
                  <input className={monoInputCls} inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} />
                </Field>
                <Field label="Total cap (XLM)" help="The most the agent can spend under this rule, in total." error={show("total")}>
                  <input className={monoInputCls} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} />
                </Field>
              </div>
              <HelpDropdown title="How spending caps work">
                <p>
                  <strong>Per-payment cap:</strong> Limits the size of any single payment.
                </p>
                <p className="mt-1">
                  <strong>Total cap:</strong> Limits everything the agent spends under this rule. Both limits must pass for a payment to go through.
                </p>
                <p className="mt-1">
                  <strong>Escrow:</strong> The agent pays from XLM you deposit into this rule after creating it. It can never spend more than what is in escrow.
                </p>
              </HelpDropdown>
            </Card>

            <Card className="space-y-5 p-5 sm:p-7">
              <div className="flex items-center justify-between">
                <Label>04 · Safety & Review time</Label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Pause payments above (XLM)" help="Payments above this need your one-time approval. Leave blank to turn it off." error={show("threshold")}>
                  <input className={monoInputCls} inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
                </Field>
                <Field label="Rule duration (days)" help="How many days this rule stays active." error={show("days")}>
                  <input className={monoInputCls} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
                </Field>
              </div>
              <HelpDropdown title="Understand review pauses">
                <p>
                  <strong>Review pause:</strong> A payment above your threshold is blocked until you approve that exact payment from your wallet. Each approval works once.
                </p>
              </HelpDropdown>
            </Card>
          </>
        )}

        {step === 2 && (
          <>
            <Card className="space-y-5 p-5 sm:p-7">
              <div className="flex items-center justify-between">
                <Label>Try a sample payment</Label>
                <HelpButton
                  content="This preview checks your draft rule in the browser, the same way Stellar would, as if the escrow amount were deposited. Nothing is sent."
                  title="Simulation Preview"
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Payment amount (XLM)">
                  <input className={`${monoInputCls} !h-12 !py-0`} inputMode="decimal" value={testAmount} onChange={(e) => setTestAmount(e.target.value)} />
                </Field>
                <Field label="Escrow deposited (XLM)">
                  <input className={`${monoInputCls} !h-12 !py-0`} inputMode="decimal" value={escrowAmount} onChange={(e) => setEscrowAmount(e.target.value)} />
                </Field>
              </div>
              <Notice tone={testResult.tone} title="Draft policy result">{testResult.text}</Notice>
            </Card>
            <Card className="space-y-4 p-5 sm:p-7">
              <Label>Final review</Label>
              <div className="space-y-3 text-sm">
                <ReviewRow label="Owner" value={owner ? short(owner) : "Connect a wallet"} />
                <ReviewRow label="Agent" value={agent ? short(agent) : "Not set"} />
                <ReviewRow label="Network" value="Stellar testnet" />
                <ReviewRow label="Approved recipient" value={payee ? short(payee) : "Not set"} />
                <ReviewRow label="Max per payment" value={xlm(parseXlm(perTx))} />
                <ReviewRow label="Total cap" value={xlm(parseXlm(total))} />
                <ReviewRow label="Pause payments above" value={thr === 0n ? "Off" : xlm(thr)} />
                <ReviewRow label="Rule duration" value={Number(days) > 0 ? `${days} days` : "Invalid"} />
              </div>
              {validation && !validation.ok && step0Done && (
                <p className="text-sm text-bad" role="status">{stellarErrorText(validation.error)}</p>
              )}
            </Card>
          </>
        )}

        {tx.phase !== "idle" && tx.method === "create_mandate" && <TxStatus tx={tx} />}

        <div className="flex items-center justify-between gap-3 lg:hidden">
          <Btn variant="outline" disabled={step === 0 || busy} onClick={() => setStep((s) => (s - 1) as Step)}>Back</Btn>
          {step < 2 ? <Btn onClick={next}>Continue to {step === 0 ? "spending limits" : "review"} →</Btn> : createBtn("md", false)}
        </div>

        {showManage ? (
          <Card className="space-y-4 p-5 sm:p-7">
            <span id="manage" className="block scroll-mt-24" aria-hidden />
            <Label>Manage rule{/^\d+$/.test(mandateId) ? ` #${mandateId}` : ""}</Label>
            <Field label="Rule number" help="Shown when the rule was created, and on its card. Deposit, withdraw, approve and revoke are signed by you; a test payment is signed by the agent, using the amount and payee above.">
              <input className={monoInputCls} inputMode="numeric" value={mandateId} onChange={(e) => setMandateId(e.target.value.trim())} placeholder="0" />
            </Field>
            <Field label="Escrow amount (XLM)" help="A new rule starts with an empty escrow: the agent can pay nothing until you deposit. The escrow belongs to this rule only, and you can withdraw what is left at any time.">
              <input className={monoInputCls} inputMode="decimal" value={escrowAmount} onChange={(e) => setEscrowAmount(e.target.value)} />
            </Field>
            <div className="flex flex-wrap gap-3">
              <Btn
                size="sm"
                disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || !parseXlm(escrowAmount)}
                onClick={() => void runInvocation(depositInvocation(STELLAR.policyContract, Number(mandateId), parseXlm(escrowAmount) ?? 0n), owner, "owner")}
              >
                Deposit into escrow
              </Btn>
              <Btn
                size="sm"
                variant="outline"
                disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || !parseXlm(escrowAmount)}
                onClick={() => void runInvocation(withdrawUnspentInvocation(STELLAR.policyContract, Number(mandateId), parseXlm(escrowAmount) ?? 0n), owner, "owner")}
              >
                Withdraw from escrow
              </Btn>
            </div>
            <div className="flex flex-wrap gap-3">
              <Btn
                size="sm"
                variant="outline"
                disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || parseXlm(testAmount) === null || !isStellarAccount(payee)}
                onClick={() => void runInvocation(proposePaymentInvocation(STELLAR.policyContract, Number(mandateId), payee.trim(), parseXlm(testAmount) ?? 0n), agent.trim(), "agent")}
              >
                Send test payment (agent)
              </Btn>
              <Btn
                size="sm"
                variant="outline"
                disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || parseXlm(testAmount) === null || !isStellarAccount(payee)}
                onClick={() => void runInvocation(approvePaymentInvocation(STELLAR.policyContract, Number(mandateId), payee.trim(), parseXlm(testAmount) ?? 0n), owner, "owner")}
              >
                Approve this payment
              </Btn>
              <Btn
                size="sm"
                variant="outline"
                disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId)}
                onClick={() => void runInvocation(revokeInvocation(STELLAR.policyContract, Number(mandateId)), owner, "owner")}
              >
                Revoke rule
              </Btn>
            </div>
            <div className="space-y-3 border-t border-line pt-4 dark:border-dark-border">
              <Field
                label="Watchers (optional)"
                help={`Up to ${MAX_WATCHERS} Stellar accounts you trust, one per line. A watcher can freeze this rule if something looks wrong: the agent cannot pay until the freeze ends or you lift it. Watchers can never move money. Leave empty and save to remove them.`}
              >
                <textarea className={`${monoInputCls} min-h-[72px]`} value={watchersText} onChange={(e) => setWatchersText(e.target.value)} placeholder="G..." />
              </Field>
              <Field label="Freeze lasts (hours)" help="How long one freeze stops payments. Between 1 minute and 7 days.">
                <input className={monoInputCls} inputMode="decimal" value={holdHours} onChange={(e) => setHoldHours(e.target.value)} />
              </Field>
              <div className="flex flex-wrap gap-3">
                <Btn
                  size="sm"
                  variant="outline"
                  disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId) || !watchersValid(watchersText, holdHours)}
                  onClick={() =>
                    void runInvocation(
                      setWatchersInvocation(STELLAR.policyContract, Number(mandateId), parseWatchers(watchersText), holdSeconds(watchersText, holdHours)),
                      owner,
                      "owner",
                    )
                  }
                >
                  Save watchers
                </Btn>
                <Btn
                  size="sm"
                  variant="outline"
                  disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId)}
                  onClick={() => void runInvocation(unfreezeInvocation(STELLAR.policyContract, Number(mandateId)), owner, "owner")}
                >
                  Lift freeze
                </Btn>
                <Btn
                  size="sm"
                  variant="outline"
                  disabled={!connectedAddress || busy || !/^\d+$/.test(mandateId)}
                  onClick={() => void runInvocation(freezeInvocation(STELLAR.policyContract, Number(mandateId), connectedAddress ?? ""), connectedAddress ?? "", "watcher")}
                >
                  Freeze this rule (watcher)
                </Btn>
              </div>
            </div>
            {tx.phase !== "idle" && tx.method !== "create_mandate" && <TxStatus tx={tx} />}
          </Card>
        ) : (
          <button
            type="button"
            onClick={() => setManageOpen(true)}
            className="text-xs font-medium text-mute underline underline-offset-4 hover:text-ink dark:text-dark-mute dark:hover:text-white"
          >
            Already have a rule? Fund, approve, add watchers or revoke it
          </button>
        )}
      </div>

      <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
        <Card dark className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-xs uppercase tracking-wider text-dim">Summary of your rule</p>
            <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] uppercase text-amber-300">Testnet mode</span>
          </div>
          <p className="mt-4 text-lg leading-relaxed text-white [overflow-wrap:anywhere]">
            <b>{agent ? short(agent) : "Your agent"}</b> can pay <b>XLM</b> on <b>Stellar</b>, only to <b>{isStellarAccount(payee) ? 1 : 0}</b> approved address.
          </p>
          <div className="mt-5 space-y-3 border-t border-night pt-5 text-sm leading-relaxed text-dim">
            <SummaryLine label="Max per payment" value={xlm(parseXlm(perTx))} />
            <SummaryLine label="Total cap" value={xlm(parseXlm(total))} />
            <SummaryLine label="Pause above" value={thr === 0n ? "Off" : xlm(thr)} />
            <SummaryLine label="Rule duration" value={Number(days) > 0 ? `${days} days` : "—"} />
            <SummaryLine label="Escrow" value="Deposit after creating" />
          </div>
          <div className="mt-5 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
            <b className="text-amber-300">Testnet mode</b>
            <p className="mt-1">Values here are a draft. Nothing is submitted until you connect a wallet and sign a transaction.</p>
          </div>
          <div className="mt-6 hidden space-y-3 lg:block">
            {step > 0 && (
              <Btn variant="outline" size="sm" className="w-full" disabled={busy} onClick={() => setStep((s) => (s - 1) as Step)}>
                Back
              </Btn>
            )}
            {step < 2 ? (
              <>
                <Btn variant="accent" size="lg" className="w-full" onClick={next}>
                  Continue to {step === 0 ? "spending limits" : "review"} →
                </Btn>
                {!canContinue && touched && (
                  <p className="text-center text-xs text-amber-300">
                    {step === 0 ? "Complete agent & payee accounts to continue." : "Fill in spending limits to continue."}
                  </p>
                )}
              </>
            ) : (
              createBtn("lg", true)
            )}
            <p className="text-xs text-dim text-center">
              {connectedAddress
                ? `Signed with ${short(connectedAddress)} on Stellar testnet. No real money is spent.`
                : "Connect your Stellar wallet to sign and submit this rule on-chain."}
            </p>
          </div>
        </Card>
      </aside>
    </div>
  );
}

function TxStatus({ tx }: { tx: TxState }) {
  const { stellarSigner } = useRail();
  return (
    <div className="space-y-1 rounded-2xl border border-line bg-white p-4 text-sm dark:border-dark-border dark:bg-dark-card" role="status">
      <p className={tx.phase === "failed" ? "font-medium text-bad" : "font-medium text-ink dark:text-white"}>
        {tx.method ? `${ACTION_LABEL[tx.method] ?? "Transaction"}: ` : ""}
        {tx.phase === "awaiting-signature" && stellarSigner === "passkey" ? "waiting for you to confirm with your passkey…" : PHASE_LABEL[tx.phase]}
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
  );
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-3"><span className="flex-none">{label}</span><span className="min-w-0 text-right font-mono text-white [overflow-wrap:anywhere]">{value}</span></div>;
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-4 border-b border-line pb-2 last:border-0 dark:border-dark-border"><span className="flex-none text-mute dark:text-dark-mute">{label}</span><span className="min-w-0 text-right font-medium text-ink dark:text-white [overflow-wrap:anywhere]">{value}</span></div>;
}

function parseWatchers(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).map((v) => v.trim()).filter(Boolean))];
}

function holdSeconds(text: string, hours: string): number {
  if (parseWatchers(text).length === 0) return 0;
  return Math.round(Number(hours) * 3600);
}

function watchersValid(text: string, hours: string): boolean {
  const list = parseWatchers(text);
  if (list.length > MAX_WATCHERS || !list.every(isStellarAccount)) return false;
  if (list.length === 0) return true;
  const secs = holdSeconds(text, hours);
  return Number.isFinite(secs) && secs >= 60 && secs <= 7 * 24 * 3600;
}
