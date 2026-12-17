"use client";

import { useEffect, useState } from "react";
import { Btn } from "@/components/app/ui";
import { STELLAR } from "@/lib/stellar/config";
import { claimStellarLink, newStellarKeypair, peekStellarLink, stellarAccountOpen, type LinkPeek } from "@/lib/stellar/linkFlow";
import { MIN_LINK } from "@/lib/stellar/links";
import { formatXlm, isStellarAccount, shortStellar } from "@/lib/stellar/xlm";
import { PasskeyBackup } from "@/components/app/PasskeyBackup";
import { MainSiteLinkBtn } from "@/components/app/MainSiteLinkBtn";
import { canFinish } from "@/lib/passkey/gate";

type Done = { hash: string; to: string; amount: bigint; secret?: string };

const field =
  "w-full min-w-0 rounded-xl border border-white/15 bg-white/[0.06] px-4 py-3 font-mono text-[15px] text-white placeholder:text-white/30 focus:border-accent-dark focus:outline-none";

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[520px] text-center">
      <div className="rounded-[28px] border border-line bg-white p-8 shadow-sm dark:border-dark-border dark:bg-dark-card sm:p-11">{children}</div>
    </div>
  );
}

/** The new account's secret key: the only way into it. The page will not let go until it is saved. */
function SecretKey({ value, saved, onSaved, also }: { value: string; saved: boolean; onSaved: (v: boolean) => void; also?: boolean }) {
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState(false);
  const download = () => {
    const url = URL.createObjectURL(new Blob([`Stellar account secret key (testnet)\n\n${value}\n\nAnyone with this key controls the account. Keep it private.\n`], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "bridle-stellar-secret-key.txt";
    a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="rounded-3xl border border-warn/40 bg-warn/[0.06] p-5 text-left sm:p-6">
      <p className="font-semibold">{also ? "Also save your secret key" : "Save your secret key now"}</p>
      <p className="mt-1.5 text-[14px] leading-relaxed text-mute dark:text-dark-mute">
        {also
          ? "If you lose your passkey and this key, nobody can get your account back, including us."
          : "This key is a way into your new account. Bridle cannot recover it for you."}{" "}
        You can import it into any Stellar wallet later.
      </p>
      <p className={`mt-4 overflow-hidden rounded-xl border border-line bg-white p-3.5 font-mono text-[12.5px] leading-relaxed dark:border-dark-border dark:bg-dark-bg ${shown ? "break-all [overflow-wrap:anywhere]" : "truncate"}`}>
        {shown ? value : "•".repeat(20)}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Btn size="sm" variant="outline" onClick={() => setShown((v) => !v)}>{shown ? "Hide" : "Show"}</Btn>
        <Btn size="sm" variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch {} }}>{copied ? "Copied" : "Copy"}</Btn>
        <Btn size="sm" variant="outline" onClick={download}>Download</Btn>
      </div>
      <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-[14px]">
        <input type="checkbox" checked={saved} onChange={(e) => onSaved(e.target.checked)} className="h-4 w-4 accent-[#0A7C59]" />
        I have saved it somewhere safe
      </label>
    </div>
  );
}

/** Claim a Stellar link: the link's own key pays the fee, so the claimer needs no wallet and no XLM. */
export function StellarClaim({ secret, memo }: { secret: string; memo: string }) {
  const [peek, setPeek] = useState<LinkPeek | undefined>(undefined);
  const [checkFailed, setCheckFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [to, setTo] = useState("");
  const [toOpen, setToOpen] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [saved, setSaved] = useState(false);
  const [passkeyDone, setPasskeyDone] = useState(false);
  const [passkeyOffered, setPasskeyOffered] = useState(false);
  const [understood, setUnderstood] = useState(false);
  const finished = canFinish({ passkey: passkeyDone, keySaved: saved, understood });

  useEffect(() => {
    let live = true;
    setCheckFailed(false);
    peekStellarLink(secret)
      .then((p) => live && setPeek(p))
      .catch(() => live && setCheckFailed(true));
    return () => {
      live = false;
    };
  }, [secret, attempt]);

  useEffect(() => {
    setToOpen(null);
    if (!isStellarAccount(to)) return;
    let live = true;
    const t = setTimeout(() => stellarAccountOpen(to).then((v) => live && setToOpen(v)), 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [to]);

  useEffect(() => {
    if (!done?.secret || finished) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [done, finished]);

  if (done) {
    return (
      <Shell>
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-accent-tint text-accent dark:bg-accent-dark/10 dark:text-accent-dark" aria-hidden>
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
        </div>
        <h1 className="mt-5 text-[22px] font-semibold tracking-tight sm:text-[26px]">Payment received</h1>
        <p className="mx-auto mt-3 max-w-[400px] text-[15px] leading-relaxed text-mute dark:text-dark-mute">
          {formatXlm(done.amount)} XLM is now in <span className="font-mono [overflow-wrap:anywhere]">{done.to}</span> on Stellar testnet.
        </p>
        {memo && <p className="mx-auto mt-3 max-w-[400px] text-[14px] text-mute dark:text-dark-mute">&ldquo;{memo}&rdquo;</p>}
        <p className="mt-3"><a className="text-[14px] underline underline-offset-2" href={STELLAR.explorerTx(done.hash)} target="_blank" rel="noreferrer">See the transaction ↗</a></p>
        {done.secret && (
          <div className="mt-6 space-y-4 text-left">
            <PasskeyBackup account={done.to} recoveryKey={done.secret} keyName="secret key" onDone={() => setPasskeyDone(true)} onOffered={setPasskeyOffered} />
            <SecretKey value={done.secret} saved={saved} onSaved={setSaved} also={passkeyDone} />
            <label className="flex cursor-pointer items-start gap-2.5 px-1 text-[14px] leading-snug">
              <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#0A7C59]" />
              {passkeyOffered || passkeyDone
                ? "I understand nobody can recover this account without my passkey or secret key."
                : "I understand nobody can recover this account without my secret key."}
            </label>
          </div>
        )}
        <div className="mt-7 flex justify-center">
          {done.secret && !finished ? (
            <p className="text-[13.5px] text-mute dark:text-dark-mute">
              {passkeyDone || saved ? "Tick the box above to continue." : "Back up your account to continue."}
            </p>
          ) : (
            <MainSiteLinkBtn href="/" variant="primary">Done</MainSiteLinkBtn>
          )}
        </div>
      </Shell>
    );
  }

  if (checkFailed && peek === undefined) {
    return (
      <Shell>
        <h1 className="text-[22px] font-semibold tracking-tight sm:text-[26px]">Could not check this link</h1>
        <p className="mx-auto mt-3 max-w-[380px] text-[15px] leading-relaxed text-mute dark:text-dark-mute">
          Stellar did not answer, so we cannot tell if the payment is still waiting. Your link is fine. Try again in a moment.
        </p>
        <div className="mt-7 flex justify-center">
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="h-11 rounded-xl bg-ink px-5 text-[14px] font-semibold text-white dark:bg-white dark:text-ink">Try again</button>
        </div>
      </Shell>
    );
  }

  if (peek === undefined) return <div className="mx-auto h-72 w-full max-w-[520px] animate-pulse rounded-[28px] bg-ink/10 dark:bg-white/10" />;

  if (peek === null) {
    return (
      <Shell>
        <h1 className="text-[22px] font-semibold tracking-tight sm:text-[26px]">This payment is no longer claimable</h1>
        <p className="mx-auto mt-3 max-w-[380px] text-[15px] leading-relaxed text-mute dark:text-dark-mute">
          It was already claimed, or the sender took it back. If that was not expected, let the sender know.
        </p>
        <div className="mt-7 flex justify-center"><MainSiteLinkBtn href="/" variant="outline">What is Bridle?</MainSiteLinkBtn></div>
      </Shell>
    );
  }

  const canOpen = peek.amount >= MIN_LINK;
  const self = to === peek.id;
  const existingOk = isStellarAccount(to) && !self && (toOpen === true || (toOpen === false && canOpen));
  const ready = mode === "new" ? canOpen : existingOk;

  const claim = async () => {
    if (!ready) return;
    setBusy(true);
    setErr(null);
    try {
      if (mode === "new") {
        const kp = await newStellarKeypair();
        const r = await claimStellarLink(secret, kp.address);
        setDone({ hash: r.hash, to: kp.address, amount: r.amount, secret: kp.secret });
      } else {
        const r = await claimStellarLink(secret, to);
        setDone({ hash: r.hash, to, amount: r.amount });
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not claim this payment.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[520px]">
      <section className="pay-hero relative overflow-hidden rounded-[28px] bg-ink p-6 text-white shadow-[0_24px_60px_-28px_rgba(14,17,22,0.7)] sm:p-9">
        <div aria-hidden className="pay-hero-glow pointer-events-none absolute -right-24 -top-32 h-80 w-80 rounded-full" />
        <div aria-hidden className="pay-hero-dots pointer-events-none absolute inset-0" />
        <div className="relative">
          <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-3 py-1.5 font-mono text-[11px] uppercase tracking-label text-white/80">
            <span className="h-1.5 w-1.5 rounded-full bg-accent-dark" />A payment for you · Stellar
          </span>
          <div className="mt-8 flex items-end gap-3">
            <span className="font-mono text-[48px] font-medium leading-none sm:text-[64px]">{formatXlm(peek.amount)}</span>
            <span className="font-mono text-[22px] text-white/55 sm:text-[26px]">XLM</span>
          </div>
          {peek.home && <p className="mt-3 text-[13px] text-white/50">From {shortStellar(peek.home)}</p>}
          {memo && (
            <p className="mt-6 rounded-2xl bg-white/[0.05] px-4 py-3 text-[15px] leading-relaxed text-white/85">
              <span className="mr-1 text-white/40">&ldquo;</span>{memo}<span className="ml-0.5 text-white/40">&rdquo;</span>
            </p>
          )}

          <div className="mt-7 flex gap-1 rounded-full border border-white/15 p-1" role="tablist">
            {(["existing", "new"] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setErr(null); }} className={`flex-1 rounded-full px-3 py-2 text-[13.5px] font-medium transition-colors ${mode === m ? "bg-white text-ink" : "text-white/60 hover:text-white"}`}>
                {m === "existing" ? "I have an address" : "Create my account"}
              </button>
            ))}
          </div>

          <div className="mt-5">
            {mode === "existing" ? (
              <>
                <label className="font-mono text-[11px] uppercase tracking-label text-white/50" htmlFor="to">Your Stellar address</label>
                <input id="to" className={`${field} mt-2`} value={to} placeholder="G…" spellCheck={false} autoCapitalize="characters" onChange={(e) => setTo(e.target.value.trim().toUpperCase())} />
                <p className="mt-2 min-h-[20px] text-[13px]">
                  {to && !isStellarAccount(to) && <span className="text-[#FFB4AB]">Enter a Stellar address: G followed by 55 letters and digits.</span>}
                  {self && <span className="text-[#FFB4AB]">That is the link itself. Enter your own address.</span>}
                  {isStellarAccount(to) && !self && toOpen === true && <span className="text-accent-dark">✓ Account found</span>}
                  {isStellarAccount(to) && !self && toOpen === false && canOpen && <span className="text-white/70">This address is not open yet. Claiming opens it.</span>}
                  {isStellarAccount(to) && !self && toOpen === false && !canOpen && <span className="text-[#FFB4AB]">This address is not open yet, and {formatXlm(peek.amount)} XLM is too little to open it. Use an open address.</span>}
                </p>
              </>
            ) : (
              <p className="text-[14px] leading-relaxed text-white/70">
                {canOpen
                  ? "We make a new Stellar account for you in this browser and claim into it. Back it up with a passkey, or save its secret key."
                  : `${formatXlm(peek.amount)} XLM is too little to open a new Stellar account. Claim to an address that is already open.`}
              </p>
            )}
          </div>

          {err && <p className="mt-2 text-[13.5px] text-[#FFB4AB]">{err}</p>}
          <Btn size="lg" busy={busy} disabled={!ready} className="mt-4 w-full !bg-white !text-ink hover:!bg-gray-100" onClick={claim}>
            {mode === "new" ? "Create account and claim" : "Claim"}
          </Btn>
          <p className="mt-4 text-center text-[12.5px] leading-relaxed text-white/50">
            Free to claim. No wallet, no XLM, nothing to buy first.{mode === "new" ? " Back it up with a passkey or a secret key." : ""}
          </p>
        </div>
      </section>

      <p className="mt-6 text-center text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">
        Anyone with this link can claim this payment, so do not share it.
      </p>
    </div>
  );
}
