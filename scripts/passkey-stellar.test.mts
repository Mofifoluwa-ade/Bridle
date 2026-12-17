import assert from "node:assert/strict";
import * as sdk from "@stellar/stellar-sdk";
import { verifyStellarMessage } from "../lib/telegram/sigs.ts";
import { decodeStellarSeed, signSep53, stellarAddressOfSecret } from "../lib/stellar/strkey.ts";

process.env.PASSKEY_CHALLENGE_SECRET = "test-challenge-secret-0123456789abcdef";
process.env.PASSKEY_AT_REST_KEY = Buffer.alloc(32, 7).toString("base64");

const kp = sdk.Keypair.random();
const G = kp.publicKey();
const S = kp.secret();
const TESTNET = sdk.Networks.TESTNET;

// Stellar keys without the SDK: the seed, the address, and a SEP-53 signature any wallet would make.
{
  assert.deepEqual(decodeStellarSeed(S), new Uint8Array(kp.rawSecretKey()));
  assert.equal(stellarAddressOfSecret(S), G);
  assert.equal(decodeStellarSeed(G), null, "an address is not a secret");
  assert.equal(decodeStellarSeed(S.slice(0, -1) + (S.endsWith("A") ? "B" : "A")), null, "a typo fails the checksum");
  assert.equal(decodeStellarSeed("ed25519:abc"), null);
  const sig = signSep53(S, "hello");
  assert.ok(verifyStellarMessage(G, "hello", sig));
  assert.ok(!verifyStellarMessage(G, "hello!", sig));
}

// The backup proof for a Stellar account is signed by the account's own key.
{
  const { signProof } = await import("../lib/passkey/client.ts");
  const { passkeyProofValid } = await import("../lib/passkey/proof.ts");
  const p = signProof(G, S);
  assert.equal(p.account, G);
  assert.equal(p.publicKey, G);
  assert.ok(passkeyProofValid(p.message, G, Date.now()));
  assert.ok(verifyStellarMessage(G, p.message, p.signature));
  const other = sdk.Keypair.random();
  assert.throws(() => signProof(other.publicKey(), S), /does not belong/, "a key for another account is refused before anything is sent");
}

// Horizon says whether the account's own key still runs it.
{
  const { masterKeyControls } = await import("../lib/passkey/stellarProof.ts");
  const acct = (master: number, med: number, extra: { key: string; weight: number }[] = []) => ({
    id: G,
    thresholds: { low_threshold: 0, med_threshold: med, high_threshold: med },
    signers: [{ key: G, weight: master, type: "ed25519_public_key" }, ...extra],
  });
  assert.equal(masterKeyControls(acct(1, 0), G), true, "a fresh claim account");
  assert.equal(masterKeyControls(acct(0, 0), G), false, "master key switched off");
  assert.equal(masterKeyControls(acct(1, 2, [{ key: "GOTHER", weight: 2 }]), G), false, "needs another signer too");
  assert.equal(masterKeyControls(acct(2, 2), G), true);
  assert.equal(masterKeyControls({ ...acct(1, 0), id: "GELSE" }, G), false, "another account");
  assert.equal(masterKeyControls(null, G), false, "not open");
}

// The server takes Stellar addresses as account ids.
{
  const { handleOptions } = await import("../lib/passkey/server.ts");
  const deps = { now: Date.now, ip: "1.1.1.1", rpId: "localhost" } as never;
  assert.equal((await handleOptions({ purpose: "register", account: G }, deps)).status, 200);
  const badSum = G.slice(0, -1) + (G.endsWith("A") ? "B" : "A");
  assert.equal((await handleOptions({ purpose: "register", account: badSum }, deps)).status, 400, "a mistyped Stellar address");
  assert.equal((await handleOptions({ purpose: "register", account: "G123" }, deps)).status, 400);
  assert.equal((await handleOptions({ purpose: "register", account: "maya.testnet" }, deps)).status, 200, "NEAR still works");

  // The list endpoint, which the claim page asks first to see whether passkeys are on.
  const { handleList } = await import("../lib/passkey/server.ts");
  const store = { getPasskeys: async (a: string) => (a === G ? [{ credentialId: "c1", createdAt: "t", lastUsedAt: null, keyPublic: G }] : []) };
  const listed = await handleList(G, { store } as never);
  assert.equal(listed.status, 200, "a Stellar address can be listed");
  assert.deepEqual(listed.body, { passkeys: [{ credentialId: "c1", createdAt: "t", lastUsedAt: null, keyPublic: G }], enabled: true });
  assert.equal((await handleList("maya.testnet", { store } as never)).status, 200);
  assert.equal((await handleList(badSum, { store } as never)).status, 400);
  assert.equal((await handleList("", { store } as never)).status, 400);
}

// The last account name may be a Stellar address.
{
  const { rememberAccount, lastAccount } = await import("../lib/passkey/session.ts");
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  rememberAccount(G, store);
  assert.equal(lastAccount(store), G);
}

// The passkey Stellar wallet signs on the page, after asking for the passkey again.
{
  const { createPasskeyStellarWallet } = await import("../lib/stellar/passkeyWallet.ts");
  const { createKeyHolder } = await import("../lib/passkey/session.ts");
  const holder = createKeyHolder();
  let asked = 0;
  const w = createPasskeyStellarWallet({ holder, networkPassphrase: TESTNET, stepUp: async () => void asked++ });
  assert.deepEqual(await w.detect(), { status: "not-connected" });
  const unsigned = new sdk.TransactionBuilder(new sdk.Account(G, "1"), { fee: "100", networkPassphrase: TESTNET })
    .addOperation(sdk.Operation.payment({ destination: sdk.Keypair.random().publicKey(), asset: sdk.Asset.native(), amount: "1" }))
    .setTimeout(60)
    .build()
    .toXDR();
  await assert.rejects(w.sign(unsigned, { networkPassphrase: TESTNET, address: G }), /Sign in with your passkey/);

  holder.set(G, S);
  const s = await w.detect();
  assert.equal(s.status, "connected");
  assert.equal(s.status === "connected" && s.address, G);
  assert.equal(s.status === "connected" && s.walletName, "Passkey");
  const signed = await w.sign(unsigned, { networkPassphrase: TESTNET, address: G });
  assert.equal(asked, 1, "every transaction asks for the passkey again");
  const tx = sdk.TransactionBuilder.fromXDR(signed, TESTNET) as sdk.Transaction;
  assert.equal(tx.signatures.length, 1);
  assert.ok(kp.verify(tx.hash(), Buffer.from(tx.signatures[0].toXDR()).subarray(-64)), "signed by the account key");

  await assert.rejects(w.sign(unsigned, { networkPassphrase: TESTNET, address: sdk.Keypair.random().publicKey() }), /another account/);
  await assert.rejects(w.sign(unsigned, { networkPassphrase: "Public Global Stellar Network ; September 2015", address: G }), /testnet/);
  const before = asked;
  await assert.rejects(
    createPasskeyStellarWallet({ holder, networkPassphrase: TESTNET, stepUp: async () => { throw new Error("Cancelled. Nothing was sent."); } }).sign(unsigned, { networkPassphrase: TESTNET, address: G }),
    /Cancelled/,
  );
  assert.equal(asked, before);

  const msg = await w.signMessage("link telegram", G);
  assert.ok(verifyStellarMessage(G, "link telegram", msg), "messages sign locally, no prompt");
  assert.deepEqual(await w.disconnect(), { status: "not-connected" });
  assert.equal(holder.get(), null, "signing out forgets the key");
}

console.log("stellar passkey tests passed");
