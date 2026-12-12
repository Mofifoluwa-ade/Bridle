export type Config = {
  contractId: string;
  network: "testnet" | "mainnet";
  nearRpc: string;
  baseRpc: string;
  robinhoodRpc: string;
  executorAccount?: string;
  executorKey?: string;
  pollMs: number;
  /** Deposit attached to request_signature and forwarded to the Chain Signatures signer.
      Testnet needs 1 yoctoNEAR; mainnet charges a per-signature fee — set MPC_FEE_YOCTO. */
  mpcFeeYocto: bigint;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const contractId = env.BRIDLE_CONTRACT?.trim();
  if (!contractId) throw new Error("BRIDLE_CONTRACT is required (the Bridle contract account, e.g. bridle.testnet)");
  const network = env.NEAR_NETWORK === "mainnet" ? "mainnet" : "testnet";
  return {
    contractId,
    network,
    nearRpc: env.NEAR_RPC?.trim() || "https://test.rpc.fastnear.com",
    baseRpc: env.BASE_RPC?.trim() || "https://sepolia.base.org",
    robinhoodRpc: env.ROBINHOOD_RPC?.trim() || "https://rpc.testnet.chain.robinhood.com",
    executorAccount: env.EXECUTOR_ACCOUNT?.trim() || undefined,
    executorKey: env.EXECUTOR_KEY?.trim() || undefined,
    pollMs: Number(env.POLL_MS ?? 15000),
    mpcFeeYocto: parseMpcFee(env.MPC_FEE_YOCTO),
  };
}

function parseMpcFee(raw: string | undefined): bigint {
  if (raw === undefined || raw.trim() === "") return 1n;
  let fee: bigint;
  try {
    fee = BigInt(raw.trim());
  } catch {
    throw new Error("MPC_FEE_YOCTO must be an integer number of yoctoNEAR");
  }
  if (fee < 1n) throw new Error("MPC_FEE_YOCTO must be at least 1 (the signer call needs a deposit)");
  return fee;
}
