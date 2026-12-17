import assert from "node:assert/strict";
import { spendableStroops, overSpendMessage, FEE_ROOM } from "../lib/stellar/spendable.ts";

const acct = (balance: string, extra: Record<string, unknown> = {}) => ({
  balances: [{ asset_type: "native", balance, selling_liabilities: "0.0000000" }],
  subentry_count: 0,
  ...extra,
});

// The failed send: exactly 2 XLM in a plain account. 1 XLM stays locked, and the fee comes out first.
assert.equal(spendableStroops(acct("2.0000000")), 10_000_000n - FEE_ROOM);
assert.ok(spendableStroops(acct("2.0000000")) < 10_000_000n);

// Each subentry and sponsored entry locks another 0.5 XLM; sponsored-for-me entries unlock it.
assert.equal(spendableStroops(acct("10.0000000", { subentry_count: 2 })), 80_000_000n - FEE_ROOM);
assert.equal(spendableStroops(acct("10.0000000", { num_sponsoring: 1, num_sponsored: 1 })), 90_000_000n - FEE_ROOM);

// Selling liabilities are not spendable.
assert.equal(spendableStroops({ balances: [{ asset_type: "native", balance: "10.0000000", selling_liabilities: "3.0000000" }], subentry_count: 0 }), 60_000_000n - FEE_ROOM);

// Never negative.
assert.equal(spendableStroops(acct("1.0000000")), 0n);
assert.equal(spendableStroops({ balances: [], subentry_count: 0 }), 0n);

// Plain words, with the most that can go.
assert.equal(overSpendMessage(acct("2.0000000"), 10_000_000n), "You can send at most 0.99 XLM from this account. Stellar keeps 1 XLM in every account, plus a little for the network fee. Nothing was sent.");
assert.equal(overSpendMessage(acct("2.0000000"), 5_000_000n), null);
assert.equal(overSpendMessage(acct("1.0000000"), 1n), "This account has no XLM free to send. Stellar keeps 1 XLM in every account, plus a little for the network fee. Nothing was sent.");

// A claim link's 2 XLM deposit leaves too: the most quoted is what can be typed in.
assert.equal(overSpendMessage(acct("5.0000000"), 20_000_000n, 20_000_000n), "You can send at most 1.99 XLM from this account. Stellar keeps 1 XLM in every account, plus a little for the network fee. Nothing was sent.");
assert.equal(overSpendMessage(acct("5.0000000"), 19_900_000n, 20_000_000n), null);

console.log("stellar spendable: ok");

{
  const { nativeOutflow } = await import("../lib/stellar/spendable.ts");
  const { transferInvocation, depositInvocation, proposePaymentInvocation } = await import("../lib/stellar/mandate.ts");
  const A = "GA2POIXAR2WZKJDLYFHXCVAKUTIQNQKTF2XZIILVSLX6NWZPESA5NYFF";
  assert.equal(nativeOutflow(transferInvocation("XLM", A, A, 7n), "XLM", "POLICY"), 7n);
  assert.equal(nativeOutflow(transferInvocation("OTHER", A, A, 7n), "XLM", "POLICY"), null);
  assert.equal(nativeOutflow(depositInvocation("POLICY", 1, 9n), "XLM", "POLICY"), 9n);
  assert.equal(nativeOutflow(proposePaymentInvocation("POLICY", 1, A, 9n), "XLM", "POLICY"), null);
  console.log("stellar outflow: ok");
}
