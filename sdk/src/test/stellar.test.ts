import { test } from "node:test";
import assert from "node:assert/strict";
import { BridleStellar, type StellarDeps, type StellarRule } from "../index.js";

const AGENT = "GBU2SQRGJ3UGKANUFYCRNTVSVBBSHBQ7GCR7JGWFUAVDGJCHD5GV7YM7";
const PAYEE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const NOW = 1_800_000_000;
const XLM = 10_000_000n;
const rule: StellarRule = {
  id: 1, owner: PAYEE, agent: AGENT, asset: "C", perTxCap: 10n * XLM, totalCap: 50n * XLM, payees: [PAYEE],
  expiry: NOW + 60, reviewThreshold: 5n * XLM, spent: 0n, revoked: false, escrow: 20n * XLM, feeBps: 0, frozenUntil: 0,
};

function client() {
  const sent: unknown[] = [];
  const deps: StellarDeps = {
    contract: "C", agent: AGENT, read: async (id) => (id === 1 ? rule : null), paused: async () => false,
    nowSeconds: async () => NOW, pay: async (a) => { sent.push(a); return "h1"; },
  };
  return { b: new BridleStellar({ deps }), sent };
}

test("check returns allowed, review and blocked", async () => {
  const { b, sent } = client();
  assert.equal((await b.check(1, PAYEE, "2")).outcome, "allowed");
  assert.equal((await b.check(1, PAYEE, "6")).outcome, "review");
  assert.equal((await b.check(1, PAYEE, "11")).outcome, "blocked");
  assert.equal(sent.length, 0);
});

test("pay sends once and returns the hash", async () => {
  const { b, sent } = client();
  const out = await b.pay(1, PAYEE, "2.5");
  assert.equal(out.tx_hash, "h1");
  assert.deepEqual(sent, [{ ruleId: 1, payee: PAYEE, amount: 25_000_000n }]);
  await assert.rejects(b.pay(1, PAYEE, "11"), /Not sent/);
  assert.equal(b.agent, AGENT);
});
