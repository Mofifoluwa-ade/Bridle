import assert from "node:assert/strict";
import { usdPrice, isPriceAsset } from "../lib/price.ts";

const res = (body: unknown, ok = true) => ({ ok, json: async () => body }) as Response;
const route = (table: Record<string, () => Response>) =>
  (async (url: string) => {
    const host = new URL(url).host;
    const r = table[host];
    if (!r) throw new Error("unreachable " + host);
    return r();
  }) as unknown as typeof fetch;

assert.equal(isPriceAsset("xlm"), true);
assert.equal(isPriceAsset("near"), true);
assert.equal(isPriceAsset("eth"), true);
assert.equal(isPriceAsset("doge"), false);

// First source that answers wins.
assert.equal(await usdPrice("xlm", route({ "api.coinbase.com": () => res({ data: { amount: "0.4213" } }) })), 0.4213);
// A region block or garbage moves on to the next source.
assert.equal(
  await usdPrice("near", route({ "api.coinbase.com": () => res({}, false), "api.kraken.com": () => res({ error: [], result: { NEARUSD: { c: ["2.51", "1"] } } }) })),
  2.51,
);
assert.equal(await usdPrice("eth", route({ "api.coingecko.com": () => res({ ethereum: { usd: 3100.5 } }) })), 3100.5);
// Nothing answers: null, never a made-up number.
assert.equal(await usdPrice("xlm", route({})), null);
assert.equal(await usdPrice("xlm", route({ "api.coinbase.com": () => res({ data: { amount: "-1" } }) })), null);

console.log("price: ok");
