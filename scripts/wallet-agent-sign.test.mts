import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { compareAgentSignatures } from "../lib/walletAgentSign.ts";
import { nep413Hash } from "../lib/telegram/nep413.ts";

const req = createRequire(import.meta.url);
const { ed25519 } = req("@noble/curves/ed25519");
const { baseEncode } = req("@near-js/utils");

const msg = "Create my Bridle agent for maya.testnet.";
const recipient = "bridle-agent";
const nonce = new Uint8Array(32).fill(7);
const key = () => {
  const sk = ed25519.utils.randomPrivateKey();
  return { sk, pk: "ed25519:" + baseEncode(ed25519.getPublicKey(sk)) };
};
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const sign = (k: { sk: Uint8Array; pk: string }, n = nonce) => ({ publicKey: k.pk, raw: ed25519.sign(nep413Hash(msg, n, recipient), k.sk) as Uint8Array });
const args = { message: msg, recipient, nonce };

const k1 = key();
const a = sign(k1);

// The same signature twice: fine.
assert.deepEqual(compareAgentSignatures(args, { publicKey: a.publicKey, signature: b64(a.raw) }, { publicKey: a.publicKey, signature: b64(a.raw) }), { same: true });
// The same signature in two encodings (base64 and ed25519:base58) is still the same.
assert.deepEqual(
  compareAgentSignatures(args, { publicKey: a.publicKey, signature: b64(a.raw) }, { publicKey: a.publicKey, signature: "ed25519:" + baseEncode(a.raw) }),
  { same: true },
);
// The wallet signed with its own random number instead of Bridle's.
const r1 = sign(k1, new Uint8Array(32).fill(1));
const r2 = sign(k1, new Uint8Array(32).fill(2));
assert.deepEqual(compareAgentSignatures(args, { publicKey: k1.pk, signature: b64(r1.raw) }, { publicKey: k1.pk, signature: b64(r2.raw) }), { same: false, why: "nonce" });
// Two different keys of the account.
const k2 = key();
const b = sign(k2);
assert.deepEqual(compareAgentSignatures(args, { publicKey: k1.pk, signature: b64(a.raw) }, { publicKey: k2.pk, signature: b64(b.raw) }), { same: false, why: "keys" });
// Garbage.
assert.deepEqual(compareAgentSignatures(args, { publicKey: k1.pk, signature: "x" }, { publicKey: k1.pk, signature: "y" }), { same: false, why: "other" });

console.log("wallet agent sign: ok");
