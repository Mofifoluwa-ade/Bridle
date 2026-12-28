"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useWallet } from "@/components/app/WalletProvider";
import { ChainLogo } from "@/components/ChainLogo";
import { STELLAR } from "@/lib/stellar/config";
import { ELYSIUM } from "@/lib/elysium/config";
import { createKitWallet, type StellarWallet, type WalletState } from "@/lib/stellar/wallet";
import { createPasskeyStellarWallet } from "@/lib/stellar/passkeyWallet";
import { createKeyHolder, rememberAccount } from "@/lib/passkey/session";
import type { Restored } from "@/lib/passkey/client";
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
  elysiumAvailable: boolean;
  stellarWallet: StellarWallet;
  stellarWalletState: WalletState;
  /**
   * Opens the Connect wallet window on its Stellar tab. Resolves once a
   * Stellar wallet connects or the window closes, to the state at that point.
   */
  connectStellarWallet: () => Promise<WalletState>;
  disconnectStellarWallet: () => Promise<WalletState>;
  /**
   * Re-read the account the Stellar wallet is on now and update the app if it
   * changed (people switch accounts inside their wallet). Resolves to the
   * current state.
   */
  syncStellarWallet: () => Promise<WalletState>;
  /** Who signs Stellar actions: a connected wallet, or the account key restored from a passkey (held in memory). */
  stellarSigner: "wallet" | "passkey";
  /** Add another passkey to the signed-in Stellar passkey account (say, on a second device). */
  addAnotherStellarPasskey: () => Promise<void>;
};

const Ctx = createContext<RailContext | null>(null);

export function ChainRailProvider({ children }: { children: ReactNode }) {
  const [rail, setRailState] = useState<Rail>("near");
  const [ready, setReady] = useState(false);
  const kitWallet = useMemo(() => createKitWallet(STELLAR.networkPassphrase), []);
  // A Stellar account restored from its passkey: the key in memory, and the passkeys a step-up may accept.
  const passkeyKey = useRef(createKeyHolder());
  const passkeyIds = useRef<string[]>([]);
  const passkeyWallet = useMemo(
    () =>
      createPasskeyStellarWallet({
        holder: passkeyKey.current,
        networkPassphrase: STELLAR.networkPassphrase,
        stepUp: async () => {
          const { requireUserPresence } = await import("@/lib/passkey/client");
          await requireUserPresence(passkeyIds.current);
        },
      }),
    [],
  );
  // Everything that signs on Stellar uses this one wallet; it is the passkey while one is signed in.
  const stellarWallet = useMemo<StellarWallet>(() => {
    const active = () => (passkeyKey.current.get() ? passkeyWallet : kitWallet);
    return {
      get kind() {
        return active().kind;
      },
      detect: () => active().detect(),
      sync: () => active().sync(),
      listWallets: () => kitWallet.listWallets(),
      connect: async (id) => {
        passkeyKey.current.clear();
        passkeyIds.current = [];
        return kitWallet.connect(id);
      },
      disconnect: async () => {
        if (passkeyKey.current.get()) {
          passkeyIds.current = [];
          return passkeyWallet.disconnect();
        }
        return kitWallet.disconnect();
      },
      signMessage: (m, a) => active().signMessage(m, a),
      sign: (x, o) => active().sign(x, o),
    };
  }, [kitWallet, passkeyWallet]);
  const [stellarWalletState, setStellarWalletState] = useState<WalletState>({ status: "unknown" });
  const [stellarSigner, setStellarSigner] = useState<"wallet" | "passkey">("wallet");

  // Leaving the page drops the restored key with it.
  useEffect(() => {
    const drop = () => passkeyKey.current.clear();
    window.addEventListener("pagehide", drop);
    window.addEventListener("beforeunload", drop);
    return () => {
      window.removeEventListener("pagehide", drop);
      window.removeEventListener("beforeunload", drop);
    };
  }, []);

  useEffect(() => {
    let next: Rail = "near";
    try {
      const fromUrl = new URLSearchParams(window.location.search).get("chain");
      const saved = window.localStorage.getItem(STORAGE_KEY);
      const wanted = fromUrl === "stellar" || fromUrl === "near" || fromUrl === "elysium" ? fromUrl : saved;
      if (wanted === "stellar" && STELLAR.enabled) next = "stellar";
      else if (wanted === "elysium" && ELYSIUM.enabled) next = "elysium";
      if (fromUrl === "stellar" || fromUrl === "near" || fromUrl === "elysium") window.localStorage.setItem(STORAGE_KEY, next);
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
    const value =
      next === "stellar" && !STELLAR.enabled
        ? "near"
        : next === "elysium" && !ELYSIUM.enabled
          ? "near"
          : next;
    setRailState(value);
    try {
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // ignore
    }
  }, []);

  // Stellar wallets are listed in the same Connect wallet window as EVM and
  // NEAR wallets. This rail owns the Stellar state and lends the window a tab.
  const { openWalletChooser, registerStellar } = useWallet();
  const stateRef = useRef(stellarWalletState);
  stateRef.current = stellarWalletState;
  const waiting = useRef<((s: WalletState) => void)[]>([]);
  const settle = useCallback((s: WalletState) => {
    const list = waiting.current;
    waiting.current = [];
    for (const resolve of list) resolve(s);
  }, []);

  const connectedName =
    stellarWalletState.status === "connected" || stellarWalletState.status === "wrong-network"
      ? stellarWalletState.walletName
      : null;

  const signInStellarPasskey = useCallback(
    async (address: string, restored?: Restored) => {
      const [{ restoreWithPasskey, listPasskeys }, { stellarAddressOfSecret }, { loadHorizonAccount, masterKeyControls }] = await Promise.all([
        import("@/lib/passkey/client"),
        import("@/lib/stellar/strkey"),
        import("@/lib/passkey/stellarProof"),
      ]);
      const { key, credentialId } = restored ?? (await restoreWithPasskey(address));
      let controls = false;
      try {
        controls = stellarAddressOfSecret(key) === address && masterKeyControls(await loadHorizonAccount(STELLAR.horizon, address), address);
      } catch {
        throw new Error("Could not check your account on Stellar right now. Try again.");
      }
      if (!controls) {
        throw new Error("This passkey backup is out of date: its key no longer runs the account. Sign in with your wallet or secret key, then back up with a passkey again.");
      }
      await kitWallet.disconnect().catch(() => {});
      passkeyKey.current.set(address, key);
      passkeyIds.current = [credentialId];
      void listPasskeys(address)
        .then((l) => {
          if (l && passkeyKey.current.get()?.account === address) passkeyIds.current = [...new Set([credentialId, ...l.map((p) => p.credentialId)])];
        })
        .catch(() => {});
      const s = await passkeyWallet.detect();
      setStellarSigner("passkey");
      setStellarWalletState(s);
      rememberAccount(address);
      setRail("stellar");
      settle(s);
    },
    [kitWallet, passkeyWallet, setRail, settle],
  );

  const addAnotherStellarPasskey = useCallback(async () => {
    const held = passkeyKey.current.get();
    if (!held) throw new Error("Sign in with your passkey to add another.");
    const { addPasskey } = await import("@/lib/passkey/client");
    const { credentialId } = await addPasskey(held.account, held.key);
    passkeyIds.current = [...passkeyIds.current, credentialId];
  }, []);

  useEffect(() => {
    if (!STELLAR.enabled) return;
    registerStellar({
      signInPasskey: signInStellarPasskey,
      listWallets: () => stellarWallet.listWallets(),
      connect: async (walletId) => {
        const s = await stellarWallet.connect(walletId);
        // A failed attempt keeps the wallet that was already connected; the
        // window shows the reason.
        if (s.status !== "error") {
          setStellarWalletState(s);
          setStellarSigner("wallet");
        }
        if (s.status === "connected" || s.status === "wrong-network") settle(s);
        return s;
      },
      connectedName,
      onClose: () => settle(stateRef.current),
    });
  }, [registerStellar, stellarWallet, connectedName, settle, signInStellarPasskey]);
  useEffect(() => () => registerStellar(null), [registerStellar]);

  const connectStellarWallet = useCallback(
    () =>
      new Promise<WalletState>((resolve) => {
        waiting.current.push(resolve);
        openWalletChooser("stellar");
      }),
    [openWalletChooser],
  );

  const syncStellarWallet = useCallback(async () => {
    const before = stateRef.current;
    if (before.status !== "connected" && before.status !== "wrong-network") return before;
    const s = await stellarWallet.sync();
    // A slow or failed read keeps what we had; only a real answer changes it.
    if (s.status !== "connected" && s.status !== "wrong-network") return stateRef.current;
    const now = stateRef.current;
    const same =
      (now.status === "connected" || now.status === "wrong-network") &&
      now.status === s.status &&
      now.address === s.address;
    if (!same) setStellarWalletState(s);
    return s;
  }, [stellarWallet]);

  // Follow account switches made inside the wallet: check when the person
  // comes back to the page, and every few seconds while it is open.
  const linked = stellarWalletState.status === "connected" || stellarWalletState.status === "wrong-network";
  useEffect(() => {
    if (!linked) return;
    const check = () => {
      if (document.visibilityState === "visible") void syncStellarWallet();
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const t = setInterval(check, 8_000);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      clearInterval(t);
    };
  }, [linked, syncStellarWallet]);

  const disconnectStellarWallet = useCallback(async () => {
    const s = await stellarWallet.disconnect();
    setStellarSigner("wallet");
    setStellarWalletState(s);
    return s;
  }, [stellarWallet]);

  const value = useMemo<RailContext>(
    () => ({
      rail,
      ready,
      setRail,
      stellarAvailable: STELLAR.enabled,
      elysiumAvailable: ELYSIUM.enabled,
      stellarWallet,
      stellarWalletState,
      connectStellarWallet,
      disconnectStellarWallet,
      syncStellarWallet,
      stellarSigner,
      addAnotherStellarPasskey,
    }),
    [rail, ready, setRail, stellarWallet, stellarWalletState, connectStellarWallet, disconnectStellarWallet, syncStellarWallet, stellarSigner, addAnotherStellarPasskey],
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

const RAILS: { id: Rail; label: string; logo: "near" | "stellar" | "elysium" }[] = [
  { id: "near", label: "NEAR", logo: "near" },
  { id: "stellar", label: "Stellar", logo: "stellar" },
  { id: "elysium", label: "Elysium", logo: "elysium" },
];

/**
 * Sidebar chain switcher (replaces the static "NEAR testnet · v0.1" line).
 * `onSwitch` lets the shell move off a page the new chain does not have.
 */
export function RailSwitcher({ onSwitch }: { onSwitch?: (rail: Rail) => void }) {
  const { rail, setRail, stellarAvailable, elysiumAvailable } = useRail();
  const visibleRails = RAILS.filter(
    (r) => r.id === "near" || (r.id === "stellar" && stellarAvailable) || (r.id === "elysium" && elysiumAvailable),
  );

  if (visibleRails.length <= 1) {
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
        className={`grid gap-1 rounded-xl border border-line bg-paper p-1 dark:border-dark-border dark:bg-dark-bg ${
          visibleRails.length === 3 ? "grid-cols-3" : "grid-cols-2"
        }`}
      >
        {visibleRails.map((r) => {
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
              className={`flex items-center justify-center gap-1 rounded-lg px-1.5 py-1.5 text-[11px] font-semibold transition-colors ${
                on
                  ? "bg-white text-ink shadow-xs dark:bg-dark-card dark:text-white"
                  : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
              }`}
            >
              <ChainLogo chain={r.logo} size={13} label={false} />
              {r.label}
            </button>
          );
        })}
      </div>
      <div className="flex items-center gap-2">
        <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse" />
        <span className="font-mono text-[11px] text-mute dark:text-dark-mute">
          {rail === "stellar" ? "Stellar testnet" : rail === "elysium" ? ELYSIUM.name : "NEAR testnet"} · v0.1
        </span>
      </div>
    </div>
  );
}

/** Render the NEAR, Stellar, or Elysium version of a page for the selected rail. */
export function RailView({ near, stellar, elysium }: { near: ReactNode; stellar: ReactNode; elysium?: ReactNode }) {
  const { rail, ready } = useRail();
  if (!ready) return null;
  if (rail === "stellar") return <>{stellar}</>;
  if (rail === "elysium") return <>{elysium ?? near}</>;
  return <>{near}</>;
}
