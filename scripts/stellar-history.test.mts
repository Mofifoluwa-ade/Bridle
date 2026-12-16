import assert from "node:assert/strict";
import { fromRow, indexStellarEvents, readStellarHistory, toRow } from "../lib/stellar/history.ts";
import { mergeEvents } from "../lib/stellar/historyClient.ts";
import type { StellarPolicyEvent } from "../lib/stellar/events.ts";

const ev = (id: string, ledger: number, kind = "payment_made"): StellarPolicyEvent => ({
  id,
  kind: kind as StellarPolicyEvent["kind"],
  mandateId: 2,
  ledger,
  txHash: `tx${id}`,
  data: { amount: "10" },
});

// A fake Supabase: cursor table + events table.
function fakeStore(saved?: { cursor: string | null; last_ledger: number }) {
  const rows = new Map<string, ReturnType<typeof toRow>>();
  let cursor = saved ?? null;
  const calls: string[] = [];
  const rest = async (path: string, init: RequestInit = {}) => {
    calls.push(`${init.method ?? "GET"} ${path.split("?")[0]}`);
    if (path.startsWith("bridle_stellar_cursor") && !init.method) return Response.json(cursor ? [cursor] : []);
    if (path.startsWith("bridle_stellar_cursor")) {
      const b = JSON.parse(String(init.body));
      cursor = { cursor: b.cursor, last_ledger: b.last_ledger };
      return new Response(null, { status: 201 });
    }
    if (path.startsWith("bridle_stellar_events") && init.method === "POST") {
      for (const r of JSON.parse(String(init.body))) if (!rows.has(r.id)) rows.set(r.id, r);
      return new Response(null, { status: 201 });
    }
    const list = [...rows.values()].sort((a, b) => b.ledger - a.ledger);
    return Response.json(list);
  };
  return { rest, rows, calls, get cursor() { return cursor; } };
}

// First run: no cursor, starts from RPC retention, pages until empty.
{
  const s = fakeStore();
  const pages = [[ev("a", 100), ev("b", 101)], [ev("c", 105)], []];
  let starts: (number | undefined)[] = [];
  const poll = (async (a: { state: { cursor: string | null }; startLedger?: number }) => {
    starts.push(a.startLedger);
    const events = pages.shift() ?? [];
    return { events, alerts: [], alertEventIds: [], state: { cursor: `c${3 - pages.length}`, seenIds: events.map((e) => e.id) }, latestLedger: 200 };
  }) as never;
  const out = await indexStellarEvents({ rest: s.rest, poll, latest: async () => 200_000, contract: "C" });
  assert.equal(out.added, 3);
  assert.equal(out.lastLedger, 105);
  assert.equal(s.rows.size, 3);
  assert.ok(starts[0]! > 1 && starts[1] === undefined, "starts from a ledger once, then follows the cursor");
  assert.equal(s.cursor?.last_ledger, 105);
}

// Resume from the saved cursor; a refused (expired) cursor restarts from retention.
{
  const s = fakeStore({ cursor: "old", last_ledger: 50 });
  let n = 0;
  const poll = (async (a: { state: { cursor: string | null }; startLedger?: number }) => {
    n++;
    if (a.state.cursor === "old") throw new Error("cursor too old");
    if (a.startLedger !== undefined) assert.ok(a.startLedger >= 51);
    return { events: n === 2 ? [ev("d", 300)] : [], alerts: [], alertEventIds: [], state: { cursor: `x${n}`, seenIds: [] }, latestLedger: 400 };
  }) as never;
  const out = await indexStellarEvents({ rest: s.rest, poll, latest: async () => 400, contract: "C" });
  assert.equal(out.added, 1);
}

// Duplicates are ignored; history reads back newest first.
{
  const s = fakeStore();
  const poll = (async () => ({ events: [ev("a", 1), ev("a", 1)], alerts: [], alertEventIds: [], state: { cursor: "z", seenIds: [] }, latestLedger: 2 })) as never;
  await indexStellarEvents({ rest: s.rest, poll, latest: async () => 10, contract: "C", maxPages: 1 });
  assert.equal(s.rows.size, 1);
  const back = await readStellarHistory({ contract: "C" }, s.rest);
  assert.equal(back[0].id, "a");
  assert.deepEqual(fromRow(toRow(ev("q", 9), "C")), ev("q", 9));
}

// Merge keeps one per id, newest first.
assert.deepEqual(mergeEvents([ev("a", 1), ev("b", 3)], [ev("a", 1), ev("c", 2)]).map((e) => e.id), ["b", "c", "a"]);

console.log("stellar history tests passed");
