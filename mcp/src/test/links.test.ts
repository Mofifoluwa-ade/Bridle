import { test } from "node:test";
import assert from "node:assert/strict";
import { KeyPair } from "near-api-js";
import { formatNear, getClaimLink, linkPublicKey, listClaimLinks, LinkToolError, type LinksDeps } from "../links.js";

const NOW = 1_800_000_000_000; // ms
const ns = (ms: number) => String(BigInt(ms) * 1_000_000n);
const NEAR = 10n ** 24n;

const kp = KeyPair.fromRandom("ed25519");
const SECRET = kp.toString();
const PUB = kp.getPublicKey().toString();

const rec = (o: object = {}) => ({
  key: PUB, sender: "maya.testnet", amount: String(3n * NEAR / 2n), fee: "0", state: "Open",
  created_at: ns(NOW - 3_600_000), expires_at: ns(NOW + 3_600_000), closed_at: null, claimed_by: null, source: null, ...o,
});

function deps(links: Record<string, unknown>, rules: Record<string, unknown> = {}, linksMissing = false): LinksDeps & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    linksContract: "links.bridle.testnet",
    rulesContract: "bridle.testnet",
    viewOn: async (account, method, args) => {
      calls.push(`${account}.${method}`);
      if (account === "links.bridle.testnet") {
        if (linksMissing) throw new Error("account links.bridle.testnet does not exist while viewing");
        return (method === "get_link" ? links[String(args?.key)] ?? null : links["list"]) as never;
      }
      return (rules[String(args?.key)] ?? null) as never;
    },
  };
}

test("the public key comes from a link, a secret or a public key, and matches near-api-js", () => {
  assert.equal(linkPublicKey(`https://usebridle.xyz/claim?m=hi#${SECRET}`), PUB);
  assert.equal(linkPublicKey(`https://claim.usebridle.xyz/#${encodeURIComponent(SECRET)}`), PUB);
  assert.equal(linkPublicKey(SECRET), PUB);
  assert.equal(linkPublicKey(PUB), PUB);
  assert.throws(() => linkPublicKey("not a link 0OIl"), LinkToolError);
});

test("amounts read as NEAR decimals", () => {
  assert.equal(formatNear(3n * NEAR / 2n), "1.5");
  assert.equal(formatNear(NEAR), "1");
  assert.equal(formatNear(10n ** 22n), "0.01");
});

test("a claimed link says who claimed it; the secret is never sent", async () => {
  const d = deps({ [PUB]: rec({ state: "Claimed", claimed_by: "godwin.testnet", closed_at: ns(NOW - 60_000) }) });
  const out = await getClaimLink(d, { link: `https://usebridle.xyz/claim#${SECRET}` }, NOW);
  assert.equal(out.status, "claimed");
  assert.equal((out as { claimed_by: string }).claimed_by, "godwin.testnet");
  assert.equal(out.amount_near, "1.5");
  assert.ok(d.calls.every((c) => !c.includes(SECRET)));
});

test("an open link past its expiry reads as expired", async () => {
  const out = await getClaimLink(deps({ [PUB]: rec({ expires_at: ns(NOW - 1) }) }), { link: PUB }, NOW);
  assert.match(out.status, /expired/);
});

test("imported history says where it came from", async () => {
  const out = await getClaimLink(deps({ [PUB]: rec({ state: "Cancelled", source: "bridle.testnet" }) }), { link: PUB }, NOW);
  assert.equal(out.status, "taken back by the sender");
  assert.match((out as { note: string }).note, /bridle\.testnet/);
});

test("an open link on the rules contract is found when the links contract does not know it", async () => {
  const d = deps({}, { [PUB]: { sender: "maya.testnet", amount: String(NEAR), expires_at: ns(NOW + 1000), state: "Open" } });
  const out = await getClaimLink(d, { link: PUB }, NOW);
  assert.equal(out.status, "waiting to be claimed");
  assert.deepEqual(d.calls, ["links.bridle.testnet.get_link", "bridle.testnet.get_claim"]);
});

test("before the links contract is deployed, lookups fall back and listing says so", async () => {
  const out = await getClaimLink(deps({}, {}, true), { link: PUB }, NOW);
  assert.equal(out.status, "not found");
  await assert.rejects(listClaimLinks(deps({}, {}, true), { sender: "maya.testnet" }, NOW), /not deployed yet/);
});

test("listing returns each link with what happened to it", async () => {
  const out = await listClaimLinks(deps({ list: [rec(), rec({ state: "Failed" })] }), { sender: "maya.testnet" }, NOW);
  assert.equal(out.count, 2);
  assert.deepEqual(out.links.map((l) => l.status), ["waiting to be claimed", "not made; everything was refunded to the sender"]);
});
