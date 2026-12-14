"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWallet } from "@/components/app/WalletProvider";
import { useRail, useStellarAddress } from "@/components/app/ChainRail";
import type { AlertChain } from "@/lib/telegram/identity";
import { LINK_RECIPIENT, proofMessage, type ProofAction } from "@/lib/telegram/nep413";

export type TelegramState = {
  /** The account alerts are for: the wallet connected on the chain the app is on. */
  who: { chain: AlertChain; id: string } | null;
  /** null while loading */
  available: boolean | null;
  linked: boolean | null;
  busy: boolean;
  waiting: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  refresh: () => Promise<void>;
};

/**
 * Connect or disconnect Telegram alerts for the wallet connected on the current chain:
 * a NEAR account, an EVM wallet (NEAR rules owned from Base / Robinhood), or a Stellar
 * account. The wallet signs a short message as proof; no funds move.
 */
export function useTelegram(): TelegramState {
  const { walletKind, nearAccountId, evmAddress, signMessageFull, signEvmMessage } = useWallet();
  const { rail, stellarWallet } = useRail();
  const stellarAddress = useStellarAddress();
  const who = useMemo<TelegramState["who"]>(() => {
    if (rail === "stellar") return stellarAddress ? { chain: "stellar", id: stellarAddress } : null;
    if (walletKind === "evm" && evmAddress) return { chain: "evm", id: evmAddress };
    return nearAccountId ? { chain: "near", id: nearAccountId } : null;
  }, [rail, stellarAddress, walletKind, evmAddress, nearAccountId]);
  const accountId = who?.id ?? null;
  const [available, setAvailable] = useState<boolean | null>(null);
  const [linked, setLinked] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    if (!accountId) {
      setLinked(null);
      return;
    }
    try {
      const res = await fetch(
        `/api/telegram/status?chain=${who!.chain}&account=${encodeURIComponent(accountId)}`,
        { cache: "no-store" },
      );
      if (!res.ok) return;
      const j = (await res.json()) as { available?: boolean; linked?: boolean };
      if (typeof j.available === "boolean") setAvailable(j.available);
      if (typeof j.linked === "boolean") setLinked(j.linked);
      return Boolean(j.linked);
    } catch {
      // Transient network errors shouldn't mark Telegram as unconfigured for the deployment.
    }
  }, [accountId, who]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const prove = useCallback(
    async (action: ProofAction) => {
      if (!who) throw new Error("Connect your wallet first.");
      const message = proofMessage(action, who.id, new Date().toISOString());
      if (who.chain === "stellar") {
        return { chain: who.chain, account: who.id, message, signature: await stellarWallet.signMessage(message, who.id) };
      }
      if (who.chain === "evm") {
        return { chain: who.chain, account: who.id, message, signature: await signEvmMessage(message) };
      }
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      const signed = await signMessageFull(message, LINK_RECIPIENT, nonce);
      return {
        chain: who.chain,
        account: who.id,
        message,
        nonce: btoa(String.fromCharCode(...nonce)),
        publicKey: signed.publicKey,
        signature: signed.signature,
      };
    },
    [who, stellarWallet, signEvmMessage, signMessageFull],
  );

  const connect = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/telegram/link", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(await prove("link")) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not start the link.");
      window.open(j.url, "_blank", "noopener,noreferrer");
      // Wait for the user to press Start in Telegram, for up to 15 minutes.
      setWaiting(true);
      const until = Date.now() + 15 * 60_000;
      if (timer.current) clearInterval(timer.current);
      timer.current = setInterval(async () => {
        const ok = await refresh();
        if (ok || Date.now() > until) {
          if (timer.current) clearInterval(timer.current);
          setWaiting(false);
        }
      }, 3000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }, [prove, refresh]);

  const disconnect = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/telegram/unlink", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(await prove("unlink")) });
      const j = await res.json();
      if (!res.ok) throw new Error(j.error ?? "Could not disconnect.");
      setLinked(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }, [prove]);

  return { who, available, linked, busy, waiting, error, connect, disconnect, refresh: async () => void (await refresh()) };
}
