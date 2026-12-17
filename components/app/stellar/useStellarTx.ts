"use client";

import { useCallback, useMemo, useState } from "react";
import { useRail } from "@/components/app/ChainRail";
import { STELLAR } from "@/lib/stellar/config";
import type { StellarInvocation } from "@/lib/stellar/mandate";
import { createSdkTransport } from "@/lib/stellar/sdk";
import { checkSpendable, nativeOutflow } from "@/lib/stellar/spendable";
import { submitInvocation, type TxState } from "@/lib/stellar/transport";
import { shortStellar } from "@/lib/stellar/xlm";

/** Sign and submit one Stellar invocation with the connected wallet, reporting each phase. */
export function useStellarTx() {
  const { stellarWallet, stellarWalletState, connectStellarWallet, syncStellarWallet } = useRail();
  const [tx, setTx] = useState<TxState>({ phase: "idle" });
  const transport = useMemo(
    () => createSdkTransport({ rpcUrl: STELLAR.rpc, networkPassphrase: STELLAR.networkPassphrase }),
    [],
  );
  const address = stellarWalletState.status === "connected" ? stellarWalletState.address : null;
  const wrongNetwork = stellarWalletState.status === "wrong-network";
  const busy = !["idle", "confirmed", "failed", "submitted"].includes(tx.phase);

  const run = useCallback(
    async (inv: StellarInvocation, expectedSigner?: string): Promise<TxState> => {
      if (!address) return tx;
      const live = await syncStellarWallet();
      const liveAddress = live.status === "connected" || live.status === "wrong-network" ? live.address : address;
      const fail = (error: string): TxState => {
        const s: TxState = { phase: "failed", method: inv.method, failedAt: "idle", error };
        setTx(s);
        return s;
      };
      if (liveAddress !== address) return fail(`Your wallet switched to ${shortStellar(liveAddress)}. Check the details, then try again. Nothing was sent.`);
      if (expectedSigner && expectedSigner !== address)
        return fail(`This needs ${shortStellar(expectedSigner)}, but your wallet is on ${shortStellar(address)}. Switch accounts in your wallet, then try again. Nothing was sent.`);
      const out = nativeOutflow(inv, STELLAR.nativeAsset, STELLAR.policyContract);
      const tooMuch = out === null ? null : await checkSpendable(STELLAR.horizon, address, out);
      if (tooMuch) return fail(tooMuch);
      setTx({ phase: "idle", method: inv.method });
      return submitInvocation({
        transport,
        signer: stellarWallet,
        invocation: inv,
        source: address,
        networkPassphrase: STELLAR.networkPassphrase,
        onState: setTx,
      });
    },
    [address, stellarWallet, syncStellarWallet, transport, tx],
  );

  return { tx, setTx, run, busy, address, wrongNetwork, connect: connectStellarWallet, transport };
}
