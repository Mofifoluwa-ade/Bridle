"use client";

import { ChainSelect, ChainTag } from "@/components/app/ChainSelect";
import { ChainLogo } from "@/components/ChainLogo";
import { StellarMandateForm } from "@/components/app/StellarMandateForm";
import { STELLAR } from "@/lib/stellar/config";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Btn, Card, Field, HelpButton, HelpDropdown, HelpGuideMenu, Label, Notice, PageHeader, monoInputCls } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { loadAgent } from "@/lib/agentLink";
import { CHAINS, CONFIG } from "@/lib/config";
import { feeConfig } from "@/lib/near";
import { duration, formatNearWithUsd, money, parseNear, parseUnits, validAddress, validNearAccount } from "@/lib/format";
import type { Chain } from "@/lib/types";
import { parsePayment, parseRule } from "@/lib/sentence";
import { JOBS, type Job } from "@/lib/jobs";

type Row = { chain: Chain; address: string };
type Step = 0 | 1 | 2;

const STEPS = [
  { title: "Agent & recipients", description: "Choose who can request payments and where funds may go." },
  { title: "Spending limits", description: "Set hard caps that constrain every payment." },
  { title: "Review & test", description: "Try sample payments, inspect the policy, then sign when ready." },
];

const STEP_GUIDES = [
  [
    {
      title: "Agent NEAR account",
      description: (
        <p>
          The NEAR testnet account your AI agent operates with. It will be permitted to request payments that satisfy these exact rules.
        </p>
      ),
    },
    {
      title: "Enabled networks",
      description: (
        <p>
          Select which blockchain networks (Base, Robinhood Chain, NEAR, or Stellar testnet) your agent can route payments to. Stellar is a separate Soroban rail; choosing it switches this form. Any disabled chain is automatically blocked.
        </p>
      ),
    },
    {
      title: "Approved recipient whitelist",
      description: (
        <p>
          Zero-trust address allowlist. Your agent can only transfer funds to addresses registered here, protecting against prompt injection or compromised workflows.
        </p>
      ),
    },
  ],
  [
    {
      title: "Per-payment cap (USDC)",
      description: (
        <p>
          The absolute maximum amount for any single transaction. Requests exceeding this amount are rejected immediately on-chain.
        </p>
      ),
    },
    {
      title: "Daily rolling cap (USDC)",
      description: (
        <p>
          Cumulative spending ceiling within a 24-hour sliding window. Resets automatically every 24 hours.
        </p>
      ),
    },
    {
      title: "Review pause window",
      description: (
        <p>
          Payments larger than your pause threshold remain in challenge status for the specified minutes, allowing you to review or veto them before final execution.
        </p>
      ),
    },
    {
      title: "Agent security deposit",
      description: (
        <p>
          Collateral in testnet NEAR staked by the agent upon rule activation. Can be slashed if the agent attempts fraudulent activity.
        </p>
      ),
    },
  ],
  [
    {
      title: "Local policy preview",
      description: (
        <p>
          Simulate transactions against your draft rules locally in your browser to verify limits and allowlist before on-chain activation.
        </p>
      ),
    },
    {
      title: "On-chain signing",
      description: (
        <p>
          Connect your NEAR testnet wallet and sign a transaction to store your rule on-chain. No real money is spent.
        </p>
      ),
    },
  ],
];

export default function NewMandate() {
  return (
    <>
      <div className="mb-3">
        <Link
          href="/app/mandates"
          className="inline-flex items-center gap-1.5 text-xs text-mute dark:text-dark-mute hover:text-ink dark:hover:text-white transition-colors"
        >
          <span>←</span>
          <span>Back to spending rules</span>
        </Link>
      </div>

      <PageHeader
        title="New spending rule"
        lead="Set your rules once. Your AI agent can only spend within these limits."
        action={
          <span className="inline-flex items-center gap-2 self-start rounded-full border border-accent/25 bg-accent-tint px-3 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-accent dark:bg-accent-tint/15 dark:text-[#46D9A4] sm:self-end">
            <span className="h-1.5 w-1.5 rounded-full bg-accent dark:bg-[#46D9A4]" />
            NEAR testnet · test tokens only
          </span>
        }
      />

      {!CONFIG.contractId && (
        <Notice tone="warn" title="Preview only · contract not configured">
          You can configure and test a draft below. On-chain creation is unavailable until NEXT_PUBLIC_BRIDLE_CONTRACT is configured.
        </Notice>
      )}
      <Suspense fallback={null}>
        <Form />
      </Suspense>
    </>
  );
}

function Form() {
  const { accountId, call, signIn, ready, connecting, connectionError } = useWallet();
  const router = useRouter();
  // A payment-request link can open this page with a NEAR recipient and amount filled in.
  const sp = useSearchParams();
  const preNear = (() => {
    const to = sp.get("near")?.trim() ?? "";
    const amt = sp.get("amount")?.trim() ?? "";
    return validNearAccount(to) && (parseNear(amt) ?? BigInt(0)) > BigInt(0) ? { to, amt } : null;
  })();
  const [step, setStep] = useState<Step>(0);
  // Chain rail: NEAR policy core (Base/Robinhood/NEAR) or Stellar testnet.
  // Stellar mandates live in the bridle_policy Soroban contract, not the
  // NEAR contract, so selecting Stellar swaps the whole form.
  const [rail, setRail] = useState<"near-core" | "stellar">(
    sp.get("chain") === "stellar" && STELLAR.enabled ? "stellar" : "near-core",
  );
  const [agent, setAgent] = useState("");
  const [ownAgent, setOwnAgent] = useState<string | null>(null);
  // Use the agent made on the Connect page, unless the owner has typed their own.
  useEffect(() => {
    const a = accountId ? loadAgent(accountId) : null;
    setOwnAgent(a?.account ?? null);
    // An agent can send its owner here with ?agent=<account> already filled in.
    const fromLink = sp.get("agent")?.trim() ?? "";
    if (validNearAccount(fromLink)) setAgent(fromLink);
    else if (a) setAgent((cur) => cur || a.account);
  }, [accountId, sp]);
  const [chains, setChains] = useState<Chain[]>(preNear ? ["Near"] : ["Base"]);
  // A NEAR mandate is NEAR-only: its caps are in NEAR (24 decimals), not USDC/USDG (6).
  const isNear = chains.includes("Near");
  const hasBase = chains.includes("Base");
  const hasRobinhood = chains.includes("Robinhood");
  const unit: "USDC" | "USDG" | "USD" | "NEAR" = isNear
    ? "NEAR"
    : hasRobinhood && !hasBase
      ? "USDG"
      : hasRobinhood && hasBase
        ? "USD"
        : "USDC";
  const dec = isNear ? 24 : 6;
  const [rows, setRows] = useState<Row[]>([preNear ? { chain: "Near", address: preNear.to } : { chain: "Base", address: "" }]);
  const [perTx, setPerTx] = useState(preNear ? preNear.amt : "25");
  const [daily, setDaily] = useState(preNear ? preNear.amt : "50");
  const [threshold, setThreshold] = useState(preNear ? preNear.amt : "20");
  const [windowMin, setWindowMin] = useState("10");
  const [bond, setBond] = useState("0");
  const [days, setDays] = useState("7");
  const [testAmount, setTestAmount] = useState("10");
  const [testChain, setTestChain] = useState<Chain>(preNear ? "Near" : "Base");
  const [testRecipient, setTestRecipient] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [sentence, setSentence] = useState("");
  const [applied, setApplied] = useState<string | null>(null);
  const [payText, setPayText] = useState("");
  const [payNote, setPayNote] = useState<string | null>(null);
  const understood = useMemo(() => parseRule(sentence), [sentence]);

  const applySentence = () => {
    const { draft, understood: found } = understood;
    if (found.length === 0) {
      setApplied("Nothing recognised yet. Try: Up to $50 a day, to three approved recipients. Pause anything over $20.");
      return;
    }
    const nextChains = draft.chains ?? chains;
    let p = draft.perTx ?? perTx;
    const d = draft.daily ?? daily;
    let t = draft.threshold ?? threshold;
    const pn = parseUnits(p), dn = parseUnits(d), tn = parseUnits(t);
    // Adapt a field the sentence did not mention, so it does not conflict with one it did.
    if (!draft.perTx && pn !== null && dn !== null && dn < pn) p = d;
    const pn2 = parseUnits(p);
    if (!draft.threshold && tn !== null && pn2 !== null && tn > pn2) t = p;
    if (draft.perTx !== undefined) setPerTx(draft.perTx); else if (p !== perTx) setPerTx(p);
    if (draft.daily !== undefined) setDaily(draft.daily);
    if (draft.threshold !== undefined) setThreshold(draft.threshold); else if (t !== threshold) setThreshold(t);
    if (draft.windowMin !== undefined) setWindowMin(draft.windowMin);
    if (draft.days !== undefined) setDays(draft.days);
    if (draft.chains) setChains(draft.chains);
    setRows((cur) => {
      let next = cur.map((r) => (nextChains.includes(r.chain) ? r : { ...r, chain: nextChains[0] ?? r.chain }));
      while (draft.recipientCount && next.length < draft.recipientCount) next = [...next, { chain: nextChains[0] ?? "Base", address: "" }];
      return next;
    });
    setApplied(`Applied ${found.length} ${found.length === 1 ? "rule" : "rules"}. Add the agent account and recipient addresses below. Limits are still checked before you can continue.`);
    setQuick(null);
  };

  const [quick, setQuick] = useState<"job" | "sentence" | null>(null);
  const applyJob = (j: Job) => {
    setChains(["Base"]);
    setPerTx(j.perTx);
    setDaily(j.daily);
    setThreshold(j.threshold);
    setWindowMin(j.windowMin);
    setDays(j.days);
    setRows((cur) => {
      const kept = cur.filter((r) => r.address.trim()).map((r) => (r.chain === "Base" ? r : { ...r, chain: "Base" as Chain }));
      const next = [...kept];
      while (next.length < j.recipients) next.push({ chain: "Base", address: "" });
      return next;
    });
    setApplied(`"${j.title}" filled in. Add the agent account and who it may pay below, and change anything you like.`);
  };

  const applyPayment = () => {
    const d = parsePayment(payText);
    if (!d.amount && !d.chain && !d.recipient) {
      setPayNote("Nothing recognised. Try: Pay $240 to 0x… on Base");
      return;
    }
    if (d.amount) setTestAmount(d.amount);
    if (d.chain) setTestChain(d.chain);
    if (d.recipient) setTestRecipient(d.recipient);
    setPayNote("Filled in below. The result updates immediately.");
  };

  const v = useMemo(() => {
    const e: Record<string, string> = {};
    if (!validNearAccount(agent)) e.agent = "Enter a valid NEAR account, such as agent.testnet.";
    else if (agent === accountId) e.agent = "Use a separate account for the agent, not your owner account.";
    if (chains.length === 0) e.chains = "Choose at least one network.";
    const p = parseUnits(perTx, dec), d = parseUnits(daily, dec), t = parseUnits(threshold, dec);
    if (p === null || p === BigInt(0)) e.perTx = "Enter an amount greater than zero.";
    if (d === null || d === BigInt(0)) e.daily = "Enter a daily limit greater than zero.";
    else if (p !== null && d < p) e.daily = "Daily limit must be at least the per-payment limit.";
    if (t === null) e.threshold = "Enter a threshold (0 means every payment enters review).";
    else if (p !== null && t > p) e.threshold = "Threshold cannot exceed the per-payment limit.";
    const w = Number(windowMin) * 60;
    if (!Number.isFinite(w) || w < 60 || w > 86400) e.window = "Choose between 1 and 1,440 minutes.";
    const b = parseNear(bond);
    if (b === null) e.bond = "Enter a valid deposit (0 or more NEAR).";
    const dy = Number(days);
    if (!Number.isInteger(dy) || dy < 1 || dy > 30) e.days = "Choose a whole number from 1 to 30 days.";

    const filled = rows.map((r, index) => ({ ...r, index })).filter((r) => r.address.trim());
    if (filled.length === 0) e.rows = "Add at least one approved recipient. Payments to other addresses will be blocked.";
    filled.forEach((r) => {
      if (!chains.includes(r.chain)) e[`row${r.index}`] = `${r.chain} is not selected above.`;
      else if (!validAddress(r.chain, r.address.trim())) {
        e[`row${r.index}`] = r.chain === "Base" || r.chain === "Robinhood" ? "Enter a 0x address with 40 hexadecimal characters." : r.chain === "Near" ? "Enter a valid NEAR account, such as friend.testnet." : "Enter a valid Solana address.";
      }
    });
    return { e, p, d, t, w, b, dy, filled };
  }, [agent, chains, rows, perTx, daily, threshold, windowMin, bond, days, accountId, dec]);

  const ok = Object.keys(v.e).length === 0;
  const filledAddresses = v.filled.map((r) => ({
    chain: r.chain,
    address: r.chain === "Base" || r.chain === "Robinhood" ? r.address.trim().toLowerCase() : r.address.trim(),
  }));
  const testValue = parseUnits(testAmount, dec);
  const testValid = testValue !== null && testValue > BigInt(0);
  const testAllowedRecipient = Boolean(testRecipient.trim()) && filledAddresses.some(
    (r) => r.chain === testChain && r.address.toLowerCase() === testRecipient.trim().toLowerCase()
  );
  const testOutcome = !testValid
    ? "Enter a payment amount above zero."
    : !chains.includes(testChain)
      ? "Blocked: this network is not enabled in the draft."
      : !testAllowedRecipient
        ? "Blocked: recipient is not on the approved list for this network."
        : v.p !== null && testValue > v.p
          ? "Blocked: payment exceeds the per-payment cap."
          : v.t !== null && testValue > v.t
            ? "Review: payment exceeds the review threshold."
            : "Within configured limits: no review threshold is triggered.";
  const testTone = testOutcome.startsWith("Blocked") ? "bad" : testOutcome.startsWith("Review") ? "warn" : "neutral";

  const show = (k: string) => (touched ? v.e[k] : undefined);

  const step0Done = Boolean(
    validNearAccount(agent) &&
    agent !== accountId &&
    chains.length > 0 &&
    v.filled.length > 0 &&
    !v.e.agent &&
    !v.e.chains &&
    !v.e.rows &&
    v.filled.every((r) => !v.e[`row${r.index}`])
  );

  const step1Done = Boolean(
    step0Done &&
    !v.e.perTx &&
    !v.e.daily &&
    !v.e.threshold &&
    !v.e.window &&
    !v.e.bond &&
    !v.e.days
  );

  const isStepAccessible = (target: Step): boolean => {
    if (target === 0) return true;
    if (target === 1) return step0Done;
    if (target === 2) return step0Done && step1Done;
    return false;
  };

  const canContinue = step === 0 ? step0Done : step === 1 ? step1Done : ok;

  const submit = async () => {
    setTouched(true);
    if (!ok || !CONFIG.contractId) return;
    if (!accountId) {
      signIn();
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const fees = await feeConfig();
      const hash = await call({
        method: "create_mandate",
        // Pays for the rule's storage and the protocol fee; the rest is its storage reserve
        // for the agent's proposals.
        deposit: (BigInt("200000000000000000000000") + fees.mandateFee).toString(),
        args: {
          agent,
          chains,
          assets: isNear
            ? ["NEAR"]
            : [
                ...(chains.includes("Base") ? ["USDC"] : []),
                ...(chains.includes("Robinhood") ? ["USDG"] : []),
              ],
          allowlist: filledAddresses,
          per_tx_cap: v.p!.toString(),
          daily_cap: v.d!.toString(),
          cooling_threshold: v.t!.toString(),
          challenge_window_s: v.w,
          bond: v.b!.toString(),
          expiry_days: v.dy,
        },
      });
      router.push(hash ? "/app/mandates?transactionHashes=" + hash : "/app/mandates");
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const railSwitch = (
    <Card className="space-y-3 p-4 sm:p-5">
      <Label>Chain</Label>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Chain">
        <button
          type="button"
          role="radio"
          aria-checked={rail === "near-core"}
          onClick={() => setRail("near-core")}
          className={`rounded-full border px-4 py-2.5 text-sm font-semibold transition-colors ${rail === "near-core" ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink" : "border-line bg-white text-mute hover:text-ink dark:border-dark-border dark:bg-dark-card dark:text-dark-mute dark:hover:text-white"}`}
        >
          Base · Robinhood · NEAR
        </button>
        {STELLAR.enabled && (
          <button
            type="button"
            role="radio"
            aria-checked={rail === "stellar"}
            onClick={() => setRail("stellar")}
            className={`inline-flex items-center gap-2 rounded-full border px-4 py-2.5 text-sm font-semibold transition-colors ${rail === "stellar" ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink" : "border-line bg-white text-mute hover:text-ink dark:border-dark-border dark:bg-dark-card dark:text-dark-mute dark:hover:text-white"}`}
          >
            <ChainLogo chain="stellar" size={18} label={false} />
            Stellar · testnet
          </button>
        )}
      </div>
      <p className="text-xs text-mute dark:text-dark-mute">
        {rail === "stellar"
          ? "Stellar mandates are enforced by the bridle_policy Soroban contract in native XLM."
          : "NEAR policy core: choose Base, Robinhood Chain and/or NEAR below. Switch to Stellar for a Soroban mandate."}
      </p>
    </Card>
  );

  if (rail === "stellar" && STELLAR.enabled) {
    return (
      <div className="space-y-5">
        {railSwitch}
        <StellarMandateForm />
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0 space-y-5">
        {railSwitch}
        {!accountId && (
          <div className="rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card p-4 sm:p-5 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <p className="font-semibold text-ink dark:text-white">
                Preview mode
              </p>
              <p className="text-mute dark:text-dark-mute mt-0.5">
                Configure your rule limits, whitelist, and safety parameters below. Connect a NEAR testnet wallet when you are ready to sign and activate this rule on-chain.
              </p>
            </div>
            <Btn size="sm" onClick={signIn} disabled={!ready} className="shrink-0">
              {ready ? "Connect wallet" : "Loading wallet…"}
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
                  onClick={() => {
                    if (isAccessible) {
                      setStep(i as Step);
                    } else {
                      setTouched(true);
                    }
                  }}
                  className={`rounded-xl border p-3 text-left transition-all ${
                    isCurrent
                      ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink shadow-sm"
                      : isAccessible
                        ? "border-line bg-white text-ink hover:border-ink/50 dark:border-dark-border dark:bg-dark-card dark:text-white"
                        : "border-line/60 bg-paper/50 text-mute/60 dark:border-dark-border/50 dark:bg-dark-card/30 dark:text-dark-mute/50 cursor-not-allowed opacity-60"
                  }`}
                  aria-disabled={!isAccessible}
                  title={
                    !isAccessible
                      ? `Complete Step 0${i} to unlock ${item.title}`
                      : item.title
                  }
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="block font-mono text-[10px] uppercase tracking-wider opacity-75">
                      Step 0{i + 1}
                    </span>
                    <span className="font-mono text-[9px] uppercase tracking-wider font-semibold">
                      {isCurrent
                        ? "Active"
                        : isCompleted
                          ? "Done"
                          : !isAccessible
                            ? "Locked"
                            : ""}
                    </span>
                  </div>
                  <span className="mt-1 block text-xs sm:text-sm font-semibold truncate">
                    {item.title}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs sm:text-sm text-mute dark:text-dark-mute">
            <p>{STEPS[step].description}</p>
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <HelpGuideMenu
                buttonLabel={`Step 0${step + 1} Guide`}
                guides={STEP_GUIDES[step]}
              />
            </div>
          </div>
          {step === 0 && !step0Done && touched && (
            <p className="mt-2 text-bad font-medium text-xs">
              Complete agent & recipient address to unlock Step 02
            </p>
          )}
          {step === 1 && !step1Done && touched && (
            <p className="mt-2 text-bad font-medium text-xs">
              Fill in valid spending limits to unlock Step 03
            </p>
          )}
        </Card>

        {step === 0 && (
          <>
            <Card className="space-y-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-mute dark:text-dark-mute">Quick start</span>
              <button type="button" aria-expanded={quick === "job"} onClick={() => setQuick(quick === "job" ? null : "job")} className={`inline-flex items-center gap-1.5 rounded-xl border bg-white px-3 py-1.5 text-xs font-semibold text-ink shadow-2xs transition-all dark:bg-dark-card dark:text-white ${quick === "job" ? "border-ink dark:border-white" : "border-line hover:border-ink dark:border-dark-border dark:hover:border-white"}`}>
                Start from a job
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform duration-200 ${quick === "job" ? "rotate-180" : ""}`}><polyline points="6 9 12 15 18 9" /></svg>
              </button>
              <button type="button" aria-expanded={quick === "sentence"} onClick={() => setQuick(quick === "sentence" ? null : "sentence")} className={`inline-flex items-center gap-1.5 rounded-xl border bg-white px-3 py-1.5 text-xs font-semibold text-ink shadow-2xs transition-all dark:bg-dark-card dark:text-white ${quick === "sentence" ? "border-ink dark:border-white" : "border-line hover:border-ink dark:border-dark-border dark:hover:border-white"}`}>
                Write it in a sentence
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`transition-transform duration-200 ${quick === "sentence" ? "rotate-180" : ""}`}><polyline points="6 9 12 15 18 9" /></svg>
              </button>
              </div>
              {applied && quick === null && <p className="text-xs text-mute dark:text-dark-mute" role="status">{applied}</p>}
              {quick === "job" && (
                <div className="space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                {JOBS.map((j) => (
                  <button
                    key={j.id}
                    type="button"
                    onClick={() => { applyJob(j); setQuick(null); }}
                    className="rounded-2xl border border-line bg-white p-4 text-left transition-colors hover:border-accent dark:border-dark-border dark:bg-dark-card dark:hover:border-[#46D9A4]"
                  >
                    <span className="block text-[15px] font-semibold text-ink dark:text-white">{j.title}</span>
                    <span className="mt-1 block text-[13px] leading-snug text-mute dark:text-dark-mute">{j.blurb}</span>
                    <span className="mt-2.5 block font-mono text-[12px] text-ink dark:text-white">${j.daily} a day · pause above ${j.threshold}</span>
                  </button>
                ))}
              </div>
                <p className="text-xs text-mute dark:text-dark-mute">Picks sensible limits for you. Nothing is saved until you finish, and every number can be changed.</p>
                </div>
              )}
              {quick === "sentence" && (
                <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <Label>Write it in a sentence</Label>
                <button
                  type="button"
                  onClick={() => { setSentence("Up to $50 a day, to three approved recipients. Pause anything over $20."); setApplied(null); }}
                  className="text-xs font-medium text-accent dark:text-[#46D9A4] hover:underline"
                >
                  Use an example
                </button>
              </div>
              <textarea
                value={sentence}
                onChange={(e) => { setSentence(e.target.value); setApplied(null); }}
                onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); applySentence(); } }}
                rows={2}
                spellCheck={false}
                aria-label="Describe your spending rule in plain words"
                placeholder="Up to $50 a day, to three approved recipients. Pause anything over $20."
                className="w-full resize-none rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card px-4 py-3 text-[17px] sm:text-[19px] font-semibold tracking-tight text-ink dark:text-white placeholder:text-dim dark:placeholder:text-dark-dim placeholder:font-medium focus:outline-none focus:border-accent focus:ring-2 focus:ring-accent/20"
              />
              <div className="flex flex-wrap items-center gap-2 min-h-[32px]" aria-live="polite">
                {understood.understood.map((u) => (
                  <span key={u.key} className="inline-flex items-center rounded-full border border-line dark:border-dark-border bg-paper dark:bg-dark-card px-3 py-1 text-xs font-medium text-ink dark:text-white">
                    {u.label}
                  </span>
                ))}
                {sentence.trim() && understood.understood.length === 0 && (
                  <span className="text-xs text-mute dark:text-dark-mute">Nothing recognised yet.</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <Btn size="sm" onClick={() => { applySentence(); }} disabled={!sentence.trim()}>Apply to rules</Btn>
                <p className="text-xs text-mute dark:text-dark-mute">
                  Fills the fields below. Addresses are never guessed, and you can edit anything after.
                </p>
              </div>
              {applied && <p className="text-xs text-mute dark:text-dark-mute" role="status">{applied}</p>}
                </div>
              )}
            </Card>
            <Card className="space-y-5 p-5 sm:p-7">
              <div className="flex items-center justify-between">
                <Label>01 · Agent account</Label>
              </div>
              <Field
                label="Agent NEAR address"
                help={ownAgent && agent === ownAgent ? "This is your Bridle agent, made on the Connect page. Its link works for this rule automatically." : sp.get("agent") && agent === sp.get("agent")?.trim() ? "Filled in from your agent's link. Check it is the agent you connected." : "The NEAR testnet account your AI agent uses. It can only request payments that satisfy your configured rules."}
                error={show("agent")}
              >
                <input
                  className={monoInputCls}
                  value={agent}
                  onChange={(e) => setAgent(e.target.value.trim())}
                  placeholder="research-agent.testnet"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </Field>
              <fieldset>
                <div className="flex items-center gap-2">
                  <legend className="text-[14.5px] font-semibold text-ink dark:text-white">Enabled networks</legend>
                  <HelpButton
                    content="Assets follow the network: USDC on Base, USDG on Robinhood Chain, or native NEAR on the NEAR network. Caps are shared across the rule in stablecoin amounts. A recipient must belong to an enabled network. Cross-chain payments on disabled networks are immediately blocked."
                    title="Enabled Networks"
                  />
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {CHAINS.map((c) => (
                    <label
                      key={c}
                      className={`cursor-pointer rounded-full border px-4 py-2.5 text-sm font-semibold transition-colors focus-within:ring-2 focus-within:ring-accent ${
                        chains.includes(c)
                          ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink shadow-2xs"
                          : "border-line bg-white text-mute hover:text-ink dark:border-dark-border dark:bg-dark-card dark:text-dark-mute dark:hover:text-white"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="sr-only"
                        checked={chains.includes(c)}
                        onChange={() => {
                          // NEAR is exclusive: its limits are in NEAR, not USDC.
                          if (c === "Near") {
                            const on = !chains.includes("Near");
                            setChains(on ? ["Near"] : ["Base"]);
                            setRows((old) => old.map((x) => ({ ...x, chain: on ? "Near" : "Base", address: "" })));
                            setTestChain(on ? "Near" : "Base");
                            return;
                          }
                          setChains((old) => {
                            const rest = old.filter((x) => x !== "Near");
                            return rest.includes(c) ? rest.filter((x) => x !== c) : [...rest, c];
                          });
                          if (chains.includes("Near")) setRows((old) => old.map((x) => ({ ...x, chain: c, address: "" })));
                        }}
                      />
                      <ChainTag chain={c} size={18} />
                    </label>
                  ))}
                  {STELLAR.enabled && (
                    <button
                      type="button"
                      onClick={() => setRail("stellar")}
                      className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2.5 text-sm font-semibold text-mute transition-colors hover:text-ink dark:border-dark-border dark:bg-dark-card dark:text-dark-mute dark:hover:text-white"
                    >
                      <ChainLogo chain="stellar" size={18} label={false} />
                      Stellar · testnet
                    </button>
                  )}
                </div>
                <p className="mt-2 text-xs text-mute dark:text-dark-mute">
                  Stellar is a separate Soroban rail — selecting it switches this form to a Stellar mandate.
                </p>
                {show("chains") && <p className="mt-2 text-sm text-bad">{v.e.chains}</p>}
              </fieldset>
            </Card>

            <Card className="space-y-4 p-5 sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Label>02 · Approved recipients</Label>
                  <HelpButton
                    content="Your agent can only send money to addresses explicitly included on this list. Any other destination address is automatically blocked by the smart contract."
                    title="Recipient Whitelist"
                  />
                </div>
                {rows.length < 20 && (
                  <Btn
                    variant="outline"
                    size="sm"
                    type="button"
                    className="!min-h-[34px] !px-3"
                    onClick={() => setRows((old) => [...old, { chain: chains[0] ?? "Base", address: "" }])}
                  >
                    + Add
                  </Btn>
                )}
              </div>
              {rows.map((r, i) => (
                <div key={i} className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <div className="w-[4.5rem] flex-none sm:w-40">
                      <ChainSelect
                        compact
                        className="mt-0"
                        options={CHAINS}
                        value={r.chain}
                        onChange={(c) => setRows((old) => old.map((x, j) => (j === i ? { ...x, chain: c } : x)))}
                      />
                    </div>
                    <input
                      aria-label={`Recipient ${i + 1} address`}
                      className={`${monoInputCls} !mt-0 !h-12 !py-0 min-w-0 flex-1`}
                      value={r.address}
                      placeholder={r.chain === "Base" || r.chain === "Robinhood" ? "0x…" : r.chain === "Near" ? "friend.testnet" : "Solana address"}
                      onChange={(e) =>
                        setRows((old) =>
                          old.map((x, j) => (j === i ? { ...x, address: e.target.value.trim() } : x))
                        )
                      }
                      spellCheck={false}
                    />
                    {rows.length > 1 && (
                      <Btn
                        variant="outline"
                        size="sm"
                        type="button"
                        aria-label={`Remove recipient ${i + 1}`}
                        className="!h-12 !w-12 flex-none !px-0"
                        onClick={() => setRows((old) => old.filter((_, j) => j !== i))}
                      >
                        ✕
                      </Btn>
                    )}
                  </div>
                  {show(`row${i}`) && <p className="text-sm text-bad">{v.e[`row${i}`]}</p>}
                </div>
              ))}
              {show("rows") && <p className="text-sm text-bad">{v.e.rows}</p>}
              <HelpDropdown title="How approved recipient allowlisting protects you">
                <p>
                  Zero-trust security: your AI agent is cryptographically restricted from sending any USDC or initiating cross-chain transactions to addresses not registered on this list.
                </p>
                <p className="mt-1">
                  Even in cases of prompt injection or hijacked agent execution, funds cannot be redirected to attacker-controlled wallets.
                </p>
              </HelpDropdown>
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
                <Field
                  label={`Max per payment (${unit})`}
                  help={`The most ${unit} your agent can send in any single transaction. Requests exceeding this amount are rejected immediately on-chain.`}
                  error={show("perTx")}
                >
                  <input className={monoInputCls} inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} />
                </Field>
                <Field
                  label={`Max per day (${unit})`}
                  help="Cumulative spending limit across all payments in a 24-hour rolling window. Resets automatically every 24 hours."
                  error={show("daily")}
                >
                  <input className={monoInputCls} inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} />
                </Field>
              </div>
              <HelpDropdown title="How spending caps work">
                <p>
                  <strong>Per-payment cap:</strong> Limits the size of any individual payment transaction.
                </p>
                <p className="mt-1">
                  <strong>Daily cap:</strong> Limits total cumulative spending across 24 hours. Both limits must pass for a transaction to succeed.
                </p>
                <p className="mt-1">
                  <strong>One shared budget:</strong> the caps are a single amount in the rule&apos;s asset units, shared across every chain and asset on the rule — not a separate budget per chain. Assets with different decimals share the same raw-unit cap, so keep a rule to like-decimal assets (for example 6-decimal stablecoins).
                </p>
              </HelpDropdown>
            </Card>

            <Card className="space-y-5 p-5 sm:p-7">
              <div className="flex items-center justify-between">
                <Label>04 · Safety & Review time</Label>
              </div>
              <Field
                label={`Pause payments above (${unit})`}
                help="Transactions larger than this amount will automatically pause in challenge/review status before executing, giving you time to inspect or veto. Set to 0 to review every payment."
                error={show("threshold")}
              >
                <input className={monoInputCls} inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
              </Field>
              <Field
                label="Review pause time (minutes)"
                help="How long payments exceeding your pause threshold remain paused in review before auto-executing."
                error={show("window")}
              >
                <input className={monoInputCls} inputMode="numeric" value={windowMin} onChange={(e) => setWindowMin(e.target.value)} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Security deposit (NEAR)"
                  help={v.b !== null ? (v.b === BigInt(0) ? "0 NEAR: No deposit required. Rule activates immediately upon creation." : `Agent deposits ${formatNearWithUsd(v.b)} as collateral before payments can execute.`) : "Security deposit collateral required from the agent (enter 0 for none)."}
                  error={show("bond")}
                >
                  <input className={monoInputCls} inputMode="decimal" value={bond} onChange={(e) => setBond(e.target.value)} />
                </Field>
                <Field
                  label="Rule duration (days)"
                  help="How many days this spending rule stays active (1–30 days). Expired rules require renewal."
                  error={show("days")}
                >
                  <input className={monoInputCls} inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
                </Field>
              </div>
              <HelpDropdown title="Understand security deposits & review pauses">
                <p>
                  <strong>Security deposit:</strong> Staked by the agent in testnet NEAR. If set to <strong>0 NEAR</strong>, the rule activates immediately and the agent can propose payments without locking collateral. If &gt; 0, the agent must deposit the bond before any payment can execute.
                </p>
                <p className="mt-1">
                  <strong>Review pause:</strong> Payments above your pause threshold enter a challenge window where you can inspect and veto them directly from Bridle Watch.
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
                  content="This local preview evaluates your draft rule limits in the browser without calling the smart contract. You can test permitted and blocked cases safely."
                  title="Simulation Preview"
                />
              </div>
              <Field label="Or describe a payment" help="For example: Pay $240 to 0x… on Base. This fills the three fields below, so you can test a blocked or allowed case in one line.">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    className={`${monoInputCls} !mt-0 !h-12 !py-0 min-w-0 flex-1`}
                    aria-label="Describe a payment"
                    value={payText}
                    onChange={(e) => { setPayText(e.target.value); setPayNote(null); }}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyPayment(); } }}
                    placeholder="Pay $240 to 0x… on Base"
                    spellCheck={false}
                  />
                  <Btn size="sm" variant="outline" onClick={applyPayment} disabled={!payText.trim()}>Test payment</Btn>
                </div>
                {payNote && <p className="mt-2 text-xs text-mute dark:text-dark-mute" role="status">{payNote}</p>}
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={`Payment amount (${unit})`}>
                  <input className={`${monoInputCls} !h-12 !py-0`} inputMode="decimal" value={testAmount} onChange={(e) => setTestAmount(e.target.value)} />
                </Field>
                <Field label="Network">
                  <ChainSelect options={CHAINS} value={testChain} onChange={setTestChain} />
                </Field>
              </div>
              <Field
                label="Recipient address"
                help="Paste an address from your allowlist to test an allowed payment, or enter an unapproved address to test rejection."
              >
                <input className={monoInputCls} value={testRecipient} onChange={(e) => setTestRecipient(e.target.value.trim())} placeholder="Paste a recipient address" spellCheck={false} />
              </Field>
              <Notice tone={testTone as "bad" | "warn" | "neutral"} title="Draft policy result">{testOutcome}</Notice>
              <HelpDropdown title="About this local test simulation">
                This local preview evaluates the draft values in this form. It does not call the contract or guarantee how an on-chain request will be processed, assuming no prior spending today.
              </HelpDropdown>
            </Card>
            <Card className="space-y-4 p-5 sm:p-7">
              <Label>Final review</Label>
              <div className="space-y-3 text-sm">
                <ReviewRow label="Agent" value={agent || "Not set"} />
                <ReviewRow label="Networks" value={chains.join(", ") || "None selected"} />
                <ReviewRow label="Approved recipients" value={`${v.filled.length} configured`} />
                <ReviewRow label="Max per payment" value={v.p !== null ? money(v.p, unit) : "Invalid"} />
                <ReviewRow label="Max per day" value={v.d !== null ? money(v.d, unit) : "Invalid"} />
                <ReviewRow label="Pause payments above" value={v.t !== null ? money(v.t, unit) : "Invalid"} />
                <ReviewRow label="Review pause time" value={Number.isFinite(v.w) ? duration(v.w) : "Invalid"} />
                <ReviewRow label="Security deposit" value={v.b !== null ? (v.b === BigInt(0) ? "0 NEAR (No deposit required)" : formatNearWithUsd(v.b)) : "Invalid"} />
                <ReviewRow label="Rule duration" value={v.dy ? `${v.dy} days` : "Invalid"} />
              </div>
            </Card>
          </>
        )}

        {busy && (
          <Notice tone="warn" title="Waiting for wallet approval">
            Bridle has sent the transaction request to your connected wallet. Approve or reject it there; keep this page open while the wallet responds.
          </Notice>
        )}
        {err && <Notice tone="bad" title="The rule was not created">{err}</Notice>}

        <div className="flex items-center justify-between gap-3 lg:hidden">
          <Btn variant="outline" disabled={step === 0 || busy} onClick={() => setStep((s) => (s - 1) as Step)}>Back</Btn>
          {step < 2 ? (
            <Btn
              onClick={() => {
                setTouched(true);
                if (canContinue) setStep((s) => (s + 1) as Step);
              }}
            >
              Continue to {step === 0 ? "spending limits" : "review"} →
            </Btn>
          ) : accountId && CONFIG.contractId ? (
            <Btn variant="accent" busy={busy} onClick={submit} disabled={!ok}>Save and activate rule</Btn>
          ) : (
            <Btn variant="accent" onClick={() => { if (!CONFIG.contractId) return; signIn(); }} disabled={!CONFIG.contractId || !ready || connecting || !ok}>
              {!CONFIG.contractId ? "Contract not configured" : !ready ? "Loading wallet…" : connecting ? "Opening wallet…" : "Connect wallet to create rule"}
            </Btn>
          )}
        </div>
        {step === 0 && !step0Done && touched && (
          <p className="text-right text-xs text-bad lg:hidden">
            Please enter a valid agent NEAR account and at least one approved recipient before continuing.
          </p>
        )}
        {step === 1 && !step1Done && touched && (
          <p className="text-right text-xs text-bad lg:hidden">
            Please resolve the highlighted limits above before continuing to review.
          </p>
        )}
        {step === 2 && !accountId && CONFIG.contractId && (
          <p className="text-right text-xs text-mute dark:text-dark-mute lg:hidden">
            Your draft stays local. Connect a NEAR testnet wallet only when you are ready to submit it.
          </p>
        )}
      </div>

      <aside className="min-w-0 lg:sticky lg:top-24 lg:self-start">
        <Card dark className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <p className="font-mono text-xs uppercase tracking-wider text-dim">Summary of your rule</p>
            <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] uppercase text-amber-300">Testnet mode</span>
          </div>
          <p className="mt-4 text-lg leading-relaxed text-white [overflow-wrap:anywhere]"><b>{agent || "Your agent"}</b> can pay <b>{unit}</b> on <b>{chains.join(" and ") || "selected chains"}</b>, only to <b>{v.filled.length}</b> approved {v.filled.length === 1 ? "address" : "addresses"}.</p>
          <div className="mt-5 space-y-3 border-t border-night pt-5 text-sm leading-relaxed text-dim">
            <SummaryLine label="Max per payment" value={v.p !== null ? money(v.p, unit) : "—"} />
            <SummaryLine label="Max per day" value={v.d !== null ? money(v.d, unit) : "—"} />
            <SummaryLine label="Pause above" value={v.t !== null ? money(v.t, unit) : "—"} />
            <SummaryLine label="Review pause time" value={Number.isFinite(v.w) ? duration(v.w) : "—"} />
            <SummaryLine label="Security deposit" value={v.b ? formatNearWithUsd(v.b) : "—"} />
            <SummaryLine label="Rule duration" value={v.dy ? `${v.dy} days` : "—"} />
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
                <Btn
                  variant="accent"
                  size="lg"
                  className="w-full"
                  onClick={() => {
                    setTouched(true);
                    if (canContinue) setStep((s) => (s + 1) as Step);
                  }}
                >
                  Continue to {step === 0 ? "spending limits" : "review"} →
                </Btn>
                {!canContinue && touched && (
                  <p className="text-center text-xs text-amber-300">
                    {step === 0
                      ? "Complete agent & recipient address to continue."
                      : "Fill in spending limits to continue."}
                  </p>
                )}
              </>
            ) : accountId && CONFIG.contractId ? (
              <Btn variant="accent" size="lg" className="w-full" busy={busy} onClick={submit} disabled={!ok}>
                Save and activate rule
              </Btn>
            ) : (
              <Btn
                variant="accent"
                size="lg"
                className="w-full"
                onClick={() => {
                  if (!CONFIG.contractId) return;
                  signIn();
                }}
                disabled={!CONFIG.contractId || !ready || !ok}
              >
                {!CONFIG.contractId ? "Contract not configured" : !ready ? "Loading wallet…" : "Connect wallet to create rule"}
              </Btn>
            )}
            {touched && !ok && <p className="text-xs text-dim text-center">Please fix the highlighted fields first.</p>}
            <p className="text-xs text-dim text-center">
              {accountId
                ? `Signed with ${accountId} on NEAR testnet. No real money is spent.`
                : "Connect your NEAR testnet wallet to sign and submit this rule on-chain."}
            </p>
          </div>
        </Card>
      </aside>
    </div>
  );
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-3"><span className="flex-none">{label}</span><span className="min-w-0 text-right font-mono text-white [overflow-wrap:anywhere]">{value}</span></div>;
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return <div className="flex items-start justify-between gap-4 border-b border-line pb-2 last:border-0 dark:border-dark-border"><span className="flex-none text-mute dark:text-dark-mute">{label}</span><span className="min-w-0 text-right font-medium text-ink dark:text-white [overflow-wrap:anywhere]">{value}</span></div>;
}
