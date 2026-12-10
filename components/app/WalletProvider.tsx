"use client";

import { track } from "@/lib/track";
import { insightAccount, onConsentChange } from "@/lib/insight/client";
import { NearConnector, type WalletManifest } from "@hot-labs/near-connect";
import { actionCreators } from "@near-js/transactions";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CONFIG } from "@/lib/config";
import { buildEvmOwnerMessage, normalizeEvmAddress, toEvmRelayCall } from "@/lib/evmAuth";
import { api, explainError } from "@/lib/near";

type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
};

type Eip6963ProviderDetail = {
  info: { uuid: string; name: string; icon: string; rdns: string };
  provider: Eip1193Provider;
};

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

const EVM_STORAGE_KEY = "bridle:evmAddress";
const EVM_RDNS_KEY = "bridle:evmRdns";

type CallArgs = {
  method: string;
  args: Record<string, unknown>;
  /** yoctoNEAR as a string. Defaults to 0. */
  deposit?: string;
  /** Gas in raw units. Defaults to 100 Tgas. */
  gas?: string;
  /** Contract to call. Defaults to the Bridle contract. */
  to?: string;
};

export type WalletKind = "evm" | "near" | null;

type WalletCtx = {
  ready: boolean;
  accountId: string | null;
  walletKind: WalletKind;
  evmAddress: string | null;
  nearAccountId: string | null;
  connecting: boolean;
  connectionError: string | null;
  clearConnectionError: () => void;
  signIn: () => void;
  signInEvm: (provider?: Eip1193Provider, rdns?: string) => Promise<void>;
  signInNear: (walletId?: string) => void;
  signOut: () => Promise<void>;
  /** Sign and send a function call to the Bridle contract. Throws a readable Error. */
  call: (c: CallArgs) => Promise<string | null>;
  /** Ask the wallet to sign a message (NEP-413). Returns the signature. Moves no funds. */
  signMessage: (message: string, recipient: string, nonce: Uint8Array) => Promise<string>;
  /** Like signMessage, but also returns the public key, so a server can check the signature. */
  signMessageFull: (message: string, recipient: string, nonce: Uint8Array) => Promise<{ signature: string; publicKey: string; accountId: string }>;
  /** A plain NEAR transfer from the connected wallet. */
  transfer: (to: string, yocto: string) => Promise<string | null>;
  /** Several calls to the Bridle contract in ONE transaction: one approval, and all of them succeed or none do. */
  callBatch: (calls: CallArgs[]) => Promise<string | null>;
};

const Ctx = createContext<WalletCtx | null>(null);

export function useWallet(): WalletCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useWallet must be used inside WalletProvider");
  return c;
}

/** Hash of a submitted transaction, or null when the wallet redirected. Throws if the chain reports the execution failed (a wallet "success" can still be a contract panic). */
function txHash(out: unknown): string | null {
  if (!out || typeof out !== "object" || !("transaction" in out)) return null;
  const o = out as { transaction: { hash?: string }; status?: unknown };
  const status = o.status as { Failure?: unknown } | string | undefined;
  if (status && typeof status === "object" && "Failure" in status && status.Failure) {
    const f = JSON.stringify(status.Failure);
    throw new Error(`The transaction was submitted but failed on-chain: ${f.length > 300 ? f.slice(0, 300) + "…" : f}`);
  }
  return (o.transaction.hash as string) ?? null;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const connector = useRef<NearConnector | null>(null);
  const activeEvmProvider = useRef<Eip1193Provider | null>(null);
  const [ready, setReady] = useState(false);
  const [nearAccountId, setNearAccountId] = useState<string | null>(null);
  const [evmAddress, setEvmAddress] = useState<string | null>(null);
  const [evmProviders, setEvmProviders] = useState<Eip6963ProviderDetail[]>([]);
  const [nearWallets, setNearWallets] = useState<WalletManifest[]>([]);
  const [showChooser, setShowChooser] = useState(false);
  const [chooserTab, setChooserTab] = useState<"evm" | "near">("evm");
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const connectingRef = useRef(false);
  // EVM actions are signed with a sequential nonce, so they run one at a time.
  const evmQueue = useRef<Promise<unknown>>(Promise.resolve());

  const walletKind: WalletKind = evmAddress ? "evm" : nearAccountId ? "near" : null;
  const accountId = evmAddress ?? nearAccountId;

  // Discover EIP-6963 EVM browser wallets (MetaMask, Rabby, Coinbase, Zerion, Phantom, etc.)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const seen = new Map<string, Eip6963ProviderDetail>();
    const onAnnounce = (ev: Event) => {
      const detail = (ev as CustomEvent<Eip6963ProviderDetail>).detail;
      if (!detail?.info?.rdns || !detail?.provider) return;
      seen.set(detail.info.rdns, detail);
      setEvmProviders(Array.from(seen.values()));
    };
    window.addEventListener("eip6963:announceProvider", onAnnounce);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    return () => window.removeEventListener("eip6963:announceProvider", onAnnounce);
  }, []);

  // Restore EVM wallet if previously connected and still authorized.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const saved = window.localStorage.getItem(EVM_STORAGE_KEY);
    if (!saved) return;
    const savedRdns = window.localStorage.getItem(EVM_RDNS_KEY);
    const matched = savedRdns ? evmProviders.find((p) => p.info.rdns === savedRdns)?.provider : undefined;
    // With several wallets installed, `window.ethereum` may be a different one from the one the
    // person used. If we know which wallet it was, wait for it to announce itself (this effect runs
    // again when it does) rather than asking the wrong wallet and concluding they signed out.
    if (savedRdns && !matched) return;
    const provider = matched ?? window.ethereum;
    if (!provider) return;

    activeEvmProvider.current = provider;
    provider
      .request({ method: "eth_accounts" })
      .then((res) => {
        const list = Array.isArray(res) ? (res as string[]) : [];
        if (list[0]) {
          const norm = normalizeEvmAddress(list[0]);
          setEvmAddress(norm);
          window.localStorage.setItem(EVM_STORAGE_KEY, norm);
        } else {
          window.localStorage.removeItem(EVM_STORAGE_KEY);
          window.localStorage.removeItem(EVM_RDNS_KEY);
        }
      })
      .catch(() => {});

    const onAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      if (!list[0]) {
        setEvmAddress(null);
        activeEvmProvider.current = null;
        window.localStorage.removeItem(EVM_STORAGE_KEY);
        window.localStorage.removeItem(EVM_RDNS_KEY);
      } else {
        const norm = normalizeEvmAddress(list[0]);
        setEvmAddress(norm);
        window.localStorage.setItem(EVM_STORAGE_KEY, norm);
      }
    };
    provider.on?.("accountsChanged", onAccountsChanged);
    return () => {
      provider.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, [evmProviders]);

  // Visitor insight: only does anything once the visitor allowed it (see InsightBanner).
  // A restored session refreshes "last seen"; a fresh sign-in is reported by the handler below.
  useEffect(() => {
    if (!accountId) return;
    const run = () => insightAccount(accountId, false);
    run();
    return onConsentChange(run);
  }, [accountId]);

  useEffect(() => {
    let cancelled = false;
    const near = new NearConnector({
      network: CONFIG.network,
      features: { testnet: true, signAndSendTransaction: true },
    });
    connector.current = near;

    let settledByUser = false;

    near.on("wallet:signIn", ({ accounts }) => {
      settledByUser = true;
      track("wallet_connect");
      if (accounts[0]?.accountId) insightAccount(accounts[0].accountId, true);
      if (!cancelled) {
        setEvmAddress(null);
        activeEvmProvider.current = null;
        if (typeof window !== "undefined") {
          window.localStorage.removeItem(EVM_STORAGE_KEY);
          window.localStorage.removeItem(EVM_RDNS_KEY);
        }
        setNearAccountId(accounts[0]?.accountId ?? null);
        setShowChooser(false);
      }
    });
    near.on("wallet:signOut", () => {
      settledByUser = true;
      if (!cancelled) setNearAccountId(null);
    });

    void near.whenManifestLoaded
      .then(() => {
        if (!cancelled) setNearWallets(near.availableWallets.map((w) => w.manifest));
      })
      .catch(() => {});

    void (async () => {
      const restore = near
        .getConnectedWallet()
        .then(({ accounts }) => accounts[0]?.accountId ?? null)
        .catch(() => null);

      const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
      const initial = await Promise.race([restore, timeout]);
      if (!cancelled) {
        if (!settledByUser && initial) setNearAccountId(initial);
        setReady(true);
      }

      // If restore finishes after the 5s UI-ready timeout, still hydrate the session
      // as long as the user hasn't explicitly signed in or out in the meantime.
      const late = await restore;
      if (!cancelled && !settledByUser && late) {
        setNearAccountId(late);
      }
    })();

    return () => {
      cancelled = true;
      connector.current = null;
    };
  }, []);

  const signInEvm = useCallback(
    async (chosenProvider?: Eip1193Provider, rdns?: string) => {
      const provider = chosenProvider ?? evmProviders[0]?.provider ?? (typeof window !== "undefined" ? window.ethereum : undefined);
      const chosenRdns = rdns ?? evmProviders[0]?.info.rdns;
      if (!provider) {
        setConnectionError("No EVM browser wallet found. Install MetaMask, Rabby, or Coinbase Wallet, or use NEAR below.");
        return;
      }
      if (connectingRef.current) return;
      connectingRef.current = true;
      setConnecting(true);
      setConnectionError(null);
      try {
        const res = await provider.request({ method: "eth_requestAccounts" });
        const list = Array.isArray(res) ? (res as string[]) : [];
        if (!list[0]) throw new Error("No EVM account returned from wallet.");
        const norm = normalizeEvmAddress(list[0]);
        activeEvmProvider.current = provider;
        setEvmAddress(norm);
        window.localStorage.setItem(EVM_STORAGE_KEY, norm);
        if (chosenRdns) window.localStorage.setItem(EVM_RDNS_KEY, chosenRdns);
        // One wallet at a time: drop any NEAR session left over from before.
        setNearAccountId(null);
        void connector.current?.disconnect().catch(() => {});
        track("wallet_connect");
        setShowChooser(false);
      } catch (error: unknown) {
        setConnectionError(explainError(error));
      } finally {
        connectingRef.current = false;
        setConnecting(false);
      }
    },
    [evmProviders],
  );

  const signInNear = useCallback((walletId?: string) => {
    setShowChooser(false);
    if (!connector.current || connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    setConnectionError(null);
    void connector.current
      .connect(walletId ? { walletId } : undefined)
      .catch((error: unknown) => {
        console.error("NEAR wallet connection failed:", error);
        setConnectionError(explainError(error));
      })
      .finally(() => {
        connectingRef.current = false;
        setConnecting(false);
      });
  }, []);

  const signIn = useCallback(() => {
    setConnectionError(null);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("eip6963:requestProvider"));
    }
    setShowChooser(true);
  }, []);

  const clearConnectionError = useCallback(() => setConnectionError(null), []);

  // Chooser: close on Escape, lock page scroll, and put focus inside while it is open.
  const chooserRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!showChooser) return;
    const prev = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    chooserRef.current?.querySelector<HTMLElement>("button[role='tab'][aria-selected='true']")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setShowChooser(false);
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
  }, [showChooser]);

  const signOut = useCallback(async () => {
    if (evmAddress) {
      setEvmAddress(null);
      activeEvmProvider.current = null;
      if (typeof window !== "undefined") {
        window.localStorage.removeItem(EVM_STORAGE_KEY);
        window.localStorage.removeItem(EVM_RDNS_KEY);
      }
      return;
    }
    if (!connector.current) return;
    await connector.current.disconnect();
    setNearAccountId(null);
  }, [evmAddress]);

  const call = useCallback(
    async ({ method, args, deposit = "0", gas = "100000000000000", to }: CallArgs) => {
      if (walletKind === "evm" && evmAddress) {
        if (!CONFIG.contractId) throw new Error("NEXT_PUBLIC_BRIDLE_CONTRACT is not set.");
        if (to && to !== CONFIG.contractId) {
          throw new Error("EVM background mode only relays calls to the Bridle contract.");
        }
        const provider = activeEvmProvider.current ?? (typeof window !== "undefined" ? window.ethereum : undefined);
        if (!provider) {
          throw new Error("EVM wallet provider is not available. Reconnect your wallet.");
        }
        const relayed = toEvmRelayCall(method, args);
        if (!relayed) {
          throw new Error(`Action "${method}" requires a NEAR wallet.`);
        }
        const owner = evmAddress;
        const attempt = async () => {
          const nonce = await api.evmNonce(owner);
          const deadlineMs = Date.now() + 5 * 60_000;
          const message = buildEvmOwnerMessage({
            contractId: CONFIG.contractId,
            evmOwner: owner,
            nonce,
            deadlineMs,
            action: relayed.action,
          });
          let signature: string;
          try {
            const sig = await provider.request({
              method: "personal_sign",
              params: [message, owner],
            });
            signature = String(sig);
          } catch (error) {
            throw new Error(explainError(error));
          }
          const res = await fetch("/api/relay", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              method: relayed.relayMethod,
              args: relayed.buildArgs(owner, nonce, deadlineMs, signature),
            }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data?.error || `Relay failed (${res.status})`);
          }
          return null;
        };
        const job = evmQueue.current.then(async () => {
          try {
            return await attempt();
          } catch (error) {
            // A second action signed before the first one landed: read the fresh nonce and sign once more.
            if (/bad EVM nonce/i.test(error instanceof Error ? error.message : String(error))) return attempt();
            throw error;
          }
        });
        evmQueue.current = job.catch(() => {});
        return job;
      }

      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!nearAccountId) throw new Error("Connect your wallet before submitting this transaction.");
      const receiverId = to ?? CONFIG.contractId;
      if (!receiverId) throw new Error("NEXT_PUBLIC_BRIDLE_CONTRACT is not set.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signAndSendTransaction({
          receiverId,
          actions: [actionCreators.functionCall(method, args, BigInt(gas), BigInt(deposit))],
        });
        // Browser wallets may redirect and return no outcome; extensions can return the transaction.
        return txHash(out);
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [walletKind, evmAddress, nearAccountId, ready],
  );

  const signMessage = useCallback(
    async (message: string, recipient: string, nonce: Uint8Array) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!nearAccountId) throw new Error("Connect a NEAR wallet for NEP-413 message signing.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signMessage({ message, recipient, nonce, network: CONFIG.network, signerId: nearAccountId });
        if (!out?.signature) throw new Error("The wallet did not return a signature.");
        return out.signature;
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [nearAccountId, ready],
  );

  const signMessageFull = useCallback(
    async (message: string, recipient: string, nonce: Uint8Array) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!accountId) throw new Error("Connect your NEAR wallet first.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signMessage({ message, recipient, nonce, network: CONFIG.network, signerId: accountId });
        if (!out?.signature || !out?.publicKey) throw new Error("The wallet did not return a signature.");
        return { signature: out.signature, publicKey: out.publicKey, accountId: out.accountId ?? accountId };
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [accountId, ready],
  );

  const transfer = useCallback(
    async (to: string, yocto: string) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!nearAccountId) throw new Error("Connect a NEAR wallet before transferring NEAR.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signAndSendTransaction({ receiverId: to, actions: [actionCreators.transfer(BigInt(yocto))] });
        return txHash(out);
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [nearAccountId, ready],
  );

  const callBatch = useCallback(
    async (calls: CallArgs[]) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!nearAccountId) throw new Error("Connect a NEAR wallet before submitting a batch transaction.");
      if (!CONFIG.contractId) throw new Error("NEXT_PUBLIC_BRIDLE_CONTRACT is not set.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signAndSendTransaction({
          receiverId: CONFIG.contractId,
          actions: calls.map((c) =>
            actionCreators.functionCall(c.method, c.args, BigInt(c.gas ?? "100000000000000"), BigInt(c.deposit ?? "0")),
          ),
        });
        return txHash(out);
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [nearAccountId, ready],
  );

  const value = useMemo<WalletCtx>(
    () => ({
      ready,
      accountId,
      walletKind,
      evmAddress,
      nearAccountId,
      connecting,
      connectionError,
      clearConnectionError,
      signIn,
      signInEvm,
      signInNear,
      signOut,
      call,
      signMessage,
      signMessageFull,
      transfer,
      callBatch,
    }),
    [
      ready,
      accountId,
      walletKind,
      evmAddress,
      nearAccountId,
      connecting,
      connectionError,
      clearConnectionError,
      signIn,
      signInEvm,
      signInNear,
      signOut,
      call,
      signMessage,
      signMessageFull,
      transfer,
      callBatch,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {showChooser && (
        <div
          className="fixed inset-0 z-[90] flex items-end justify-center bg-ink/50 p-4 backdrop-blur-[2px] sm:items-center"
          onClick={() => setShowChooser(false)}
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
                  {chooserTab === "evm"
                    ? "Sign rules and approvals in your EVM wallet; NEAR runs in the background."
                    : "Sign NEAR transactions directly with a NEAR testnet wallet."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowChooser(false)}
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
                aria-selected={chooserTab === "evm"}
                onClick={() => {
                  setChooserTab("evm");
                  setConnectionError(null);
                }}
                className={`min-h-[44px] rounded-lg px-3 py-2 text-[13px] font-semibold transition ${
                  chooserTab === "evm"
                    ? "bg-white text-ink shadow-xs dark:bg-dark-card dark:text-white"
                    : "text-mute hover:text-ink dark:text-dark-mute dark:hover:text-white"
                }`}
              >
                EVM wallet
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={chooserTab === "near"}
                onClick={() => {
                  setChooserTab("near");
                  setConnectionError(null);
                }}
                className={`min-h-[44px] rounded-lg px-3 py-2 text-[13px] font-semibold transition ${
                  chooserTab === "near"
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

            {chooserTab === "evm" ? (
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
      )}
    </Ctx.Provider>
  );
}
