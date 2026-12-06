"use client";

import { useEffect, useState, useCallback } from "react";
import { useEthPrice } from "@/hooks/useEthPrice";
import { QrCode } from "@/components/app/QrCode";
import { Btn, Card, Label, Notice } from "@/components/app/ui";
import { CONFIG } from "@/lib/config";
import { fetchEvmBalances, type EvmBalances, type EvmChain } from "@/lib/baseBalances";
import { mandateAddress } from "@/lib/derive";
import type { Mandate } from "@/lib/types";

const CHAIN_META: Record<
  EvmChain,
  { name: string; network: string; token: string; explorerName: string; explorerAddress: (a: string) => string }
> = {
  Base: {
    name: "Base",
    network: "Base Sepolia",
    token: "USDC",
    explorerName: "BaseScan",
    explorerAddress: (a) => `https://sepolia.basescan.org/address/${a}`,
  },
  Robinhood: {
    name: "Robinhood",
    network: "Robinhood Chain testnet",
    token: "USDG",
    explorerName: "Robinhood Explorer",
    explorerAddress: (a) => `https://explorer.testnet.chain.robinhood.com/address/${a}`,
  },
};

export function BaseAccountCard({
  mandate,
  isOwner,
  onWithdrawBase,
  onWithdrawEvm,
  withdrawing,
}: {
  mandate: Mandate;
  isOwner: boolean;
  onWithdrawBase?: (amount: string, recipient: string) => Promise<void>;
  onWithdrawEvm?: (chain: EvmChain, amount: string, recipient: string) => Promise<void>;
  withdrawing?: boolean;
}) {
  const evmChains = (["Base", "Robinhood"] as const).filter((c) => mandate.chains.includes(c));
  const [address, setAddress] = useState<`0x${string}` | null>(null);
  const [balances, setBalances] = useState<Partial<Record<EvmChain, EvmBalances>>>({});
  const [chainErrors, setChainErrors] = useState<Partial<Record<EvmChain, string>>>({});
  const [loading, setLoading] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const [withdrawChain, setWithdrawChain] = useState<EvmChain | null>(null);
  const [wdAmount, setWdAmount] = useState("");
  const [wdRecipient, setWdRecipient] = useState("");
  const [wdError, setWdError] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (CONFIG.contractId) {
        const addr = mandateAddress(CONFIG.network, CONFIG.contractId, mandate.id);
        setAddress(addr);
      }
    } catch (e) {
      console.error("Failed to derive EVM address:", e);
    }
  }, [mandate.id]);

  const loadBalances = useCallback(
    async (addr: `0x${string}`) => {
      if (evmChains.length === 0) return;
      setLoading(true);
      setChainErrors({});
      const nextBalances: Partial<Record<EvmChain, EvmBalances>> = {};
      const nextErrors: Partial<Record<EvmChain, string>> = {};
      await Promise.all(
        evmChains.map(async (chain) => {
          try {
            nextBalances[chain] = await fetchEvmBalances(chain, addr);
          } catch (e) {
            nextErrors[chain] = e instanceof Error ? e.message : `Could not fetch ${chain} balances`;
          }
        })
      );
      setBalances(nextBalances);
      setChainErrors(nextErrors);
      setLoading(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mandate.chains.join(",")]
  );

  useEffect(() => {
    if (address && evmChains.length > 0) {
      loadBalances(address);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, loadBalances]);

  const copy = async () => {
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const ethPrice = useEthPrice();

  if (evmChains.length === 0) return null;

  const expiredOrRevoked = mandate.state === "Revoked" || Date.now() >= Number(BigInt(mandate.expires_at) / 1_000_000n);
  const usd = (n: number) => `≈ ${n.toLocaleString("en-US", { style: "currency", currency: "USD" })}`;

  const title =
    evmChains.length === 2
      ? "EVM account (Base & Robinhood)"
      : `${CHAIN_META[evmChains[0]].name} account (EVM)`;

  const intro =
    evmChains.length === 2
      ? "The MPC signer controls this shared EVM address on Base Sepolia and Robinhood Chain testnet. Fund each network with its testnet stablecoin and a little ETH for gas."
      : `The MPC signer controls this ${CHAIN_META[evmChains[0]].network} address for this rule. Fund it with testnet ${CHAIN_META[evmChains[0]].token} and a little ETH for gas.`;

  const withdrawHandler = (chain: EvmChain) => {
    if (onWithdrawEvm) return (amount: string, recipient: string) => onWithdrawEvm(chain, amount, recipient);
    if (chain === "Base" && onWithdrawBase) return onWithdrawBase;
    return null;
  };

  return (
    <Card className="p-5 sm:p-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <Label>{title}</Label>
        <button
          type="button"
          onClick={() => address && loadBalances(address)}
          disabled={loading || !address}
          className="text-xs text-mute hover:text-ink dark:hover:text-white transition-colors"
        >
          {loading ? "Checking…" : "Refresh"}
        </button>
      </div>

      <p className="text-xs sm:text-[14px] leading-relaxed text-mute">{intro}</p>

      {address ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-line bg-paper p-3 dark:border-dark-border dark:bg-dark-bg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-xs text-mute">Deposit address</span>
              <div className="flex flex-wrap items-center gap-3">
                {evmChains.map((c) => (
                  <a
                    key={c}
                    href={CHAIN_META[c].explorerAddress(address)}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-accent hover:underline dark:text-accent-dark"
                  >
                    {CHAIN_META[c].explorerName} ↗
                  </a>
                ))}
              </div>
            </div>
            <p className="mt-1 break-all font-mono text-[13px] font-medium leading-relaxed">{address}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Btn size="sm" variant="outline" onClick={copy}>
              {copied ? "Copied" : "Copy address"}
            </Btn>
            <Btn size="sm" variant="outline" onClick={() => setShowQr((v) => !v)}>
              {showQr ? "Hide QR" : "Show QR"}
            </Btn>
          </div>

          {showQr && (
            <div className="mt-3 flex justify-center rounded-xl border border-line p-4 dark:border-dark-border bg-white dark:bg-dark-bg">
              <QrCode value={address} label="EVM deposit address" />
            </div>
          )}

          {evmChains.map((chain) => {
            const meta = CHAIN_META[chain];
            const b = balances[chain];
            const errMsg = chainErrors[chain];
            const hasToken = b && b.rawToken > 0n;
            const needsGas = b && b.rawEth < 1_000_000_000_000_000n;
            const doWithdraw = withdrawHandler(chain);

            return (
              <div key={chain} className="space-y-3 pt-3 border-t border-line dark:border-dark-border">
                {evmChains.length > 1 && (
                  <p className="font-mono text-[11px] uppercase tracking-wider text-mute">{meta.network}</p>
                )}
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-[13px] text-mute">{meta.token} Balance</span>
                    <p className="font-mono text-[18px] font-semibold mt-0.5">
                      {b ? `${b.token} ${meta.token}` : loading ? "…" : "—"}
                    </p>
                    {b && <p className="text-[11px] text-mute">{usd(Number(b.token))}</p>}
                  </div>
                  <div>
                    <span className="text-[13px] text-mute">ETH Gas</span>
                    <p className="font-mono text-[18px] font-semibold mt-0.5">
                      {b ? `${b.eth} ETH` : loading ? "…" : "—"}
                    </p>
                    {b && ethPrice !== null && <p className="text-[11px] text-mute">{usd(Number(b.eth) * ethPrice)}</p>}
                  </div>
                </div>

                {needsGas && (
                  <Notice tone="warn" title={`Low gas balance on ${meta.name}`}>
                    <p className="text-xs leading-relaxed">
                      This address holds under 0.001 {meta.network} ETH. Payments may stall until you send a little testnet ETH to pay for the ERC-20 transfer gas.
                    </p>
                  </Notice>
                )}

                {errMsg && <p className="text-xs text-bad">{errMsg}</p>}

                {isOwner && expiredOrRevoked && hasToken && doWithdraw && (
                  <div className="pt-2">
                    {withdrawChain !== chain ? (
                      <Btn
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setWithdrawChain(chain);
                          setWdAmount(b.token);
                          setWdError(null);
                        }}
                      >
                        Withdraw remaining {meta.token}
                      </Btn>
                    ) : (
                      <div className="space-y-3 pt-1">
                        <p className="text-xs text-mute font-medium">
                          Reclaim {meta.token} to your {meta.name} wallet
                        </p>
                        <input
                          type="text"
                          placeholder="Destination 0x... address"
                          value={wdRecipient}
                          onChange={(e) => setWdRecipient(e.target.value.trim())}
                          className="w-full rounded-lg border border-line bg-paper px-3 py-1.5 font-mono text-xs outline-none dark:border-dark-border dark:bg-dark-bg"
                        />
                        <input
                          type="text"
                          placeholder={`Amount in ${meta.token}`}
                          value={wdAmount}
                          onChange={(e) => setWdAmount(e.target.value.trim())}
                          className="w-full rounded-lg border border-line bg-paper px-3 py-1.5 font-mono text-xs outline-none dark:border-dark-border dark:bg-dark-bg"
                        />
                        {wdError && <p className="text-xs text-bad">{wdError}</p>}
                        <div className="flex gap-2">
                          <Btn
                            size="sm"
                            busy={withdrawing}
                            disabled={!wdRecipient || !wdAmount}
                            onClick={async () => {
                              setWdError(null);
                              if (!/^0x[0-9a-fA-F]{40}$/.test(wdRecipient)) {
                                setWdError("Invalid EVM address");
                                return;
                              }
                              try {
                                await doWithdraw(wdAmount, wdRecipient);
                                setWithdrawChain(null);
                              } catch (err: unknown) {
                                setWdError(err instanceof Error ? err.message : "Withdrawal failed");
                              }
                            }}
                          >
                            Withdraw
                          </Btn>
                          <Btn size="sm" variant="outline" onClick={() => setWithdrawChain(null)}>
                            Cancel
                          </Btn>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-xs text-mute">Calculating derived address…</p>
      )}
    </Card>
  );
}
