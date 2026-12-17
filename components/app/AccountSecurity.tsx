"use client";

import { useCallback, useEffect, useState } from "react";
import { Btn, Card, Label } from "@/components/app/ui";
import { useWallet } from "@/components/app/WalletProvider";
import { useRail } from "@/components/app/ChainRail";
import { shortStellar } from "@/lib/stellar/xlm";
import { listPasskeys, removePasskey, PasskeyCancelledError, type PasskeyInfo } from "@/lib/passkey/client";

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "Not yet");

/** The NEAR account's passkeys. */
export function AccountSecurity() {
  const { nearAccountId, walletKind, signer, addAnotherPasskey } = useWallet();
  return <PasskeyList account={walletKind === "near" ? nearAccountId : null} viaPasskey={signer === "passkey"} addAnother={addAnotherPasskey} />;
}

/** The connected Stellar account's passkeys. */
export function StellarAccountSecurity() {
  const { stellarWalletState, stellarSigner, addAnotherStellarPasskey } = useRail();
  const account = stellarWalletState.status === "connected" ? stellarWalletState.address : null;
  return <PasskeyList account={account} viaPasskey={stellarSigner === "passkey"} addAnother={addAnotherStellarPasskey} />;
}

/** An account's passkeys: when each was made and last used, add another, remove one. Hidden when there is nothing to show. */
function PasskeyList({ account, viaPasskey, addAnother }: { account: string | null; viaPasskey: boolean; addAnother: () => Promise<void> }) {
  const [list, setList] = useState<PasskeyInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!account) return setList(null);
    try {
      setList(await listPasskeys(account));
    } catch {
      setList(null);
    }
  }, [account]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!account || list === null) return null;
  if (!viaPasskey && list.length === 0) return null;

  const act = async (id: string, fn: () => Promise<void>) => {
    setBusy(id);
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e) {
      if (!(e instanceof PasskeyCancelledError)) setErr(e instanceof Error ? e.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="p-7 sm:p-8">
      <Label>Passkeys</Label>
      <p className="mt-5 text-[14.5px] text-mute dark:text-dark-mute">
        Passkeys that can sign in to <span className="font-mono text-ink [overflow-wrap:anywhere] dark:text-white" title={account}>{/^G[A-Z2-7]{55}$/.test(account) ? shortStellar(account) : account}</span>. Add a second device so losing one phone is not a problem.
      </p>
      {err && <p role="alert" className="mt-4 text-[13.5px] text-bad">{err}</p>}
      <ul className="mt-5 space-y-2">
        {list.map((p, i) => (
          <li key={p.credentialId} className="flex items-center justify-between gap-3 rounded-2xl border border-line px-4 py-3 dark:border-dark-border">
            <div className="min-w-0 text-[14px]">
              <p className="font-medium">Passkey {i + 1}</p>
              <p className="text-[12.5px] text-mute dark:text-dark-mute">
                Added {day(p.createdAt)} · Last used {day(p.lastUsedAt)}
              </p>
            </div>
            <Btn
              size="sm"
              variant="outline"
              disabled={list.length <= 1 || busy !== null}
              busy={busy === p.credentialId}
              title={list.length <= 1 ? "Add another passkey before removing this one." : undefined}
              onClick={() => act(p.credentialId, () => removePasskey(account, p.credentialId))}
            >
              Remove
            </Btn>
          </li>
        ))}
      </ul>
      {viaPasskey ? (
        <Btn className="mt-5" variant="outline" busy={busy === "add"} disabled={busy !== null || list.length >= 10} onClick={() => act("add", addAnother)}>
          Add another passkey
        </Btn>
      ) : (
        <p className="mt-5 text-[13px] text-mute dark:text-dark-mute">Sign in with your passkey to add another.</p>
      )}
    </Card>
  );
}
