/**
 * Stellar (Soroban) rail — visible by default on testnet.
 *
 * Bridle's policy core stays on NEAR; Stellar is an execution rail where
 * the `bridle_policy` Soroban contract enforces the same mandate rules
 * on-chain (caps, payee allowlist, expiry, review threshold, revoke).
 * Stellar is offered in the app as a testnet rail; set NEXT_PUBLIC_STELLAR_ENABLED=false to hide it. Signing/submission from the app uses Stellar Wallets Kit + Soroban RPC when a wallet is present (lib/stellar/wallet.ts, sdk.ts); otherwise the UI validates/previews and the owner signs via CLI.
 *
 * Testnet only. The paid-endpoint leg is a plain Stellar Asset Contract
 * (SAC) transfer through the policy contract — not a live x402
 * facilitator integration. Do not claim otherwise in UI copy.
 */
/**
 * The live bridle_policy deployment, version 2: per-rule escrow, admin pause
 * and upgrade, fees and watchers. Deployed 16 Dec 2026 from the Stellar
 * deployer account, which is its admin. Later code changes go through
 * `upgrade`, so this id stays fixed.
 */
export const POLICY_CONTRACT = "CCZRQSU3XTSUMBQSOMHYRJOEW5VCL5XR3OWWUM4A237ZDSW5HFL5IQHM";

/** Version 1 (15 Dec 2026), retired. Its rules can still be revoked and withdrawn on chain. */
export const RETIRED_POLICY_CONTRACT = "CDJA762DJFS2QSP3634CTGHCC6NGLXZKZE5WFCQUH4PTQXEVSHQOORJZ";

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
  /** bridle_policy deployment (per-rule escrow). */
  policyContract:
    process.env.NEXT_PUBLIC_STELLAR_POLICY_CONTRACT ||
    POLICY_CONTRACT,
  /** Native XLM SAC on testnet. */
  nativeAsset:
    "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  explorerTx: (hash: string) =>
    `https://stellar.expert/explorer/testnet/tx/${hash}`,
  explorerContract: (id: string) =>
    `https://stellar.expert/explorer/testnet/contract/${id}`,
  explorerAccount: (id: string) =>
    `https://stellar.expert/explorer/testnet/account/${id}`,
} as const;

export function stellarEnabled(): boolean {
  return STELLAR.enabled;
}
