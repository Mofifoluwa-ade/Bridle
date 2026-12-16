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
import { connectErrorText, createKitWallet, toBase64Signature, type KitApi } from "../lib/stellar/wallet.ts";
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

// --- Stellar Wallets Kit states (mock kit) ---
const PUBLIC_PASSPHRASE = "Public Global Stellar Network ; September 2015";
function mockKit(over: Partial<Record<keyof KitApi, unknown>> = {}, picked: string | null = null) {
  let selected = picked;
  let address: string | null = picked ? OWNER : null;
  const inits: unknown[] = [];
  const kit = {
    init: (p: unknown) => void inits.push(p),
    get selectedModule() {
      if (!selected) throw { code: -3, message: "Please set the wallet first" };
      return { productId: selected.toLowerCase(), productName: selected };
    },
    setWallet: (id: string) => {
      const known: Record<string, string> = { xbull: "xBull", metamask: "MetaMask", albedo: "Albedo", freighter: "Freighter" };
      if (!known[id]) throw new Error(`Wallet id "${id}" is not and existing module`);
      selected = known[id];
    },
    getAddress: async () => {
      if (!address) throw { code: -1, message: "No wallet has been connected." };
      return { address };
    },
    fetchAddress: async () => {
      address = OWNER;
      return { address: OWNER };
    },
    refreshSupportedWallets: async () => [
      { id: "ledger", name: "Ledger", type: "HW_WALLET", icon: "l.png", url: "https://ledger", isAvailable: true },
      { id: "lobstr", name: "Lobstr", type: "HOT_WALLET", icon: "lo.png", url: "https://lobstr", isAvailable: false },
      { id: "xbull", name: "xBull", type: "HOT_WALLET", icon: "x.png", url: "https://xbull", isAvailable: true },
    ],
    getNetwork: async () => ({ network: "TESTNET", networkPassphrase: STELLAR.networkPassphrase }),
    disconnect: async () => {
      selected = null;
      address = null;
    },
    signTransaction: async () => ({ signedTxXdr: "signed-xdr", signerAddress: OWNER }),
    signMessage: async () => ({ signedMessage: "c2ln", signerAddress: OWNER }),
    ...over,
  };
  return { inits, load: async () => ({ kit: kit as unknown as KitApi, modules: () => ["m1", "m2"] }) };
}
// node has no window: detection must be honest, not crash or load the kit
{
  const m = mockKit();
  const w = createKitWallet(STELLAR.networkPassphrase, m.load);
  assert.deepEqual(await w.detect(), { status: "not-connected" });
  assert.equal(m.inits.length, 0);
}
(globalThis as Record<string, unknown>).window = {};
{
  // no wallet picked yet: not connected; the kit is set up once, on testnet, listing every wallet
  const m = mockKit();
  const w = createKitWallet(STELLAR.networkPassphrase, m.load);
  assert.deepEqual(await w.detect(), { status: "not-connected" });
  // the list: hardware wallets dropped, installed wallets first
  assert.deepEqual(
    (await w.listWallets()).map((x) => [x.id, x.installed]),
    [["xbull", true], ["lobstr", false]],
  );
  const connected = await w.connect("xbull");
  assert.deepEqual(connected, {
    status: "connected",
    address: OWNER,
    networkPassphrase: STELLAR.networkPassphrase,
    walletName: "xBull",
  });
  assert.equal(m.inits.length, 1);
  const init = m.inits[0] as { network: string };
  assert.equal(init.network, STELLAR.networkPassphrase);
  assert.equal(
    await w.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }),
    "signed-xdr",
  );
  assert.equal(await w.signMessage("hi", OWNER), "c2ln");
  // disconnect forgets the wallet
  assert.deepEqual(await w.disconnect(), { status: "not-connected" });
  assert.deepEqual(await w.detect(), { status: "not-connected" });
  await assert.rejects(
    w.sign("xdr", { networkPassphrase: PUBLIC_PASSPHRASE, address: OWNER }),
    /testnet only/,
  );
}
{
  // a returning owner is restored without a prompt
  const w = createKitWallet(STELLAR.networkPassphrase, mockKit({}, "Freighter").load);
  const s = await w.detect();
  assert.equal(s.status, "connected");
  assert.equal(s.status === "connected" && s.walletName, "Freighter");
}
{
  // an account switched inside Varial is picked up without a prompt, on detect and on sync
  let current = AGENT;
  const asked: unknown[] = [];
  const w = createKitWallet(
    STELLAR.networkPassphrase,
    mockKit(
      {
        selectedModule: {
          productId: "varial",
          productName: "Varial",
          getAddress: async (p?: { skipRequestAccess?: boolean }) => {
            asked.push(p);
            return { address: current };
          },
        },
      },
      "Freighter",
    ).load,
  );
  const first = await w.detect();
  assert.equal(first.status === "connected" && first.address, AGENT);
  current = OWNER;
  const after = await w.sync();
  assert.equal(after.status === "connected" && after.address, OWNER);
  assert.ok(asked.every((p) => (p as { skipRequestAccess?: boolean })?.skipRequestAccess === true));
}
{
  // wallets that would open a prompt to say their account keep the remembered one
  const w = createKitWallet(STELLAR.networkPassphrase, mockKit({}, "Freighter").load);
  const s = await w.sync();
  assert.equal(s.status === "connected" && s.address, OWNER);
}
{
  // a wallet that fails says why, even when its error has no code (the kit labels those -1)
  const w = createKitWallet(
    STELLAR.networkPassphrase,
    mockKit({ fetchAddress: async () => { throw { code: -1, message: "Transport request timed out" }; } }).load,
  );
  const s = await w.connect("metamask");
  assert.equal(s.status, "error");
  assert.match(s.status === "error" ? s.error : "", /MetaMask could not open a Stellar account/);
  // an unknown wallet id is an error, not a crash
  const unknown = await w.connect("nope");
  assert.equal(unknown.status, "error");
}
{
  // declining in the wallet reads as declined; other errors name the wallet
  assert.match(connectErrorText("xbull", "xBull", { code: -4, message: "User declined access" }), /xBull declined/);
  assert.match(connectErrorText("albedo", "Albedo", { message: "boom" }), /Albedo could not connect: boom/);
}
{
  // wallet on mainnet: wrong-network, and signing is refused before the wallet is asked
  let asked = false;
  const w = createKitWallet(
    STELLAR.networkPassphrase,
    mockKit({
      getNetwork: async () => ({ network: "PUBLIC", networkPassphrase: PUBLIC_PASSPHRASE }),
      signTransaction: async () => {
        asked = true;
        return { signedTxXdr: "x" };
      },
    }).load,
  );
  assert.equal((await w.connect("xbull")).status, "wrong-network");
  await assert.rejects(
    w.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }),
    /not on Stellar testnet/,
  );
  assert.equal(asked, false);
}
{
  // a wallet that cannot report its network is trusted to sign for the testnet passphrase we send
  const w = createKitWallet(
    STELLAR.networkPassphrase,
    mockKit({ getNetwork: async () => { throw { code: -3, message: 'xBull does not support the "getNetwork" function' }; } }).load,
  );
  assert.equal((await w.connect("xbull")).status, "connected");
  assert.equal(await w.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }), "signed-xdr");
}
{
  // rejection, wrong signer and message-signing gaps surface as plain errors
  const rejected = createKitWallet(
    STELLAR.networkPassphrase,
    mockKit({ signTransaction: async () => { throw { code: -4, message: "User declined access" }; } }).load,
  );
  await rejected.connect("xbull");
  await assert.rejects(
    rejected.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }),
    /User declined/,
  );
  const wrongSigner = createKitWallet(
    STELLAR.networkPassphrase,
    mockKit({ signTransaction: async () => ({ signedTxXdr: "x", signerAddress: AGENT }) }).load,
  );
  await wrongSigner.connect("xbull");
  await assert.rejects(
    wrongSigner.sign("xdr", { networkPassphrase: STELLAR.networkPassphrase, address: OWNER }),
    /Nothing was submitted/,
  );
  const noMessages = createKitWallet(
    STELLAR.networkPassphrase,
    mockKit({ signMessage: async () => { throw { code: -3, message: 'Albedo does not support the "signMessage" function' }; } }).load,
  );
  await noMessages.connect("xbull");
  await assert.rejects(noMessages.signMessage("hi", OWNER), /cannot sign messages/);
}
// hex signatures (Bitget) are converted to base64; base64 passes through
{
  const bytes = Array.from({ length: 64 }, (_, i) => i);
  const hex = bytes.map((b) => b.toString(16).padStart(2, "0")).join("");
  const b64 = btoa(String.fromCharCode(...bytes));
  assert.equal(toBase64Signature(hex), b64);
  assert.equal(toBase64Signature(b64), b64);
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
  assert.match(a.title, /escrow funded \(rule #2\)/);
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

// ---- contract v2: watchers / freeze ----
{
  const { setWatchersInvocation, freezeInvocation, unfreezeInvocation } = await import("../lib/stellar/mandate.ts");
  const { mandateFromNative, mandateStatus, roleOf } = await import("../lib/stellar/read.ts");
  const W = "GA2POIXAR2WZKJDLYFHXCVAKUTIQNQKTF2XZIILVSLX6NWZPESA5NYFF";
  const enc = encodeInvocationArgs(setWatchersInvocation("C", 3, [W], 600));
  assert.deepEqual(enc.map((a) => a.type), ["u64", "vec-address", "u64"]);
  assert.deepEqual(encodeInvocationArgs(freezeInvocation("C", 3, W)).map((a) => a.type), ["u64", "address"]);
  assert.deepEqual(encodeInvocationArgs(unfreezeInvocation("C", 3)).map((a) => a.type), ["u64"]);
  const base = { owner: "GO", agent: "GA", asset: "C", per_tx_cap: 10n, total_cap: 100n, payees: ["GP"], expiry: 2_000n, review_threshold: 0n, spent: 0n, revoked: false, escrow: 50n };
  // v1 struct: no new fields.
  const v1 = mandateFromNative(0, base);
  assert.equal(v1.feeBps, 0);
  assert.deepEqual(v1.watchers, []);
  assert.equal(v1.frozenUntil, 0);
  const v2 = mandateFromNative(1, { ...base, fee_bps: 50, watchers: [W], hold_secs: 600n, frozen_until: 1_500n });
  assert.equal(mandateStatus(v2, 1_000), "Frozen");
  assert.equal(mandateStatus(v2, 1_500), "Active");
  assert.equal(roleOf(v2, W), "watcher");
  assert.equal(contractErrorName("Error(Contract, #17)"), "Frozen");
  console.log("stellar v2 watcher tests passed");
}
