"use client";

import type { ReactNode } from "react";
import { CONFIG } from "@/lib/config";
import { Btn, Card, Empty } from "./ui";
import { useWallet } from "./WalletProvider";

/** Blocks a page until a wallet is connected. */
export function NeedsWallet({ children, why, preview }: { children: ReactNode; why: string; preview?: ReactNode }) {
  const { accountId, signIn, ready } = useWallet();
  if (accountId) return <>{children}</>;
  if (preview) {
    return (
      <div className="space-y-4">
        <Card>
          <Empty
            title="Connect a testnet wallet"
            action={
              <Btn onClick={signIn} disabled={!ready}>
                {ready ? "Connect wallet" : "Loading wallet"}
              </Btn>
            }
          >
            {why}
          </Empty>
        </Card>
        {preview}
      </div>
    );
  }
  return (
    <Card>
      <Empty
        title="Connect a testnet wallet"
        action={
          <Btn onClick={signIn} disabled={!ready}>
            {ready ? "Connect wallet" : "Loading wallet"}
          </Btn>
        }
      >
        {why}
      </Empty>
    </Card>
  );
}

export function NeedsContract({ children }: { children: ReactNode }) {
  if (CONFIG.contractId) return <>{children}</>;
  return (
    <Card>
      <Empty title="Live data not available">This version of Bridle is not connected to its contract yet.</Empty>
    </Card>
  );
}
