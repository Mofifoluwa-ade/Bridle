"use client";

import { useEffect, useRef } from "react";
import type { WalletManifest } from "@hot-labs/near-connect";

export type ChooserEvmProvider = { info: { rdns: string; name: string; icon: string }; provider: unknown };

type Props = {
  tab: "evm" | "near";
  setTab: (t: "evm" | "near") => void;
  evmProviders: ChooserEvmProvider[];
  nearWallets: WalletManifest[];
  connecting: boolean;
  connectionError: string | null;
  clearError: () => void;
  onClose: () => void;
  // Method syntax on purpose: the parent passes a narrower provider type.
  signInEvm(provider?: unknown, rdns?: string): Promise<void> | void;
  signInNear(walletId?: string): void;
};

export default function WalletChooser({ tab, setTab, evmProviders, nearWallets, connecting, connectionError, clearError, onClose, signInEvm, signInNear }: Props) {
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
      const f = chooserRef.current.querySelectorAll<HTMLElement>("button:not([disabled])");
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
                : "Sign NEAR transactions directly with a NEAR testnet wallet."}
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

        <div role="tablist" aria-label="Wallet type" className="mt-4 grid grid-cols-2 gap-1 rounded-xl border border-line bg-paper p-1 dark:border-dark-border dark:bg-dark-bg">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "evm"}
            onClick={() => {
              setTab("evm");
              clearError();
            }}
            className={`min-h-[44px] rounded-lg px-3 py-2 text-[13px] font-semibold transition ${
              tab === "evm"
                ? "bg-white text-ink shadow-xs dark:bg-dark-card dark:text-white"
                : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
            }`}
          >
            EVM wallet
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "near"}
            onClick={() => {
              setTab("near");
              clearError();
            }}
            className={`min-h-[44px] rounded-lg px-3 py-2 text-[13px] font-semibold transition ${
              tab === "near"
                ? "bg-white text-ink shadow-xs dark:bg-dark-card dark:text-white"
                : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
            }`}
          >
            NEAR wallet
          </button>
        </div>

        {connectionError && (
          <div role="alert" className="mt-3 rounded-xl border border-bad/30 bg-bad/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-bad">
            {connectionError}
          </div>
        )}

        {tab === "evm" ? (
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
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.info.icon} alt="" className="h-6 w-6 rounded-md flex-none" />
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
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {w.icon && <img src={w.icon} alt="" className="h-6 w-6 rounded-md flex-none" />}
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
