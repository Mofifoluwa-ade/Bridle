/**
 * The passkey endpoints' logic, with every outside call injected so tests need no authenticator,
 * database or NEAR node. Routes build the real deps (see deps.ts) and return { status, body }.
 *
 * Never log or echo a blob, assertion or key. Refusals say only "Could not verify" so a caller
 * cannot learn which check failed.
 */
import { challengeExpiry, challengeNonce, checkChallenge, makeChallenge, type ChallengePurpose } from "./challenge.ts";
import type { PasskeyRow } from "../passkeyStore.ts";
import { stellarPublicKey } from "../telegram/sigs.ts";

export type WebAuthnResponse = { id: string; response: { clientDataJSON: string } } & Record<string, unknown>;
export type SignedProof = { account?: string; message?: string; publicKey?: string; nonce?: string; signature?: string };

export type PasskeyDeps = {
  now(): number;
  ip: string;
  rpId: string;
  store: {
    getPasskeys(account: string): Promise<PasskeyRow[]>;
    getPasskey(credentialId: string): Promise<PasskeyRow | null>;
    putPasskey(row: PasskeyRow): Promise<void>;
    deletePasskey(credentialId: string): Promise<void>;
    touchPasskey(credentialId: string, counter: number): Promise<void>;
    useNonce(nonce: string, expiresAt: Date): Promise<boolean>;
    hitLimit(bucket: string, max: number, windowSecs: number): Promise<boolean>;
  };
  seal(blob: string): string;
  open(sealed: string): string;
  /** True when `proof` is a fresh passkey proof signed by a full-access key of `account` (NEAR), or by its own key (Stellar). */
  verifyProof(proof: SignedProof, account: string): Promise<boolean>;
  verifyRegistration(attestation: WebAuthnResponse, expectedChallenge: string): Promise<{ credentialId: string; publicKey: string; counter: number } | null>;
  verifyAssertion(assertion: WebAuthnResponse, expectedChallenge: string, row: PasskeyRow): Promise<{ newCounter: number } | null>;
};

export type Result = { status: number; body: Record<string, unknown> };

const PURPOSES: ChallengePurpose[] = ["register", "fetch", "add", "remove"];
const MAX_PASSKEYS = 10;
const MAX_BLOB = 4096;
const HOUR = 3600;

const NOPE: Result = { status: 400, body: { error: "Could not verify" } };
const SLOW: Result = { status: 429, body: { error: "Too many tries. Wait a while and try again." } };
const DOWN: Result = { status: 502, body: { error: "Could not reach storage. Try again." } };

/** A NEAR account name, or a Stellar G… address with a good checksum. */
const validAccount = (a: unknown): a is string =>
  typeof a === "string" &&
  ((a.length >= 2 && a.length <= 64 && /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/.test(a)) || stellarPublicKey(a) !== null);
const validBlob = (b: unknown): b is string => typeof b === "string" && b.length > 0 && b.length <= MAX_BLOB;
const isResponse = (r: unknown): r is WebAuthnResponse =>
  !!r && typeof r === "object" && typeof (r as WebAuthnResponse).id === "string" && (r as WebAuthnResponse).id.length <= 1024 &&
  typeof (r as WebAuthnResponse).response?.clientDataJSON === "string";

/** What the browser is handed as the WebAuthn challenge: our signed challenge, base64url'd. */
export const webauthnChallenge = (challenge: string) => Buffer.from(challenge, "utf8").toString("base64url");

/** The WebAuthn challenge a browser response carries, as the browser saw it (base64url). */
function carriedChallenge(r: WebAuthnResponse): string | null {
  try {
    const c = JSON.parse(Buffer.from(r.response.clientDataJSON, "base64url").toString("utf8"))?.challenge;
    return typeof c === "string" && c.length <= 512 ? c : null;
  } catch {
    return null;
  }
}

/** The challenge a response carries, if it is ours, fresh, and for this purpose and account. Not spent yet. */
function validChallenge(r: WebAuthnResponse, purpose: ChallengePurpose, account: string, deps: PasskeyDeps): string | null {
  const wc = carriedChallenge(r);
  if (!wc) return null;
  return checkChallenge(Buffer.from(wc, "base64url").toString("utf8"), purpose, account, deps.now()) ? wc : null;
}

/** Spend a valid challenge so it can never be used again. */
async function spendChallenge(wc: string, deps: PasskeyDeps): Promise<boolean> {
  const ours = Buffer.from(wc, "base64url").toString("utf8");
  return deps.store.useNonce(challengeNonce(ours), challengeExpiry(ours));
}

/** Check the challenge a response carries, then spend it. */
async function spend(r: WebAuthnResponse, purpose: ChallengePurpose, account: string, deps: PasskeyDeps): Promise<string | null> {
  const wc = validChallenge(r, purpose, account, deps);
  return wc && (await spendChallenge(wc, deps)) ? wc : null;
}

/** Prove the caller holds one of the account's passkeys. Returns that passkey's row. */
async function assertOwner(assertion: WebAuthnResponse, expected: string, account: string, deps: PasskeyDeps): Promise<PasskeyRow | null> {
  const row = await deps.store.getPasskey(assertion.id);
  if (!row || row.account !== account) return null;
  const ok = await deps.verifyAssertion(assertion, expected, row);
  if (!ok) return null;
  await deps.store.touchPasskey(row.credentialId, ok.newCounter);
  return row;
}

async function guarded(fn: () => Promise<Result>): Promise<Result> {
  try {
    return await fn();
  } catch (e) {
    return e instanceof Error && e.message.startsWith("Storage error") ? DOWN : NOPE;
  }
}

export async function handleOptions(body: unknown, deps: PasskeyDeps): Promise<Result> {
  const b = (body ?? {}) as { purpose?: unknown; account?: unknown };
  if (b.purpose === "signin") {
    if (b.account !== undefined && b.account !== "") return { status: 400, body: { error: "Invalid request." } };
    return { status: 200, body: { challenge: webauthnChallenge(makeChallenge("signin", "", deps.now())), rpId: deps.rpId } };
  }
  if (!PURPOSES.includes(b.purpose as ChallengePurpose) || !validAccount(b.account)) return { status: 400, body: { error: "Invalid request." } };
  return { status: 200, body: { challenge: webauthnChallenge(makeChallenge(b.purpose as ChallengePurpose, b.account, deps.now())), rpId: deps.rpId } };
}

/** First (or another) passkey for an account, proven by a signature from the account key it backs up. */
export function handleRegister(body: unknown, deps: PasskeyDeps): Promise<Result> {
  return guarded(async () => {
    const b = (body ?? {}) as { account?: unknown; attestation?: unknown; blob?: unknown; proof?: SignedProof };
    if (!validAccount(b.account) || !isResponse(b.attestation) || !validBlob(b.blob) || !b.proof || typeof b.proof.publicKey !== "string") return NOPE;
    const account = b.account;
    if (!(await deps.store.hitLimit(`ip:${deps.ip}`, 30, HOUR))) return SLOW;
    // The proof is checked before the challenge is spent: right after a claim the new key may not be
    // final on NEAR for a few seconds, and the browser retries with the same passkey response.
    const expected = validChallenge(b.attestation, "register", account, deps);
    if (!expected) return NOPE;
    if (!(await deps.verifyProof(b.proof, account))) return NOPE;
    if (!(await spendChallenge(expected, deps))) return NOPE;
    if ((await deps.store.getPasskeys(account)).length >= MAX_PASSKEYS) return { status: 409, body: { error: "This account has too many passkeys. Remove one first." } };
    const cred = await deps.verifyRegistration(b.attestation, expected);
    if (!cred) return NOPE;
    await deps.store.putPasskey({
      credentialId: cred.credentialId,
      account,
      publicKey: cred.publicKey,
      counter: cred.counter,
      blob: deps.seal(b.blob),
      keyPublic: b.proof.publicKey,
      createdAt: new Date(deps.now()).toISOString(),
      lastUsedAt: null,
    });
    return { status: 200, body: { credentialId: cred.credentialId } };
  });
}

/** Hand back the wrapped key to whoever proves they hold one of the account's passkeys. */
export function handleFetch(body: unknown, deps: PasskeyDeps): Promise<Result> {
  return guarded(async () => {
    const b = (body ?? {}) as { account?: unknown; assertion?: unknown };
    if (!validAccount(b.account) || !isResponse(b.assertion)) return NOPE;
    if (!(await deps.store.hitLimit(`ip:${deps.ip}`, 30, HOUR))) return SLOW;
    if (!(await deps.store.hitLimit(`cred:${b.assertion.id}`, 10, HOUR))) return SLOW;
    const expected = await spend(b.assertion, "fetch", b.account, deps);
    if (!expected) return NOPE;
    const row = await assertOwner(b.assertion, expected, b.account, deps);
    if (!row) return NOPE;
    return { status: 200, body: { blob: deps.open(row.blob), credentialId: row.credentialId, keyPublic: row.keyPublic } };
  });
}

/** Sign in with no account typed: whoever proves they hold a passkey gets its account and wrapped key. */
export function handleSignIn(body: unknown, deps: PasskeyDeps): Promise<Result> {
  return guarded(async () => {
    const b = (body ?? {}) as { assertion?: unknown };
    if (!isResponse(b.assertion)) return NOPE;
    if (!(await deps.store.hitLimit(`ip:${deps.ip}`, 30, HOUR))) return SLOW;
    if (!(await deps.store.hitLimit(`cred:${b.assertion.id}`, 10, HOUR))) return SLOW;
    const expected = await spend(b.assertion, "signin", "", deps);
    if (!expected) return NOPE;
    const row = await deps.store.getPasskey(b.assertion.id);
    if (!row) return NOPE;
    const ok = await deps.verifyAssertion(b.assertion, expected, row);
    if (!ok) return NOPE;
    await deps.store.touchPasskey(row.credentialId, ok.newCounter);
    return { status: 200, body: { account: row.account, blob: deps.open(row.blob), credentialId: row.credentialId, keyPublic: row.keyPublic } };
  });
}

/** Add another passkey, approved by one the account already has. Both ceremonies carry the same challenge. */
export function handleAdd(body: unknown, deps: PasskeyDeps): Promise<Result> {
  return guarded(async () => {
    const b = (body ?? {}) as { account?: unknown; assertion?: unknown; attestation?: unknown; blob?: unknown };
    if (!validAccount(b.account) || !isResponse(b.assertion) || !isResponse(b.attestation) || !validBlob(b.blob)) return NOPE;
    if (carriedChallenge(b.assertion) !== carriedChallenge(b.attestation)) return NOPE;
    if (!(await deps.store.hitLimit(`ip:${deps.ip}`, 30, HOUR))) return SLOW;
    const expected = await spend(b.assertion, "add", b.account, deps);
    if (!expected) return NOPE;
    const owner = await assertOwner(b.assertion, expected, b.account, deps);
    if (!owner) return NOPE;
    if ((await deps.store.getPasskeys(b.account)).length >= MAX_PASSKEYS) return { status: 409, body: { error: "This account has too many passkeys. Remove one first." } };
    const cred = await deps.verifyRegistration(b.attestation, expected);
    if (!cred) return NOPE;
    await deps.store.putPasskey({
      credentialId: cred.credentialId,
      account: b.account,
      publicKey: cred.publicKey,
      counter: cred.counter,
      blob: deps.seal(b.blob),
      keyPublic: owner.keyPublic,
      createdAt: new Date(deps.now()).toISOString(),
      lastUsedAt: null,
    });
    return { status: 200, body: { credentialId: cred.credentialId } };
  });
}

/** Remove a passkey, approved by any of the account's passkeys. Never the last one. */
export function handleRemove(body: unknown, deps: PasskeyDeps): Promise<Result> {
  return guarded(async () => {
    const b = (body ?? {}) as { account?: unknown; assertion?: unknown; credentialId?: unknown };
    if (!validAccount(b.account) || !isResponse(b.assertion) || typeof b.credentialId !== "string") return NOPE;
    if (!(await deps.store.hitLimit(`ip:${deps.ip}`, 30, HOUR))) return SLOW;
    const expected = await spend(b.assertion, "remove", b.account, deps);
    if (!expected) return NOPE;
    if (!(await assertOwner(b.assertion, expected, b.account, deps))) return NOPE;
    const all = await deps.store.getPasskeys(b.account);
    if (!all.some((r) => r.credentialId === b.credentialId)) return NOPE;
    if (all.length <= 1) return { status: 409, body: { error: "This is your only passkey. Add another before removing it." } };
    await deps.store.deletePasskey(b.credentialId);
    return { status: 200, body: { ok: true } };
  });
}

/** For the security page: which passkeys an account has, without blobs. */
/** The list endpoint: an account's passkeys, ids and dates only. Same account rules as every other endpoint. */
export async function handleList(account: string, deps: Pick<PasskeyDeps, "store">): Promise<Result> {
  if (!validAccount(account)) return { status: 400, body: { error: "Invalid account." } };
  try {
    return { status: 200, body: { passkeys: await listPasskeys(account, deps), enabled: true } };
  } catch {
    return { status: 502, body: { error: "Could not load passkeys." } };
  }
}

export async function listPasskeys(account: string, deps: Pick<PasskeyDeps, "store">) {
  return (await deps.store.getPasskeys(account)).map((r) => ({ credentialId: r.credentialId, createdAt: r.createdAt, lastUsedAt: r.lastUsedAt, keyPublic: r.keyPublic }));
}
