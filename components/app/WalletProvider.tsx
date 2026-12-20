"use client";

import { track } from "@/lib/track";
import { insightAccount, onConsentChange } from "@/lib/insight/client";
import { NearConnector, type WalletManifest } from "@hot-labs/near-connect";
import { actionCreators } from "@near-js/transactions";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CONFIG } from "@/lib/config";
import { buildEvmOwnerMessage, normalizeEvmAddress, toEvmRelayCall } from "@/lib/evmAuth";
import { api, explainError } from "@/lib/near";
import type { StellarWalletOption, WalletState } from "@/lib/stellar/wallet";
import dynamic from "next/dynamic";
import type { Action } from "@near-js/transactions";
import { createKeyHolder, rememberAccount } from "@/lib/passkey/session";
import type { Restored } from "@/lib/passkey/client";
import { needsStepUp } from "@/lib/passkey/stepUp";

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

/** Who signs NEAR actions: a connected wallet, or the account key restored from a passkey (held in memory). */
export type Signer = "wallet" | "passkey";

/** Tabs of the Connect wallet window. "stellar" only shows once the Stellar rail registers itself. */
export type ChooserTab = "evm" | "near" | "stellar" | "passkey";

/**
 * What the Connect wallet window needs to list and connect Stellar wallets.
 * Registered by the Stellar rail (ChainRailProvider), which owns the Stellar
 * wallet state, so there is one Connect wallet window for every chain.
 */
export type StellarChooserSource = {
  listWallets: () => Promise<StellarWalletOption[]>;
  /** Connect one wallet. Resolves to the new state; an "error" carries a readable reason. */
  connect: (walletId: string) => Promise<WalletState>;
  /** Name of the connected Stellar wallet, if any. */
  connectedName: string | null;
  /** The window closed (picked, cancelled or dismissed). */
  onClose: () => void;
  /** Sign in to a Stellar account backed up with a passkey. `restored` is its key when the passkey already gave it. */
  signInPasskey: (address: string, restored?: Restored) => Promise<void>;
};

type WalletCtx = {
  ready: boolean;
  accountId: string | null;
  walletKind: WalletKind;
  evmAddress: string | null;
  nearAccountId: string | null;
  connecting: boolean;
  connectionError: string | null;
  clearConnectionError: () => void;
  /** Open the Connect wallet window (EVM or NEAR tab). */
  signIn: () => void;
  /** Open the Connect wallet window on a given tab. */
  openWalletChooser: (tab: ChooserTab) => void;
  /** Used by the Stellar rail to add its tab to the Connect wallet window. */
  registerStellar: (source: StellarChooserSource | null) => void;
  signInEvm: (provider?: Eip1193Provider, rdns?: string) => Promise<void>;
  signInNear: (walletId?: string) => void;
  /** NEAR signing for the current account: its wallet, or its passkey. */
  signer: Signer;
  /**
   * Sign in with a passkey. With no account, the person picks a passkey and it says which NEAR account
   * or Stellar address it backs up. Throws a readable Error; a closed prompt throws PasskeyCancelledError.
   */
  signInPasskey: (account?: string) => Promise<void>;
  /** Add another passkey to the signed-in passkey account (say, on a second device). */
  addAnotherPasskey: () => Promise<void>;
  signOut: () => Promise<void>;
  /** Sign and send a function call to the Bridle contract. Throws a readable Error. */
  call: (c: CallArgs) => Promise<string | null>;
  /** Ask the wallet to sign a message (NEP-413). Returns the signature. Moves no funds. */
  signMessage: (message: string, recipient: string, nonce: Uint8Array) => Promise<string>;
  /** Like signMessage, but also returns the public key, so a server can check the signature. */
  signMessageFull: (message: string, recipient: string, nonce: Uint8Array) => Promise<{ signature: string; publicKey: string; accountId: string }>;
  /** Ask the connected EVM wallet to sign a plain message (personal_sign). Returns the hex signature. Moves no funds. */
  signEvmMessage: (message: string) => Promise<string>;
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

// The chooser only matters when someone opens it, so it stays out of the first page load.
const WalletChooser = dynamic(() => import("./WalletChooser"), { ssr: false });

export function WalletProvider({ children }: { children: ReactNode }) {
  const connector = useRef<NearConnector | null>(null);
  const activeEvmProvider = useRef<Eip1193Provider | null>(null);
  const [ready, setReady] = useState(false);
  const [nearAccountId, setNearAccountId] = useState<string | null>(null);
  const [evmAddress, setEvmAddress] = useState<string | null>(null);
  const [evmProviders, setEvmProviders] = useState<Eip6963ProviderDetail[]>([]);
  const [nearWallets, setNearWallets] = useState<WalletManifest[]>([]);
  const [showChooser, setShowChooser] = useState(false);
  const [chooserTab, setChooserTab] = useState<ChooserTab>("near");
  const [stellarSource, setStellarSource] = useState<StellarChooserSource | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [signer, setSigner] = useState<Signer>("wallet");
  // The restored account key. A ref, never state or storage: it lives only as long as this page.
  const passkeyKey = useRef(createKeyHolder());
  // The account's passkeys, so a step-up prompt only accepts one of them.
  const passkeyIds = useRef<string[]>([]);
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
        passkeyKey.current.clear();
        setSigner("wallet");
        setNearAccountId(accounts[0]?.accountId ?? null);
        setShowChooser(false);
      }
    });
    near.on("wallet:signOut", () => {
      settledByUser = true;
      if (!cancelled && !passkeyKey.current.get()) setNearAccountId(null);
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
        if (!settledByUser && initial && !passkeyKey.current.get()) setNearAccountId(initial);
        setReady(true);
      }

      // If restore finishes after the 5s UI-ready timeout, still hydrate the session
      // as long as the user hasn't explicitly signed in or out in the meantime.
      const late = await restore;
      if (!cancelled && !settledByUser && late && !passkeyKey.current.get()) {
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
        passkeyKey.current.clear();
        setSigner("wallet");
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

  const openWalletChooser = useCallback((tab?: ChooserTab) => {
    setConnectionError(null);
    // Buttons that name no tab open on EVM or NEAR, never on Stellar.
    if (tab) setChooserTab(tab);
    else setChooserTab((t) => (t === "stellar" ? "near" : t));
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event("eip6963:requestProvider"));
    }
    setShowChooser(true);
  }, []);

  // Wired straight to onClick in many places, so it ignores its argument.
  const signIn = useCallback(() => openWalletChooser(), [openWalletChooser]);

  const registerStellar = useCallback((source: StellarChooserSource | null) => {
    setStellarSource(source);
    if (!source) setChooserTab((t) => (t === "stellar" ? "near" : t));
  }, []);

  // Whatever closes the window (a pick on any tab, Escape, the backdrop),
  // tell the Stellar rail, so a caller waiting on a Stellar connect settles.
  const stellarRef = useRef(stellarSource);
  stellarRef.current = stellarSource;
  useEffect(() => {
    if (!showChooser) stellarRef.current?.onClose();
  }, [showChooser]);

  const clearConnectionError = useCallback(() => setConnectionError(null), []);


  // Leaving the page drops the restored key with it; say so explicitly for back-forward cache.
  useEffect(() => {
    const drop = () => passkeyKey.current.clear();
    window.addEventListener("pagehide", drop);
    window.addEventListener("beforeunload", drop);
    return () => {
      window.removeEventListener("pagehide", drop);
      window.removeEventListener("beforeunload", drop);
    };
  }, []);

  const signInPasskey = useCallback(async (typed?: string) => {
    let account = typed ?? "";
    let restored: Restored | undefined;
    if (!account.trim()) {
      if (connectingRef.current) return;
      const { signInWithAnyPasskey } = await import("@/lib/passkey/client");
      restored = await signInWithAnyPasskey();
      account = restored.account;
    }
    const stellarId = account.trim().toUpperCase();
    if (/^G[A-Z2-7]{55}$/.test(stellarId)) {
      const source = stellarRef.current;
      if (!source) throw new Error("Stellar is not available here.");
      if (connectingRef.current) return;
      connectingRef.current = true;
      setConnecting(true);
      setConnectionError(null);
      try {
        await source.signInPasskey(stellarId, restored);
        track("wallet_connect");
        setShowChooser(false);
      } finally {
        connectingRef.current = false;
        setConnecting(false);
      }
      return;
    }
    const name = account.trim().toLowerCase();
    if (connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    setConnectionError(null);
    try {
      const [{ restoreWithPasskey }, { keyStillWorks }] = await Promise.all([import("@/lib/passkey/client"), import("@/lib/passkey/signer")]);
      const { key, credentialId } = restored ?? (await restoreWithPasskey(name));
      if (!(await keyStillWorks(name, key))) {
        throw new Error("This passkey backup is out of date: its key is no longer on the account. Sign in with your wallet or recovery key, then back up with a passkey again.");
      }
      passkeyKey.current.set(name, key);
      passkeyIds.current = [credentialId];
      void import("@/lib/passkey/client")
        .then(({ listPasskeys }) => listPasskeys(name))
        .then((l) => {
          if (l && passkeyKey.current.get()?.account === name) passkeyIds.current = [...new Set([credentialId, ...l.map((p) => p.credentialId)])];
        })
        .catch(() => {});
      setEvmAddress(null);
      activeEvmProvider.current = null;
      window.localStorage.removeItem(EVM_STORAGE_KEY);
      window.localStorage.removeItem(EVM_RDNS_KEY);
      void connector.current?.disconnect().catch(() => {});
      setSigner("passkey");
      setNearAccountId(name);
      rememberAccount(name);
      track("wallet_connect");
      insightAccount(name, true);
      setShowChooser(false);
    } finally {
      connectingRef.current = false;
      setConnecting(false);
    }
  }, []);

  const addAnotherPasskey = useCallback(async () => {
    const held = passkeyKey.current.get();
    if (!held) throw new Error("Sign in with your passkey to add another.");
    const { addPasskey } = await import("@/lib/passkey/client");
    const { credentialId } = await addPasskey(held.account, held.key);
    passkeyIds.current = [...passkeyIds.current, credentialId];
  }, []);

  /** Sign locally with the restored key. Money and safety changes ask for the passkey again first. */
  const sendAsPasskey = useCallback(async (receiverId: string, actions: Action[], stepUp: boolean) => {
    const held = passkeyKey.current.get();
    if (!held) throw new Error("Sign in with your passkey again to continue.");
    if (stepUp) {
      const { requireUserPresence } = await import("@/lib/passkey/client");
      await requireUserPresence(passkeyIds.current);
    }
    const { signAndSend } = await import("@/lib/passkey/signer");
    return signAndSend({ accountId: held.account, secretKey: held.key, receiverId, actions });
  }, []);

  const signOut = useCallback(async () => {
    if (passkeyKey.current.get() || signer === "passkey") {
      passkeyKey.current.clear();
      passkeyIds.current = [];
      setSigner("wallet");
      setNearAccountId(null);
      return;
    }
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
  }, [evmAddress, signer]);

  const call = useCallback(
    async ({ method, args, deposit = "0", gas = "100000000000000", to }: CallArgs) => {
      if (walletKind === "evm" && evmAddress) {
        if (!CONFIG.contractId) throw new Error("Bridle is not connected to its contract on this version yet.");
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

      if (signer === "passkey") {
        const receiverId = to ?? CONFIG.contractId;
        if (!receiverId) throw new Error("Bridle is not connected to its contract on this version yet.");
        return sendAsPasskey(receiverId, [actionCreators.functionCall(method, args, BigInt(gas), BigInt(deposit))], needsStepUp({ method, deposit }));
      }
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!nearAccountId) throw new Error("Connect your wallet before submitting this transaction.");
      const receiverId = to ?? CONFIG.contractId;
      if (!receiverId) throw new Error("Bridle is not connected to its contract on this version yet.");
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
    [walletKind, evmAddress, nearAccountId, ready, signer, sendAsPasskey],
  );

  const signMessage = useCallback(
    async (message: string, recipient: string, nonce: Uint8Array) => {
      const held = signer === "passkey" ? passkeyKey.current.get() : null;
      if (signer === "passkey") {
        if (!held) throw new Error("Sign in with your passkey again to continue.");
        const { signMessageLocal } = await import("@/lib/passkey/signer");
        return signMessageLocal({ secretKey: held.key, message, recipient, nonce }).signature;
      }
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
    [nearAccountId, ready, signer],
  );

  const signMessageFull = useCallback(
    async (message: string, recipient: string, nonce: Uint8Array) => {
      if (signer === "passkey") {
        const held = passkeyKey.current.get();
        if (!held) throw new Error("Sign in with your passkey again to continue.");
        const { signMessageLocal } = await import("@/lib/passkey/signer");
        return { ...signMessageLocal({ secretKey: held.key, message, recipient, nonce }), accountId: held.account };
      }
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
    [accountId, ready, signer],
  );

  const signEvmMessage = useCallback(
    async (message: string) => {
      if (!evmAddress) throw new Error("Connect your EVM wallet first.");
      const provider = activeEvmProvider.current ?? (typeof window !== "undefined" ? window.ethereum : undefined);
      if (!provider) throw new Error("EVM wallet provider is not available. Reconnect your wallet.");
      try {
        return String(await provider.request({ method: "personal_sign", params: [message, evmAddress] }));
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [evmAddress],
  );

  const transfer = useCallback(
    async (to: string, yocto: string) => {
      if (signer === "passkey") return sendAsPasskey(to, [actionCreators.transfer(BigInt(yocto))], true);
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
    [nearAccountId, ready, signer, sendAsPasskey],
  );

  const callBatch = useCallback(
    async (calls: CallArgs[]) => {
      if (signer === "passkey") {
        if (!CONFIG.contractId) throw new Error("Bridle is not connected to its contract on this version yet.");
        return sendAsPasskey(
          CONFIG.contractId,
          calls.map((c) => actionCreators.functionCall(c.method, c.args, BigInt(c.gas ?? "100000000000000"), BigInt(c.deposit ?? "0"))),
          calls.some((c) => needsStepUp({ method: c.method, deposit: c.deposit })),
        );
      }
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!nearAccountId) throw new Error("Connect a NEAR wallet before submitting a batch transaction.");
      if (!CONFIG.contractId) throw new Error("Bridle is not connected to its contract on this version yet.");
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
    [nearAccountId, ready, signer, sendAsPasskey],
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
      openWalletChooser,
      registerStellar,
      signInEvm,
      signInNear,
      signer,
      signInPasskey,
      addAnotherPasskey,
      signOut,
      call,
      signMessage,
      signMessageFull,
      signEvmMessage,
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
      openWalletChooser,
      registerStellar,
      signInEvm,
      signInNear,
      signer,
      signInPasskey,
      addAnotherPasskey,
      signOut,
      call,
      signMessage,
      signMessageFull,
      signEvmMessage,
      transfer,
      callBatch,
    ],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {showChooser && (
        <WalletChooser
          tab={chooserTab === "stellar" && !stellarSource ? "near" : chooserTab}
          setTab={setChooserTab}
          stellar={stellarSource}
          evmProviders={evmProviders}
          nearWallets={nearWallets}
          connecting={connecting}
          connectionError={connectionError}
          clearError={() => setConnectionError(null)}
          onClose={() => setShowChooser(false)}
          signInEvm={signInEvm}
          signInNear={signInNear}
          signInPasskey={signInPasskey}
        />
      )}
    </Ctx.Provider>
  );
}
