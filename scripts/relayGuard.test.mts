import assert from "node:assert/strict";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { buildEvmOwnerMessage } from "../lib/evmAuth.ts";
import { WindowLimiter, checkRelayNonce, precheckRelay, relayAction } from "../lib/relayGuard.ts";

const priv = secp256k1.utils.randomPrivateKey();
const pub = secp256k1.getPublicKey(priv, false).slice(1);
const owner = "0x" + bytesToHex(keccak_256(pub).slice(-20));
function sign(message: string) {
  const body = utf8ToBytes(message);
  const pre = utf8ToBytes(`\x19Ethereum Signed Message:\n${body.length}`);
  const all = new Uint8Array(pre.length + body.length);
  all.set(pre); all.set(body, pre.length);
  const sig = secp256k1.sign(keccak_256(all), priv);
  return "0x" + sig.toCompactHex() + (sig.recovery + 27).toString(16);
}
const now = 1_700_000_000_000;
const args = { mandate_id: 4, evm_owner: owner, nonce: 0, deadline_ms: now + 60_000, signature: "" };
const msg = buildEvmOwnerMessage({ contractId: "bridle.testnet", evmOwner: owner, nonce: 0, deadlineMs: args.deadline_ms, action: relayAction("evm_revoke", args)! });
args.signature = sign(msg);

assert.deepEqual(precheckRelay("bridle.testnet", "evm_revoke", args, now), { ok: true });
// wrong action, wrong contract, wrong owner, expired, far-future deadline, junk signature
assert.equal(precheckRelay("bridle.testnet", "evm_revoke", { ...args, mandate_id: 5 }, now).ok, false);
assert.equal(precheckRelay("other.testnet", "evm_revoke", args, now).ok, false);
assert.equal(precheckRelay("bridle.testnet", "evm_revoke", { ...args, evm_owner: "0x" + "11".repeat(20) }, now).ok, false);
assert.equal(precheckRelay("bridle.testnet", "evm_revoke", args, now + 120_000).ok, false);
assert.equal(precheckRelay("bridle.testnet", "evm_revoke", { ...args, deadline_ms: now + 3_600_000 }, now).ok, false);
assert.equal(precheckRelay("bridle.testnet", "evm_revoke", { ...args, signature: "0x" + "00".repeat(65) }, now).ok, false);
assert.equal(precheckRelay("bridle.testnet", "nope", args, now).ok, false);

const lim = new WindowLimiter(2, 1000);
assert.ok(lim.allow("a", 0) && lim.allow("a", 1) && !lim.allow("a", 2) && lim.allow("b", 2) && lim.allow("a", 1001));
assert.deepEqual(checkRelayNonce(3, 3), { ok: true });
assert.equal(checkRelayNonce(2, 3).ok, false); // replayed
assert.equal(checkRelayNonce(4, 3).ok, false); // future
assert.equal(checkRelayNonce(0, "junk").ok, false);
console.log("relayGuard ok");
