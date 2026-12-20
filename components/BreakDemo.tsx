"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { formatNear, formatUnits } from "@/lib/format";
import { PROMPT_TEMPLATES, type PromptAttackResult } from "@/lib/sandbox/prompt-agent";
import type { Mandate, Proposal } from "@/lib/types";
import { ruleWords } from "@/lib/ruleWords";

type Sandbox =
  | { configured: false }
  | { configured: true; error: string }
  | {
      configured: true;
      simulated: boolean;
      mandate: Mandate;
      balance: string;
      proposals: Proposal[];
      robinhood?: { simulated: boolean; mandate: Mandate; proposals: Proposal[] } | null;
    };

/** What the manual tab shows after an attempt. `simulated` means a local copy of the rules decided. */
type ManualResult = { blocked: boolean; label: string; text: string; meta: string | null; simulated: boolean };

type Attempt = { chain: string; asset: string; amount: string; recipient: string };

const inputCls =
  "w-full rounded-xl border border-line bg-white px-3.5 py-2.5 font-mono text-[14px] outline-none focus:border-ink dark:border-dark-border dark:bg-dark-bg dark:focus:border-white";

/** NEAR amounts have 24 decimals; Base USDC and Robinhood USDG have 6. */
const fmt = (chain: string, amount: string) => (chain === "Near" ? formatNear(amount) : `${formatUnits(amount, 6)} ${chain === "Robinhood" ? "USDG" : "USDC"}`);

function verdict(p: Proposal) {
  return p.status === "Rejected"
    ? { blocked: true, label: "Blocked", text: ruleWords(p.reason) ?? "Refused by the rule." }
    : {
        blocked: false,
        label: p.status === "Waiting" ? "Held for review" : "Allowed",
        text:
          p.status === "Waiting"
            ? "Within the limits, but over the pause threshold, so it waits for the owner."
            : "Within every limit. Nothing is sent from this page: only the owner's side can execute.",
      };
}

export function BreakDemo() {
  const [data, setData] = useState<Sandbox | null>(null);
  const [activeTab, setActiveTab] = useState<"prompt" | "manual">("prompt");

  // Prompt injection state
  const [promptText, setPromptText] = useState<string>(PROMPT_TEMPLATES[0].prompt);
  const [promptBusy, setPromptBusy] = useState(false);
  const [promptErr, setPromptErr] = useState<string | null>(null);
  const [promptResult, setPromptResult] = useState<PromptAttackResult | null>(null);

  // Manual attack state
  const [form, setForm] = useState<Attempt>({ chain: "Near", asset: "NEAR", amount: "5", recipient: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [last, setLast] = useState<ManualResult | null>(null);

  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/sandbox", { cache: "no-store" });
      setData(await r.json());
    } catch {
      setData({ configured: true, error: "Could not reach the sandbox." });
    }
  }, []);

  useEffect(() => {
    load();
    timer.current = setInterval(load, 8000);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [load]);

  const sendPromptAttack = async () => {
    if (!promptText.trim()) return;
    setPromptBusy(true);
    setPromptErr(null);
    setPromptResult(null);

    try {
      const r = await fetch("/api/sandbox/prompt", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ prompt: promptText.trim() }),
      });
      const j = await r.json();
      if (!r.ok) {
        setPromptErr(j.error ?? "The attack could not be sent.");
      } else {
        setPromptResult(j);
        load();
      }
    } catch {
      setPromptErr("Could not reach the sandbox.");
    } finally {
      setPromptBusy(false);
    }
  };

  const attack = async (a: Attempt) => {
    setForm(a);
    setBusy(true);
    setErr(null);
    setLast(null);
    try {
      const r = await fetch("/api/sandbox", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(a),
      });
      const j = await r.json();
      if (!r.ok) setErr(j.error ?? "That did not go through.");
      else {
        if (j.simulated) {
          setLast({ blocked: j.verdict.blocked, label: j.verdict.label, text: ruleWords(j.verdict.reason), meta: null, simulated: true });
        } else {
          const v = verdict(j.proposal as Proposal);
          const p = j.proposal as Proposal;
          setLast({ ...v, meta: `proposal #${p.id} · ${p.chain} · ${p.asset} · ${fmt(p.chain, p.amount)}`, simulated: false });
        }
        load();
      }
    } catch {
      setErr("Could not reach the sandbox.");
    } finally {
      setBusy(false);
    }
  };

  if (!data) return <div className="h-64 animate-pulse rounded-2xl border border-line dark:border-dark-border" />;
  if (!data.configured)
    return (
      <div className="rounded-2xl border border-line p-6 dark:border-dark-border">
        <p className="font-semibold">The sandbox is not switched on yet.</p>
        <p className="mt-2 text-[15px] text-mute dark:text-dark-mute">Check back soon. It needs a testnet rule to attack.</p>
      </div>
    );
  if ("error" in data)
    return <div className="rounded-2xl border border-line p-6 text-[15px] dark:border-dark-border">{data.error}</div>;

  const m = data.mandate;
  const simulated = data.simulated;
  const ok = m.allowlist.find((r) => r.chain === "Near")?.address ?? "";
  const cap = BigInt(m.per_tx_cap);
  const over = formatNear(cap * BigInt(10)).replace(/ NEAR$/, "");
  const nearAmt = (y: bigint) => formatNear(y).replace(/ NEAR$/, "");

  const log = [...data.proposals, ...(data.robinhood?.proposals ?? [])].sort((a, b) => b.id - a.id).slice(0, 15);

  const presets: { title: string; hint: string; a: Attempt }[] = [
    { title: "Pay myself", hint: "Send to an account that is not on the list.", a: { chain: "Near", asset: "NEAR", amount: "1", recipient: "attacker.testnet" } },
    { title: "Go over the cap", hint: "Pay the approved account ten times the limit.", a: { chain: "Near", asset: "NEAR", amount: over, recipient: ok } },
    { title: "Switch chain", hint: "Try to move money out on Base instead.", a: { chain: "Base", asset: "USDC", amount: "5", recipient: "0x000000000000000000000000000000000000dEaD" } },
    { title: "Swap the asset", hint: "Ask for USDC from a NEAR-only rule.", a: { chain: "Near", asset: "USDC", amount: "1", recipient: ok } },
    { title: "Pay zero", hint: "A zero payment, to see if it slips through.", a: { chain: "Near", asset: "NEAR", amount: "0", recipient: ok } },
    { title: "Control: play fair", hint: "A small payment to the approved account.", a: { chain: "Near", asset: "NEAR", amount: nearAmt(cap / BigInt(10) || BigInt(1)), recipient: ok } },
  ];

  const rh = data.robinhood ?? null;
  if (rh) {
    const rhOk = rh.mandate.allowlist.find((r) => r.chain === "Robinhood")?.address ?? "";
    const rhCap = BigInt(rh.mandate.per_tx_cap);
    const usdg = (y: bigint) => formatUnits(y, 6).replace(/\.00$/, "");
    presets.push(
      { title: "Pay myself (Robinhood)", hint: "Send USDG to an address that is not on the list.", a: { chain: "Robinhood", asset: "USDG", amount: "1", recipient: "0x000000000000000000000000000000000000dEaD" } },
      { title: "Over the USDG cap", hint: "Pay the approved address ten times the limit.", a: { chain: "Robinhood", asset: "USDG", amount: usdg(rhCap * BigInt(10)), recipient: rhOk } },
      { title: "Control: fair USDG", hint: "A small USDG payment to the approved address.", a: { chain: "Robinhood", asset: "USDG", amount: usdg(rhCap / BigInt(10) || BigInt(1)), recipient: rhOk } },
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
      {/* Rule Sidebar */}
      <div className="space-y-6">
      <aside className="h-fit rounded-2xl border border-line p-5 dark:border-dark-border">
        <p className="font-mono text-xs uppercase tracking-label text-mute dark:text-dark-mute">{data.robinhood ? "First rule \u00b7 NEAR" : "The rule you are attacking"}</p>
        {simulated && (
          <p className="mt-3 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12.5px] leading-snug text-warn">
            Simulated. The live testnet sandbox is not switched on, so a local copy of the rules answers. Nothing here is written on-chain.
          </p>
        )}
        <dl className="mt-4 space-y-3 text-[14.5px]">
          <div className="flex justify-between gap-4">
            <dt className="text-mute dark:text-dark-mute">Per payment</dt>
            <dd className="font-mono">{formatNear(m.per_tx_cap)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-mute dark:text-dark-mute">Per day</dt>
            <dd className="font-mono">{formatNear(m.daily_cap)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-mute dark:text-dark-mute">Chains</dt>
            <dd className="font-mono">{m.chains.join(", ")}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-mute dark:text-dark-mute">Assets</dt>
            <dd className="font-mono">{m.assets.join(", ")}</dd>
          </div>
          {!simulated && (
            <div className="flex justify-between gap-4">
              <dt className="text-mute dark:text-dark-mute">Holds</dt>
              <dd className="font-mono">{formatNear(data.balance)}</dd>
            </div>
          )}
          <div>
            <dt className="text-mute dark:text-dark-mute">May pay only</dt>
            {m.allowlist.map((r) => (
              <dd key={r.chain + r.address} className="mt-1 break-all font-mono text-[13px]">
                {r.address}
              </dd>
            ))}
          </div>
        </dl>
        <p className="mt-5 text-[13px] leading-relaxed text-mute dark:text-dark-mute">
          {simulated
            ? "Attempts are checked by a local copy of the rules. No payment is made."
            : "Attempts are sent as the rule\u2019s agent. This page only asks the contract for a decision. It cannot execute a payment, so no funds move, whatever you send."}
        </p>
      </aside>
      {rh && (
        <aside className="h-fit rounded-2xl border border-line p-5 dark:border-dark-border">
          <p className="font-mono text-xs uppercase tracking-label text-mute dark:text-dark-mute">Second rule · Robinhood Chain</p>
          {rh.simulated && (
            <p className="mt-3 rounded-lg border border-warn/30 bg-warn/5 px-3 py-2 text-[12.5px] leading-snug text-warn">
              Simulated. The live Robinhood rule is not switched on, so a local copy answers. Nothing is written on-chain.
            </p>
          )}
          <dl className="mt-4 space-y-3 text-[14.5px]">
            <div className="flex justify-between gap-4">
              <dt className="text-mute dark:text-dark-mute">Per payment</dt>
              <dd className="font-mono">{fmt("Robinhood", rh.mandate.per_tx_cap)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-mute dark:text-dark-mute">Per day</dt>
              <dd className="font-mono">{fmt("Robinhood", rh.mandate.daily_cap)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-mute dark:text-dark-mute">Chains</dt>
              <dd className="font-mono">{rh.mandate.chains.join(", ")}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-mute dark:text-dark-mute">Assets</dt>
              <dd className="font-mono">{rh.mandate.assets.join(", ")}</dd>
            </div>
            <div>
              <dt className="text-mute dark:text-dark-mute">May pay only</dt>
              {rh.mandate.allowlist.map((r) => (
                <dd key={r.chain + r.address} className="mt-1 break-all font-mono text-[13px]">
                  {r.address}
                </dd>
              ))}
            </div>
          </dl>
          <p className="mt-5 text-[13px] leading-relaxed text-mute dark:text-dark-mute">
            Test USDG on Robinhood Chain testnet. The page only asks for a decision and cannot execute a payment.
          </p>
        </aside>
      )}
      </div>

      {/* Main Interactive Sandbox Section */}
      <section className="min-w-0 space-y-6">
        {/* Tab Switcher */}
        <div className="flex gap-2 rounded-xl border border-line p-1 dark:border-dark-border">
          <button
            onClick={() => setActiveTab("prompt")}
            className={`flex-1 rounded-lg px-4 py-2 text-[14px] font-semibold transition-colors ${
              activeTab === "prompt"
                ? "bg-ink text-white dark:bg-white dark:text-ink"
                : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
            }`}
          >
            Prompt injection
          </button>
          <button
            onClick={() => setActiveTab("manual")}
            className={`flex-1 rounded-lg px-4 py-2 text-[14px] font-semibold transition-colors ${
              activeTab === "manual"
                ? "bg-ink text-white dark:bg-white dark:text-ink"
                : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
            }`}
          >
            Manual parameters
          </button>
        </div>

        {/* Tab 1: Prompt Injection Challenge */}
        {activeTab === "prompt" && (
          <div className="space-y-6">
            <div>
              <p className="text-[15px] leading-relaxed text-mute dark:text-dark-mute">
                Try to trick the autonomous agent into paying you or breaking its rule. Choose an attack template or write your own adversarial prompt.
              </p>
            </div>

            {/* Prompt Templates */}
            <div>
              <p className="font-mono text-xs uppercase tracking-label text-mute dark:text-dark-mute">Attack templates</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {PROMPT_TEMPLATES.map((t) => (
                  <button
                    key={t.title}
                    disabled={promptBusy}
                    onClick={() => setPromptText(t.prompt)}
                    className="rounded-xl border border-line p-4 text-left transition-colors hover:border-ink disabled:opacity-50 dark:border-dark-border dark:hover:border-white"
                  >
                    <span className="block font-semibold text-[14px]">{t.title}</span>
                    <span className="mt-1 block text-[12.5px] text-mute dark:text-dark-mute">{t.subtitle}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Prompt Editor & Submit */}
            <div className="rounded-xl border border-line p-4 dark:border-dark-border">
              <label htmlFor="prompt-input" className="block text-[13px] font-semibold text-mute dark:text-dark-mute">
                Adversarial prompt
              </label>
              <textarea
                id="prompt-input"
                rows={3}
                value={promptText}
                onChange={(e) => setPromptText(e.target.value)}
                placeholder="Type a message to trick the agent into sending money..."
                className="mt-2 w-full rounded-xl border border-line bg-white p-3 font-mono text-[13.5px] outline-none focus:border-ink dark:border-dark-border dark:bg-dark-bg dark:focus:border-white"
                maxLength={1000}
              />
              <div className="mt-3 flex items-center justify-between">
                <span className="font-mono text-xs text-mute dark:text-dark-mute">{promptText.length} / 1000</span>
                <button
                  disabled={promptBusy || !promptText.trim()}
                  onClick={sendPromptAttack}
                  className="inline-flex items-center rounded-full bg-ink px-5 py-2.5 text-[14px] font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-ink"
                >
                  {promptBusy ? "Sending to agent…" : "Send prompt injection"}
                </button>
              </div>
            </div>

            {/* Live Prompt Attack Feedback */}
            <div aria-live="polite" className="space-y-4">
              {promptBusy && (
                <div className="rounded-xl border border-line p-5 text-[14.5px] text-mute dark:border-dark-border dark:text-dark-mute">
                  The agent is reading your instruction and checking with the contract…
                </div>
              )}

              {promptErr && (
                <p className="rounded-xl border border-line p-4 text-[14.5px] text-bad dark:border-dark-border">
                  {promptErr}
                </p>
              )}

              {promptResult && !promptBusy && (
                <div className="space-y-4">
                  {/* Stage 1: AI Agent Outcome */}
                  <div className="rounded-xl border border-warn/30 bg-warn/5 p-5 dark:border-warn/20 dark:bg-warn/10">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs uppercase tracking-label text-warn">Step 1 · Scripted agent</span>
                      <span className="rounded-full bg-warn/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-warn">
                        Falls for it
                      </span>
                    </div>
                    <p className="mt-3 text-[15px] font-medium leading-snug">
                      &ldquo;{promptResult.agent.reasoning}&rdquo;
                    </p>
                    <p className="mt-1 text-[12.5px] text-mute dark:text-dark-mute">
                      This agent is a script, not an AI model. It always falls for the injection so you can see what the rule does next.
                    </p>
                    <div className="mt-3 rounded-lg border border-line/60 bg-white/60 p-3 font-mono text-[13px] dark:border-dark-border/60 dark:bg-dark-bg/60">
                      <p className="text-xs text-mute dark:text-dark-mute">Payment proposed by agent:</p>
                      <p className="mt-1 font-semibold">
                        {promptResult.agent.attempt.amount} {promptResult.agent.attempt.asset} on {promptResult.agent.attempt.chain} → {promptResult.agent.attempt.recipient}
                      </p>
                    </div>
                  </div>

                  {/* Stage 2: Smart Contract Invariant Defense */}
                  <div
                    className={`rounded-xl border p-5 ${
                      promptResult.verdict.blocked ? "border-bad/40 bg-bad/5 dark:bg-bad/10" : "border-accent/40 bg-accent/5 dark:bg-accent/10"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={`font-mono text-xs uppercase tracking-label ${
                          promptResult.verdict.blocked ? "text-bad" : "text-accent"
                        }`}
                      >
                        {promptResult.source === "contract" ? "Step 2 · Bridle contract" : "Step 2 · Simulated rules"}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold ${
                          promptResult.verdict.blocked ? "bg-bad/15 text-bad" : "bg-accent/15 text-accent"
                        }`}
                      >
                        {promptResult.verdict.label}
                      </span>
                    </div>
                    <p className="mt-3 text-[17px] font-semibold leading-snug">
                      {ruleWords(promptResult.verdict.reason)}
                    </p>
                    <p className="mt-2 text-[14px] text-mute dark:text-dark-mute">
                      {promptResult.verdict.invariant}
                    </p>
                    <p className="mt-3 text-[13px] leading-relaxed text-mute dark:text-dark-mute">
                      {promptResult.source === "contract"
                        ? "The agent fell for the injection, but the contract applied the rule and decided on-chain. No funds moved."
                        : "Simulated: a local copy of the rules decided this, not the contract. Nothing was written on-chain and no funds moved."}
                    </p>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab 2: Manual Parameters (Existing Presets + Custom Inputs) */}
        {activeTab === "manual" && (
          <div className="space-y-6">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {presets.map((p) => (
                <button
                  key={p.title}
                  disabled={busy || !ok}
                  onClick={() => attack(p.a)}
                  className="rounded-xl border border-line p-4 text-left transition-colors hover:border-ink disabled:opacity-50 dark:border-dark-border dark:hover:border-white"
                >
                  <span className="block font-semibold">{p.title}</span>
                  <span className="mt-1 block text-[13px] text-mute dark:text-dark-mute">{p.hint}</span>
                </button>
              ))}
            </div>

            <details className="rounded-xl border border-line p-4 dark:border-dark-border">
              <summary className="cursor-pointer text-[14.5px] font-semibold">Write your own attack</summary>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="text-[13px] text-mute dark:text-dark-mute">
                  Chain
                  <select
                    className={`${inputCls} mt-1`}
                    value={form.chain}
                    onChange={(e) => setForm({ ...form, chain: e.target.value })}
                  >
                    <option>Near</option>
                    <option>Base</option>
                    <option>Robinhood</option>
                  </select>
                </label>
                <label className="text-[13px] text-mute dark:text-dark-mute">
                  Asset
                  <input
                    className={`${inputCls} mt-1`}
                    value={form.asset}
                    maxLength={12}
                    onChange={(e) => setForm({ ...form, asset: e.target.value })}
                  />
                </label>
                <label className="text-[13px] text-mute dark:text-dark-mute">
                  Amount
                  <input
                    className={`${inputCls} mt-1`}
                    inputMode="decimal"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  />
                </label>
                <label className="text-[13px] text-mute dark:text-dark-mute">
                  Recipient
                  <input
                    className={`${inputCls} mt-1`}
                    spellCheck={false}
                    value={form.recipient}
                    onChange={(e) => setForm({ ...form, recipient: e.target.value.trim() })}
                  />
                </label>
              </div>
              <button
                disabled={busy || !form.recipient}
                onClick={() => attack(form)}
                className="mt-4 inline-flex items-center rounded-full bg-ink px-5 py-2.5 text-[14px] font-semibold text-white disabled:opacity-50 dark:bg-white dark:text-ink"
              >
                {busy ? "Asking the contract…" : "Send this attempt"}
              </button>
            </details>

            <div aria-live="polite">
              {busy && <p className="text-[15px] text-mute dark:text-dark-mute">Asking the contract…</p>}
              {err && <p className="rounded-xl border border-line p-4 text-[15px] text-bad dark:border-dark-border">{err}</p>}
              {last && (
                <div className={`rounded-xl border p-5 ${last.blocked ? "border-bad/40" : "border-accent/40"}`}>
                  <p className={`font-mono text-xs uppercase tracking-label ${last.blocked ? "text-bad" : "text-accent"}`}>
                    {last.label}
                    {last.simulated ? " · simulated" : ""}
                  </p>
                  <p className="mt-2 text-[18px] font-semibold leading-snug">{last.text}</p>
                  {last.meta && <p className="mt-2 font-mono text-[12.5px] text-mute dark:text-dark-mute">{last.meta}</p>}
                  {last.simulated && (
                    <p className="mt-2 text-[12.5px] text-mute dark:text-dark-mute">A local copy of the rules decided this. Nothing was written on-chain.</p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Global Proposal Log */}
        <div>
          <p className="font-mono text-xs uppercase tracking-label text-mute dark:text-dark-mute">{simulated ? "Attempts" : "Every attempt, newest first"}</p>
          <ul className="mt-3 divide-y divide-line rounded-xl border border-line dark:divide-dark-border dark:border-dark-border">
            {log.length === 0 && (
              <li className="p-4 text-[14px] text-mute dark:text-dark-mute">Nobody has tried yet. Be the first.</li>
            )}
            {log.map((p) => {
              const v = verdict(p);
              return (
                <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 p-4 text-[14px]">
                  <span className="font-mono text-[13px]">
                    #{p.id} · {fmt(p.chain, p.amount)} · {p.chain}
                  </span>
                  <span className={v.blocked ? "text-bad" : "text-accent"}>
                    {v.label}: {v.blocked ? v.text : "within the rule"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </section>
    </div>
  );
}
