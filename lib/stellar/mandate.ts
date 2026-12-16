/**
 * TypeScript mirror of the `bridle_policy` Soroban contract
 * (github.com/Mofifoluwa-ade/bridle-stellar).
 *
 * The contract is the source of truth: every rule is re-checked
 * on-chain in `propose_payment` and violations revert. This module
 * exists so the app/executor can validate and preview a payment
 * before asking anyone to sign, and can build the exact contract
 * invocation to submit. It never moves funds by itself — a signer
 * (owner/agent wallet or executor key) submits the invocation.
 *
 * Amounts are i128 base units (stroops for XLM SAC) as bigint.
 */

export const MAX_PAYEES = 20;

/** Contract error codes, matching `Error` in bridle_policy/src/lib.rs. */
export const StellarPolicyError = {
  MandateNotFound: 1,
  InvalidCap: 2,
  InvalidExpiry: 3,
  NoPayees: 4,
  TooManyPayees: 5,
  Revoked: 6,
  Expired: 7,
  InvalidAmount: 8,
  OverPerTxCap: 9,
  OverTotalCap: 10,
  PayeeNotAllowed: 11,
  NeedsReview: 12,
  NotOwner: 13,
  InsufficientEscrow: 14,
  Paused: 15,
  NoPendingAdmin: 16,
  Frozen: 17,
  NotWatcher: 18,
  InvalidFee: 19,
  InvalidWatchers: 20,
} as const;
export type StellarPolicyErrorName = keyof typeof StellarPolicyError;

export interface StellarMandateInput {
  owner: string;
  agent: string;
  /** SAC contract id of the asset (e.g. native XLM SAC). */
  asset: string;
  perTxCap: bigint;
  totalCap: bigint;
  payees: string[];
  /** Unix seconds; mandate dies at this timestamp. */
  expiry: number;
  /** Payments strictly above this need one-time owner approval. 0 = off. */
  reviewThreshold: bigint;
}

export interface StellarMandate extends StellarMandateInput {
  spent: bigint;
  revoked: boolean;
  /**
   * Funds escrowed for this mandate only (deposits minus payments and
   * withdrawals). The contract pays and withdraws from this, never from
   * other mandates' deposits.
   */
  escrow: bigint;
}

export interface StellarApproval {
  payee: string;
  amount: bigint;
}

export type Validation =
  | { ok: true }
  | { ok: false; error: StellarPolicyErrorName };

const fail = (error: StellarPolicyErrorName): Validation => ({
  ok: false,
  error,
});

/** Mirror of `create_mandate` parameter checks. */
export function validateMandate(
  input: StellarMandateInput,
  nowSeconds: number,
): Validation {
  if (
    input.perTxCap <= 0n ||
    input.totalCap <= 0n ||
    input.perTxCap > input.totalCap ||
    input.reviewThreshold < 0n
  ) {
    return fail("InvalidCap");
  }
  if (input.expiry <= nowSeconds) return fail("InvalidExpiry");
  if (input.payees.length === 0) return fail("NoPayees");
  if (input.payees.length > MAX_PAYEES) return fail("TooManyPayees");
  return { ok: true };
}

/**
 * Mirror of `propose_payment` checks, in contract order.
 * `approval` is the stored one-time owner approval, if any; a matching
 * approval is consumed on-chain, so callers must not reuse it.
 */
export function evaluatePayment(
  mandate: StellarMandate,
  payee: string,
  amount: bigint,
  nowSeconds: number,
  approval?: StellarApproval | null,
): Validation {
  if (mandate.revoked) return fail("Revoked");
  if (nowSeconds >= mandate.expiry) return fail("Expired");
  if (amount <= 0n) return fail("InvalidAmount");
  if (amount > mandate.perTxCap) return fail("OverPerTxCap");
  if (mandate.spent + amount > mandate.totalCap) {
    return fail("OverTotalCap");
  }
  if (!mandate.payees.includes(payee)) return fail("PayeeNotAllowed");
  if (mandate.reviewThreshold > 0n && amount > mandate.reviewThreshold) {
    if (!approval || approval.payee !== payee || approval.amount !== amount) {
      return fail("NeedsReview");
    }
  }
  if (amount > mandate.escrow) return fail("InsufficientEscrow");
  return { ok: true };
}

export function remaining(mandate: StellarMandate): bigint {
  return mandate.totalCap - mandate.spent;
}

/**
 * A Soroban contract invocation ready for a signer/transport to submit.
 * Args are named exactly as in the contract so a transport layer
 * (stellar-sdk, CLI, wallet) can encode them without guessing.
 */
export interface StellarInvocation {
  contractId: string;
  method:
    | "create_mandate"
    | "deposit"
    | "propose_payment"
    | "approve_payment"
    | "revoke"
    | "withdraw_unspent"
    | "get_mandate"
    | "remaining"
    | "escrow"
    | "set_watchers"
    | "freeze"
    | "unfreeze"
    | "transfer";
  args: Record<string, string | number | string[]>;
  /** Who must authorize (require_auth in the contract). */
  signer: "owner" | "agent" | "watcher" | "sender" | "none";
}

export function createMandateInvocation(
  contractId: string,
  input: StellarMandateInput,
): StellarInvocation {
  return {
    contractId,
    method: "create_mandate",
    signer: "owner",
    args: {
      owner: input.owner,
      agent: input.agent,
      asset: input.asset,
      per_tx_cap: input.perTxCap.toString(),
      total_cap: input.totalCap.toString(),
      payees: [...input.payees],
      expiry: input.expiry,
      review_threshold: input.reviewThreshold.toString(),
    },
  };
}

/** Owner moves `amount` from their account into this mandate's escrow. */
export function depositInvocation(
  contractId: string,
  mandateId: number,
  amount: bigint,
): StellarInvocation {
  return {
    contractId,
    method: "deposit",
    signer: "owner",
    args: { mandate_id: mandateId, amount: amount.toString() },
  };
}

export function proposePaymentInvocation(
  contractId: string,
  mandateId: number,
  payee: string,
  amount: bigint,
): StellarInvocation {
  return {
    contractId,
    method: "propose_payment",
    signer: "agent",
    args: { mandate_id: mandateId, payee, amount: amount.toString() },
  };
}

export function approvePaymentInvocation(
  contractId: string,
  mandateId: number,
  payee: string,
  amount: bigint,
): StellarInvocation {
  return {
    contractId,
    method: "approve_payment",
    signer: "owner",
    args: { mandate_id: mandateId, payee, amount: amount.toString() },
  };
}

export function revokeInvocation(
  contractId: string,
  mandateId: number,
): StellarInvocation {
  return {
    contractId,
    method: "revoke",
    signer: "owner",
    args: { mandate_id: mandateId },
  };
}

export function withdrawUnspentInvocation(
  contractId: string,
  mandateId: number,
  amount: bigint,
): StellarInvocation {
  return {
    contractId,
    method: "withdraw_unspent",
    signer: "owner",
    args: { mandate_id: mandateId, amount: amount.toString() },
  };
}

/** Owner names up to 5 watchers who can freeze agent payments for `holdSecs`. Empty list removes them. */
export function setWatchersInvocation(
  contractId: string,
  mandateId: number,
  watchers: string[],
  holdSecs: number,
): StellarInvocation {
  return {
    contractId,
    method: "set_watchers",
    signer: "owner",
    args: { mandate_id: mandateId, watchers: [...watchers], hold_secs: holdSecs },
  };
}

/** A watcher stops agent payments for one hold time. */
export function freezeInvocation(contractId: string, mandateId: number, watcher: string): StellarInvocation {
  return { contractId, method: "freeze", signer: "watcher", args: { mandate_id: mandateId, watcher } };
}

/** Owner lifts a freeze early. */
export function unfreezeInvocation(contractId: string, mandateId: number): StellarInvocation {
  return { contractId, method: "unfreeze", signer: "owner", args: { mandate_id: mandateId } };
}

/** Limits the contract enforces on watchers. */
export const MAX_WATCHERS = 5;
export const MIN_HOLD_SECS = 60;
export const MAX_HOLD_SECS = 7 * 24 * 60 * 60;

/**
 * A plain token transfer on a Stellar Asset Contract (native XLM by default):
 * `transfer(from, to, amount)`. Used by Send and payment requests; no rule involved.
 */
export function transferInvocation(assetContract: string, from: string, to: string, amount: bigint): StellarInvocation {
  return {
    contractId: assetContract,
    method: "transfer",
    signer: "sender",
    args: { from, to, amount: amount.toString() },
  };
}
