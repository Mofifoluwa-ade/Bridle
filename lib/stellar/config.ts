/**
 * Stellar (Soroban) rail — visible by default on testnet.
 *
 * Bridle's policy core stays on NEAR; Stellar is an execution rail where
 * the `bridle_policy` Soroban contract enforces the same mandate rules
 * on-chain (caps, payee allowlist, expiry, review threshold, revoke).
 * Stellar is offered in the app as a testnet rail; set NEXT_PUBLIC_STELLAR_ENABLED=false to hide it. Signing/submission from the app uses Freighter + Soroban RPC when a wallet is present (lib/stellar/wallet.ts, sdk.ts); otherwise the UI validates/previews and the owner signs via CLI.
 *
 * Testnet only. The paid-endpoint leg is a plain Stellar Asset Contract
 * (SAC) transfer through the policy contract — not a live x402
 * facilitator integration. Do not claim otherwise in UI copy.
 */
export const STELLAR = {
  enabled: process.env.NEXT_PUBLIC_STELLAR_ENABLED !== "false",
  network: "testnet" as const,
  networkPassphrase: "Test SDF Network ; September 2015",
  // `||`, not `??`: .env.example ships these keys blank, and a blank value
  // must fall back to the default rather than become an empty URL/id.
  rpc:
    process.env.NEXT_PUBLIC_STELLAR_RPC ||
    "https://soroban-testnet.stellar.org",
  horizon:
    process.env.NEXT_PUBLIC_STELLAR_HORIZON ||
    "https://horizon-testnet.stellar.org",
  /**
   * bridle_policy deployment. This fallback is the FIRST deployment
   * (pooled escrow, no `deposit`), which is superseded: replace it with the
   * redeployed per-mandate-escrow contract id (or set the env var).
   */
  policyContract:
    process.env.NEXT_PUBLIC_STELLAR_POLICY_CONTRACT ||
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
