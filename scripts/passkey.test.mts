import assert from "node:assert/strict";
import { PRF_SALT, unwrapKey, wrapKey } from "../lib/passkey/wrap.ts";

process.env.PASSKEY_CHALLENGE_SECRET = "test-challenge-secret-0123456789abcdef";
process.env.PASSKEY_AT_REST_KEY = Buffer.alloc(32, 7).toString("base64");
const { makeChallenge, checkChallenge, challengeNonce } = await import("../lib/passkey/challenge.ts");
const { sealAtRest, openAtRest } = await import("../lib/passkey/atRest.ts");

const secret = crypto.getRandomValues(new Uint8Array(32));
const KEY = "ed25519:3D4YudUahN1nawWogh8pAKSj92sUNMdbZGjn7kERKzYoTy8tnFQuwoGUC51DowKqorvkr2pytJSnwuSbsNVfqygr";

// Task 1: key wrapping.
{
  const blob = await wrapKey(secret, KEY, "maya.testnet");
  assert.equal(await unwrapKey(secret, blob, "maya.testnet"), KEY, "roundtrip returns the same key");
  await assert.rejects(unwrapKey(crypto.getRandomValues(new Uint8Array(32)), blob, "maya.testnet"), "wrong secret throws");
  await assert.rejects(unwrapKey(secret, blob, "other.testnet"), "different account id throws");
  const raw = Buffer.from(blob, "base64url");
  const flipped = Buffer.from(raw);
  flipped[flipped.length - 1] ^= 1;
  await assert.rejects(unwrapKey(secret, flipped.toString("base64url"), "maya.testnet"), "flipped byte throws");
  const v2 = Buffer.from(raw);
  v2[0] = 2;
  await assert.rejects(unwrapKey(secret, v2.toString("base64url"), "maya.testnet"), /unsupported backup version/);
  assert.notEqual(await wrapKey(secret, KEY, "maya.testnet"), blob, "two wraps of the same key differ");
  assert.equal(new TextDecoder().decode(PRF_SALT), "bridle-key-wrap-v1");
}

// Task 2: challenges and at-rest encryption.
{
  const t = 1_800_000_000_000;
  const c = makeChallenge("fetch", "maya.testnet", t);
  assert.ok(checkChallenge(c, "fetch", "maya.testnet", t + 1000), "challenge verifies for same purpose and account");
  assert.ok(!checkChallenge(c, "fetch", "other.testnet", t + 1000), "challenge fails for another account");
  assert.ok(!checkChallenge(c, "register", "maya.testnet", t + 1000), "challenge fails for another purpose");
  assert.ok(!checkChallenge(c, "fetch", "maya.testnet", t + 2 * 60_000 + 1), "challenge fails after 2 minutes");
  const parts = c.split(".");
  const tampered = [parts[0], String(Number(parts[1]) + 60_000), parts[2]].join(".");
  assert.ok(!checkChallenge(tampered, "fetch", "maya.testnet", t + 1000), "tampered challenge fails");
  assert.ok(!checkChallenge("junk", "fetch", "maya.testnet", t), "junk challenge fails");
  assert.notEqual(makeChallenge("fetch", "maya.testnet", t), c, "two challenges differ");
  assert.equal(challengeNonce(c), parts[0]);

  const sealed = sealAtRest("blob-abc");
  assert.notEqual(sealed, "blob-abc");
  assert.equal(openAtRest(sealed), "blob-abc", "sealAtRest roundtrip");
  const keep = process.env.PASSKEY_AT_REST_KEY;
  process.env.PASSKEY_AT_REST_KEY = Buffer.alloc(32, 9).toString("base64");
  assert.throws(() => openAtRest(sealed), "openAtRest with a different key throws");
  process.env.PASSKEY_AT_REST_KEY = keep;
}

console.log("passkey tests passed");
