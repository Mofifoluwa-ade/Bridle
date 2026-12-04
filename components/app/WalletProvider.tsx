"use client";

import { track } from "@/lib/track";
import { NearConnector } from "@hot-labs/near-connect";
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

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

const EVM_STORAGE_KEY = "bridle:evmAddress";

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
  signInEvm: () => Promise<void>;
  signInNear: () => void;
  signOut: () => Promise<void>;
  /** Sign and send a function call to the Bridle contract. Throws a readable Error. */
  call: (c: CallArgs) => Promise<string | null>;
  /** Ask the wallet to sign a message (NEP-413). Returns the signature. Moves no funds. */
  signMessage: (message: string, recipient: string, nonce: Uint8Array) => Promise<string>;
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

export function WalletProvider({ children }: { children: ReactNode }) {
  const connector = useRef<NearConnector | null>(null);
  const [ready, setReady] = useState(false);
  const [nearAccountId, setNearAccountId] = useState<string | null>(null);
  const [evmAddress, setEvmAddress] = useState<string | null>(null);
  const [showChooser, setShowChooser] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const connectingRef = useRef(false);

  const walletKind: WalletKind = evmAddress ? "evm" : nearAccountId ? "near" : null;
  const accountId = evmAddress ?? nearAccountId;

  // Restore EVM wallet if previously connected and still authorized.
  useEffect(() => {
    if (typeof window === "undefined" || !window.ethereum) return;
    const saved = window.localStorage.getItem(EVM_STORAGE_KEY);
    if (!saved) return;
    window.ethereum
      .request({ method: "eth_accounts" })
      .then((res) => {
        const list = Array.isArray(res) ? (res as string[]) : [];
        if (list[0]) {
          const norm = normalizeEvmAddress(list[0]);
          setEvmAddress(norm);
          window.localStorage.setItem(EVM_STORAGE_KEY, norm);
        } else {
          window.localStorage.removeItem(EVM_STORAGE_KEY);
        }
      })
      .catch(() => {});

    const onAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as string[]) : [];
      if (!list[0]) {
        setEvmAddress(null);
        window.localStorage.removeItem(EVM_STORAGE_KEY);
      } else {
        const norm = normalizeEvmAddress(list[0]);
        setEvmAddress(norm);
        window.localStorage.setItem(EVM_STORAGE_KEY, norm);
      }
    };
    window.ethereum.on?.("accountsChanged", onAccountsChanged);
    return () => {
      window.ethereum?.removeListener?.("accountsChanged", onAccountsChanged);
    };
  }, []);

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
      if (!cancelled) {
        setEvmAddress(null);
        if (typeof window !== "undefined") window.localStorage.removeItem(EVM_STORAGE_KEY);
        setNearAccountId(accounts[0]?.accountId ?? null);
        setShowChooser(false);
      }
    });
    near.on("wallet:signOut", () => {
      settledByUser = true;
      if (!cancelled) setNearAccountId(null);
    });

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
    })();

    return () => {
      cancelled = true;
      connector.current = null;
    };
  }, []);

  const signInEvm = useCallback(async () => {
    if (typeof window === "undefined" || !window.ethereum) {
      setConnectionError("No EVM browser wallet found. Install MetaMask or Rabby, or use a NEAR wallet.");
      return;
    }
    if (connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    setConnectionError(null);
    try {
      const res = await window.ethereum.request({ method: "eth_requestAccounts" });
      const list = Array.isArray(res) ? (res as string[]) : [];
      if (!list[0]) throw new Error("No EVM account returned.");
      const norm = normalizeEvmAddress(list[0]);
      setEvmAddress(norm);
      window.localStorage.setItem(EVM_STORAGE_KEY, norm);
      track("wallet_connect");
      setShowChooser(false);
    } catch (error: unknown) {
      setConnectionError(explainError(error));
    } finally {
      connectingRef.current = false;
      setConnecting(false);
    }
  }, []);

  const signInNear = useCallback(() => {
    setShowChooser(false);
    if (!connector.current || connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    setConnectionError(null);
    void connector.current
      .connect()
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
    setShowChooser(true);
  }, []);

  const clearConnectionError = useCallback(() => setConnectionError(null), []);

  const signOut = useCallback(async () => {
    if (evmAddress) {
      setEvmAddress(null);
      if (typeof window !== "undefined") window.localStorage.removeItem(EVM_STORAGE_KEY);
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
        if (typeof window === "undefined" || !window.ethereum) {
          throw new Error("EVM wallet is not available.");
        }
        const relayed = toEvmRelayCall(method, args);
        if (!relayed) {
          throw new Error(`Action "${method}" requires a NEAR wallet.`);
        }
        const nonce = await api.evmNonce(evmAddress);
        const deadlineMs = Date.now() + 5 * 60_000;
        const message = buildEvmOwnerMessage({
          contractId: CONFIG.contractId,
          evmOwner: evmAddress,
          nonce,
          deadlineMs,
          action: relayed.action,
        });
        let signature: string;
        try {
          const sig = await window.ethereum.request({
            method: "personal_sign",
            params: [message, evmAddress],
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
            args: relayed.buildArgs(evmAddress, nonce, deadlineMs, signature),
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || `Relay failed (${res.status})`);
        }
        return null;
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
        return out && "transaction" in out ? (out.transaction.hash as string) : null;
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

  const transfer = useCallback(
    async (to: string, yocto: string) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!nearAccountId) throw new Error("Connect a NEAR wallet before transferring NEAR.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signAndSendTransaction({ receiverId: to, actions: [actionCreators.transfer(BigInt(yocto))] });
        return out && "transaction" in out ? (out.transaction.hash as string) : null;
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
        return out && "transaction" in out ? (out.transaction.hash as string) : null;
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
      transfer,
      callBatch,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {showChooser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setShowChooser(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-line bg-white p-6 shadow-xl dark:border-dark-border dark:bg-dark-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-ink dark:text-white">Connect wallet</h2>
                <p className="mt-1 text-xs leading-relaxed text-mute dark:text-dark-mute">
                  Use an EVM wallet with NEAR handled in the background, or connect a NEAR wallet directly.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowChooser(false)}
                className="rounded-lg px-2 py-1 text-sm text-mute hover:text-ink dark:hover:text-white"
                aria-label="Close"
              >
                ✕
              </button>
            </div>
            <div className="mt-5 space-y-3">
              <button
                type="button"
                disabled={connecting}
                onClick={() => void signInEvm()}
                className="w-full rounded-xl border border-ink bg-ink px-4 py-3 text-left text-white transition hover:opacity-90 disabled:opacity-60 dark:border-white dark:bg-white dark:text-ink"
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold">EVM wallet (MetaMask, Rabby, Coinbase)</span>
                  <span className="rounded-full bg-white/15 px-2 py-0.5 font-mono text-[10px] uppercase dark:bg-ink/10">
                    No NEAR needed
                  </span>
                </div>
                <p className="mt-1 text-xs opacity-80">
                  Sign rules and approvals in your EVM wallet; Bridle relays to NEAR in the background.
                </p>
              </button>
              <button
                type="button"
                disabled={connecting}
                onClick={signInNear}
                className="w-full rounded-xl border border-line bg-paper px-4 py-3 text-left text-ink transition hover:border-ink/40 disabled:opacity-60 dark:border-dark-border dark:bg-dark-bg dark:text-white"
              >
                <span className="block text-sm font-semibold">NEAR testnet wallet</span>
                <p className="mt-1 text-xs text-mute dark:text-dark-mute">
                  Sign NEAR transactions directly with Meteor, MyNearWallet, or HOT.
                </p>
              </button>
            </div>
          </div>
        </div>
      )}
    </Ctx.Provider>
  );
}
