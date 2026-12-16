import assert from "node:assert/strict";
import { PRF_SALT, unwrapKey, wrapKey } from "../lib/passkey/wrap.ts";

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

console.log("passkey tests passed");
