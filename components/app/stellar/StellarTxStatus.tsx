"use client";

import { STELLAR } from "@/lib/stellar/config";
import type { TxState } from "@/lib/stellar/transport";
import { shortStellar } from "@/lib/stellar/xlm";
import { useRail } from "@/components/app/ChainRail";

const PHASE: Record<TxState["phase"], string> = {
  idle: "Not started",
  building: "Preparing…",
  simulating: "Checking it with Stellar…",
  simulated: "Check passed, not signed yet",
  "awaiting-signature": "Waiting for you to sign in your wallet…",
  submitting: "Sending…",
  submitted: "Sent, waiting for Stellar to confirm",
  confirmed: "Done, confirmed on Stellar testnet",
  failed: "Did not go through. Nothing moved.",
};

/** One line per phase, with the transaction link once there is a hash. */
export function StellarTxStatus({ tx, done }: { tx: TxState; done?: string }) {
  const { stellarSigner } = useRail();
  if (tx.phase === "idle") return null;
  return (
    <div className="space-y-1 rounded-2xl border border-line bg-white p-4 text-sm dark:border-dark-border dark:bg-dark-card" role="status">
      <p className={tx.phase === "failed" ? "font-medium text-bad" : "font-medium text-ink dark:text-white"}>
        {tx.phase === "confirmed" && done
          ? done
          : tx.phase === "awaiting-signature" && stellarSigner === "passkey"
            ? "Confirm with your passkey…"
            : PHASE[tx.phase]}
      </p>
      {tx.hash && (
        <p className="text-mute dark:text-dark-mute">
          Transaction{" "}
          <a className="font-mono underline" href={STELLAR.explorerTx(tx.hash)} target="_blank" rel="noreferrer">
            {shortStellar(tx.hash)}
          </a>
        </p>
      )}
      {tx.error && <p className="text-bad [overflow-wrap:anywhere]">{tx.error}</p>}
    </div>
  );
}
