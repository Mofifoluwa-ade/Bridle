"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useWallet } from "@/components/app/WalletProvider";
import { LINK_RECIPIENT, proofMessage, type ProofAction } from "@/lib/telegram/nep413";

export type TelegramState = {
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

/** Connect or disconnect Telegram alerts for the signed-in account. The wallet signs a short message as proof. */
export function useTelegram(): TelegramState {
  const { accountId, signMessageFull } = useWallet();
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
      const res = await fetch(`/api/telegram/status?account=${encodeURIComponent(accountId)}`, { cache: "no-store" });
      if (!res.ok) return;
      const j = (await res.json()) as { available?: boolean; linked?: boolean };
      if (typeof j.available === "boolean") setAvailable(j.available);
      if (typeof j.linked === "boolean") setLinked(j.linked);
      return Boolean(j.linked);
    } catch {
      // Transient network errors shouldn't mark Telegram as unconfigured for the deployment.
    }
  }, [accountId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const prove = useCallback(
    async (action: ProofAction) => {
      if (!accountId) throw new Error("Connect your wallet first.");
      const nonce = crypto.getRandomValues(new Uint8Array(32));
      const message = proofMessage(action, accountId, new Date().toISOString());
      const signed = await signMessageFull(message, LINK_RECIPIENT, nonce);
      return { account: accountId, message, nonce: btoa(String.fromCharCode(...nonce)), publicKey: signed.publicKey, signature: signed.signature };
    },
    [accountId, signMessageFull],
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

  return { available, linked, busy, waiting, error, connect, disconnect, refresh: async () => void (await refresh()) };
}
