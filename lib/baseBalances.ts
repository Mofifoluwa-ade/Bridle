import { CONFIG } from "./config";

export type EvmChain = "Base" | "Robinhood";

export type EvmBalances = {
  eth: string;
  token: string;
  rawEth: bigint;
  rawToken: bigint;
};

export type BaseBalances = {
  eth: string;
  usdc: string;
  rawEth: bigint;
  rawUsdc: bigint;
};

const EVM_CHAIN_CONFIG: Record<EvmChain, { rpc: string; token: `0x${string}`; label: string }> = {
  Base: { rpc: CONFIG.baseRpc, token: CONFIG.baseUsdc, label: "Base" },
  Robinhood: { rpc: CONFIG.robinhoodRpc, token: CONFIG.robinhoodUsdg, label: "Robinhood" },
};

/** Query an EVM testnet RPC for live native ETH and stablecoin (USDC/USDG) balances. */
export async function fetchEvmBalances(chain: EvmChain, address: `0x${string}`): Promise<EvmBalances> {
  const { rpc, token, label } = EVM_CHAIN_CONFIG[chain];
  const cleanAddr = address.toLowerCase().replace(/^0x/, "");

  const getBalReq = {
    jsonrpc: "2.0",
    id: 1,
    method: "eth_getBalance",
    params: [address, "latest"],
  };

  const data = "0x70a08231" + cleanAddr.padStart(64, "0");
  const callReq = {
    jsonrpc: "2.0",
    id: 2,
    method: "eth_call",
    params: [{ to: token, data }, "latest"],
  };

  const res = await fetch(rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify([getBalReq, callReq]),
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) throw new Error(`${label} RPC returned ${res.status}`);
  const results = (await res.json()) as { id: number; result?: string; error?: { message?: string } }[];
  const pick = (id: number, what: string) => {
    const r = Array.isArray(results) ? results.find((x) => x.id === id) : undefined;
    if (!r || r.error || typeof r.result !== "string" || !/^0x[0-9a-fA-F]*$/.test(r.result)) {
      throw new Error(`${label} RPC could not read ${what}`);
    }
    return r.result === "0x" ? "0x0" : r.result;
  };
  const ethHex = pick(1, "native balance");
  const tokenHex = pick(2, "token balance");

  const rawEth = BigInt(ethHex);
  const rawToken = BigInt(tokenHex);

  return {
    eth: (Number(rawEth) / 1e18).toFixed(4),
    token: (Number(rawToken) / 1e6).toFixed(2),
    rawEth,
    rawToken,
  };
}

/** Query Base Sepolia RPC for live ETH and USDC balances. */
export async function fetchBaseBalances(address: `0x${string}`): Promise<BaseBalances> {
  const b = await fetchEvmBalances("Base", address);
  return {
    eth: b.eth,
    usdc: b.token,
    rawEth: b.rawEth,
    rawUsdc: b.rawToken,
  };
}
