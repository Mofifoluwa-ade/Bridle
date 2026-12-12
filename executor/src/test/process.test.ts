import { test } from "node:test";
import assert from "node:assert/strict";
import { NonceReservations, processProposal, type Deps } from "../process.js";
import type { Proposal, SigningRecord } from "../types.js";
import { fakeMpc, unsignedTransfer } from "./helpers.js";

const TO = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8" as const;
const prop = (over: Partial<Proposal> = {}): Proposal => ({
  id: 4, mandate_id: 1, chain: "Base", asset: "USDC", amount: "18500000", recipient: TO, status: "Signing", ...over,
});

async function rig(opts: { existing?: SigningRecord | null; receipt?: "success" | "reverted" | "pending"; signWith?: "right" | "wrong" | "none" } = {}) {
  const mpc = await fakeMpc();
  const wrong = await fakeMpc();
  const calls: string[] = [];
  let record: SigningRecord | null = opts.existing ?? null;
  const unsigned = unsignedTransfer(TO, 18_500_000n, 9).slice(2);
  const deps: Deps = {
    log: () => {},
    nonces: new NonceReservations(),
    mandateAddress: () => mpc.address,
    getSigning: async () => record,
    nextNonce: async () => { calls.push("nonce"); return 9; },
    fees: async () => ({ maxFeePerGas: 2_000_000n, maxPriorityFeePerGas: 1_000_000n, gasLimit: 100_000n }),
    async requestSignature(id, nonce) {
      calls.push(`request:${id}:${nonce}`);
      if (opts.signWith === "none") return;
      const sig = await (opts.signWith === "wrong" ? wrong : mpc).sign(unsigned);
      record = { state: "Signed", nonce, unsigned_tx: unsigned, ...sig };
    },
    broadcast: async () => { calls.push("broadcast"); },
    receipt: async () => opts.receipt ?? "success",
    reportExecution: async (id, h) => { calls.push(`report:${id}:${h.slice(0, 4)}`); },
    reportFailure: async (id, r) => { calls.push(`fail:${id}:${r.slice(0, 20)}`); },
  };
  return { deps, calls, mpc, unsigned, setRecord: (r: SigningRecord) => (record = r) };
}

test("happy path: request, assemble, broadcast, receipt, report", async () => {
  const { deps, calls } = await rig();
  assert.equal(await processProposal(prop(), deps), "reported");
  assert.deepEqual(calls.filter((c) => !c.startsWith("report")), ["nonce", "request:4:9", "broadcast"]);
  assert.match(calls[calls.length - 1], /^report:4:0x/);
});

test("a reverted transaction is reported as a failure, never as success", async () => {
  const { deps, calls } = await rig({ receipt: "reverted" });
  assert.equal(await processProposal(prop(), deps), "failed");
  assert.ok(calls.some((c) => c.startsWith("fail:4")));
  assert.ok(!calls.some((c) => c.startsWith("report:")));
});

test("no receipt yet: waits, reports nothing", async () => {
  const { deps, calls } = await rig({ receipt: "pending" });
  assert.equal(await processProposal(prop(), deps), "waiting");
  assert.ok(!calls.some((c) => c.startsWith("report:") || c.startsWith("fail:")));
});

test("a signature from the wrong key is never broadcast or reported", async () => {
  const { deps, calls } = await rig({ signWith: "wrong" });
  assert.equal(await processProposal(prop(), deps), "error");
  assert.ok(!calls.includes("broadcast"));
  assert.ok(!calls.some((c) => c.startsWith("report:")));
});

test("restart safety: an existing signature is reused, not requested again", async () => {
  const r = await rig();
  r.setRecord({ state: "Signed", nonce: 9, unsigned_tx: r.unsigned, ...(await r.mpc.sign(r.unsigned)) });
  assert.equal(await processProposal(prop(), r.deps), "reported");
  assert.ok(!r.calls.some((c) => c.startsWith("request:")), "must not ask for a second signature");
  assert.ok(!r.calls.includes("nonce"), "no new nonce is chosen either");
});

test("a pending request is waited on, not duplicated", async () => {
  const { deps, calls } = await rig({ existing: { state: "Requested", nonce: 9, unsigned_tx: "02", r: null, s: null, recovery_id: null } });
  assert.equal(await processProposal(prop(), deps), "waiting");
  assert.ok(!calls.some((c) => c.startsWith("request:")));
});

test("if the signer never answers, nothing is broadcast", async () => {
  const { deps, calls } = await rig({ signWith: "none" });
  assert.equal(await processProposal(prop(), deps), "requested");
  assert.ok(!calls.includes("broadcast"));
});

test("Solana and non-signing proposals are left alone", async () => {
  const { deps, calls } = await rig();
  assert.equal(await processProposal(prop({ chain: "Solana" }), deps), "skipped");
  assert.equal(await processProposal(prop({ status: "Ready" }), deps), "skipped");
  assert.deepEqual(calls, []);
});

test("a Robinhood proposal is processed on its own chain", async () => {
  const { deps } = await rig();
  const seen: string[] = [];
  const wrapped: Deps = {
    ...deps,
    nextNonce: async (chain, address) => { seen.push(`nonce:${chain}`); return deps.nextNonce(chain, address); },
    fees: async (chain) => { seen.push(`fees:${chain}`); return deps.fees(chain); },
    broadcast: async (chain, raw) => { seen.push(`broadcast:${chain}`); return deps.broadcast(chain, raw); },
    receipt: async (chain, hash) => { seen.push(`receipt:${chain}`); return deps.receipt(chain, hash); },
  };
  assert.equal(await processProposal(prop({ chain: "Robinhood" }), wrapped), "reported");
  assert.deepEqual(seen.sort(), ["broadcast:Robinhood", "fees:Robinhood", "nonce:Robinhood", "receipt:Robinhood"]);
});

test("a reverted Robinhood payment names the chain", async () => {
  const { deps, calls } = await rig({ receipt: "reverted" });
  assert.equal(await processProposal(prop({ chain: "Robinhood" }), deps), "failed");
  assert.ok(calls.some((c) => c.startsWith("fail:4:Robinhood transac")));
});

// ── Audit M3: nonce collisions between proposals for the same mandate ──

/** Deps where the pending count never moves (nothing broadcasts) and each request
 *  stores a Requested record, so proposals stay in "waiting" like a slow MPC signer. */
function nonceRig() {
  const records = new Map<number, SigningRecord>();
  const requested: Array<{ id: number; nonce: number }> = [];
  const deps: Deps = {
    log: () => {},
    nonces: new NonceReservations(),
    mandateAddress: (id) => (id === 1 ? TO : "0x1111111111111111111111111111111111111111") as `0x${string}`,
    getSigning: async (id) => records.get(id) ?? null,
    nextNonce: async () => 9, // pending count: stuck at 9 until something broadcasts
    fees: async () => ({ maxFeePerGas: 2_000_000n, maxPriorityFeePerGas: 1_000_000n, gasLimit: 100_000n }),
    async requestSignature(id, nonce) {
      requested.push({ id, nonce });
      records.set(id, { state: "Requested", nonce, unsigned_tx: "02", r: null, s: null, recovery_id: null });
    },
    broadcast: async () => {},
    receipt: async () => "pending",
    reportExecution: async () => {},
    reportFailure: async () => {},
  };
  return { deps, records, requested };
}

test("M3: two concurrent proposals for one mandate get distinct nonces", async () => {
  const { deps, requested } = nonceRig();
  const [a, b] = await Promise.all([
    processProposal(prop({ id: 4 }), deps),
    processProposal(prop({ id: 5 }), deps),
  ]);
  assert.equal(a, "waiting");
  assert.equal(b, "waiting");
  assert.deepEqual(requested.map((r) => r.nonce).sort((x, y) => x - y), [9, 10]);
});

test("M3: a second proposal processed while the first is unbroadcast gets the next nonce", async () => {
  const { deps, requested } = nonceRig();
  await processProposal(prop({ id: 4 }), deps);
  await processProposal(prop({ id: 5 }), deps);
  assert.deepEqual(requested, [{ id: 4, nonce: 9 }, { id: 5, nonce: 10 }]);
});

test("M3: restart seeding — an observed signed nonce is never handed out again", async () => {
  const { deps, requested } = nonceRig();
  // As index.ts does after a restart: seed from the stored record of proposal 4,
  // signed at nonce 9 but never broadcast, so the pending count still reads 9.
  deps.nonces.observe("Base", TO, 9);
  await processProposal(prop({ id: 5 }), deps);
  assert.deepEqual(requested, [{ id: 5, nonce: 10 }]);
});

test("M3: a request that stores no record does not burn the nonce", async () => {
  const { deps, calls } = await rig({ signWith: "none" });
  assert.equal(await processProposal(prop({ id: 4 }), deps), "requested");
  assert.equal(await processProposal(prop({ id: 5 }), deps), "requested");
  // Same nonce both times: nothing was signed, so reusing it cannot collide and
  // reserving it would leave a gap later transactions could never mine past.
  assert.deepEqual(calls, ["nonce", "request:4:9", "nonce", "request:5:9"]);
});

test("M3: different mandates and different chains allocate independently", async () => {
  const { deps, requested } = nonceRig();
  await Promise.all([
    processProposal(prop({ id: 4, mandate_id: 1, chain: "Base" }), deps),
    processProposal(prop({ id: 5, mandate_id: 2, chain: "Base" }), deps),
    processProposal(prop({ id: 6, mandate_id: 1, chain: "Robinhood" }), deps),
  ]);
  assert.deepEqual(requested.map((r) => r.nonce).sort((x, y) => x - y), [9, 9, 9]);
});
