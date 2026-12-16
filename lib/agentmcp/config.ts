// Generated from mcp/src/config.ts by scripts/sync-mcp.mjs. Do not edit here.
export type Config = {
  contractId: string;
  rpc: string;
  explorer: string;
  agentAccount: string | null;
  agentKey: string | null;
};

/** Read settings from the environment. Only the contract is required; the key enables propose_payment. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const contractId = (env.BRIDLE_CONTRACT ?? "").trim();
  if (!contractId) {
    throw new Error("BRIDLE_CONTRACT is not set. Set it to the NEAR account the Bridle contract is deployed to.");
  }
  return {
    contractId,
    rpc: (env.BRIDLE_RPC ?? "https://test.rpc.fastnear.com").trim(),
    explorer: (env.BRIDLE_EXPLORER ?? "https://testnet.nearblocks.io").trim(),
    agentAccount: (env.BRIDLE_AGENT_ACCOUNT ?? "").trim() || null,
    agentKey: (env.BRIDLE_AGENT_KEY ?? "").trim() || null,
  };
}

export type StellarConfig = {
  contract?: string;
  rpc?: string;
  secret: string | null;
  /** True when any Stellar setting was given, so a Stellar-only agent can run without BRIDLE_CONTRACT. */
  configured: boolean;
};

/** Stellar settings. All optional: without a secret the Stellar tools read and dry-run only. */
export function loadStellarConfig(env: NodeJS.ProcessEnv = process.env): StellarConfig {
  const contract = (env.BRIDLE_STELLAR_CONTRACT ?? "").trim() || undefined;
  const rpc = (env.BRIDLE_STELLAR_RPC ?? "").trim() || undefined;
  const secret = (env.BRIDLE_STELLAR_AGENT_SECRET ?? "").trim() || null;
  if (secret && !/^S[A-Z2-7]{55}$/.test(secret)) {
    throw new Error("BRIDLE_STELLAR_AGENT_SECRET is not a Stellar secret seed (S..., 56 characters).");
  }
  return { contract, rpc, secret, configured: Boolean(contract || rpc || secret) };
}
