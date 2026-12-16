export const CONFIG = {
  network: "testnet" as const,
  contractId: process.env.NEXT_PUBLIC_BRIDLE_CONTRACT ?? "",
  /** The claim-links contract. Until it is deployed, links are made on the rules contract as before. */
  linksContract: process.env.NEXT_PUBLIC_BRIDLE_LINKS_CONTRACT || "links.bridle.testnet",
  rpc: process.env.NEXT_PUBLIC_NEAR_RPC ?? "https://test.rpc.fastnear.com",
  /** Tried after `rpc` when it is rate limited or down. */
  rpcFallbacks: [process.env.NEXT_PUBLIC_NEAR_RPC_FALLBACK ?? "https://rpc.testnet.near.org"].filter(Boolean),
  baseRpc: process.env.NEXT_PUBLIC_BASE_RPC ?? "https://sepolia.base.org",
  baseUsdc: "0x036cbd53842c5426634e7929541ec2318f3dcf7e" as `0x${string}`,
  robinhoodRpc: process.env.NEXT_PUBLIC_ROBINHOOD_RPC ?? "https://rpc.testnet.chain.robinhood.com",
  robinhoodUsdg: "0x7E955252E15c84f5768B83c41a71F9eba181802F" as `0x${string}`,
  explorer: process.env.NEXT_PUBLIC_EXPLORER ?? "https://testnet.nearblocks.io",
  /** How often live views refresh, in ms. */
  pollMs: 8000,
};

/** Networks offered in the app. Solana is planned and not offered yet. */
export const CHAINS = ["Base", "Robinhood", "Near"] as const;
export const ASSET = { symbol: "USDC", decimals: 6 } as const;

export const CHAIN_EXPLORER: Record<string, (hash: string) => string> = {
  Base: (h) => `https://sepolia.basescan.org/tx/${h}`,
  Robinhood: (h) => `https://explorer.testnet.chain.robinhood.com/tx/${h}`,
  Solana: (h) => `https://explorer.solana.com/tx/${h}?cluster=devnet`,
};
