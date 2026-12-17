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

// Task 3: server handlers with fake verifiers and an in-memory store.
{
  const { handleRegister, handleFetch, handleAdd, handleRemove, handleOptions, webauthnChallenge } = await import("../lib/passkey/server.ts");
  const { passkeyProofMessage } = await import("../lib/passkey/proof.ts");
  type Row = import("../lib/passkeyStore.ts").PasskeyRow;

  function world() {
    const rows = new Map<string, Row>();
    const used = new Set<string>();
    const hits = new Map<string, number>();
    let t = 1_800_000_000_000;
    const deps = {
      now: () => t,
      ip: "1.2.3.4",
      rpId: "usebridle.xyz",
      store: {
        getPasskeys: async (a: string) => [...rows.values()].filter((r) => r.account === a),
        getPasskey: async (id: string) => rows.get(id) ?? null,
        putPasskey: async (r: Row) => void rows.set(r.credentialId, r),
        deletePasskey: async (id: string) => void rows.delete(id),
        touchPasskey: async (id: string, c: number) => void (rows.get(id)!.counter = c),
        useNonce: async (n: string) => (used.has(n) ? false : (used.add(n), true)),
        hitLimit: async (b: string, max: number) => {
          hits.set(b, (hits.get(b) ?? 0) + 1);
          return hits.get(b)! <= max;
        },
      },
      seal: (s: string) => `sealed:${s}`,
      open: (s: string) => s.replace(/^sealed:/, ""),
      verifyProof: async (p: { account?: string; message?: string; publicKey?: string }, account: string) =>
        p.account === account && p.publicKey === "ed25519:good" && p.message === passkeyProofMessage(account, new Date(t).toISOString()),
      verifyRegistration: async (att: { id: string; ok?: boolean }) => (att.ok === false ? null : { credentialId: att.id, publicKey: "pk-" + att.id, counter: 0 }),
      verifyAssertion: async (as: { id: string; ok?: boolean }, _c: string, row: Row) => (as.ok === false ? null : { newCounter: row.counter + 1 }),
    };
    const advance = (ms: number) => (t += ms);
    return { rows, deps, advance };
  }
  // A fake WebAuthn response whose clientDataJSON carries the challenge, as a browser would.
  const resp = (id: string, challenge: string, extra: object = {}) => ({
    id,
    response: { clientDataJSON: Buffer.from(JSON.stringify({ type: "webauthn.get", challenge })).toString("base64url") },
    ...extra,
  });
  const opts = async (w: ReturnType<typeof world>, purpose: string, account: string) =>
    ((await handleOptions({ purpose, account }, w.deps)).body as { challenge: string }).challenge;
  const proof = (w: ReturnType<typeof world>, account: string, publicKey = "ed25519:good") => ({
    account,
    publicKey,
    message: passkeyProofMessage(account, new Date(w.deps.now()).toISOString()),
    nonce: "AA==",
    signature: "sig",
  });
  const register = async (w: ReturnType<typeof world>, account: string, id: string, blob = "BLOB-" + id) => {
    const c = await opts(w, "register", account);
    return handleRegister({ account, attestation: resp(id, c), blob, proof: proof(w, account) }, w.deps);
  };

  {
    const w = world();
    const c = await opts(w, "register", "maya.testnet");
    const r = await handleRegister({ account: "maya.testnet", attestation: resp("cred1", c), blob: "B", proof: proof(w, "maya.testnet", "ed25519:bad") }, w.deps);
    assert.equal(r.status, 400, "register refuses a bad proof");
    assert.equal(w.rows.size, 0);
  }
  {
    const w = world();
    assert.equal((await register(w, "maya.testnet", "cred1")).status, 200);
    assert.equal(w.rows.get("cred1")?.blob, "sealed:BLOB-cred1", "blob is stored sealed");
    assert.equal(w.rows.get("cred1")?.keyPublic, "ed25519:good", "the backed-up key is recorded");
    assert.equal((await register(w, "maya.testnet", "cred2")).status, 200, "register with a valid account-key proof works when a passkey exists");
  }
  {
    const w = world();
    await register(w, "maya.testnet", "cred1");
    const c = await opts(w, "fetch", "maya.testnet");
    const ok = await handleFetch({ account: "maya.testnet", assertion: resp("cred1", c) }, w.deps);
    assert.equal(ok.status, 200);
    assert.equal((ok.body as { blob: string }).blob, "BLOB-cred1", "fetch returns the opened blob on success");
    assert.equal(w.rows.get("cred1")?.counter, 1, "fetch bumps the counter");
    const again = await handleFetch({ account: "maya.testnet", assertion: resp("cred1", c) }, w.deps);
    assert.equal(again.status, 400, "fetch refuses a reused challenge");
  }
  {
    const w = world();
    await register(w, "maya.testnet", "cred1");
    await register(w, "eve.testnet", "evecred");
    const c = await opts(w, "fetch", "maya.testnet");
    const r = await handleFetch({ account: "maya.testnet", assertion: resp("evecred", c) }, w.deps);
    assert.equal(r.status, 400, "fetch refuses an assertion for another account's credential");
  }
  {
    const w = world();
    await register(w, "maya.testnet", "cred1");
    const c = await opts(w, "fetch", "maya.testnet");
    w.advance(2 * 60_000 + 1);
    const r = await handleFetch({ account: "maya.testnet", assertion: resp("cred1", c) }, w.deps);
    assert.equal(r.status, 400, "fetch refuses an expired challenge");
  }
  {
    const w = world();
    await register(w, "maya.testnet", "cred1");
    const bad = await handleFetch({ account: "maya.testnet", assertion: resp("cred1", await opts(w, "fetch", "maya.testnet"), { ok: false }) }, w.deps);
    assert.equal(bad.status, 400, "fetch refuses a bad signature");
    assert.ok(!JSON.stringify(bad.body).includes("BLOB"), "error bodies do not echo the blob");
    let last = 0;
    for (let i = 0; i < 11; i++) last = (await handleFetch({ account: "maya.testnet", assertion: resp("cred1", await opts(w, "fetch", "maya.testnet")) }, w.deps)).status;
    assert.equal(last, 429, "fetch is rate limited after 10 calls");
  }
  {
    const w = world();
    await register(w, "maya.testnet", "cred1");
    const c = await opts(w, "add", "maya.testnet");
    const none = await handleAdd({ account: "maya.testnet", attestation: resp("cred2", c), blob: "B2" }, w.deps);
    assert.equal(none.status, 400, "add refuses with no assertion");
    const c2 = await opts(w, "add", "maya.testnet");
    const ok = await handleAdd({ account: "maya.testnet", assertion: resp("cred1", c2), attestation: resp("cred2", c2), blob: "B2" }, w.deps);
    assert.equal(ok.status, 200, "add works with an assertion from an existing passkey");
    assert.equal(w.rows.get("cred2")?.blob, "sealed:B2");
    assert.equal(w.rows.get("cred2")?.keyPublic, "ed25519:good", "add carries the backed-up key forward");
  }
  {
    const w = world();
    await register(w, "maya.testnet", "cred1");
    const r = await handleRemove({ account: "maya.testnet", assertion: resp("cred1", await opts(w, "remove", "maya.testnet")), credentialId: "cred1" }, w.deps);
    assert.equal(r.status, 409, "remove refuses to delete the last passkey");
    await register(w, "maya.testnet", "cred2");
    const ok = await handleRemove({ account: "maya.testnet", assertion: resp("cred2", await opts(w, "remove", "maya.testnet")), credentialId: "cred1" }, w.deps);
    assert.equal(ok.status, 200);
    assert.ok(!w.rows.has("cred1"));
  }
  {
    const w = world();
    assert.equal((await handleOptions({ purpose: "steal", account: "maya.testnet" }, w.deps)).status, 400, "options refuses an unknown purpose");
    assert.equal((await handleOptions({ purpose: "fetch", account: "NOT VALID" }, w.deps)).status, 400, "options refuses a bad account");
    const c = await opts(w, "fetch", "maya.testnet");
    assert.equal(Buffer.from(c, "base64url").toString().split(".").length, 3, "the WebAuthn challenge wraps the signed challenge");
    assert.equal(webauthnChallenge("a.b.c"), Buffer.from("a.b.c").toString("base64url"));
  }
  {
    assert.equal(passkeyProofMessage("maya.testnet", "2027-01-01T00:00:00.000Z"), "Back up Bridle account maya.testnet with a passkey. Time: 2027-01-01T00:00:00.000Z");
  }

  // Sign in with no account typed: the passkey says which account it backs up.
  {
    const { handleSignIn } = await import("../lib/passkey/server.ts");
    const w = world();
    await register(w, "maya.testnet", "cred1");
    const c = await opts(w, "signin", "");
    assert.ok(c, "options gives a sign-in challenge with no account");
    const ok = await handleSignIn({ assertion: resp("cred1", c) }, w.deps);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { account: "maya.testnet", blob: "BLOB-cred1", credentialId: "cred1", keyPublic: "ed25519:good" });
    assert.equal((await handleSignIn({ assertion: resp("cred1", c) }, w.deps)).status, 400, "a sign-in challenge works once");
    assert.equal((await handleSignIn({ assertion: resp("nobody", await opts(w, "signin", "")) }, w.deps)).status, 400, "an unknown passkey is refused");
    assert.equal((await handleSignIn({ assertion: resp("cred1", await opts(w, "signin", ""), { ok: false }) }, w.deps)).status, 400, "a bad signature is refused");
    assert.equal((await handleSignIn({ assertion: resp("cred1", await opts(w, "fetch", "maya.testnet")) }, w.deps)).status, 400, "a fetch challenge cannot sign in");
    assert.equal((await handleOptions({ purpose: "signin", account: "maya.testnet" }, w.deps)).status, 400, "a sign-in challenge names no account");
    assert.equal((await handleOptions({ purpose: "fetch", account: "" }, w.deps)).status, 400, "other purposes still need an account");
  }
}

// Task 4: the browser client's pure parts.
{
  const { proofMessage, blobKey, isPrfResult, withoutPrf, signProof } = await import("../lib/passkey/client.ts");
  const { passkeyProofValid, PASSKEY_RECIPIENT } = await import("../lib/passkey/proof.ts");
  const { verifyNep413 } = await import("../lib/telegram/nep413.ts");
  assert.equal(proofMessage("maya.testnet", "2027-01-01T00:00:00.000Z"), "Back up Bridle account maya.testnet with a passkey. Time: 2027-01-01T00:00:00.000Z");
  assert.equal(blobKey("maya.testnet"), "bridle.passkey.maya.testnet");
  assert.ok(!isPrfResult(undefined), "isPrfResult rejects a missing result");
  assert.ok(!isPrfResult({}), "isPrfResult rejects an empty result");
  assert.ok(!isPrfResult({ prf: { enabled: true } }), "isPrfResult rejects enabled-without-output");
  assert.ok(!isPrfResult({ prf: { results: { first: new ArrayBuffer(0) } } }), "isPrfResult rejects empty output");
  assert.ok(isPrfResult({ prf: { results: { first: new Uint8Array(32).buffer } } }));
  const r = withoutPrf({ id: "x", response: { clientDataJSON: "c" }, clientExtensionResults: { prf: { results: { first: new Uint8Array(32).buffer } }, credProps: { rk: true } } });
  assert.ok(!JSON.stringify(r).includes("prf"), "the PRF secret is stripped before anything is sent");
  assert.deepEqual(r.clientExtensionResults, { credProps: { rk: true } });
  const p = signProof("maya.testnet", KEY, "2027-01-01T00:00:00.000Z");
  assert.ok(passkeyProofValid(p.message, "maya.testnet", Date.parse("2027-01-01T00:01:00Z")));
  assert.ok(verifyNep413({ message: p.message, nonce: new Uint8Array(Buffer.from(p.nonce, "base64")), recipient: PASSKEY_RECIPIENT, publicKey: p.publicKey, signature: p.signature }), "the proof verifies as NEP-413 under the passkey recipient");
}

// Task 5: when the claim receipt lets someone finish.
{
  const { canFinish } = await import("../lib/passkey/gate.ts");
  assert.equal(canFinish({ passkey: false, keySaved: false, understood: true }), false, "finish needs a backup");
  assert.equal(canFinish({ passkey: true, keySaved: false, understood: false }), false, "finish needs the box ticked");
  assert.equal(canFinish({ passkey: true, keySaved: false, understood: true }), true, "a passkey is enough");
  assert.equal(canFinish({ passkey: false, keySaved: true, understood: true }), true, "a saved key is enough");
  assert.equal(canFinish({ passkey: true, keySaved: true, understood: true }), true);
}

// Task 6: the local signer.
{
  const { signMessageLocal, buildSigned, signAndSend } = await import("../lib/passkey/signer.ts");
  const { verifyNep413 } = await import("../lib/telegram/nep413.ts");
  const { KeyPair } = await import("@near-js/crypto");
  const { actionCreators, decodeSignedTransaction, encodeTransaction } = await import("@near-js/transactions");
  const { ed25519 } = await import("@noble/curves/ed25519");
  const { baseEncode } = await import("@near-js/utils");

  const nonce = crypto.getRandomValues(new Uint8Array(32));
  const m = signMessageLocal({ secretKey: KEY, message: "hello", recipient: "bridle-telegram", nonce });
  assert.ok(verifyNep413({ message: "hello", nonce, recipient: "bridle-telegram", publicKey: m.publicKey, signature: m.signature }), "signMessageLocal output passes the NEP-413 check checkSigned runs");

  const kp = KeyPair.fromString(KEY as never);
  const blockHash = baseEncode(new Uint8Array(32).fill(5));
  const signed = await buildSigned({ secretKey: KEY, accountId: "maya.testnet", receiverId: "bridle.testnet", actions: [actionCreators.transfer(1n)], nonce: 42n, blockHash });
  const back = decodeSignedTransaction(signed);
  assert.equal(back.transaction.signerId, "maya.testnet");
  assert.equal(back.transaction.nonce, 42n);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encodeTransaction(back.transaction) as BufferSource));
  assert.ok(ed25519.verify(Uint8Array.from((back.signature as any).ed25519Signature.data), digest, Uint8Array.from(kp.getPublicKey().data)), "signed transaction decodes and its signature verifies against the public key");

  // signAndSend against a fake node: retries once on a stale nonce, then reports the hash.
  let sends = 0;
  const rpc = async (method: string) => {
    if (method === "query") return { result: { nonce: 10 } };
    if (method === "block") return { result: { header: { hash: blockHash } } };
    sends++;
    return sends === 1 ? { error: { cause: { name: "INVALID_TRANSACTION" }, data: { TxExecutionError: { InvalidTxError: { InvalidNonce: {} } } } } } : { result: { transaction: { hash: "HASH1" }, status: { SuccessValue: "" } } };
  };
  assert.equal(await signAndSend({ accountId: "maya.testnet", secretKey: KEY, receiverId: "x.testnet", actions: [actionCreators.transfer(1n)] }, rpc), "HASH1");
  assert.equal(sends, 2, "retries once on InvalidNonce");
  const failing = async (method: string) =>
    method === "query" ? { result: { nonce: 1 } } : method === "block" ? { result: { header: { hash: blockHash } } } : { result: { transaction: { hash: "H" }, status: { Failure: { ActionError: { kind: "x" } } } } };
  await assert.rejects(signAndSend({ accountId: "maya.testnet", secretKey: KEY, receiverId: "x.testnet", actions: [] }, failing), /failed on-chain/);
}

// Task 7: the in-memory key holder and the remembered account name.
{
  const { createKeyHolder, rememberAccount, lastAccount, LAST_ACCOUNT_KEY } = await import("../lib/passkey/session.ts");
  const h = createKeyHolder();
  assert.equal(h.get(), null);
  h.set("maya.testnet", KEY);
  assert.deepEqual(h.get(), { account: "maya.testnet", key: KEY });
  h.clear();
  assert.equal(h.get(), null, "signing out clears the in-memory key");

  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  assert.equal(lastAccount(store), null);
  rememberAccount("maya.testnet", store);
  assert.equal(lastAccount(store), "maya.testnet");
  assert.deepEqual([...mem.values()], ["maya.testnet"], "only the account name is stored");
  assert.equal(LAST_ACCOUNT_KEY, "bridle.passkey.last");
  mem.set(LAST_ACCOUNT_KEY, "NOT VALID!");
  assert.equal(lastAccount(store), null, "a junk stored name is ignored");
}

// Task 8: which actions ask for the passkey again.
{
  const { needsStepUp } = await import("../lib/passkey/stepUp.ts");
  assert.equal(needsStepUp({ transfer: true }), true, "a transfer steps up");
  assert.equal(needsStepUp({ method: "fund_mandate", deposit: "1" }), true, "any deposit steps up");
  assert.equal(needsStepUp({ method: "create_mandate", deposit: "0" }), true, "making a rule steps up");
  assert.equal(needsStepUp({ method: "approve_payment" }), true, "approvals step up");
  assert.equal(needsStepUp({ method: "withdraw_unspent" }), true, "withdrawals step up");
  assert.equal(needsStepUp({ method: "unfreeze" }), true, "loosening safety steps up");
  assert.equal(needsStepUp({ method: "set_watchers" }), true);
  assert.equal(needsStepUp({ method: "get_mandate" }), false, "views do not");
  assert.equal(needsStepUp({ method: "revoke" }), false, "revoking a rule does not (it only makes things safer)");
  assert.equal(needsStepUp({ method: "freeze", deposit: "0" }), false, "freezing does not");
  assert.equal(needsStepUp({ method: "rename_rule" }), false, "renaming does not");
}

// Final review fixes.
{
  // A proof refused because the new key is not final on NEAR yet can be sent again with the same passkey response.
  const { handleRegister, handleOptions } = await import("../lib/passkey/server.ts");
  const { passkeyProofMessage } = await import("../lib/passkey/proof.ts");
  const rows = new Map<string, any>();
  const used = new Set<string>();
  let proofTries = 0;
  const t = 1_800_000_000_000;
  const deps: any = {
    now: () => t, ip: "1.1.1.1", rpId: "usebridle.xyz",
    store: {
      getPasskeys: async () => [], getPasskey: async () => null, putPasskey: async (r: any) => void rows.set(r.credentialId, r),
      deletePasskey: async () => {}, touchPasskey: async () => {},
      useNonce: async (n: string) => (used.has(n) ? false : (used.add(n), true)), hitLimit: async () => true,
    },
    seal: (x: string) => x, open: (x: string) => x,
    verifyProof: async () => ++proofTries > 1,
    verifyRegistration: async (a: any) => ({ credentialId: a.id, publicKey: "pk", counter: 0 }),
    verifyAssertion: async () => null,
  };
  const c = ((await handleOptions({ purpose: "register", account: "new.testnet" }, deps)).body as any).challenge;
  const body = {
    account: "new.testnet",
    attestation: { id: "c1", response: { clientDataJSON: Buffer.from(JSON.stringify({ challenge: c })).toString("base64url") } },
    blob: "B",
    proof: { account: "new.testnet", publicKey: "ed25519:x", message: passkeyProofMessage("new.testnet", new Date(t).toISOString()), nonce: "AA==", signature: "s" },
  };
  assert.equal((await handleRegister(body, deps)).status, 400);
  assert.equal((await handleRegister(body, deps)).status, 200, "register can be retried after a proof that was not final yet");
  assert.equal((await handleRegister(body, deps)).status, 400, "but the challenge is still single use once it registers");

  // The step-up prompt only accepts the signed-in account's passkeys.
  const { presenceAllow } = await import("../lib/passkey/client.ts");
  assert.deepEqual(presenceAllow(["a", "b"]), [{ id: "a", type: "public-key" }, { id: "b", type: "public-key" }]);
  assert.throws(() => presenceAllow([]), "no known passkey means no step-up");
}

console.log("passkey tests passed");
