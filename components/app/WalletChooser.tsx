"use client";

import { useEffect, useRef, useState } from "react";
import type { WalletManifest } from "@hot-labs/near-connect";
import type { ChooserTab, StellarChooserSource } from "./WalletProvider";
import type { StellarWalletOption } from "@/lib/stellar/wallet";
import { WalletIcon } from "./WalletIcon";
import { usePasskeyAccount } from "@/hooks/usePasskeyAccount";

export type ChooserEvmProvider = { info: { rdns: string; name: string; icon: string }; provider: unknown };

type Props = {
  tab: ChooserTab;
  setTab: (t: ChooserTab) => void;
  /** Present when the Stellar rail is on; adds the Stellar tab. */
  stellar: StellarChooserSource | null;
  evmProviders: ChooserEvmProvider[];
  nearWallets: WalletManifest[];
  connecting: boolean;
  connectionError: string | null;
  clearError: () => void;
  onClose: () => void;
  // Method syntax on purpose: the parent passes a narrower provider type.
  signInEvm(provider?: unknown, rdns?: string): Promise<void> | void;
  signInNear(walletId?: string): void;
  signInPasskey(account: string): Promise<void>;
};

/** The Passkey tab shows wherever passkeys are switched on for this site. */
const PASSKEYS_ON = Boolean(process.env.NEXT_PUBLIC_PASSKEY_RP_ID);

const TABS: { id: ChooserTab; label: string }[] = [
  { id: "evm", label: "EVM" },
  { id: "near", label: "NEAR" },
  { id: "stellar", label: "Stellar" },
  { id: "passkey", label: "Passkey" },
];

const rowCls =
  "flex w-full items-center justify-between gap-3 min-h-[44px] rounded-xl border border-line bg-paper px-3.5 py-2.5 text-left text-ink transition hover:border-accent/60 disabled:opacity-60 dark:border-dark-border dark:bg-dark-bg dark:text-white dark:hover:border-accent/60";

export default function WalletChooser({ tab, setTab, stellar, evmProviders, nearWallets, connecting, connectionError, clearError, onClose, signInEvm, signInNear, signInPasskey }: Props) {
  const tabs = TABS.filter((t) => (t.id !== "stellar" || stellar) && (t.id !== "passkey" || PASSKEYS_ON));
  // Chooser: close on Escape, lock page scroll, and put focus inside while it is open.
  const chooserRef = useRef<HTMLDivElement | null>(null);
  // The effect below must run once per open, not on every parent render, so it reads the latest onClose from a ref.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    chooserRef.current?.querySelector<HTMLElement>("button[role='tab'][aria-selected='true']")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !chooserRef.current) return;
      const f = chooserRef.current.querySelectorAll<HTMLElement>("button:not([disabled]), a[href]");
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-end justify-center bg-ink/50 p-4 backdrop-blur-[2px] sm:items-center"
      onClick={() => onClose()}
    >
      <div
        ref={chooserRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wallet-chooser-title"
        className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-2xl dark:border-dark-border dark:bg-dark-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="wallet-chooser-title" className="text-[19px] font-semibold tracking-tight text-ink dark:text-white">Connect wallet</h2>
            <p className="mt-1 text-xs leading-relaxed text-mute dark:text-dark-mute">
              {tab === "evm"
                ? "Sign rules and approvals with your EVM wallet."
                : tab === "near"
                  ? "Sign NEAR transactions directly with a NEAR testnet wallet."
                  : tab === "passkey"
                    ? "Sign in to a NEAR or Stellar account you backed up with a passkey."
                    : "Sign Stellar testnet rules and approvals with any Stellar wallet."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            className="-mr-2 -mt-1 inline-flex h-11 w-11 flex-none items-center justify-center rounded-lg text-sm text-mute transition-colors hover:text-ink dark:text-dark-mute dark:hover:text-white"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div
          role="tablist"
          aria-label="Wallet type"
          className={`mt-4 grid ${["grid-cols-2", "grid-cols-2", "grid-cols-2", "grid-cols-3", "grid-cols-4"][tabs.length]} gap-1 rounded-xl border border-line bg-paper p-1 dark:border-dark-border dark:bg-dark-bg`}
        >
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => {
                setTab(t.id);
                clearError();
              }}
              className={`min-h-[44px] rounded-lg px-2 py-2 text-[13px] font-semibold transition ${
                tab === t.id
                  ? "bg-white text-ink shadow-xs dark:bg-dark-card dark:text-white"
                  : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
              }`}
            >
              {t.label}
              {t.id !== "passkey" && tabs.length < 4 && <span className={tabs.length > 2 ? "hidden sm:inline" : undefined}> wallet</span>}
            </button>
          ))}
        </div>

        {connectionError && (
          <div role="alert" className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-bad">
            {connectionError}
          </div>
        )}

        {tab === "passkey" && PASSKEYS_ON ? (
          <PasskeySignIn signIn={signInPasskey} />
        ) : tab === "stellar" && stellar ? (
          <>
            <StellarWallets source={stellar} onDone={onClose} />
            {PASSKEYS_ON && (
              <p className="mt-3 text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">
                Backed up a Stellar account with a passkey?{" "}
                <button type="button" className="font-medium text-ink underline underline-offset-2 dark:text-white" onClick={() => { setTab("passkey"); clearError(); }}>
                  Use your passkey
                </button>
              </p>
            )}
          </>
        ) : tab === "evm" ? (
          <div className="mt-4 max-h-64 space-y-2 overflow-y-auto pr-0.5">
            {evmProviders.length > 0 ? (
              evmProviders.map((p) => (
                <button
                  key={p.info.rdns}
                  type="button"
                  disabled={connecting}
                  onClick={() => void signInEvm(p.provider, p.info.rdns)}
                  className="flex w-full items-center justify-between gap-3 min-h-[44px] rounded-xl border border-line bg-paper px-3.5 py-2.5 text-left text-ink transition hover:border-accent/60 disabled:opacity-60 dark:border-dark-border dark:bg-dark-bg dark:text-white dark:hover:border-accent/60"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <WalletIcon id={p.info.rdns} src={p.info.icon} name={p.info.name} />
                    <span className="truncate text-sm font-medium">{p.info.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-accent dark:text-[#46D9A4]">
                    Connect →
                  </span>
                </button>
              ))
            ) : (
              <button
                type="button"
                disabled={connecting}
                onClick={() => void signInEvm()}
                className="flex w-full items-center justify-between gap-3 min-h-[44px] rounded-xl border border-line bg-paper px-4 py-3 text-left text-ink transition hover:border-accent/60 disabled:opacity-60 dark:border-dark-border dark:bg-dark-bg dark:text-white dark:hover:border-accent/60"
              >
                <span className="text-sm font-medium">EVM browser wallet</span>
                <span className="font-mono text-[11px] text-accent dark:text-[#46D9A4]">
                  Connect →
                </span>
              </button>
            )}
          </div>
        ) : (
          <div className="mt-4 max-h-64 space-y-2 overflow-y-auto pr-0.5">
            {nearWallets.length > 0 ? (
              nearWallets.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  disabled={connecting}
                  onClick={() => signInNear(w.id)}
                  className="flex w-full items-center justify-between gap-3 min-h-[44px] rounded-xl border border-line bg-paper px-3.5 py-2.5 text-left text-ink transition hover:border-accent/60 disabled:opacity-60 dark:border-dark-border dark:bg-dark-bg dark:text-white dark:hover:border-accent/60"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <WalletIcon id={w.id} src={w.icon} name={w.name} />
                    <span className="truncate text-sm font-medium">{w.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-accent dark:text-[#46D9A4]">
                    Connect →
                  </span>
                </button>
              ))
            ) : (
              <button
                type="button"
                disabled={connecting}
                onClick={() => signInNear()}
                className="flex w-full items-center justify-between gap-3 min-h-[44px] rounded-xl border border-line bg-paper px-4 py-3 text-left text-ink transition hover:border-accent/60 disabled:opacity-60 dark:border-dark-border dark:bg-dark-bg dark:text-white dark:hover:border-accent/60"
              >
                <span className="text-sm font-medium">Browse NEAR wallets</span>
                <span className="font-mono text-[11px] text-accent dark:text-[#46D9A4]">
                  Connect →
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** The Stellar tab: every wallet the Stellar Wallets Kit supports, installed ones first. */
function StellarWallets({ source, onDone }: { source: StellarChooserSource; onDone: () => void }) {
  const [wallets, setWallets] = useState<StellarWalletOption[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<StellarWalletOption | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setLoadError(null);
    source
      .listWallets()
      .then((w) => {
        if (live) setWallets(w);
      })
      .catch((e: unknown) => {
        if (live) setLoadError(e instanceof Error ? e.message : "Stellar wallets could not load.");
      });
    return () => {
      live = false;
    };
    // The source object changes on every rail render; listing once per open is enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  const pick = async (w: StellarWalletOption) => {
    setError(null);
    setPending(w);
    const s = await source.connect(w.id);
    setPending(null);
    if (s.status === "connected" || s.status === "wrong-network") onDone();
    else if (s.status === "error") setError(s.error);
  };

  return (
    <div className="mt-4">
      {error && (
        <div role="alert" className="mb-3 rounded-xl border border-bad/30 bg-bad/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-bad">
          {error}
        </div>
      )}
      {pending && (
        <p role="status" className="mb-3 rounded-xl border border-line bg-paper px-3.5 py-2.5 text-[13px] leading-relaxed text-mute dark:border-dark-border dark:bg-dark-bg dark:text-dark-mute">
          Approve the request in {pending.name}. If nothing opens, open {pending.name} and unlock it.
        </p>
      )}
      <div className="max-h-64 space-y-2 overflow-y-auto pr-0.5">
        {loadError ? (
          <button type="button" onClick={() => { setWallets(null); setAttempt((n) => n + 1); }} className={rowCls}>
            <span className="text-sm font-medium">Stellar wallets did not load</span>
            <span className="shrink-0 font-mono text-[11px] text-accent dark:text-[#46D9A4]">Try again →</span>
          </button>
        ) : wallets === null ? (
          <p className="px-1 py-3 text-[13px] text-mute dark:text-dark-mute">Finding Stellar wallets…</p>
        ) : (
          wallets.map((w) => {
            const connected = source.connectedName === w.name;
            const label = (
              <span className="flex min-w-0 items-center gap-3">
                <WalletIcon id={w.id} src={w.icon} name={w.name} />
                <span className="truncate text-sm font-medium">{w.name}</span>
              </span>
            );
            if (!w.installed) {
              return (
                <a key={w.id} href={w.url} target="_blank" rel="noreferrer" className={rowCls}>
                  {label}
                  <span className="shrink-0 font-mono text-[11px] text-mute dark:text-dark-mute">Install ↗</span>
                </a>
              );
            }
            return (
              <button key={w.id} type="button" disabled={pending !== null} onClick={() => void pick(w)} className={rowCls}>
                {label}
                <span className="shrink-0 font-mono text-[11px] text-accent dark:text-[#46D9A4]">
                  {pending?.id === w.id ? "Waiting…" : connected ? "Connected" : "Connect →"}
                </span>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

/** The Passkey tab: an account name and one button. The key comes back from the passkey and stays in memory. */
function PasskeySignIn({ signIn }: { signIn: (account: string) => Promise<void> }) {
  const [account, setAccount] = usePasskeyAccount();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A NEAR account name, or a Stellar address (kept in capitals).
  const trimmed = account.trim();
  const stellar = /^G[A-Z2-7]{55}$/i.test(trimmed);
  const name = stellar ? trimmed.toUpperCase() : trimmed.toLowerCase();
  const ok = stellar || /^[a-z\d._-]{2,64}$/.test(name);

  const go = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await signIn(name);
    } catch (e) {
      if ((e as Error)?.name !== "PasskeyCancelledError") setError(e instanceof Error ? e.message : "Could not sign in with your passkey.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      {error && (
        <div role="alert" className="rounded-xl border border-bad/30 bg-bad/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-bad">
          {error}
        </div>
      )}
      <label className="block">
        <span className="text-[13px] font-medium text-ink dark:text-white">Account</span>
        <input
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          placeholder="yourname.testnet or G…"
          autoComplete="username webauthn"
          autoCapitalize="none"
          spellCheck={false}
          className="mt-1.5 w-full rounded-xl border border-line bg-paper px-3.5 py-2.5 font-mono text-[14px] text-ink placeholder:text-mute/60 focus:border-accent focus:outline-none dark:border-dark-border dark:bg-dark-bg dark:text-white"
        />
      </label>
      <button type="submit" disabled={!ok || busy} className={`${rowCls} justify-center`}>
        <span className="text-sm font-medium">{busy ? "Waiting for your passkey…" : "Sign in with passkey"}</span>
      </button>
      <p className="text-[12.5px] leading-relaxed text-mute dark:text-dark-mute">
        Uses Face ID, Touch ID, Windows Hello or your phone&rsquo;s screen lock. Your key stays on this page and is forgotten when you close it.
      </p>
    </form>
  );
}
