"use client";

import { RailView } from "@/components/app/ChainRail";
import { StellarTestAgent } from "@/components/app/stellar/StellarPages";
import { ElysiumTestAgent } from "@/components/app/elysium/ElysiumViews";
import { ChainSelect, ChainTag } from "@/components/app/ChainSelect";
import { useEffect, useState } from "react";
import { NeedsContract } from "@/components/app/Gate";
import { TxBanner } from "@/components/app/TxBanner";
import { Btn, Card, Field, Label, LinkBtn, Notice, PageHeader, Skeleton, monoInputCls } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { useMyMandates } from "@/hooks/useMyData";
import { CHAINS, CONFIG } from "@/lib/config";
import { formatNear, formatNearWithUsd, money, parseUnits, unitDecimals, unitOfMandate, validAddress } from "@/lib/format";
import type { Chain } from "@/lib/types";

function NearAgent() {
  return (
    <>
      <PageHeader
        title="Test your agent"
        lead="Try sending a test payment to see how the spending rules respond in real time, before connecting your code."
      />
      <NeedsContract>
        <Body />
      </NeedsContract>
    </>
  );
}

function Body() {
  const { accountId, call, signIn, ready } = useWallet();
  const mandates = useMyMandates();
  const mine = (mandates.data ?? []).filter((m) => m.agent === accountId && m.state === "Active");
  const [mid, setMid] = useState<number | null>(null);
  const [chain, setChain] = useState<Chain>("Base");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("15");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (mid === null && mine.length) setMid(mine[0].id);
  }, [mine, mid]);
  const sel = mine.find((x) => x.id === mid) ?? mine[0];
  useEffect(() => {
    if (sel && !sel.chains.includes(chain)) setChain(sel.chains[0]);
  }, [sel, chain]);

  if (accountId && mandates.loading) return <Skeleton className="h-72" />;
  if (accountId && mandates.error) return <Notice tone="bad" title="Could not read the contract">{mandates.error}</Notice>;
  if (accountId && mine.length === 0)
    return (
      <Notice title="No active spending rules assign this account as the agent">
        <span className="[overflow-wrap:anywhere]">Ask the rule owner to create a spending rule with <span className="font-mono text-[14px]">{accountId}</span> as the agent. To test it yourself, create a rule from another wallet and put this account as the agent.</span>
        <div className="mt-4"><LinkBtn href="/app/mandates/new" variant="outline" size="sm">New rule</LinkBtn></div>
      </Notice>
    );

  const m = mine.find((x) => x.id === mid) ?? mine[0];
  const need = m ? BigInt(m.bond) - BigInt(m.bond_posted) : BigInt(0);
  const unit = chain === "Near" ? "NEAR" : chain === "Robinhood" ? "USDG" : "USDC";
  const amt = parseUnits(amount, unitDecimals(unit));
  const addrOk = validAddress(chain, recipient);
  const canSend = Boolean(accountId && amt !== null && amt > BigInt(0) && addrOk && need <= BigInt(0));

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
      mandates.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const snippet = `near contract call-function as-transaction ${CONFIG.contractId || "bridle.testnet"} propose_payment \\
  json-args '{"mandate_id":${m?.id ?? 1},"chain":"${chain}","asset":"${unit}","amount":"${amt ?? (unit === "NEAR" ? "1000000000000000000000000" : "15000000")}","recipient":"${recipient || (chain === "Base" || chain === "Robinhood" ? "0x71C...b87" : chain === "Near" ? "friend.testnet" : "9Wz...4b8")}"}' \\
  prepaid-gas '100 Tgas' attached-deposit '0 NEAR' \\
  sign-as ${accountId || "your-agent.testnet"} network-config testnet sign-with-keychain send`;

  return (
    <>
      <TxBanner what="Payment request" />

      {/* Disconnected Preview Notice */}
      {!accountId && (
        <div className="mb-6 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card p-4 sm:p-5 shadow-xs text-xs">
          <p className="font-semibold text-ink dark:text-white">Preview mode</p>
          <p className="text-mute dark:text-dark-mute mt-0.5">
            Inspect how AI agents propose payments to the Bridle smart contract. Connect your agent account below to execute live test payments on NEAR testnet.
          </p>
        </div>
      )}

      {/* Testnet Banner */}
      <div className="mb-6 rounded-xl border border-line dark:border-dark-border bg-paper/60 dark:bg-dark-card/60 p-3 sm:p-3.5 text-xs flex flex-wrap items-center justify-between gap-2.5 text-mute dark:text-dark-mute">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[10.5px] uppercase px-2 py-0.5 rounded-full bg-accent-tint dark:bg-accent-tint/15 text-accent dark:text-[#46D9A4] border border-accent/25 font-semibold">
            Testnet Console
          </span>
          <span className="text-ink dark:text-white font-medium">Free testnet environment</span>
          <span className="text-dim dark:text-dark-dim">·</span>
          <span className="text-amber-600 dark:text-amber-400 font-medium">
            All payment requests, USDC transfers, and security deposits use test tokens only. No real money is at risk.
          </span>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6 min-w-0">
          {mine.length > 1 && (
            <Card className="p-5 sm:p-6">
              <Field label="Active spending rule">
                <select className={`${monoInputCls}`} value={m?.id} onChange={(e) => setMid(Number(e.target.value))}>
                  {mine.map((x) => <option key={x.id} value={x.id}>Rule #{x.id} · Owner: {x.owner}</option>)}
                </select>
              </Field>
            </Card>
          )}

          {m && need > BigInt(0) && (
            <Notice tone="warn" title="Deposit security funds first (testnet NEAR)">
              <p>This rule requires {formatNearWithUsd(need)} more in testnet NEAR from you before it accepts payment requests.</p>
              <Btn className="mt-3" size="sm" busy={busy === "bond"} onClick={() => run("bond", () => call({ method: "post_bond", args: { mandate_id: m.id }, deposit: need.toString() }))}>
                Deposit {formatNear(need)} (testnet NEAR)
              </Btn>
            </Notice>
          )}

          <Card className="space-y-6 p-5 sm:p-7 md:p-8">
            <Label>Send a test payment</Label>
            <div className="grid gap-4 sm:gap-6 sm:grid-cols-[160px_1fr]">
              <Field label="Blockchain">
                <ChainSelect options={(m?.chains ?? CHAINS).filter((c) => c !== "Solana")} value={chain} onChange={setChain} />
              </Field>
              <Field label="Recipient address" hint="Try entering an address not on your approved list to see it get blocked." error={recipient && !addrOk ? "Not a valid address for this chain" : null}>
                <input className={`${monoInputCls} !h-12 !py-0`} value={recipient} onChange={(e) => setRecipient(e.target.value.trim())} spellCheck={false} placeholder={chain === "Base" || chain === "Robinhood" ? "0x71C...b87" : chain === "Near" ? "friend.testnet" : "9Wz...4b8"} list="allow" />
                <datalist id="allow">{m ? m.allowlist.filter((r) => r.chain === chain).map((r) => <option key={r.address} value={r.address} />) : null}</datalist>
              </Field>
            </div>
            <Field label={`Amount (Testnet ${unit})`} hint={m ? `Limits: Up to ${money(m.per_tx_cap, unit)} per payment, ${money(m.daily_cap, unit)} per day. Pauses above ${money(m.cooling_threshold, unit)}.` : "Limits configured by the rule owner (e.g. 25 USDC per payment, 50 USDC daily cap)."} error={amount && amt === null ? "Enter a number like 12.5" : null}>
              <input className={monoInputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            {err && <Notice tone="bad" title="That did not go through">{err}</Notice>}
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              {accountId ? (
                <Btn size="lg" disabled={!canSend} busy={busy === "send"} onClick={() => run("send", () => call({ method: "propose_payment", args: { mandate_id: m.id, chain, asset: unit, amount: amt!.toString(), recipient } }))}>
                  Send test payment
                </Btn>
              ) : (
                <Btn size="lg" onClick={signIn} disabled={!ready}>
                  {ready ? "Connect agent wallet to execute" : "Loading wallet…"}
                </Btn>
              )}
              {m ? (
                <LinkBtn href={`/app/mandates/${m.id}`} variant="outline" size="lg">View rule details</LinkBtn>
              ) : (
                <LinkBtn href="/app/mandates/new" variant="outline" size="lg">Configure new rule</LinkBtn>
              )}
            </div>
            <p className="text-xs sm:text-[14px] text-mute">If a payment breaks a rule, it is stopped instantly on-chain. The app records it and displays which rule blocked it.</p>
          </Card>
        </div>

        <aside className="space-y-6 min-w-0">
          <Card dark className="p-5 sm:p-6">
            <p className="font-mono text-xs uppercase tracking-label text-dim">How your AI agent calls this in code</p>
            <pre className="mt-4 overflow-x-auto whitespace-pre-wrap break-all font-mono text-xs sm:text-[12.5px] leading-relaxed text-white max-w-full">{snippet}</pre>
          </Card>
          <Card className="p-5 sm:p-6">
            <Label>Tool for AI models</Label>
            <p className="mt-2 text-xs sm:text-[14px] leading-relaxed text-mute">Give your AI agent this simple tool. Bridle handles the security and limits automatically, so your agent never has access to private keys or direct funds.</p>
            <pre className="mt-3 overflow-x-auto font-mono text-[11.5px] sm:text-[12px] leading-relaxed text-ink dark:text-white p-3.5 rounded-xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border max-w-full">{`propose_payment(
  chain: "Base" | "Robinhood" | "Near",
  asset: "USDC" | "USDG" | "NEAR",
  amount: string,   // testnet amount
  recipient: string
)`}</pre>
          </Card>
        </aside>
      </div>
    </>
  );
}

export default function Agent() {
  return <RailView near={<NearAgent />} stellar={<StellarTestAgent />} elysium={<ElysiumTestAgent />} />;
}
