import assert from "node:assert/strict";
import { ed25519 } from "@noble/curves/ed25519";
import { nep413Hash, verifyNep413, proofMessage, proofMessageValid, LINK_RECIPIENT } from "../lib/telegram/nep413.ts";
import { baseEncode } from "@near-js/utils";

const sk = ed25519.utils.randomPrivateKey();
const pk = "ed25519:" + baseEncode(ed25519.getPublicKey(sk));
const nonce = new Uint8Array(32).fill(7);
const now = Date.now();
const message = proofMessage("link", "sage.testnet", new Date(now).toISOString());
const sig = Buffer.from(ed25519.sign(nep413Hash(message, nonce, LINK_RECIPIENT), sk)).toString("base64");

assert.equal(verifyNep413({ message, nonce, recipient: LINK_RECIPIENT, publicKey: pk, signature: sig }), true);
// Any change to the message, nonce, recipient or key breaks it.
assert.equal(verifyNep413({ message: message + "x", nonce, recipient: LINK_RECIPIENT, publicKey: pk, signature: sig }), false);
assert.equal(verifyNep413({ message, nonce: new Uint8Array(32).fill(8), recipient: LINK_RECIPIENT, publicKey: pk, signature: sig }), false);
assert.equal(verifyNep413({ message, nonce, recipient: "other", publicKey: pk, signature: sig }), false);
const otherPk = "ed25519:" + baseEncode(ed25519.getPublicKey(ed25519.utils.randomPrivateKey()));
assert.equal(verifyNep413({ message, nonce, recipient: LINK_RECIPIENT, publicKey: otherPk, signature: sig }), false);
assert.equal(verifyNep413({ message, nonce, recipient: LINK_RECIPIENT, publicKey: pk, signature: "not-a-signature" }), false);
// ed25519:base58 signatures are accepted too.
const sigB58 = "ed25519:" + baseEncode(Buffer.from(sig, "base64"));
assert.equal(verifyNep413({ message, nonce, recipient: LINK_RECIPIENT, publicKey: pk, signature: sigB58 }), true);

// The message must name the same account, match the action, and be recent.
assert.equal(proofMessageValid("link", message, "sage.testnet", now), true);
assert.equal(proofMessageValid("link", message, "someone-else.testnet", now), false);
assert.equal(proofMessageValid("link", message, "sage.testnet", now + 11 * 60_000), false);
assert.equal(proofMessageValid("link", "hello", "sage.testnet", now), false);
assert.equal(proofMessageValid("unlink", message, "sage.testnet", now), false, "a link proof cannot be used to unlink");
const un = proofMessage("unlink", "sage.testnet", new Date(now).toISOString());
assert.equal(proofMessageValid("unlink", un, "sage.testnet", now), true);
assert.equal(proofMessageValid("link", un, "sage.testnet", now), false);

console.log("telegram proof tests passed");
