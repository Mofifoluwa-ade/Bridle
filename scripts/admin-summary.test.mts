import assert from "node:assert/strict";
import { summarizePasskeys } from "../lib/passkey/summary.ts";

const now = Date.parse("2026-12-17T12:00:00Z");
const G = "G" + "A".repeat(55);
const s = summarizePasskeys(
  [
    { account: "alice.testnet", created_at: "2026-12-16T00:00:00Z", last_used_at: "2026-12-17T00:00:00Z" },
    { account: "alice.testnet", created_at: "2026-11-01T00:00:00Z", last_used_at: null },
    { account: G, created_at: "2026-12-17T10:00:00Z", last_used_at: "2026-11-01T00:00:00Z" },
  ],
  now,
);
assert.deepEqual(s, { passkeys: 3, accounts: { near: 1, stellar: 1 }, addedWeek: 2, usedWeek: 1, neverUsed: 1, lastAdded: "2026-12-17T10:00:00Z" });
assert.deepEqual(summarizePasskeys([], now), { passkeys: 0, accounts: { near: 0, stellar: 0 }, addedWeek: 0, usedWeek: 0, neverUsed: 0, lastAdded: null });
// A lowercase g… name is a NEAR account, not Stellar.
assert.equal(summarizePasskeys([{ account: G.toLowerCase(), created_at: "2026-12-01T00:00:00Z", last_used_at: null }], now).accounts.near, 1);
console.log("admin summary tests passed");
