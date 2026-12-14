"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChainLogo } from "@/components/ChainLogo";
import { STELLAR } from "@/lib/stellar/config";
import { createKitWallet, type StellarWallet, type WalletState } from "@/lib/stellar/wallet";
import { railSupportsPath, type Rail } from "@/lib/rail";

/**
 * The chain the whole app is pointed at.
 *
 * "near" is the NEAR policy core (rules for Base, Robinhood Chain and NEAR).
 * "stellar" is the Soroban rail: mandates live in the bridle_policy contract
 * on Stellar testnet. Switching rail reconfigures the sidebar, header,
 * dashboard, spending rules and watch pages.
 */
export { railSupportsPath, type Rail };

const STORAGE_KEY = "bridle.rail";

type RailContext = {
  rail: Rail;
  /** False until the saved choice has been read, so pages do not flash the wrong chain. */
  ready: boolean;
  setRail: (rail: Rail) => void;
  stellarAvailable: boolean;
  stellarWallet: StellarWallet;
  stellarWalletState: WalletState;
  /** Opens the wallet picker (every supported Stellar wallet). */
  connectStellarWallet: () => Promise<WalletState>;
  disconnectStellarWallet: () => Promise<WalletState>;
};

const Ctx = createContext<RailContext | null>(null);

export function ChainRailProvider({ children }: { children: ReactNode }) {
  const [rail, setRailState] = useState<Rail>("near");
  const [ready, setReady] = useState(false);
  const stellarWallet = useMemo(() => createKitWallet(STELLAR.networkPassphrase), []);
  const [stellarWalletState, setStellarWalletState] = useState<WalletState>({ status: "unknown" });

  useEffect(() => {
    let next: Rail = "near";
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("chain");
      const saved = window.localStorage.getItem(STORAGE_KEY);
      const wanted = fromUrl === "stellar" || fromUrl === "near" ? fromUrl : saved;
      if (wanted === "stellar" && STELLAR.enabled) next = "stellar";
      if (fromUrl === "stellar" || fromUrl === "near") window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage blocked: stay on NEAR.
    }
    setRailState(next);
    setReady(true);
  }, []);

  // Only load the Stellar wallet kit once the Stellar rail is in use.
  useEffect(() => {
    if (rail !== "stellar" || stellarWalletState.status !== "unknown") return;
    let live = true;
    void stellarWallet.detect().then((s) => {
      if (live) setStellarWalletState(s);
    });
    return () => {
      live = false;
    };
  }, [rail, stellarWallet, stellarWalletState.status]);

  const setRail = useCallback((next: Rail) => {
    const value = next === "stellar" && !STELLAR.enabled ? "near" : next;
    setRailState(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // ignore
    }
  }, []);

  const connectStellarWallet = useCallback(async () => {
    const s = await stellarWallet.connect();
    setStellarWalletState(s);
    return s;
  }, [stellarWallet]);

  const disconnectStellarWallet = useCallback(async () => {
    const s = await stellarWallet.disconnect();
    setStellarWalletState(s);
    return s;
  }, [stellarWallet]);

  const value = useMemo<RailContext>(
    () => ({
      rail,
      ready,
      setRail,
      stellarAvailable: STELLAR.enabled,
      stellarWallet,
      stellarWalletState,
      connectStellarWallet,
      disconnectStellarWallet,
    }),
    [rail, ready, setRail, stellarWallet, stellarWalletState, connectStellarWallet, disconnectStellarWallet],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useRail(): RailContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useRail must be used inside ChainRailProvider");
  return ctx;
}

/** Address of the connected Stellar wallet when it is on testnet, else null. */
export function useStellarAddress(): string | null {
  const { stellarWalletState } = useRail();
  return stellarWalletState.status === "connected" ? stellarWalletState.address : null;
}

const RAILS: { id: Rail; label: string; logo: "near" | "stellar" }[] = [
  { id: "near", label: "NEAR", logo: "near" },
  { id: "stellar", label: "Stellar", logo: "stellar" },
];

/**
 * Sidebar chain switcher (replaces the static "NEAR testnet · v0.1" line).
 * `onSwitch` lets the shell move off a page the new chain does not have.
 */
export function RailSwitcher({ onSwitch }: { onSwitch?: (rail: Rail) => void }) {
  const { rail, setRail, stellarAvailable } = useRail();

  if (!stellarAvailable) {
    return (
      <div className="px-1 flex items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
        <span className="font-mono text-[11px] text-mute dark:text-dark-mute">NEAR testnet · v0.1</span>
      </div>
    );
  }

  return (
    <div className="space-y-1.5 px-1">
      <div
        role="radiogroup"
        aria-label="Chain"
        className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-paper p-1 dark:border-dark-border dark:bg-dark-bg"
      >
        {RAILS.map((r) => {
          const on = rail === r.id;
          return (
            <button
              key={r.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => {
                if (on) return;
                setRail(r.id);
                onSwitch?.(r.id);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold transition-colors ${
                on
                  ? "bg-white text-ink shadow-xs dark:bg-dark-card dark:text-white"
                  : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
              }`}
            >
              <ChainLogo chain={r.logo} size={14} label={false} />
              {r.label}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
        <span className="font-mono text-[11px] text-mute dark:text-dark-mute">
          {rail === "stellar" ? "Stellar" : "NEAR"} testnet · v0.1
        </span>
      </div>
    </div>
  );
}

/** Render the NEAR or Stellar version of a page for the selected rail. */
export function RailView({ near, stellar }: { near: ReactNode; stellar: ReactNode }) {
  const { rail, ready } = useRail();
  if (!ready) return null;
  return <>{rail === "stellar" ? stellar : near}</>;
}
