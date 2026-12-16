import assert from "node:assert/strict";
import { railSupportsPath } from "../lib/rail.ts";
import { NEAR_TOUR_STEPS, STELLAR_TOUR_STEPS, tourStepsFor } from "../lib/tour.ts";
import { POLICY_CONTRACT, STELLAR } from "../lib/stellar/config.ts";
import {
  NULL_ACCOUNT,
  mandateFromNative,
  mandateStatus,
  readMandates,
  roleOf,
  type StellarMandateView,
} from "../lib/stellar/read.ts";

// --- which pages exist on each chain ---
for (const p of ["/app", "/app/send", "/app/agent", "/app/mandates/7", "/app/proposals/3"]) {
  assert.equal(railSupportsPath("near", p), true, p);
}
for (const p of ["/app", "/app/mandates", "/app/mandates/new", "/app/watch", "/app/settings", "/app/docs/x", "/app/stellar", "/app/admin", "/app/send", "/app/request", "/app/agent", "/app/connect"]) {
  assert.equal(railSupportsPath("stellar", p), true, p);
}
for (const p of ["/app/mandates/7", "/app/proposals/3"]) {
  assert.equal(railSupportsPath("stellar", p), false, p);
}

// --- getting-started guide and tour follow the chain ---
assert.equal(tourStepsFor("near"), NEAR_TOUR_STEPS);
assert.equal(tourStepsFor("stellar"), STELLAR_TOUR_STEPS);
for (const [rail, steps] of [["near", NEAR_TOUR_STEPS], ["stellar", STELLAR_TOUR_STEPS]] as const) {
  assert.deepEqual(steps.map((s) => s.id), [1, 2, 3, 4], rail);
  for (const s of steps) {
    assert.equal(railSupportsPath(rail, s.route), true, `${rail} step ${s.id} route ${s.route}`);
    if (s.go) assert.equal(railSupportsPath(rail, s.go), true, `${rail} step ${s.id} opens ${s.go}`);
  }
}
for (const s of STELLAR_TOUR_STEPS) {
  assert.doesNotMatch(`${s.title} ${s.description} ${s.actionText}`, /NEAR|daily/i, `stellar step ${s.id} copy`);
}

// --- the unsafe first deployment is flagged while it is still configured ---
// Without the env override the app uses the per-rule escrow contract.
if (!process.env.NEXT_PUBLIC_STELLAR_POLICY_CONTRACT) assert.equal(STELLAR.policyContract, POLICY_CONTRACT);
assert.notEqual(POLICY_CONTRACT, "CDEG2CHCISCL4VL3DO4ANBV6PWOTN3WNGA3EVYWBKXBYPPJZKUCHJELN");
assert.notEqual(POLICY_CONTRACT, "CDJA762DJFS2QSP3634CTGHCC6NGLXZKZE5WFCQUH4PTQXEVSHQOORJZ");
assert.equal(POLICY_CONTRACT, "CCZRQSU3XTSUMBQSOMHYRJOEW5VCL5XR3OWWUM4A237ZDSW5HFL5IQHM");

// --- get_mandate struct mapping ---
assert.match(NULL_ACCOUNT, /^G[A-Z2-7]{55}$/);
const sdk = await import("@stellar/stellar-sdk");
assert.ok(sdk.StrKey.isValidEd25519PublicKey(NULL_ACCOUNT));
const native = {
  owner: "GOWNER",
  agent: "GAGENT",
  asset: "CASSET",
  per_tx_cap: 100n,
  total_cap: 250n,
  payees: ["GPAYEE"],
  expiry: 2_000n,
  review_threshold: 60n,
  spent: 40n,
  revoked: false,
  escrow: 210n,
};
const m = mandateFromNative(3, native);
assert.equal(m.id, 3);
assert.equal(m.perTxCap, 100n);
assert.equal(m.expiry, 2000);
assert.deepEqual(m.payees, ["GPAYEE"]);
assert.equal(m.escrow, 210n);
// a contract deployed before per-mandate escrow has no escrow field
assert.equal(mandateFromNative(0, { ...native, escrow: undefined }).escrow, null);
assert.throws(() => mandateFromNative(0, null));

// --- status and role ---
assert.equal(mandateStatus(m, 1_000), "Active");
assert.equal(mandateStatus({ ...m, revoked: true }, 1_000), "Revoked");
assert.equal(mandateStatus(m, 2_000), "Expired");
assert.equal(mandateStatus({ ...m, spent: 250n }, 1_000), "Spent");
assert.equal(mandateStatus({ ...m, escrow: 0n }, 1_000), "Unfunded");
assert.equal(mandateStatus({ ...m, escrow: null }, 1_000), "Active");
assert.equal(roleOf(m, "GOWNER"), "owner");
assert.equal(roleOf(m, "GAGENT"), "agent");
assert.equal(roleOf(m, "GOTHER"), null);
assert.equal(roleOf(m, null), null);

// --- tracked ids + wallet scan, stopping at MandateNotFound ---
const chain: StellarMandateView[] = [
  { ...m, id: 0, owner: "GME" },
  { ...m, id: 1, owner: "GSOMEONE" },
  { ...m, id: 2, agent: "GME", owner: "GSOMEONE" },
  { ...m, id: 3, owner: "GSOMEONE" },
];
const reads: number[] = [];
const read = async (id: number) => {
  reads.push(id);
  return chain[id] ?? null;
};
const rows = await readMandates({ ids: [3], scanFor: "GME", read });
// rule 3 is remembered by this browser but belongs to another wallet: it must not show
assert.deepEqual(rows.map((r) => r.id), [2, 0]);
assert.ok(Math.max(...reads) <= 4 + 8, "scan stops in the batch that hits MandateNotFound");
// no wallet: nothing, even for rules this browser remembers
assert.deepEqual(await readMandates({ ids: [1, 99], read }), []);
// a remembered rule shows when the connected wallet is its owner, agent or watcher
assert.deepEqual((await readMandates({ ids: [1], scanFor: "GSOMEONE", read, scanLimit: 0 })).map((r) => r.id), [1]);

// a refused transaction reads as plain words, whatever form the SDK gives the code in
{
  const { rejectionMessage } = await import("../lib/stellar/sdk.ts");
  for (const c of ["tx_too_late", "txTooLate"]) assert.match(rejectionMessage(c), /expired before it was signed/);
  assert.match(rejectionMessage("tx_bad_seq"), /went through first/);
  assert.match(rejectionMessage(""), /refused the transaction\. Nothing changed/);
  assert.doesNotMatch(rejectionMessage("tx_too_late"), /AAAA|RPC/);
}

console.log("stellar rail tests passed");

// --- recent events: latest ledger + paging, newest first (mock RPC) ---
{
  const { recentStellarEvents } = await import("../lib/stellar/read.ts");
  const sdk = await import("@stellar/stellar-sdk");
  const sym = (k: string) => sdk.xdr.ScVal.scvSymbol(k).toXDR("base64");
  const u64 = (n: bigint) => sdk.nativeToScVal(n, { type: "u64" }).toXDR("base64");
  const val = (amount: bigint) =>
    sdk.nativeToScVal({ amount }, { type: { amount: ["symbol", "i128"] } }).toXDR("base64");
  const calls: { method: string; params?: Record<string, unknown> }[] = [];
  const fetchFn = (async (_url: string, init: { body: string }) => {
    const req = JSON.parse(init.body);
    calls.push(req);
    const result =
      req.method === "getLatestLedger"
        ? { sequence: 100_000 }
        : req.params.pagination.cursor
          ? { events: [], cursor: "c1", latestLedger: 100_000 }
          : {
              cursor: "c1",
              latestLedger: 100_000,
              events: [
                { id: "a", ledger: 90_000, txHash: "h1", topic: [sym("deposited"), u64(0n)], value: val(5n) },
                { id: "b", ledger: 95_000, txHash: "h2", topic: [sym("payment_made"), u64(0n)], value: val(2n) },
              ],
            };
    return { ok: true, json: async () => ({ jsonrpc: "2.0", id: req.id, result }) } as Response;
  }) as unknown as typeof fetch;
  const evs = await recentStellarEvents({ appUrl: "https://x", fetchFn, lookbackLedgers: 1000 });
  assert.deepEqual(evs.map((e) => e.kind), ["payment_made", "deposited"]);
  assert.equal(evs[1].data.amount, "5");
  assert.equal((calls[1].params as { startLedger: number }).startLedger, 99_000);
  assert.equal(calls.length, 3, "stops paging when a page is empty");
}
console.log("stellar events read tests passed");
