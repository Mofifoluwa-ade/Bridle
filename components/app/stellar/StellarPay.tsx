"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { PaymentHero } from "@/components/app/PaymentHero";
import { Btn, LinkBtn, Notice } from "@/components/app/ui";
import { useRail } from "@/components/app/ChainRail";
import { useStellarTx } from "@/components/app/stellar/useStellarTx";
import { STELLAR } from "@/lib/stellar/config";
import { transferInvocation } from "@/lib/stellar/mandate";
import { parseStellarRequest } from "@/lib/stellar/request";
import { contractErrorName } from "@/lib/stellar/transport";
import { formatXlm, parseXlm, shortStellar } from "@/lib/stellar/xlm";

/** The payer's side of a Stellar payment request: check who is asking, then one XLM transfer. */
export function StellarPay() {
  const sp = useSearchParams();
  const req = parseStellarRequest((k) => sp.get(k));
  const { tx, run, busy, address, wrongNetwork, connect } = useStellarTx();
  const { stellarSigner } = useRail();
  const [typed, setTyped] = useState("");
  const [exists, setExists] = useState<boolean | null>(null);
  const to = req.ok ? req.to : "";

  useEffect(() => {
    if (!to) return;
    let live = true;
    fetch(`${STELLAR.horizon}/accounts/${to}`)
      .then((r) => live && setExists(r.status === 404 ? false : r.ok ? true : null))
      .catch(() => live && setExists(null));
    return () => {
      live = false;
    };
  }, [to]);

  if (!req.ok)
    return (
      <div className="mx-auto w-full max-w-[560px]">
        <Notice tone="bad" title="This link does not work">{req.error}</Notice>
      </div>
    );

  const open = req.stroops === null;
  const stroops = open ? parseXlm(typed) : req.stroops;
  const ready = stroops !== null && stroops > 0n;
  const self = address === req.to;

  if (tx.phase === "confirmed" && ready)
    return (
      <div className="mx-auto w-full max-w-[560px] space-y-6">
        <Notice tone="ok" title="Payment sent">
          <p>You paid {formatXlm(stroops!)} XLM to <span className="font-mono [overflow-wrap:anywhere]">{req.to}</span> on Stellar testnet.</p>
          {tx.hash && (
            <p className="mt-2"><a className="underline" href={STELLAR.explorerTx(tx.hash)} target="_blank" rel="noreferrer">See the transaction ↗</a></p>
          )}
        </Notice>
        <LinkBtn href="/app?chain=stellar" variant="outline">Open Bridle</LinkBtn>
      </div>
    );

  const pay = () => {
    if (!address || !ready || self || exists === false) return;
    void run(transferInvocation(STELLAR.nativeAsset, address, req.to, stroops!));
  };
  const name = tx.error ? contractErrorName(tx.error) : null;

  return (
    <div className="mx-auto w-full max-w-[560px]">
      {wrongNetwork && <div className="mb-6"><Notice tone="warn" title="Switch your wallet to testnet">This request is on Stellar testnet. Switch the network in your wallet, then pay.</Notice></div>}
      <PaymentHero
        network="Stellar"
        label={open ? "Pay someone" : "Payment request"}
        to={req.to}
        memo={req.memo}
        exists={exists}
        amount={
          open ? (
            <>
              <input
                aria-label="Amount in XLM"
                inputMode="decimal"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder="0.0"
                className="w-full min-w-0 border-0 border-b border-white/20 bg-transparent pb-1 font-mono text-[44px] font-medium leading-none text-white placeholder:text-white/25 focus:border-accent-dark focus:outline-none sm:text-[56px]"
              />
              <span className="font-mono text-[20px] text-white/55">XLM</span>
            </>
          ) : (
            <>
              <span className="font-mono text-[48px] font-medium leading-none sm:text-[64px]">{formatXlm(req.stroops!)}</span>
              <span className="font-mono text-[22px] text-white/55 sm:text-[26px]">XLM</span>
            </>
          )
        }
      >
        {!address ? (
          <Btn size="lg" className="w-full !bg-white !text-ink hover:!bg-gray-100" onClick={() => void connect()}>Connect a Stellar wallet to pay</Btn>
        ) : (
          <Btn size="lg" className="w-full !bg-white !text-ink hover:!bg-gray-100" onClick={pay} busy={busy} disabled={!ready || self || exists === false}>
            {ready ? `Pay ${formatXlm(stroops!)} XLM` : "Enter an amount"}
          </Btn>
        )}
        {address && (
          <p className="mt-3 text-center text-[12.5px] leading-relaxed text-white/50">
            {self ? "This request is for your own account." : `One transfer from ${shortStellar(address)}. You need the amount plus a small network fee.`}
          </p>
        )}
      </PaymentHero>
      {tx.phase === "failed" && (
        <div className="mt-6">
          <Notice tone="bad" title="That did not go through">
            {name ? `Stellar refused it (${name}). Nothing moved.` : tx.error}
          </Notice>
        </div>
      )}
      {["awaiting-signature", "submitting", "submitted", "building", "simulating", "simulated"].includes(tx.phase) && (
        <div className="mt-6">
          <Notice title={tx.phase === "awaiting-signature" ? (stellarSigner === "passkey" ? "Confirm with your passkey" : "Sign in your wallet") : tx.phase === "submitted" ? "Sent, waiting for Stellar" : "Preparing the payment"}>
            {tx.phase === "submitted" && tx.hash ? (
              <a className="underline" href={STELLAR.explorerTx(tx.hash)} target="_blank" rel="noreferrer">See the transaction ↗</a>
            ) : (
              "Nothing moves until you sign."
            )}
          </Notice>
        </div>
      )}
    </div>
  );
}
