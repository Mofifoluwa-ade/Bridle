import assert from "node:assert/strict";
import {
  createMandateInvocation,
  proposePaymentInvocation,
  approvePaymentInvocation,
  revokeInvocation,
  depositInvocation,
  withdrawUnspentInvocation,
} from "../lib/stellar/mandate.ts";
import { STELLAR } from "../lib/stellar/config.ts";
import {
  encodeInvocationArgs,
  canTransition,
  contractErrorName,
  submitInvocation,
  type StellarTransport,
  type TxState,
} from "../lib/stellar/transport.ts";
import { argToScVal } from "../lib/stellar/sdk.ts";
import { createFreighterWallet } from "../lib/stellar/wallet.ts";
import {
  parseDecodedEvent,
  stellarEventAlert,
  pollStellarEvents,
  formatStroops,
} from "../lib/stellar/events.ts";

const OWNER = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
const AGENT = "GCATS5YOVB6ROX2WUNKGNQ2MP3GMXDMKSG2O4N5CLX3A6W4PZGZZI55U";
const PAYEE = "GDWUSKGGFDI4FRXK5EBTRECZSVQSSWJHHJOGH6JWG3AUMFFMQ435DIAG";

// --- argument encoding: contract order + types ---
const create = createMandateInvocation(STELLAR.policyContract, {
  owner: OWNER,
  agent: AGENT,
  asset: STELLAR.nativeAsset,
  perTxCap: 100n,
  totalCap: 250n,
  payees: [PAYEE],
  expiry: 1_900_000_000,
  reviewThreshold: 50n,
});
assert.deepEqual(
  encodeInvocationArgs(create).map((a) => `${a.name}:${a.type}`),
  [
    "owner:address",
    "agent:address",
    "asset:address",
    "per_tx_cap:i128",
    "total_cap:i128",
    "payees:vec-address",
    "expiry:u64",
    "review_threshold:i128",
  ],
);
assert.deepEqual(
  encodeInvocationArgs(proposePaymentInvocation(STELLAR.policyContract, 3, PAYEE, 40n)).map(
    (a) => `${a.name}:${a.type}=${Array.isArray(a.value) ? a.value.join(",") : a.value}`,
  ),
  ["mandate_id:u64=3", `payee:address=${PAYEE}`, "amount:i128=40"],
);
assert.equal(encodeInvocationArgs(approvePaymentInvocation(STELLAR.policyContract, 0, PAYEE, 80n)).length, 3);
assert.deepEqual(encodeInvocationArgs(revokeInvocation(STELLAR.policyContract, 7)), [
  { name: "mandate_id", type: "u64", value: "7" },
]);
assert.throws(() => encodeInvocationArgs({ ...create, args: { ...create.args, payees: "nope" } }));
// deposit / withdraw_unspent: (mandate_id u64, amount i128), contract order
for (const inv of [
  depositInvocation(STELLAR.policyContract, 4, 250n),
  withdrawUnspentInvocation(STELLAR.policyContract, 4, 250n),
]) {
  assert.deepEqual(encodeInvocationArgs(inv), [
    { name: "mandate_id", type: "u64", value: "4" },
    { name: "amount", type: "i128", value: "250" },
  ]);
}
assert.equal(contractErrorName("HostError: Error(Contract, #14)"), "InsufficientEscrow");

// --- ScVal conversion round-trips through the real SDK ---
const sdk = await import("@stellar/stellar-sdk");
const scvals = encodeInvocationArgs(create).map((a) => argToScVal(sdk, a));
const decoded = scvals.map((v) => sdk.scValToNative(v));
assert.equal(decoded[0], OWNER);
assert.equal(decoded[3], 100n);
assert.deepEqual(decoded[5], [PAYEE]);
assert.equal(decoded[6], 1_900_000_000n);

// --- state machine order ---
assert.equal(canTransition("idle", "building"), true);
assert.equal(canTransition("simulated", "awaiting-signature"), true);
assert.equal(canTransition("submitted", "confirmed"), true);
assert.equal(canTransition("simulated", "confirmed"), false);
assert.equal(canTransition("confirmed", "failed"), false);
assert.equal(contractErrorName("HostError: Error(Contract, #9)"), "OverPerTxCap");
assert.equal(contractErrorName("no code here"), null);

// --- submit flow with mock RPC + mock wallet: happy path ---
function mockTransport(over: Partial<StellarTransport> = {}): StellarTransport {
  return {
    build: async () => ({ xdr: "unsigned" }),
    simulate: async () => ({ assembledXdr: "assembled", returnValue: "0" }),
    submit: async () => ({ hash: "abc123" }),
    poll: async () => ({ status: "confirmed", returnValue: "0" }),
    ...over,
  };
}
const mockSigner = { sign: async (xdr: string) => `signed:${xdr}` };

{
  const phases: string[] = [];
  const end = await submitInvocation({
    transport: mockTransport(),
    signer: mockSigner,
    invocation: create,
    source: OWNER,
    networkPassphrase: STELLAR.networkPassphrase,
    onState: (s: TxState) => phases.push(s.phase),
  });
  assert.deepEqual(phases, [
    "building",
    "simulating",
    "simulated",
    "awaiting-signature",
    "submitting",
    "submitted",
    "confirmed",
  ]);
  assert.equal(end.phase, "confirmed");
  assert.equal(end.hash, "abc123");
  assert.equal(end.returnValue, "0");
}

// simulation failure: never reaches signature, failure names the contract error
{
  let signed = false;
  const end = await submitInvocation({
    transport: mockTransport({
      simulate: async () => {
        throw new Error("Simulation failed: Error(Contract, #12)");
      },
    }),
    signer: { sign: async (x: string) => ((signed = true), x) },
    invocation: proposePaymentInvocation(STELLAR.policyContract, 0, PAYEE, 80n),
    source: AGENT,
    networkPassphrase: STELLAR.networkPassphrase,
  });
  assert.equal(end.phase, "failed");
  assert.equal(end.failedAt, "simulating");
  assert.match(end.error ?? "", /NeedsReview/);
  assert.equal(signed, false);
  assert.equal(end.hash, undefined);
}

// wallet rejection: failed at awaiting-signature, nothing submitted
{
  const end = await submitInvocation({
    transport: mockTransport(),
    signer: {
      sign: async () => {
        throw new Error("User rejected");
      },
    },
    invocation: revokeInvocation(STELLAR.policyContract, 0),
    source: OWNER,
    networkPassphrase: STELLAR.networkPassphrase,
  });
  assert.equal(end.phase, "failed");
  assert.equal(end.failedAt, "awaiting-signature");
}

// poll timeout: stays submitted with hash, not confirmed/failed
{
  const end = await submitInvocation({
    transport: mockTransport({ poll: async () => ({ status: "pending" }) }),
    signer: mockSigner,
    invocation: create,
    source: OWNER,
    networkPassphrase: STELLAR.networkPassphrase,
  });
  assert.equal(end.phase, "submitted");
  assert.equal(end.hash, "abc123");
}

// on-chain failure after submit
{
  const end = await submitInvocation({
    transport: mockTransport({ poll: async () => ({ status: "failed", error: "tx failed" }) }),
    signer: mockSigner,
    invocation: create,
    source: OWNER,
    networkPassphrase: STELLAR.networkPassphrase,
  });
  assert.equal(end.phase, "failed");
  assert.equal(end.failedAt, "submitted");
  assert.equal(end.hash, "abc123");
}

// --- Freighter wallet states (mock extension API) ---
function mockFreighter(over: Record<string, unknown> = {}) {
  return async () =>
    ({
      isConnected: async () => ({ isConnected: true }),
      isAllowed: async () => ({ isAllowed: false }),
      getAddress: async () => ({ address: OWNER }),
      requestAccess: async () => ({ address: OWNER }),
      getNetworkDetails: async () => ({
        network: "TESTNET",
        networkUrl: "https://horizon-testnet.stellar.org",
        networkPassphrase: STELLAR.networkPassphrase,
      }),
      signTransaction: async () => ({ signedTxXdr: "signed-xdr", signerAddress: OWNER }),
      ...over,
    }) as never;
}
// node has no window: detection must be honest, not crash
{
  const w = createFreighterWallet(STELLAR.networkPassphrase, mockFreighter());
  assert.deepEqual(await w.detect(), { status: "not-installed" });
}
// with a window stub, the mock extension drives each state
(globalThis as Record<string, unknown>).window = {};
{
  const notInstalled = createFreighterWallet(
    STELLAR.networkPassphrase,
    mockFreighter({ isConnected: async () => ({ isConnected: false }) }),
  );
  assert.deepEqual(await notInstalled.detect(), { status: "not-installed" });
  assert.deepEqual(await notInstalled.connect(), { status: "not-installed" });

  const notConnected = createFreighterWallet(STELLAR.networkPassphrase, mockFreighter());
  assert.deepEqual(await notConnected.detect(), { status: "not-connected" });
  const connected = await notConnected.connect();
  assert.equal(connected.status, "connected");
  assert.equal(
    await notConnected.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }),
    "signed-xdr",
  );

  const wrongNet = createFreighterWallet(
    STELLAR.networkPassphrase,
    mockFreighter({
      getNetworkDetails: async () => ({
        network: "PUBLIC",
        networkUrl: "https://horizon.stellar.org",
        networkPassphrase: "Public Global Stellar Network ; September 2015",
      }),
    }),
  );
  assert.equal((await wrongNet.connect()).status, "wrong-network");
  await assert.rejects(
    wrongNet.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }),
    /not on Stellar testnet/,
  );

  const rejected = createFreighterWallet(
    STELLAR.networkPassphrase,
    mockFreighter({
      signTransaction: async () => ({
        signedTxXdr: "",
        signerAddress: "",
        error: { message: "User declined access" },
      }),
    }),
  );
  await assert.rejects(
    rejected.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }),
    /User declined/,
  );
}
delete (globalThis as Record<string, unknown>).window;

// --- event parsing + alert shape ---
assert.equal(formatStroops("50000000"), "5");
assert.equal(formatStroops("12345678"), "1.2345678");
const raw = { id: "001-0", ledger: 123, txHash: "deadbeef" };
const paid = parseDecodedEvent(raw, ["payment_made", 2n], { payee: PAYEE, amount: 50_000_000n });
assert.equal(paid.kind, "payment_made");
assert.equal(paid.mandateId, 2);
assert.equal(paid.data.amount, "50000000");
const alert = stellarEventAlert(paid, {
  appUrl: "https://usebridle.xyz",
  explorerTx: STELLAR.explorerTx,
  nowMs: 1_000,
});
assert.equal(alert?.kind, "stellar_event");
assert.equal(alert?.mandateId, 2);
assert.match(alert?.summary ?? "", /5 XLM/);
assert.equal(
  stellarEventAlert(parseDecodedEvent(raw, ["something_else", 1n], {}), {
    appUrl: "https://usebridle.xyz",
    explorerTx: STELLAR.explorerTx,
    nowMs: 1_000,
  }),
  null,
);

// --- polling: cursor advance + dedupe across polls (mock RPC) ---
{
  const calls: Record<string, unknown>[] = [];
  const fetchFn = async (_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body);
    calls.push(req.params);
    return {
      ok: true,
      json: async () => ({
        result: {
          latestLedger: 999,
          cursor: "cursor-2",
          events: [
            { id: "e1", ledger: 900, txHash: "h1", topic: ["t-name", "t-id"], value: "v1" },
            { id: "e2", ledger: 901, txHash: "h2", topic: ["t-name2", "t-id2"], value: "v2" },
          ],
        },
      }),
    } as Response;
  };
  const decode = (b64: string) =>
    ({ "t-name": "mandate_created", "t-id": 0n, v1: { per_tx_cap: 100n },
       "t-name2": "mandate_revoked", "t-id2": 0n, v2: {} })[b64] ?? null;

  const first = await pollStellarEvents({
    rpcUrl: "https://rpc.example",
    contractId: STELLAR.policyContract,
    state: { cursor: null, seenIds: [] },
    startLedger: 800,
    appUrl: "https://usebridle.xyz",
    explorerTx: STELLAR.explorerTx,
    fetchFn: fetchFn as never,
    decode,
  });
  assert.equal(first.events.length, 2);
  assert.equal(first.alerts.length, 2);
  assert.deepEqual(first.alertEventIds, ["e1", "e2"]);
  assert.equal(first.state.cursor, "cursor-2");
  assert.equal((calls[0] as { startLedger?: number }).startLedger, 800);

  // second poll resumes from cursor; same events returned again -> deduped
  const second = await pollStellarEvents({
    rpcUrl: "https://rpc.example",
    contractId: STELLAR.policyContract,
    state: first.state,
    appUrl: "https://usebridle.xyz",
    explorerTx: STELLAR.explorerTx,
    fetchFn: fetchFn as never,
    decode,
  });
  assert.equal(second.events.length, 0);
  assert.equal(second.alerts.length, 0);
  const pagination = (calls[1] as { pagination: { cursor?: string } }).pagination;
  assert.equal(pagination.cursor, "cursor-2");

  await assert.rejects(
    pollStellarEvents({
      rpcUrl: "https://rpc.example",
      contractId: STELLAR.policyContract,
      state: { cursor: null, seenIds: [] },
      appUrl: "https://usebridle.xyz",
      explorerTx: STELLAR.explorerTx,
      fetchFn: fetchFn as never,
      decode,
    }),
    /cursor or a startLedger/,
  );
}

// --- deposited / withdrawn events become escrow alerts ---
{
  const dep = parseDecodedEvent(
    { id: "d1", ledger: 10, txHash: "hd" },
    ["deposited", 2n],
    { amount: 2_500_000_000n, escrow: 2_500_000_000n },
  );
  assert.equal(dep.kind, "deposited");
  assert.equal(dep.mandateId, 2);
  const a = stellarEventAlert(dep, { appUrl: "https://usebridle.xyz", explorerTx: STELLAR.explorerTx, nowMs: 0 });
  assert.ok(a);
  assert.match(a.title, /escrow funded \(mandate #2\)/);
  assert.match(a.summary, /deposited 250 XLM/);
  const wd = parseDecodedEvent(
    { id: "w1", ledger: 11, txHash: "hw" },
    ["withdrawn", 2n],
    { amount: 10_000_000n, escrow: 0n },
  );
  assert.equal(wd.kind, "withdrawn");
  const b = stellarEventAlert(wd, { appUrl: "https://usebridle.xyz", explorerTx: STELLAR.explorerTx, nowMs: 0 });
  assert.ok(b);
  assert.match(b.summary, /withdrew 1 XLM .*\(0 XLM left\)/);
}

console.log("stellar transport tests passed");
