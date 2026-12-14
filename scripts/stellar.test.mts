import assert from "node:assert/strict";
import {
  validateMandate,
  evaluatePayment,
  remaining,
  createMandateInvocation,
  proposePaymentInvocation,
  approvePaymentInvocation,
  revokeInvocation,
  depositInvocation,
  withdrawUnspentInvocation,
  StellarPolicyError,
  type StellarMandate,
} from "../lib/stellar/mandate.ts";
import { STELLAR, stellarEnabled } from "../lib/stellar/config.ts";

// visible testnet rail by default; NEXT_PUBLIC_STELLAR_ENABLED=false hides it
assert.equal(stellarEnabled(), process.env.NEXT_PUBLIC_STELLAR_ENABLED !== "false");
assert.equal(STELLAR.network, "testnet");
assert.match(STELLAR.policyContract, /^C[A-Z2-7]{55}$/);

const now = 1_800_000_000;
const mandate: StellarMandate = {
  owner: "GOWNER",
  agent: "GAGENT",
  asset: STELLAR.nativeAsset,
  perTxCap: 100n,
  totalCap: 250n,
  payees: ["GPAYEE"],
  expiry: now + 3600,
  reviewThreshold: 50n,
  spent: 40n,
  revoked: false,
  escrow: 210n,
};

assert.deepEqual(validateMandate(mandate, now), { ok: true });
assert.deepEqual(validateMandate({ ...mandate, perTxCap: 0n }, now), {
  ok: false,
  error: "InvalidCap",
});
assert.deepEqual(validateMandate({ ...mandate, perTxCap: 251n }, now), {
  ok: false,
  error: "InvalidCap",
});
assert.deepEqual(validateMandate({ ...mandate, expiry: now }, now), {
  ok: false,
  error: "InvalidExpiry",
});
assert.deepEqual(validateMandate({ ...mandate, payees: [] }, now), {
  ok: false,
  error: "NoPayees",
});
assert.deepEqual(
  validateMandate({ ...mandate, payees: Array(21).fill("GPAYEE") }, now),
  { ok: false, error: "TooManyPayees" },
);

// within caps and under review threshold
assert.deepEqual(evaluatePayment(mandate, "GPAYEE", 40n, now), { ok: true });
// over per-tx cap (contract checks this before review threshold)
assert.deepEqual(evaluatePayment(mandate, "GPAYEE", 101n, now), {
  ok: false,
  error: "OverPerTxCap",
});
// over total cap: spent 40 + 100 <= 250 ok, spent 200 + 100 > 250 blocked
assert.deepEqual(
  evaluatePayment({ ...mandate, spent: 200n, reviewThreshold: 0n }, "GPAYEE", 100n, now),
  { ok: false, error: "OverTotalCap" },
);
// wrong payee
assert.deepEqual(evaluatePayment(mandate, "GSTRANGER", 10n, now), {
  ok: false,
  error: "PayeeNotAllowed",
});
// over review threshold needs exact one-time approval
assert.deepEqual(evaluatePayment(mandate, "GPAYEE", 80n, now), {
  ok: false,
  error: "NeedsReview",
});
assert.deepEqual(
  evaluatePayment(mandate, "GPAYEE", 80n, now, { payee: "GPAYEE", amount: 79n }),
  { ok: false, error: "NeedsReview" },
);
assert.deepEqual(
  evaluatePayment(mandate, "GPAYEE", 80n, now, { payee: "GPAYEE", amount: 80n }),
  { ok: true },
);
// revoked and expired win over everything else, in contract order
assert.deepEqual(
  evaluatePayment({ ...mandate, revoked: true }, "GPAYEE", 10n, now),
  { ok: false, error: "Revoked" },
);
assert.deepEqual(evaluatePayment(mandate, "GPAYEE", 10n, mandate.expiry), {
  ok: false,
  error: "Expired",
});
assert.deepEqual(evaluatePayment(mandate, "GPAYEE", 0n, now), {
  ok: false,
  error: "InvalidAmount",
});
assert.equal(remaining(mandate), 210n);

// escrow is per mandate: within every cap but beyond this mandate's own
// escrow is blocked (contract checks it last), and an unfunded mandate
// pays nothing
assert.equal(StellarPolicyError.InsufficientEscrow, 14);
assert.deepEqual(evaluatePayment({ ...mandate, escrow: 30n }, "GPAYEE", 40n, now), {
  ok: false,
  error: "InsufficientEscrow",
});
assert.deepEqual(evaluatePayment({ ...mandate, escrow: 0n }, "GPAYEE", 1n, now), {
  ok: false,
  error: "InsufficientEscrow",
});
assert.deepEqual(evaluatePayment({ ...mandate, escrow: 40n }, "GPAYEE", 40n, now), { ok: true });
// review/payee errors still win over escrow, in contract order
assert.deepEqual(evaluatePayment({ ...mandate, escrow: 0n }, "GSTRANGER", 10n, now), {
  ok: false,
  error: "PayeeNotAllowed",
});

// invocation builders carry exact contract method/arg names and signer
const create = createMandateInvocation(STELLAR.policyContract, mandate);
assert.equal(create.method, "create_mandate");
assert.equal(create.signer, "owner");
assert.equal(create.args.per_tx_cap, "100");
assert.deepEqual(create.args.payees, ["GPAYEE"]);
const propose = proposePaymentInvocation(STELLAR.policyContract, 0, "GPAYEE", 40n);
assert.equal(propose.method, "propose_payment");
assert.equal(propose.signer, "agent");
assert.equal(propose.args.amount, "40");
assert.equal(approvePaymentInvocation(STELLAR.policyContract, 0, "GPAYEE", 80n).signer, "owner");
assert.equal(revokeInvocation(STELLAR.policyContract, 0).method, "revoke");
const dep = depositInvocation(STELLAR.policyContract, 3, 250n);
assert.equal(dep.method, "deposit");
assert.equal(dep.signer, "owner");
assert.deepEqual(dep.args, { mandate_id: 3, amount: "250" });
const wd = withdrawUnspentInvocation(STELLAR.policyContract, 3, 10n);
assert.equal(wd.method, "withdraw_unspent");
assert.equal(wd.signer, "owner");

console.log("stellar tests passed");
