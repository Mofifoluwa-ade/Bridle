import assert from "node:assert/strict";
import { transferInvocation } from "../lib/stellar/mandate.ts";
import { encodeInvocationArgs } from "../lib/stellar/transport.ts";
import { buildStellarRequestLink, parseStellarRequest } from "../lib/stellar/request.ts";
import { formatXlm, isStellarAccount, parseXlm } from "../lib/stellar/xlm.ts";
import { railSupportsPath } from "../lib/rail.ts";

const A = "GA2POIXAR2WZKJDLYFHXCVAKUTIQNQKTF2XZIILVSLX6NWZPESA5NYFF";
const B = "GBU2SQRGJ3UGKANUFYCRNTVSVBBSHBQ7GCR7JGWFUAVDGJCHD5GV7YM7";

// A plain XLM transfer: from, to, amount in SAC order and types.
const inv = transferInvocation("CDLZ", A, B, 25_000_000n);
assert.equal(inv.method, "transfer");
assert.equal(inv.signer, "sender");
assert.deepEqual(encodeInvocationArgs(inv), [
  { name: "from", type: "address", value: A },
  { name: "to", type: "address", value: B },
  { name: "amount", type: "i128", value: "25000000" },
]);

// XLM helpers.
assert.equal(parseXlm("2.5"), 25_000_000n);
assert.equal(parseXlm("1.12345678"), null);
assert.equal(formatXlm(25_000_000n), "2.5");
assert.ok(isStellarAccount(A));
assert.ok(!isStellarAccount("alice.testnet"));

// Request links round-trip, and the parser trusts nothing.
const link = buildStellarRequestLink("https://usebridle.xyz", { to: A, amount: "2.5", memo: "lunch\u0007 " });
const url = new URL(link);
assert.equal(url.pathname, "/pay");
assert.equal(url.searchParams.get("chain"), "stellar");
const parsed = parseStellarRequest((k) => url.searchParams.get(k));
assert.deepEqual(parsed, { ok: true, to: A, amount: "2.5", stroops: 25_000_000n, memo: "lunch" });
const open = parseStellarRequest((k) => ({ to: A } as Record<string, string>)[k] ?? null);
assert.equal(open.ok && open.stroops, null);
assert.equal(parseStellarRequest(() => null).ok, false);
assert.equal(parseStellarRequest((k) => ({ to: "bob.testnet" } as Record<string, string>)[k] ?? null).ok, false);
assert.equal(parseStellarRequest((k) => ({ to: A, amount: "-1" } as Record<string, string>)[k] ?? null).ok, false);
assert.equal(parseStellarRequest((k) => ({ to: A, amount: "0" } as Record<string, string>)[k] ?? null).ok, false);

// Send, Request, Test agent and Connect now exist on Stellar; proposals stay NEAR only.
for (const p of ["/app/send", "/app/request", "/app/agent", "/app/connect"]) assert.ok(railSupportsPath("stellar", p), p);
assert.ok(!railSupportsPath("stellar", "/app/proposals"));

console.log("stellar pages tests passed");
