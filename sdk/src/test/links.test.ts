import { test } from "node:test";
import assert from "node:assert/strict";
import { BridleLinks } from "../index.js";

test("BridleLinks reads through its deps and never sends the secret", async () => {
  const calls: string[] = [];
  const links = new BridleLinks({
    deps: {
      linksContract: "links.bridle.testnet",
      viewOn: async (account, method, args) => {
        calls.push(`${account}.${method}:${JSON.stringify(args)}`);
        return (method === "list_links_by" ? [] : null) as never;
      },
    },
  });
  // A 64-byte ed25519 secret: seed bytes 1..32 followed by public key bytes 100..131.
  const secret = "ed25519:2Ana1pUpv2ZbMVkwF5FXapYeBEjdxDatLn7nvJkhgTSc8RsjdBF4w2GSfHj5QYHd47bXiDQ5YJ7hMCDqDRjK3fp";
  const pub = "ed25519:7kuT1dfMhUysWcLEV1eYk8ir7RTjszHmsUdrrPQNThcv";
  const one = await links.get(`https://usebridle.xyz/claim#${secret}`);
  assert.equal(one.status, "not found");
  assert.equal((one as { public_key: string }).public_key, pub);
  assert.ok(calls.length > 0 && calls.every((c) => !c.includes(secret.slice(8))));
  assert.equal((await links.listBy("maya.testnet")).count, 0);
});
