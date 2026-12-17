"use client";

import { useEffect, useState } from "react";
import { Btn } from "@/components/app/ui";
import { backUpWithPasskey, listPasskeys, passkeySupported, PasskeyCancelledError, PasskeyUnsupportedError } from "@/lib/passkey/client";

type State = "checking" | "off" | "idle" | "working" | "backed-up" | "unsupported" | "failed";

/**
 * Offer to back up a new account's key with a passkey (Face ID, Touch ID, Windows Hello, a phone's
 * screen lock). Renders nothing where passkeys are not switched on, so the recovery key flow stands alone.
 */
export function PasskeyBackup({
  account,
  recoveryKey,
  onDone,
  onOffered,
  keyName = "recovery key",
}: {
  account: string;
  recoveryKey: string;
  onDone: () => void;
  onOffered?: (offered: boolean) => void;
  /** What the claim page calls the key the person can save instead ("secret key" on Stellar). */
  keyName?: string;
}) {
  const [state, setState] = useState<State>("checking");
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const enabled = await listPasskeys(account).then((l) => l !== null, () => false);
      if (!live) return;
      if (!enabled) {
        onOffered?.(false);
        return setState("off");
      }
      const ok = await passkeySupported();
      if (!live) return;
      onOffered?.(ok);
      setState(ok ? "idle" : "unsupported");
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);

  const run = async () => {
    setState("working");
    setErr(null);
    try {
      await backUpWithPasskey(account, recoveryKey);
      setState("backed-up");
      onDone();
    } catch (e) {
      if (e instanceof PasskeyCancelledError) return setState("idle");
      if (e instanceof PasskeyUnsupportedError) {
        onOffered?.(false);
        return setState("unsupported");
      }
      setErr(e instanceof Error ? e.message : "Could not back up with a passkey.");
      setState("failed");
    }
  };

  if (state === "checking" || state === "off") return null;

  if (state === "unsupported") {
    return (
      <p className="rounded-2xl border border-line px-4 py-3 text-[14px] text-mute dark:border-dark-border dark:text-dark-mute">
        This device cannot back up with a passkey. Save your {keyName} below.
      </p>
    );
  }

  if (state === "backed-up") {
    return (
      <div className="rounded-3xl border border-accent/40 bg-accent/[0.06] p-5 sm:p-6">
        <p className="font-semibold">Backed up with your passkey</p>
        <p className="mt-1.5 text-[14px] leading-relaxed text-mute dark:text-dark-mute">
          You can sign in to this account with your passkey. If your passkey syncs (iCloud Keychain, Google Password Manager), it works on your other devices too.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-line bg-white p-5 dark:border-dark-border dark:bg-dark-card sm:p-6">
      <p className="font-semibold">Back up with a passkey</p>
      <p className="mt-1.5 text-[14px] leading-relaxed text-mute dark:text-dark-mute">
        Use Face ID, Touch ID, Windows Hello or your phone&rsquo;s screen lock to keep this account safe. Bridle stores a locked copy of its key that only your passkey can open.
      </p>
      {err && <p className="mt-3 text-[13.5px] text-bad">{err}</p>}
      <Btn className="mt-4" onClick={run} busy={state === "working"} disabled={state === "working"}>
        {state === "failed" ? "Try again" : "Back up with a passkey"}
      </Btn>
    </div>
  );
}
