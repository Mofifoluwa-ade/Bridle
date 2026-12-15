import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { KeyPair, decodeSignedTransaction } from "near-api-js";
import { Bridle, BridleError, isFinal } from "../index.js";
import { BASE_OK, NOW_NS, mandate, proposal } from "./fixtures.js";

const HASH = "11111111111111111111111111111111";

/** A fake chain: answers get_mandate / get_proposal views and the block clock from the given maps. */
function chain(data: { mandates?: Record<number, unknown>; proposals?: Record<number, unknown[]>; paused?: boolean }) {
  const counts: Record<number, number> = {};
  const fetchFn: typeof fetch = async (_url, init) => {
    const r = JSON.parse(String((init as RequestInit).body));
    const reply = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: r.id, result }), { status: 200 });
    if (r.method === "block") return reply({ header: { timestamp_nanosec: NOW_NS.toString() } });
    const args = JSON.parse(Buffer.from(r.params.args_base64, "base64").toString());
    let out: unknown = null;
    if (r.params.method_name === "get_mandate") out = data.mandates?.[args.mandate_id] ?? null;
    if (r.params.method_name === "is_paused") out = data.paused ?? false;
    if (r.params.method_name === "get_proposal") {
      const seq = data.proposals?.[args.proposal_id] ?? [];
      const i = counts[args.proposal_id] ?? 0;
      counts[args.proposal_id] = i + 1;
      out = seq[Math.min(i, seq.length - 1)] ?? null;
    }
    return reply({ result: Array.from(Buffer.from(JSON.stringify(out))) });
  };
  return fetchFn;
}

test("rule() reads limits and what is left today", async () => {
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({ mandates: { 1: mandate() } }) });
  const r = await b.rule(1);
  assert.equal(r.unit, "USDC");
  assert.equal(r.perPaymentCap, "25.00");
  assert.equal(r.dailyCap, "50.00");
  assert.equal(r.remainingToday, "32.00"); // 50 - 18 spent
  assert.equal(r.reviewThreshold, "20.00");
  assert.equal(r.reviewWindowSeconds, 600);
});

test("rule() says so when the rule does not exist", async () => {
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({}) });
  await assert.rejects(() => b.rule(9), (e) => e instanceof BridleError && /No rule with id 9/.test(e.message));
});

test("check() reports the emergency pause before any rule", async () => {
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({ mandates: { 1: mandate() }, paused: true }) });
  assert.equal(await b.paused(), true);
  const r = await b.check(1, { chain: "Base", amount: "5", recipient: BASE_OK });
  assert.deepEqual(r.outcome === "blocked" && r.rule, "paused");
});

test("check() blocks, holds for review, or clears, and writes nothing", async () => {
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({ mandates: { 1: mandate() } }) });
  const ok = await b.check(1, { chain: "Base", amount: "5", recipient: BASE_OK });
  assert.equal(ok.outcome, "ready");
  const hold = await b.check(1, { chain: "Base", amount: "22", recipient: BASE_OK });
  assert.equal(hold.outcome, "review");
  const big = await b.check(1, { chain: "Base", amount: "900", recipient: BASE_OK });
  assert.deepEqual(big.outcome === "blocked" && big.rule, "per_tx_cap");
  const stranger = await b.check(1, { chain: "Base", amount: "5", recipient: "0x2222222222222222222222222222222222222222" });
  assert.deepEqual(stranger.outcome === "blocked" && stranger.rule, "recipient");
  // Base addresses match whatever the letter case.
  const upper = await b.check(1, { chain: "Base", amount: "5", recipient: BASE_OK.toUpperCase().replace("0X", "0x") });
  assert.equal(upper.outcome, "ready");
});

test("check() validates Robinhood payments with USDG and rejects USDC", async () => {
  const m = mandate({
    chains: ["Base", "Robinhood"],
    assets: ["USDC", "USDG"],
    allowlist: [{ chain: "Base", address: BASE_OK }, { chain: "Robinhood", address: BASE_OK }],
  });
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({ mandates: { 1: m } }) });
  const ok = await b.check(1, { chain: "Robinhood", amount: "5", recipient: BASE_OK });
  assert.equal(ok.outcome, "ready");

  const bad = await b.check(1, { chain: "Robinhood", asset: "USDC", amount: "5", recipient: BASE_OK });
  assert.equal(bad.outcome, "blocked");
  if (bad.outcome === "blocked") {
    assert.equal(bad.rule, "asset");
    assert.equal(bad.reason, "Robinhood payments support USDG only");
  }
});

test("check() refuses an amount that is not a plain decimal", async () => {
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({ mandates: { 1: mandate() } }) });
  await assert.rejects(() => b.check(1, { chain: "Base", amount: "1e3", recipient: BASE_OK }), BridleError);
  await assert.rejects(() => b.check(1, { chain: "Base", amount: "0.0000001", recipient: BASE_OK }), BridleError);
});

test("pay() without a key explains what is missing", async () => {
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({}) });
  await assert.rejects(() => b.pay(1, { chain: "Base", amount: "5", recipient: BASE_OK }), /needs agentAccount and agentKey/);
});

test("pay() signs as the agent, sends the four fields, and returns a rejection instead of throwing", async () => {
  const key = KeyPair.fromRandom("ed25519");
  const seen: { signer?: string; receiver?: string; method?: string; args?: any; publicKey?: string } = {};
  const returned = proposal({ id: 9, status: "Rejected", reason: "Over the per-payment cap", amount: "900000000" });
  const rpc = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const r = JSON.parse(body);
      const send = (result: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ jsonrpc: "2.0", id: r.id, result })); };
      if (r.method === "block") return send({ header: { timestamp_nanosec: NOW_NS.toString(), hash: HASH, height: 100 } });
      if (r.method === "query" && r.params.request_type === "view_access_key")
        return send({ nonce: 5, permission: "FullAccess", block_height: 100, block_hash: HASH });
      if (r.method === "send_tx" || r.method === "broadcast_tx_commit") {
        const b64 = r.params.signed_tx_base64 ?? r.params[0];
        const st: any = decodeSignedTransaction(Buffer.from(b64, "base64"));
        const fc = st.transaction.actions[0].functionCall;
        seen.signer = st.transaction.signerId; seen.receiver = st.transaction.receiverId;
        seen.method = fc.methodName; seen.args = JSON.parse(Buffer.from(fc.args).toString());
        seen.publicKey = st.transaction.publicKey.toString();
        return send({
          final_execution_status: "FINAL",
          status: { SuccessValue: Buffer.from(JSON.stringify(returned)).toString("base64") },
          transaction: {}, transaction_outcome: { id: HASH, outcome: { logs: [], receipt_ids: [], gas_burnt: 0, tokens_burnt: "0", executor_id: "agent.testnet", status: { SuccessReceiptId: HASH } }, block_hash: HASH, proof: [] },
          receipts_outcome: [],
        });
      }
      send({});
    });
  });
  await new Promise<void>((r) => rpc.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(rpc.address() as { port: number }).port}`;
  try {
    const b = new Bridle({ contract: "bridle.testnet", rpc: url, agentAccount: "agent.testnet", agentKey: key.toString() });
    const p = await b.pay(1, { chain: "Base", amount: "900", recipient: BASE_OK.toUpperCase().replace("0X", "0x") });
    assert.equal(p.status, "Rejected");
    assert.equal(seen.signer, "agent.testnet");
    assert.equal(seen.receiver, "bridle.testnet");
    assert.equal(seen.method, "propose_payment");
    assert.deepEqual(seen.args, { mandate_id: 1, chain: "Base", asset: "USDC", amount: "900000000", recipient: BASE_OK });
    assert.equal(seen.publicKey, key.getPublicKey().toString());
  } finally {
    rpc.close();
  }
});

test("waitFor() returns once a proposal is final", async () => {
  const b = new Bridle({
    contract: "bridle.testnet",
    fetch: chain({ proposals: { 7: [proposal({ status: "Signing" }), proposal({ status: "Signing" }), proposal({ status: "Executed", tx_hash: "0xabc" })] } }),
  });
  const p = await b.waitFor(7, { intervalMs: 5, timeoutMs: 5_000 });
  assert.equal(p.status, "Executed");
  assert.ok(isFinal(p));
});

test("waitFor() gives back the current state when time runs out", async () => {
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({ proposals: { 7: [proposal({ status: "Waiting" })] } }) });
  const p = await b.waitFor(7, { intervalMs: 5, timeoutMs: 20 });
  assert.equal(p.status, "Waiting");
  assert.equal(isFinal(p), false);
});

test("rule() reports USDG for Robinhood-only and USD for mixed Base+Robinhood mandates", async () => {
  const rh = mandate({ id: 2, chains: ["Robinhood"], assets: ["USDG"] });
  const mixed = mandate({ id: 3, chains: ["Base", "Robinhood"], assets: ["USDC", "USDG"] });
  const b = new Bridle({ contract: "bridle.testnet", fetch: chain({ mandates: { 2: rh, 3: mixed } }) });
  const rRh = await b.rule(2);
  const rMixed = await b.rule(3);
  assert.equal(rRh.unit, "USDG");
  assert.equal(rMixed.unit, "USD");
});
