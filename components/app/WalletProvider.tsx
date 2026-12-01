"use client";

import { track } from "@/lib/track";
import { NearConnector } from "@hot-labs/near-connect";
import { actionCreators } from "@near-js/transactions";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CONFIG } from "@/lib/config";
import { explainError } from "@/lib/near";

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

type WalletCtx = {
  ready: boolean;
  accountId: string | null;
  connecting: boolean;
  connectionError: string | null;
  clearConnectionError: () => void;
  signIn: () => void;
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

export function WalletProvider({ children }: { children: ReactNode }) {
  const connector = useRef<NearConnector | null>(null);
  const [ready, setReady] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const connectingRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const near = new NearConnector({
      network: CONFIG.network,
      // Bridle submits contract calls on NEAR testnet. This keeps wallets that
      // advertise testnet transaction support (including Meteor) discoverable.
      features: { testnet: true, signAndSendTransaction: true },
    });
    connector.current = near;

    near.on("wallet:signIn", ({ accounts }) => {
      track("wallet_connect");
      if (!cancelled) setAccountId(accounts[0]?.accountId ?? null);
    });
    near.on("wallet:signOut", () => {
      if (!cancelled) setAccountId(null);
    });

    // NEAR Connect can retain the selected wallet between page loads.
    // The signIn event only covers a fresh connection, so hydrate the app
    // from the existing wallet session during provider initialization.
    void (async () => {
      try {
        // A remembered wallet can fail to answer (stale session, blocked wallet host). Never let that
        // hold the whole app on "Loading wallet": give up after a few seconds and show Connect.
        const restore = (async () => {
          const wallet = await near.wallet();
          const accounts = await wallet.getAccounts();
          return accounts[0]?.accountId ?? null;
        })();
        const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 5000));
        const restored = await Promise.race([restore, timeout]);
        restore.catch(() => undefined);
        if (!cancelled) setAccountId(restored);
      } catch {
        // No existing wallet session is a normal disconnected state.
        if (!cancelled) setAccountId(null);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const signIn = useCallback(() => {
    if (!connector.current || connectingRef.current) return;
    connectingRef.current = true;
    setConnecting(true);
    setConnectionError(null);
    void connector.current.connect().catch((error: unknown) => {
      console.error("NEAR wallet connection failed:", error);
      setConnectionError(explainError(error));
    }).finally(() => {
      connectingRef.current = false;
      setConnecting(false);
    });
  }, []);

  const clearConnectionError = useCallback(() => setConnectionError(null), []);

  const signOut = useCallback(async () => {
    if (!connector.current) return;
    await connector.current.disconnect();
    setAccountId(null);
  }, []);

  const call = useCallback(
    async ({ method, args, deposit = "0", gas = "100000000000000", to }: CallArgs) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!accountId) throw new Error("Connect your NEAR wallet before submitting this transaction.");
      const receiverId = to ?? CONFIG.contractId;
      if (!receiverId) throw new Error("NEXT_PUBLIC_BRIDLE_CONTRACT is not set.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signAndSendTransaction({
          receiverId,
          actions: [actionCreators.functionCall(method, args, BigInt(gas), BigInt(deposit))],
        });
        // Browser wallets may redirect and return no outcome; extensions can return the transaction.
        return out && "transaction" in out ? (out.transaction.hash as string) : null;
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [accountId, ready],
  );

  const signMessage = useCallback(
    async (message: string, recipient: string, nonce: Uint8Array) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!accountId) throw new Error("Connect your NEAR wallet first.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signMessage({ message, recipient, nonce, network: CONFIG.network, signerId: accountId });
        if (!out?.signature) throw new Error("The wallet did not return a signature.");
        return out.signature;
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [accountId, ready],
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
      if (!accountId) throw new Error("Connect your NEAR wallet before submitting this transaction.");
      try {
        const wallet = await connector.current.wallet();
        const out = await wallet.signAndSendTransaction({ receiverId: to, actions: [actionCreators.transfer(BigInt(yocto))] });
        return out && "transaction" in out ? (out.transaction.hash as string) : null;
      } catch (error) {
        throw new Error(explainError(error));
      }
    },
    [accountId, ready],
  );

  const callBatch = useCallback(
    async (calls: CallArgs[]) => {
      if (!connector.current || !ready) throw new Error("Wallet connector is still loading. Try again in a second.");
      if (!accountId) throw new Error("Connect your NEAR wallet before submitting this transaction.");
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
    [accountId, ready],
  );

  const value = useMemo<WalletCtx>(
    () => ({ ready, accountId, connecting, connectionError, clearConnectionError, signIn, signOut, call, signMessage, signMessageFull, transfer, callBatch }),
    [ready, accountId, connecting, connectionError, clearConnectionError, signIn, signOut, call, signMessage, signMessageFull, transfer, callBatch],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
