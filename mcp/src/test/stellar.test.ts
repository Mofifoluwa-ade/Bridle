import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkStellarPayment, formatXlm, parseXlm, ruleFromNative, stellarCheckPayment, stellarErrorName, stellarGetRule, stellarPay,
  StellarToolError, type StellarDeps, type StellarRule,
} from "../stellar.js";

const AGENT = "GBU2SQRGJ3UGKANUFYCRNTVSVBBSHBQ7GCR7JGWFUAVDGJCHD5GV7YM7";
const PAYEE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const OTHER = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
const NOW = 1_800_000_000;
const XLM = 10_000_000n;

const rule = (o: Partial<StellarRule> = {}): StellarRule => ({
  id: 2, owner: OTHER, agent: AGENT, asset: "C", perTxCap: 10n * XLM, totalCap: 50n * XLM, payees: [PAYEE],
  expiry: NOW + 3600, reviewThreshold: 0n, spent: 0n, revoked: false, escrow: 100n * XLM, feeBps: 0, frozenUntil: 0, ...o,
});
const verdict = (r: StellarRule, amount: bigint, o: object = {}) => {
  const v = checkStellarPayment(r, { payee: PAYEE, amount, nowSeconds: NOW, ...o });
  return v.outcome === "allowed" ? "allowed" : v.rule;
};

test("XLM parsing and formatting", () => {
  assert.equal(parseXlm("2.5"), 25_000_000n);
  assert.equal(parseXlm("0.0000001"), 1n);
  assert.equal(parseXlm("1.12345678"), null);
  assert.equal(parseXlm("-1"), null);
  assert.equal(formatXlm(25_000_000n), "2.5");
  assert.equal(formatXlm(100n * XLM), "100");
});

test("checks follow the contract's order", () => {
  assert.equal(verdict(rule(), 5n * XLM), "allowed");
  assert.equal(verdict(rule(), 5n * XLM, { paused: true }), "Paused");
  assert.equal(verdict(rule({ revoked: true }), 5n * XLM), "Revoked");
  assert.equal(verdict(rule({ expiry: NOW }), 5n * XLM), "Expired");
  assert.equal(verdict(rule({ frozenUntil: NOW + 1 }), 5n * XLM), "Frozen");
  assert.equal(verdict(rule(), 0n), "InvalidAmount");
  assert.equal(verdict(rule(), 11n * XLM), "OverPerTxCap");
  assert.equal(verdict(rule({ spent: 45n * XLM }), 6n * XLM), "OverTotalCap");
  assert.equal(verdict(rule(), 5n * XLM, { payee: OTHER }), "PayeeNotAllowed");
  assert.equal(verdict(rule({ reviewThreshold: 2n * XLM }), 5n * XLM), "NeedsReview");
  assert.equal(verdict(rule({ escrow: 4n * XLM }), 5n * XLM), "InsufficientEscrow");
});

test("the fee comes from escrow on top of the payment", () => {
  const v = checkStellarPayment(rule({ feeBps: 100 }), { payee: PAYEE, amount: 10n * XLM, nowSeconds: NOW });
  assert.deepEqual(v, { outcome: "allowed", fee: XLM / 10n });
  assert.equal(verdict(rule({ feeBps: 100, escrow: 10n * XLM }), 10n * XLM), "InsufficientEscrow");
});

test("v1 structs default the v2 fields", () => {
  const r = ruleFromNative(0, { owner: OTHER, agent: AGENT, asset: "C", per_tx_cap: 5n, total_cap: 9n, payees: [PAYEE], expiry: 7n, review_threshold: 0n, spent: 0n, revoked: false, escrow: 3n });
  assert.equal(r.feeBps, 0);
  assert.equal(r.frozenUntil, 0);
  assert.equal(r.expiry, 7);
});

test("contract errors are named", () => {
  assert.equal(stellarErrorName("HostError: Error(Contract, #11)"), "PayeeNotAllowed");
  assert.equal(stellarErrorName("nothing"), null);
});

function deps(r: StellarRule | null, o: Partial<StellarDeps> = {}): StellarDeps & { sent: unknown[] } {
  const sent: unknown[] = [];
  return {
    contract: "CDJA", agent: AGENT, sent,
    read: async () => r, paused: async () => false, nowSeconds: async () => NOW,
    pay: async (a) => { sent.push(a); return "abc"; },
    ...o,
  };
}

test("get_rule reads limits in XLM", async () => {
  const out = await stellarGetRule(deps(rule({ spent: 5n * XLM })), { rule_id: 2 });
  assert.equal(out.per_payment_cap_xlm, "10");
  assert.equal(out.escrow_xlm, "100");
  assert.match(out.summary, /45 XLM left of 50/);
  await assert.rejects(stellarGetRule(deps(null), { rule_id: 9 }), /No Stellar rule with number 9/);
});

test("check_payment is a dry run", async () => {
  const d = deps(rule());
  const ok = await stellarCheckPayment(d, { rule_id: 2, payee: PAYEE, amount: "5" });
  assert.equal(ok.outcome, "allowed");
  assert.equal(d.sent.length, 0);
  const bad = await stellarCheckPayment(d, { rule_id: 2, payee: OTHER, amount: "5" });
  assert.equal(bad.outcome, "blocked");
  await assert.rejects(stellarCheckPayment(d, { rule_id: 2, payee: "nope", amount: "5" }), StellarToolError);
});

test("pay sends only allowed payments from the right agent", async () => {
  const d = deps(rule());
  const out = await stellarPay(d, { rule_id: 2, payee: PAYEE, amount: "5" });
  assert.equal(out.tx_hash, "abc");
  assert.deepEqual(d.sent, [{ ruleId: 2, payee: PAYEE, amount: 5n * XLM }]);
  await assert.rejects(stellarPay(d, { rule_id: 2, payee: PAYEE, amount: "11" }), /Not sent/);
  await assert.rejects(stellarPay(deps(rule({ agent: OTHER })), { rule_id: 2, payee: PAYEE, amount: "1" }), /not GBU2/);
  await assert.rejects(stellarPay(deps(rule(), { pay: undefined }), { rule_id: 2, payee: PAYEE, amount: "1" }), /BRIDLE_STELLAR_AGENT_SECRET/);
  assert.equal(d.sent.length, 1);
});
