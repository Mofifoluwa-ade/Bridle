/**
 * Stellar (Soroban) rail — feature-flagged OFF by default.
 *
 * Bridle's policy core stays on NEAR; Stellar is an execution rail where
 * the `bridle_policy` Soroban contract enforces the same mandate rules
 * on-chain (caps, payee allowlist, expiry, review threshold, revoke).
 * Nothing in the app offers Stellar until NEXT_PUBLIC_STELLAR_ENABLED=true.
 *
 * Testnet only. The paid-endpoint leg is a plain Stellar Asset Contract
 * (SAC) transfer through the policy contract — not a live x402
 * facilitator integration. Do not claim otherwise in UI copy.
 */
export const STELLAR = {
  enabled: process.env.NEXT_PUBLIC_STELLAR_ENABLED === "true",
  network: "testnet" as const,
  networkPassphrase: "Test SDF Network ; September 2015",
  rpc:
    process.env.NEXT_PUBLIC_STELLAR_RPC ??
    "https://soroban-testnet.stellar.org",
  horizon:
    process.env.NEXT_PUBLIC_STELLAR_HORIZON ??
    "https://horizon-testnet.stellar.org",
  /** bridle_policy deployment (Stellar Hacks testnet, 14 Dec 2026). */
  policyContract:
    process.env.NEXT_PUBLIC_STELLAR_POLICY_CONTRACT ??
    "CDEG2CHCISCL4VL3DO4ANBV6PWOTN3WNGA3EVYWBKXBYPPJZKUCHJELN",
  /** Native XLM SAC on testnet. */
  nativeAsset:
    "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  explorerTx: (hash: string) =>
    `https://stellar.expert/explorer/testnet/tx/${hash}`,
} as const;

export function stellarEnabled(): boolean {
  return STELLAR.enabled;
}
