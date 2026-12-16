import assert from "node:assert/strict";
import { STELLAR_DEPLOYER, isStellarAdmin, ledgerTime, loadStellarOverview, scanAllMandates, stellarStats, LEDGER_MS } from "../lib/stellar/admin.ts";
import type { StellarMandateView } from "../lib/stellar/read.ts";
import type { StellarPolicyEvent } from "../lib/stellar/events.ts";

const G = (c: string) => "G" + c.repeat(55);
const NOW_S = 1_800_000_000;
const rule = (id: number, over: Partial<StellarMandateView> = {}): StellarMandateView => ({
  id,
  owner: G("A"),
  agent: G("B"),
  asset: "C",
  perTxCap: 10_0000000n,
  totalCap: 100_0000000n,
  payees: [G("C")],
  expiry: NOW_S + 30 * 86_400,
  reviewThreshold: 0n,
  spent: 0n,
  revoked: false,
  escrow: 50_0000000n,
  feeBps: 0,
  watchers: [],
  holdSecs: 0,
  frozenUntil: 0,
  ...over,
});

// --- who can open the Monitor ---
assert.equal(isStellarAdmin(STELLAR_DEPLOYER), true);
assert.equal(isStellarAdmin(G("A")), false);
assert.equal(isStellarAdmin(null), false);
assert.equal(isStellarAdmin(G("A"), [G("A")]), true);

// --- every rule is read, from 0 until the first missing id ---
{
  const have = [rule(0), rule(1), rule(2)];
  const r = await scanAllMandates(async (id) => have[id] ?? null, 100, 2);
  assert.deepEqual(r.mandates.map((m) => m.id), [2, 1, 0]);
  assert.equal(r.truncated, false);
  const capped = await scanAllMandates(async (id) => rule(id), 5, 2);
  assert.equal(capped.mandates.length, 5);
  assert.equal(capped.truncated, true);
}

// --- ledgers become approximate times ---
assert.equal(ledgerTime(100, 100, 1_000_000), 1_000_000);
assert.equal(ledgerTime(90, 100, 1_000_000), 1_000_000 - 10 * LEDGER_MS);

// --- activity falls back to one day, and rule numbers survive an RPC failure ---
{
  const asked: number[] = [];
  const o = await loadStellarOverview({
    read: async (id) => (id < 2 ? rule(id) : null),
    events: async (n) => {
      asked.push(n);
      if (asked.length === 1) throw new Error("startLedger must be within the ledger range");
      return [];
    },
    latest: async () => 1000,
    now: () => NOW_S * 1000,
  });
  assert.equal(asked.length, 2);
  assert.equal(o.activityDays, 1);
  assert.equal(o.mandates.length, 2);
  const failed = await loadStellarOverview({
    read: async () => null,
    events: async () => {
      throw new Error("down");
    },
    latest: async () => {
      throw new Error("down");
    },
  });
  assert.equal(failed.activityDays, 0);
  assert.equal(failed.activityError, "down");
  assert.equal(failed.latestLedger, null);
}

// --- the numbers on the page ---
{
  const ev = (id: string, kind: StellarPolicyEvent["kind"], ledger: number, data: Record<string, string> = {}): StellarPolicyEvent => ({
    id,
    kind,
    mandateId: 0,
    ledger,
    txHash: "h",
    data,
  });
  const s = stellarStats({
    mandates: [
      rule(0, { spent: 20_0000000n }),
      rule(1, { escrow: 0n }), // unfunded
      rule(2, { escrow: 5_0000000n }), // below one payment
      rule(3, { expiry: NOW_S + 86_400 }), // expiring soon
      rule(4, { revoked: true, owner: G("D") }),
    ],
    events: [
      ev("a", "payment_made", 1000, { amount: "70000000" }),
      ev("b", "payment_made", 990, { amount: "130000000" }),
      ev("c", "mandate_created", 980),
      ev("d", "deposited", 970, { amount: "500000000" }),
      ev("e", "withdrawn", 960, { amount: "10000000" }),
      ev("f", "payment_approved", 950, { amount: "1" }),
      ev("g", "mandate_revoked", 940),
    ],
    latestLedger: 1000,
    readAt: NOW_S * 1000,
    activityDays: 6,
    activityError: null,
    truncated: false,
  });
  assert.equal(s.rules, 5);
  assert.deepEqual(s.byStatus, { Active: 3, Unfunded: 1, Frozen: 0, Revoked: 1, Expired: 0, Spent: 0 });
  assert.equal(s.owners, 2);
  assert.equal(s.agents, 1);
  assert.equal(s.spent, 20_0000000n);
  assert.equal(s.escrow, 50_0000000n * 3n + 5_0000000n);
  assert.equal(s.payments.length, 2);
  assert.equal(s.paid.reduce((a, x) => a + x.v, 0), 20);
  assert.equal(s.largestPayment, 13_0000000n);
  assert.equal(s.created.length, 1);
  assert.equal(s.deposits, 50_0000000n);
  assert.equal(s.withdrawals, 1_0000000n);
  assert.equal(s.approvals, 1);
  assert.equal(s.revokes, 1);
  assert.deepEqual(s.attention.unfunded.map((m) => m.id), [1]);
  assert.deepEqual(s.attention.lowEscrow.map((m) => m.id), [2]);
  assert.deepEqual(s.attention.expiringSoon.map((m) => m.id), [3]);
  assert.equal(s.payments[0].ts, NOW_S * 1000);
}

console.log("stellar monitor tests passed");
