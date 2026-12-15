import assert from "node:assert/strict";
import { ed25519 } from "@noble/curves/ed25519";
import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { describeLinkKey, linkKey, parseLinkKey, validId } from "../lib/telegram/identity.ts";
import { recoverEvmSigner, sep53Hash, stellarPublicKey, verifyStellarMessage } from "../lib/telegram/sigs.ts";
import { proofMessage, proofMessageValid } from "../lib/telegram/nep413.ts";
import { sendStellarOwnerAlerts } from "../lib/telegram/stellarAlerts.ts";
import type { StellarPolicyEvent } from "../lib/stellar/events.ts";

const sdk = await import("@stellar/stellar-sdk");
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

// --- link keys: NEAR stays as it was, other chains are prefixed and cannot collide ---
assert.equal(linkKey("near", "sage.testnet"), "sage.testnet");
assert.equal(linkKey("evm", "0xAbC0000000000000000000000000000000000001"), "evm:0xabc0000000000000000000000000000000000001");
const G = sdk.Keypair.random().publicKey();
assert.equal(linkKey("stellar", G), `stellar:${G}`);
assert.deepEqual(parseLinkKey(`stellar:${G}`), { chain: "stellar", id: G });
assert.deepEqual(parseLinkKey("sage.testnet"), { chain: "near", id: "sage.testnet" });
assert.ok(!validId("near", "evm:0xabc"));
assert.ok(validId("stellar", G) && !validId("stellar", G.toLowerCase()));
assert.match(describeLinkKey(`stellar:${G}`), /\(Stellar\)$/);
assert.match(describeLinkKey("sage.testnet"), /sage\.testnet \(NEAR\)/);

// --- Stellar: G-address decoding matches the SDK, SEP-53 signature verifies ---
const kp = sdk.Keypair.random();
assert.equal(hex(stellarPublicKey(kp.publicKey())!), hex(kp.rawPublicKey()));
assert.equal(stellarPublicKey(kp.publicKey().slice(0, -1) + (kp.publicKey().endsWith("A") ? "B" : "A")), null, "bad checksum");
const now = Date.now();
const msg = proofMessage("link", kp.publicKey(), new Date(now).toISOString());
assert.ok(proofMessageValid("link", msg, kp.publicKey(), now));
const stellarSig = Buffer.from(kp.sign(Buffer.from(sep53Hash(msg)))).toString("base64");
assert.equal(verifyStellarMessage(kp.publicKey(), msg, stellarSig), true);
assert.equal(verifyStellarMessage(kp.publicKey(), msg + "x", stellarSig), false);
assert.equal(verifyStellarMessage(sdk.Keypair.random().publicKey(), msg, stellarSig), false, "another account");
// Stellar wallets' signMessage (SEP-53, via Stellar Wallets Kit); the SDK's helper must agree with ours when present.
if (typeof (sdk.Keypair.prototype as { signMessage?: unknown }).signMessage === "function") {
  const viaSdk = Buffer.from((kp as unknown as { signMessage(m: string): Buffer }).signMessage(msg)).toString("base64");
  assert.equal(verifyStellarMessage(kp.publicKey(), msg, viaSdk), true, "SDK SEP-53 signMessage");
}
void ed25519;

// --- EVM: personal_sign recovers the signer ---
const sk = secp256k1.utils.randomPrivateKey();
const pub = secp256k1.getPublicKey(sk, false);
const addr = `0x${hex(keccak_256(pub.slice(1)).slice(-20))}`;
const evmMsg = proofMessage("link", addr, new Date(now).toISOString());
const body = new TextEncoder().encode(evmMsg);
const prefixed = new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${body.length}`), ...body]);
const sig = secp256k1.sign(keccak_256(prefixed), sk);
const evmSig = `0x${hex(sig.toCompactRawBytes())}${(27 + sig.recovery).toString(16)}`;
assert.equal(recoverEvmSigner(evmMsg, evmSig), addr);
assert.notEqual(recoverEvmSigner(evmMsg + "x", evmSig), addr);
assert.equal(recoverEvmSigner(evmMsg, "0x1234"), null);

// --- Stellar alerts: owner of the paying rule gets each payment once ---
const OWNER = sdk.Keypair.random().publicKey();
const ev = (id: string, kind: StellarPolicyEvent["kind"], mandateId: number) =>
  ({ id, kind, mandateId, ledger: 1, txHash: "ab".repeat(32), data: { amount: "50000000", payee: "GPAYEE" } }) as unknown as StellarPolicyEvent;
const claimed = new Set<string>();
const sent: [number, string][] = [];
const deps = {
  events: async () => [ev("1", "payment_made", 0), ev("2", "deposited", 0), ev("3", "payment_made", 1)],
  ownerOf: async (id: number) => (id === 0 ? OWNER : "GSOMEONEELSE"),
  chatsFor: async (keys: string[]) => Object.fromEntries(keys.filter((k) => k === `stellar:${OWNER}`).map((k) => [k, 42])),
  claimSent: async (k: string) => (claimed.has(k) ? false : (claimed.add(k), true)),
  releaseSent: async (k: string) => void claimed.delete(k),
  send: async (chat: number, a: { title: string }) => (sent.push([chat, a.title]), true),
  appUrl: "https://usebridle.xyz",
  explorerTx: (h: string) => `https://x/${h}`,
  nowMs: now,
};
let r = await sendStellarOwnerAlerts(deps);
assert.deepEqual(r, { checked: 2, sent: 1, failed: 0 });
assert.deepEqual(sent, [[42, "Stellar payment sent (rule #0)"]]);
r = await sendStellarOwnerAlerts(deps);
assert.equal(r.sent, 0, "each payment is sent once");
// A failed send is given back so the next run retries it.
claimed.clear();
sent.length = 0;
r = await sendStellarOwnerAlerts({ ...deps, send: async () => false });
assert.deepEqual(r, { checked: 2, sent: 0, failed: 1 });
assert.equal(claimed.size, 0);

console.log("telegram chain tests passed");
