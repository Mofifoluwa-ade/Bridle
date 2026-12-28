export type ElysiumNetwork = "testnet" | "mainnet";

const NETWORK: ElysiumNetwork =
  process.env.NEXT_PUBLIC_ELYSIUM_NETWORK === "mainnet" ? "mainnet" : "testnet";

const DEFAULTS = {
  testnet: {
    chainId: 99801,
    chainIdHex: "0x185d9",
    name: "Elysium Testnet",
    rpc: "https://testnet-rpc.elysium.kinetiq.xyz",
    explorer: "https://elysium.kinetiq.xyz/testnet-explorer",
    nativeSymbol: "HYPE",
  },
  mainnet: {
    chainId: 99901,
    chainIdHex: "0x1863d",
    name: "Elysium Mainnet",
    rpc: "https://rpc.elysium.kinetiq.xyz",
    explorer: "https://elysium.kinetiq.xyz",
    nativeSymbol: "HYPE",
  },
}[NETWORK];

export const ELYSIUM = {
  enabled: process.env.NEXT_PUBLIC_ELYSIUM_ENABLED !== "false",
  network: NETWORK,
  chainId: DEFAULTS.chainId,
  chainIdHex: DEFAULTS.chainIdHex,
  name: DEFAULTS.name,
  rpc: process.env.NEXT_PUBLIC_ELYSIUM_RPC?.trim() || DEFAULTS.rpc,
  explorer: process.env.NEXT_PUBLIC_ELYSIUM_EXPLORER?.trim() || DEFAULTS.explorer,
  nativeSymbol: DEFAULTS.nativeSymbol,
  vaultContract: (process.env.NEXT_PUBLIC_ELYSIUM_VAULT_CONTRACT?.trim() || "") as `0x${string}` | "",
  tokenAddress: (process.env.NEXT_PUBLIC_ELYSIUM_TOKEN?.trim() || "") as `0x${string}` | "",
  tokenSymbol: process.env.NEXT_PUBLIC_ELYSIUM_TOKEN_SYMBOL?.trim() || "USDC",
  tokenDecimals: Number(process.env.NEXT_PUBLIC_ELYSIUM_TOKEN_DECIMALS || "6"),
} as const;

export const elysiumConfigured = (): boolean => Boolean(ELYSIUM.vaultContract);

export const elysiumTxUrl = (hash: string) => `${ELYSIUM.explorer}/tx/${hash}`;
export const elysiumAddrUrl = (addr: string) => `${ELYSIUM.explorer}/address/${addr}`;
