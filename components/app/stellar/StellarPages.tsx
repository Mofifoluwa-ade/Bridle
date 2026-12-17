"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { QrCode } from "@/components/app/QrCode";
import { Btn, Card, Field, Label, LinkBtn, Notice, PageHeader, monoInputCls } from "@/components/app/ui";
import { useStellarMandates } from "@/components/app/stellar/useStellarData";
import { useRail } from "@/components/app/ChainRail";
import { useStellarTx } from "@/components/app/stellar/useStellarTx";
import { StellarTxStatus } from "@/components/app/stellar/StellarTxStatus";
import { StellarClaimLinks, StellarLinkForm } from "@/components/app/stellar/StellarLinks";
import { usePoll } from "@/hooks/usePoll";
import { STELLAR } from "@/lib/stellar/config";
import { stellarErrorText } from "@/lib/stellar/errorText";
import { proposePaymentInvocation, transferInvocation } from "@/lib/stellar/mandate";
import { mandateStatus, readMandates, type StellarMandateView } from "@/lib/stellar/read";
import { buildStellarRequestLink } from "@/lib/stellar/request";
import { savedMandateIds } from "@/lib/stellar/saved";
import { contractErrorName } from "@/lib/stellar/transport";
import { formatXlm, isStellarAccount, parseXlm, shortStellar } from "@/lib/stellar/xlm";

/** Does this account exist on Stellar testnet? Null when Horizon cannot be reached. */
async function stellarAccountExists(id: string): Promise<boolean | null> {
  try {
    const r = await fetch(`${STELLAR.horizon}/accounts/${id}`);
    if (r.status === 404) return false;
    return r.ok ? true : null;
  } catch {
    return null;
  }
}

function plainError(raw: string | undefined): string {
  if (!raw) return "";
  const name = contractErrorName(raw);
  return name ? stellarErrorText(name) : raw;
}

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1800);
    } catch {
      /* clipboard can be blocked; the text is on screen for manual copy */
    }
  };
  return { copied, copy };
}

function ConnectFirst({ what, connect }: { what: string; connect: () => void }) {
  return (
    <Notice title="Connect a Stellar wallet">
      <p>{what}</p>
      <div className="mt-4">
        <Btn size="sm" onClick={connect}>Connect wallet</Btn>
      </div>
    </Notice>
  );
}

/* ------------------------------------------------------------------ Send */

export function StellarSend() {
  const { tx, run, busy, address, wrongNetwork, connect } = useStellarTx();
  const { stellarSigner } = useRail();
  const [mode, setMode] = useState<"account" | "link">("account");
  const [refresh, setRefresh] = useState(0);
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const toOk = isStellarAccount(to);
  const amt = parseXlm(amount);
  const amtOk = amt !== null && amt > 0n;
  const self = !!address && to.trim() === address;

  const send = async () => {
    if (!address || !toOk || !amtOk || self) return;
    setErr(null);
    setChecking(true);
    const exists = await stellarAccountExists(to.trim());
    setChecking(false);
    if (exists === false) {
      setErr("That account is not open on Stellar testnet yet. An account opens once it holds at least 1 XLM, which Friendbot can add. Nothing was sent. To pay someone without an account, send a claim link.");
      return;
    }
    await run(transferInvocation(STELLAR.nativeAsset, address, to.trim(), amt!));
  };

  const tab = (m: "account" | "link", label: string, short: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={mode === m}
      onClick={() => {
        setMode(m);
        setErr(null);
      }}
      className={`relative z-10 flex-1 rounded-full px-3 py-2 text-[14px] font-medium transition-colors duration-200 ${mode === m ? "text-white dark:text-ink" : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"}`}
    >
      <span className="sm:hidden">{short}</span>
      <span className="hidden sm:inline">{label}</span>
    </button>
  );

  return (
    <>
      <PageHeader title="Send a payment" lead="Pay someone XLM on Stellar testnet with their Stellar address, or send a claim link to anyone, even if they have no account yet." />
      {wrongNetwork && <div className="mb-6"><Notice tone="warn" title="Switch your wallet to testnet">Bridle on Stellar runs on testnet. Switch the network in your wallet, then come back.</Notice></div>}
      {!address ? (
        <ConnectFirst what="Your Stellar wallet signs the payment, so connect it first." connect={() => void connect()} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="min-w-0 space-y-6 lg:self-start">
            <Card className="space-y-6 p-5 sm:p-7 md:p-8">
              <div className="relative flex gap-1 rounded-full border border-line p-1 dark:border-dark-border" role="tablist">
                <span
                  aria-hidden
                  className="tab-pill absolute inset-y-1 left-1 w-[calc(50%-6px)] rounded-full bg-ink dark:bg-white"
                  style={{ transform: mode === "link" ? "translateX(calc(100% + 4px))" : "translateX(0)" }}
                />
                {tab("account", "To a Stellar address", "Stellar address")}
                {tab("link", "To anyone (claim link)", "Claim link")}
              </div>
              {mode === "account" ? (
                <>
                  <Field label="Pay to (Stellar address)" error={to && !toOk ? "Enter a Stellar address: G followed by 55 letters and digits." : self ? "That is your own account." : null}>
                    <input className={monoInputCls} value={to} onChange={(e) => setTo(e.target.value.trim())} spellCheck={false} placeholder="G…" />
                  </Field>
                  <Field label="Amount (XLM)" error={amount && !amtOk ? "Enter an amount above zero, up to 7 decimals." : null}>
                    <input className={monoInputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="5" />
                  </Field>
                  {err && <Notice tone="bad" title="Not sent">{err}</Notice>}
                  <StellarTxStatus tx={{ ...tx, error: plainError(tx.error) || undefined }} done={amtOk ? `Sent ${formatXlm(amt!)} XLM to ${shortStellar(to)}.` : undefined} />
                  <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6 dark:border-dark-border">
                    <Btn onClick={send} busy={busy || checking} disabled={!toOk || !amtOk || self}>Send XLM</Btn>
                    <span className="text-[13.5px] text-mute dark:text-dark-mute">From {shortStellar(address)}</span>
                  </div>
                </>
              ) : (
                <StellarLinkForm address={address} onMade={() => setRefresh((n) => n + 1)} />
              )}
            </Card>
            <StellarClaimLinks address={address} refreshKey={refresh} />
          </div>
          <aside className="min-w-0 space-y-6 lg:sticky lg:top-6 lg:self-start">
            {mode === "account" ? (
              <Notice title="How it works">
                <p>
                  This is a direct XLM transfer from your account, not a payment under a rule.{" "}
                  {stellarSigner === "passkey"
                    ? "Check the amount and address above: your passkey asks before anything is sent, and nothing moves until you approve."
                    : "Your wallet shows the amount and address before you sign, and nothing moves until you do."}
                </p>
                <p className="mt-2">No Stellar account for them yet? Use a claim link instead. Want someone to pay you? Make a <Link href="/app/request?chain=stellar" className="underline underline-offset-2">payment request</Link>.</p>
              </Notice>
            ) : (
              <Notice title="How a claim link works">
                <p>The money waits in a small Stellar account that only the link can open. The person you send it to opens the link and claims to their Stellar address, or gets a new account made for them. They need no wallet and no XLM.</p>
                <p className="mt-2">Stellar links do not expire. Until it is claimed, take the money back from the list below, on any device. The link itself can only be copied from the browser that made it.</p>
              </Notice>
            )}
          </aside>
        </div>
      )}
    </>
  );
}

/* --------------------------------------------------------------- Request */

export function StellarRequest() {
  const { address, connect } = useStellarTx();
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("5");
  const [anyAmount, setAnyAmount] = useState(false);
  const [memo, setMemo] = useState("");
  const [origin, setOrigin] = useState("");
  const { copied, copy } = useCopy();

  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    if (address && !to) setTo(address);
  }, [address, to]);

  const toOk = isStellarAccount(to);
  const amt = parseXlm(amount);
  const amtOk = anyAmount || (amt !== null && amt > 0n);
  const link = toOk && amtOk && origin ? buildStellarRequestLink(origin, { to, amount: anyAmount ? "" : amount, memo }) : null;

  return (
    <>
      <PageHeader title="Request a payment" lead="Make a link that asks someone to pay you XLM on Stellar. They open it, check it, and pay from their Stellar wallet. Nothing moves until they approve." />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card className="space-y-6 p-5 sm:p-7 md:p-8 lg:self-start">
          <Field label="Pay to (your Stellar address)" error={to && !toOk ? "Enter a Stellar address: G followed by 55 letters and digits." : null}>
            <input className={monoInputCls} value={to} onChange={(e) => setTo(e.target.value.trim())} spellCheck={false} placeholder="G…" />
          </Field>
          {!address && (
            <p className="-mt-3 text-[13.5px] text-mute dark:text-dark-mute">
              <button type="button" onClick={() => void connect()} className="underline underline-offset-2">Connect your wallet</button> to fill this in.
            </p>
          )}
          <Field label="Amount (XLM)" error={!anyAmount && amount && !amtOk ? "Enter an amount above zero" : null}>
            <input className={`${monoInputCls} disabled:opacity-40`} inputMode="decimal" value={anyAmount ? "" : amount} disabled={anyAmount} placeholder={anyAmount ? "The payer chooses" : ""} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          <label className="-mt-2 flex cursor-pointer items-center gap-2.5 text-[14px]">
            <input type="checkbox" checked={anyAmount} onChange={(e) => setAnyAmount(e.target.checked)} className="h-4 w-4 accent-[#0A7C59]" />
            Let the payer choose the amount (a standing &ldquo;pay me&rdquo; link)
          </label>
          <Field label="What is it for? (optional)" hint="Up to 140 characters. The payer sees this text, so keep it plain.">
            <input className={monoInputCls} value={memo} maxLength={140} onChange={(e) => setMemo(e.target.value)} placeholder="Lunch, invoice 12, ..." />
          </Field>
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6 dark:border-dark-border">
            <Btn onClick={() => link && copy("link", link)} disabled={!link}>{copied === "link" ? "Copied" : "Copy link"}</Btn>
            {typeof navigator !== "undefined" && "share" in navigator && (
              <Btn variant="outline" disabled={!link} onClick={() => link && navigator.share({ title: "Payment request", url: link }).catch(() => {})}>Share</Btn>
            )}
            {!link && <span className="text-[13.5px] text-mute">Fill in your address and an amount first.</span>}
          </div>
        </Card>
        <aside className="min-w-0 space-y-6 lg:sticky lg:top-6 lg:self-start">
          <Card className="p-5 sm:p-6">
            <Label>Your link</Label>
            {link ? (
              <>
                <p className="mt-3 break-all rounded-xl border border-line bg-paper p-3.5 font-mono text-[12.5px] leading-relaxed dark:border-dark-border dark:bg-dark-bg">{link}</p>
                <div className="mt-5">
                  <Label>QR code</Label>
                  <div className="mt-3"><QrCode value={link} filename="bridle-stellar-pay-me.png" /></div>
                </div>
              </>
            ) : (
              <p className="mt-3 rounded-xl border border-dashed border-line p-5 text-[14px] leading-relaxed text-mute dark:border-dark-border dark:text-dark-mute">
                Your link and QR code will appear here as you fill in the form.
              </p>
            )}
          </Card>
          <Notice title="How it works">
            <p>The link only carries who to pay, how much (if you set it), and a note. It cannot take money. The payer connects any Stellar wallet and signs one XLM transfer to you.</p>
          </Notice>
        </aside>
      </div>
    </>
  );
}

/* ------------------------------------------------------------ Test agent */

type Check = { tone: "ok" | "warn" | "bad"; title: string; body: string };

export function StellarTestAgent() {
  const { tx, run, busy, address, connect, transport } = useStellarTx();
  const mandates = useStellarMandates();
  const [mid, setMid] = useState<number | null>(null);
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("1");
  const [check, setCheck] = useState<Check | null>(null);
  const [checking, setChecking] = useState(false);

  const now = Math.floor(Date.now() / 1000);
  const rules = useMemo(() => {
    const all = mandates.data ?? [];
    // Rules where you are the agent first, then the ones you own.
    return [...all.filter((m) => m.agent === address), ...all.filter((m) => m.agent !== address && m.owner === address)];
  }, [mandates.data, address]);
  const rule: StellarMandateView | undefined = rules.find((m) => m.id === mid) ?? rules[0];

  useEffect(() => {
    if (rule && !rule.payees.includes(payee)) setPayee(rule.payees[0] ?? "");
  }, [rule, payee]);
  useEffect(() => setCheck(null), [mid, payee, amount]);

  const amt = parseXlm(amount);
  const amtOk = amt !== null && amt > 0n;
  const isAgent = !!rule && rule.agent === address;

  const dryRun = async () => {
    if (!rule || !amtOk) return;
    setChecking(true);
    setCheck(null);
    try {
      // The contract itself answers: simulate propose_payment as the agent. Nothing is signed.
      const { xdr } = await transport.build(proposePaymentInvocation(STELLAR.policyContract, rule.id, payee, amt!), rule.agent);
      await transport.simulate(xdr);
      setCheck({ tone: "ok", title: "Would be paid now", body: `The contract would pay ${formatXlm(amt!)} XLM to ${shortStellar(payee)} from rule #${rule.id}. Nothing was sent.` });
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      const name = contractErrorName(raw);
      if (name === "NeedsReview")
        setCheck({ tone: "warn", title: "Needs the owner first", body: `${stellarErrorText(name)} The owner approves this exact payment once, then the agent can pay it.` });
      else if (name) setCheck({ tone: "bad", title: "Would be blocked", body: stellarErrorText(name) });
      else if (/not found on Stellar testnet/i.test(raw))
        setCheck({ tone: "bad", title: "The agent account is not open yet", body: "The agent's Stellar account needs a little XLM for fees before it can pay. Fund it with Friendbot, then check again." });
      else setCheck({ tone: "bad", title: "Could not check it", body: raw });
    } finally {
      setChecking(false);
    }
  };

  const send = async () => {
    if (!rule || !amtOk || !isAgent) return;
    await run(proposePaymentInvocation(STELLAR.policyContract, rule.id, payee, amt!), rule.agent);
  };

  const header = (
    <PageHeader title="Test your agent" lead="Try a payment against a Stellar rule and see how the contract answers, before connecting your code. Checking signs nothing." />
  );

  if (!address) return <>{header}<ConnectFirst what="Connect the agent's wallet, or the owner's, to pick one of its rules." connect={() => void connect()} /></>;
  if (mandates.loading && !mandates.data) return <>{header}<Card className="h-72 animate-pulse p-6">{null}</Card></>;
  if (rules.length === 0)
    return (
      <>
        {header}
        <Notice title="No Stellar rules for this account">
          <p className="[overflow-wrap:anywhere]">No rule names <span className="font-mono text-[14px]">{address}</span> as its agent or owner. Create one, then come back.</p>
          <div className="mt-4"><LinkBtn href="/app/mandates/new?chain=stellar" variant="outline" size="sm">New rule</LinkBtn></div>
        </Notice>
      </>
    );

  const status = rule ? mandateStatus(rule, now) : null;

  return (
    <>
      {header}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card className="space-y-6 p-5 sm:p-7 md:p-8 lg:self-start">
          <Field label="Rule">
            <select className={monoInputCls} value={rule?.id ?? ""} onChange={(e) => setMid(Number(e.target.value))}>
              {rules.map((m) => (
                <option key={m.id} value={m.id}>
                  #{m.id} · {m.agent === address ? "you are the agent" : "you own it"} · {mandateStatus(m, now)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Pay to (an approved payee)">
            <select className={monoInputCls} value={payee} onChange={(e) => setPayee(e.target.value)}>
              {(rule?.payees ?? []).map((p) => <option key={p} value={p}>{shortStellar(p)}</option>)}
            </select>
          </Field>
          <Field label="Amount (XLM)" error={amount && !amtOk ? "Enter an amount above zero, up to 7 decimals." : null}>
            <input className={monoInputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
          {check && <Notice tone={check.tone} title={check.title}>{check.body}</Notice>}
          <StellarTxStatus tx={{ ...tx, error: plainError(tx.error) || undefined }} done={amtOk ? `Paid ${formatXlm(amt!)} XLM from rule #${rule?.id}.` : undefined} />
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6 dark:border-dark-border">
            <Btn variant="outline" onClick={dryRun} busy={checking} disabled={!amtOk || !payee}>Check it</Btn>
            <Btn onClick={send} busy={busy} disabled={!amtOk || !payee || !isAgent}>Send test payment</Btn>
            {!isAgent && <span className="text-[13.5px] text-mute dark:text-dark-mute">Only the agent account can send. Checking works from any account.</span>}
          </div>
        </Card>
        <aside className="min-w-0 space-y-6 lg:sticky lg:top-6 lg:self-start">
          {rule && (
            <Card className="space-y-2 p-5 text-[14px] sm:p-6">
              <Label>Rule #{rule.id}</Label>
              <Row k="Status" v={status ?? ""} />
              <Row k="Per payment" v={`${formatXlm(rule.perTxCap)} XLM`} />
              <Row k="Left of total cap" v={`${formatXlm(rule.totalCap - rule.spent)} XLM`} />
              <Row k="In escrow" v={rule.escrow === null ? "Shared" : `${formatXlm(rule.escrow)} XLM`} />
              <Row k="Owner approves above" v={rule.reviewThreshold > 0n ? `${formatXlm(rule.reviewThreshold)} XLM` : "Off"} />
              <Row k="Agent" v={shortStellar(rule.agent)} />
            </Card>
          )}
          <Notice title="On Stellar, a cleared payment is paid">
            <p>The contract checks the rule and pays from its escrow in the same transaction, so a test payment really moves test XLM to the payee.</p>
          </Notice>
        </aside>
      </div>
    </>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <span className="text-mute dark:text-dark-mute">{k}</span>
      <span className="min-w-0 text-right font-mono [overflow-wrap:anywhere]">{v}</span>
    </div>
  );
}

/* --------------------------------------------------------------- Connect */

const AGENT_KEY = "bridle.stellar.agent";
type StoredAgent = { publicKey: string; secret?: string };

function loadStoredAgent(): StoredAgent | null {
  try {
    const v = JSON.parse(window.localStorage.getItem(AGENT_KEY) ?? "null");
    return v && isStellarAccount(v.publicKey) ? v : null;
  } catch {
    return null;
  }
}

const TRY_PROMPT = "Use Bridle on Stellar. Read my Stellar rule, then check a 1 XLM payment to its approved payee and tell me whether it would be paid, need my approval, or be blocked. Do not send anything.";

function Step({ n, title, done, children }: { n: number; title: string; done?: boolean; children: React.ReactNode }) {
  return (
    <Card className="p-5 sm:p-6">
      <div className="flex items-start gap-4">
        <div className={`mt-0.5 flex h-8 w-8 flex-none items-center justify-center rounded-full text-[13px] font-semibold ${done ? "bg-accent text-white dark:bg-accent-dark dark:text-ink" : "border border-line text-mute dark:border-dark-border dark:text-dark-mute"}`}>
          {done ? <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="m5 12 5 5 9-10" /></svg> : n}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-[16px] font-semibold tracking-tight">{title}</h2>
          <div className="mt-3 space-y-3 text-[14.5px] leading-relaxed text-mute dark:text-dark-mute">{children}</div>
        </div>
      </div>
    </Card>
  );
}

export function StellarConnect() {
  const [agent, setAgent] = useState<StoredAgent | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [show, setShow] = useState(false);
  const { copied, copy } = useCopy();

  useEffect(() => setAgent(loadStoredAgent()), []);
  const save = (a: StoredAgent | null) => {
    setAgent(a);
    try {
      if (a) window.localStorage.setItem(AGENT_KEY, JSON.stringify(a));
      else window.localStorage.removeItem(AGENT_KEY);
    } catch {
      /* storage blocked: the agent lives only in this tab */
    }
  };

  const opened = usePoll<boolean | null>(agent ? `stellar-agent-open:${agent.publicKey}` : null, () => stellarAccountExists(agent!.publicKey), 15_000);
  const rules = usePoll<StellarMandateView[]>(
    agent ? `stellar-agent-rules:${agent.publicKey}` : null,
    () => readMandates({ ids: savedMandateIds(), scanFor: agent!.publicKey }),
    30_000,
  );
  const mine = (rules.data ?? []).filter((m) => m.agent === agent?.publicKey && !m.revoked);

  const create = async () => {
    setErr(null);
    setBusy(true);
    try {
      const sdk = await import("@stellar/stellar-sdk");
      const kp = sdk.Keypair.random();
      save({ publicKey: kp.publicKey(), secret: kp.secret() });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const fund = async () => {
    if (!agent) return;
    setErr(null);
    setBusy(true);
    try {
      const r = await fetch(`https://friendbot.stellar.org/?addr=${encodeURIComponent(agent.publicKey)}`);
      if (!r.ok && (await stellarAccountExists(agent.publicKey)) !== true) throw new Error("Friendbot did not fund the account. Try again in a minute.");
      opened.refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const secret = agent?.secret ?? "S... (the agent account's secret seed)";
  const config = JSON.stringify(
    { mcpServers: { bridle: { command: "npx", args: ["-y", "bridle-mcp@latest"], env: { BRIDLE_STELLAR_AGENT_SECRET: secret } } } },
    null,
    2,
  );
  const command = `claude mcp add bridle -e BRIDLE_STELLAR_AGENT_SECRET=${secret} -- npx -y bridle-mcp@latest`;

  return (
    <>
      <PageHeader title="Connect your agent" lead="Give an AI app its own Stellar account. It can only pay inside the rules you sign, from each rule's escrow." />
      <div className="space-y-5">
        {err && <Notice tone="bad" title="That did not work">{err}</Notice>}
        <Step n={1} title="Create your agent" done={!!agent}>
          {agent ? (
            <>
              <p>Your agent&apos;s Stellar address:</p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <code className="min-w-0 flex-1 break-all rounded-xl border border-line bg-paper px-3.5 py-3 font-mono text-[13px] text-ink dark:border-dark-border dark:bg-white/5 dark:text-white">{agent.publicKey}</code>
                <Btn variant="outline" onClick={() => copy("pk", agent.publicKey)}>{copied === "pk" ? "Copied" : "Copy"}</Btn>
              </div>
              {agent.secret ? (
                <p>Its key was made in this browser and is kept only here. It never reaches Bridle.</p>
              ) : (
                <p>You added this account yourself, so its key stays with you.</p>
              )}
              <button type="button" className="text-[13.5px] underline underline-offset-2" onClick={() => { if (window.confirm("Forget this agent in this browser? If you have not saved its key elsewhere, it is gone.")) save(null); }}>
                Use a different agent
              </button>
            </>
          ) : (
            <>
              <p>The agent gets its own Stellar account, separate from your wallet. It only needs a little XLM for fees: the money it pays sits in each rule&apos;s escrow, not in this account.</p>
              <div className="flex flex-wrap gap-3">
                <Btn onClick={create} busy={busy}>Create an agent account</Btn>
              </div>
              <div className="space-y-2 pt-2">
                <Label>Or use an account you already have</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input className={`${monoInputCls} flex-1`} value={typed} onChange={(e) => setTyped(e.target.value.trim())} spellCheck={false} placeholder="G…" />
                  <Btn variant="outline" disabled={!isStellarAccount(typed)} onClick={() => save({ publicKey: typed })}>Use this account</Btn>
                </div>
              </div>
            </>
          )}
        </Step>

        <Step n={2} title="Give it a little XLM for fees" done={opened.data === true}>
          {!agent ? (
            <p>Create your agent first.</p>
          ) : opened.data === true ? (
            <p>The account is open on Stellar testnet.</p>
          ) : (
            <>
              <p>A Stellar account opens once it holds some XLM. On testnet, Friendbot sends free test XLM.</p>
              <Btn onClick={fund} busy={busy}>Fund with Friendbot</Btn>
            </>
          )}
        </Step>

        <Step n={3} title="Give it a rule" done={mine.length > 0}>
          {!agent ? (
            <p>Create your agent first.</p>
          ) : mine.length > 0 ? (
            <p>{mine.length === 1 ? `Rule #${mine[0].id} names` : `${mine.length} rules name`} this agent. Fund the escrow from <Link href="/app/mandates?chain=stellar" className="underline underline-offset-2">Spending rules</Link> if you have not yet.</p>
          ) : (
            <>
              <p>Create a rule with this agent, an approved payee, caps and an expiry, then deposit XLM into its escrow.</p>
              <LinkBtn href={`/app/mandates/new?chain=stellar&agent=${agent.publicKey}`} variant="primary">Create a rule for this agent</LinkBtn>
            </>
          )}
        </Step>

        <Step n={4} title="Connect your AI app" done={false}>
          {!agent ? (
            <p>Create your agent first.</p>
          ) : (
            <>
              <p>On Stellar, your AI app runs Bridle&apos;s agent tools on your own computer and signs as this account. Copy the setup into your AI app.</p>
              {agent.secret ? (
                <Notice tone="warn" title="The setup holds the agent's key">
                  Anyone with it can spend this account&apos;s fee XLM and pay from its rules within their limits. Keep it out of chats and shared files. If it leaks, revoke the rule and create a new agent.
                </Notice>
              ) : (
                <p>Replace the placeholder with this account&apos;s secret seed after you paste it.</p>
              )}
              <div className="flex flex-wrap gap-3">
                <Btn onClick={() => copy("config", config)}>{copied === "config" ? "Copied" : "Copy setup for Claude Desktop and similar apps"}</Btn>
                <Btn variant="outline" onClick={() => copy("cmd", command)}>{copied === "cmd" ? "Copied" : "Copy Claude Code command"}</Btn>
              </div>
              {agent.secret && (
                <details className="rounded-xl border border-line px-4 py-3 dark:border-dark-border" onToggle={(e) => setShow((e.target as HTMLDetailsElement).open)}>
                  <summary className="cursor-pointer text-[14px] font-medium text-ink dark:text-white">Show the agent&apos;s key</summary>
                  {show && <code className="mt-3 block break-all font-mono text-[12.5px] text-ink dark:text-white">{agent.secret}</code>}
                </details>
              )}
              <p>
                The hosted connector is NEAR-only for now. Details for developers are on the <Link href="/mcp#stellar-title" className="underline underline-offset-2">MCP page</Link>.
              </p>
            </>
          )}
        </Step>

        <Step n={5} title="Try it">
          <p>Ask your AI app:</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start">
            <p className="min-w-0 flex-1 rounded-xl border border-line bg-paper px-3.5 py-3 text-[13.5px] text-ink dark:border-dark-border dark:bg-white/5 dark:text-white">{TRY_PROMPT}</p>
            <Btn variant="outline" onClick={() => copy("prompt", TRY_PROMPT)}>{copied === "prompt" ? "Copied" : "Copy"}</Btn>
          </div>
          <p>Or try it yourself on <Link href="/app/agent?chain=stellar" className="underline underline-offset-2">Test your agent</Link>.</p>
        </Step>
      </div>
    </>
  );
}
