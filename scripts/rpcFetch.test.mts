import assert from "node:assert/strict";
import { pollDelay, rpcFetch } from "../lib/rpcFetch.ts";

const res = (status: number) => ({ status }) as Response;
const noSleep = async () => {};
const calls: string[] = [];
const seq = (...steps: Array<number | Error>) => {
  let i = 0;
  calls.length = 0;
  return (async (url: string) => {
    calls.push(url);
    const s = steps[Math.min(i++, steps.length - 1)];
    if (s instanceof Error) throw s;
    return res(s);
  }) as unknown as typeof fetch;
};
const opts = (f: typeof fetch) => ({ endpoints: ["a", "b"], fetchImpl: f, sleep: noSleep });

// A 429 on the first endpoint falls through to the second.
assert.equal((await rpcFetch("{}", opts(seq(429, 200)))).status, 200);
assert.deepEqual(calls, ["a", "b"]);

// A network error is retried, and a later round can succeed.
assert.equal((await rpcFetch("{}", opts(seq(new Error("fetch failed"), new Error("fetch failed"), 200)))).status, 200);
assert.deepEqual(calls, ["a", "b", "a"]);

// A 4xx is returned for the caller to read, not retried.
assert.equal((await rpcFetch("{}", opts(seq(400)))).status, 400);
assert.equal(calls.length, 1);

// All endpoints failing in every round throws the last error.
await assert.rejects(rpcFetch("{}", opts(seq(503))), /503/);
assert.equal(calls.length, 4);

// A hung endpoint is aborted by the timeout.
const hang = ((_u: string, init: RequestInit) => new Promise((_, rej) => init.signal!.addEventListener("abort", () => rej(Object.assign(new Error("x"), { name: "AbortError" }))))) as unknown as typeof fetch;
await assert.rejects(rpcFetch("{}", { endpoints: ["a"], rounds: 1, timeoutMs: 20, fetchImpl: hang, sleep: noSleep }), /in time/);

// Polling slows down after failures and is capped.
assert.equal(pollDelay(8000, 0), 8000);
assert.equal(pollDelay(8000, 1), 16000);
assert.equal(pollDelay(8000, 2), 32000);
assert.equal(pollDelay(8000, 9), 60000);

console.log("rpcFetch tests passed");
