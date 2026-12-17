/**
 * Passkey backup and restore in the browser. The passkey's PRF output wraps the account key
 * (lib/passkey/wrap.ts); that output never leaves this file and is stripped from everything sent
 * to the server. The key itself is only ever returned to the caller, never stored in plain form.
 */
import { KeyPair, type KeyPairString } from "@near-js/crypto";
import { platformAuthenticatorIsAvailable, startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser";
import { nep413Hash } from "../telegram/nep413.ts";
import { PASSKEY_RECIPIENT, passkeyProofMessage } from "./proof.ts";
import { PRF_SALT, unwrapKey, wrapKey } from "./wrap.ts";
import { decodeStellarSeed, signSep53, stellarAddressOfSecret } from "../stellar/strkey.ts";

/** This device or browser can make a passkey, but not one that can hold the backup. */
export class PasskeyUnsupportedError extends Error {
  constructor() {
    super("This device's passkeys cannot hold a backup. Save your recovery key instead.");
    this.name = "PasskeyUnsupportedError";
  }
}

/** The person closed the passkey prompt. Not an error to show. */
export class PasskeyCancelledError extends Error {
  constructor() {
    super("Cancelled.");
    this.name = "PasskeyCancelledError";
  }
}

export const proofMessage = passkeyProofMessage;
export const blobKey = (account: string) => `bridle.passkey.${account}`;

type Ext = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer | ArrayBufferView } } } & Record<string, unknown>;
type Resp = { id: string; response: { clientDataJSON: string } & Record<string, unknown>; clientExtensionResults?: Ext } & Record<string, unknown>;

export function isPrfResult(ext: unknown): boolean {
  const first = (ext as Ext | undefined)?.prf?.results?.first;
  return !!first && first.byteLength >= 32;
}

const prfBytes = (ext: Ext | undefined): Uint8Array => {
  const f = ext!.prf!.results!.first!;
  return f instanceof ArrayBuffer ? new Uint8Array(f) : new Uint8Array(f.buffer, f.byteOffset, f.byteLength);
};

/** A copy of a WebAuthn response that is safe to send: no PRF output. */
export function withoutPrf<T extends Resp>(r: T): T {
  const { prf: _drop, ...rest } = r.clientExtensionResults ?? {};
  return { ...r, clientExtensionResults: rest };
}

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

/** True for a Stellar G… account id. */
export const isStellarAccountId = (a: string) => /^G[A-Z2-7]{55}$/.test(a);

/**
 * The proof that `secretKey` is a key of `account`, signed locally: NEP-413 for NEAR, SEP-53 by the
 * account's own key for Stellar.
 */
export function signProof(account: string, secretKey: string, atIso = new Date().toISOString()) {
  if (isStellarAccountId(account)) {
    if (!decodeStellarSeed(secretKey) || stellarAddressOfSecret(secretKey) !== account) throw new Error("This key does not belong to that Stellar account.");
    const message = passkeyProofMessage(account, atIso);
    return { account, message, nonce: "", publicKey: account, signature: signSep53(secretKey, message) };
  }
  const kp = KeyPair.fromString(secretKey as KeyPairString);
  const message = passkeyProofMessage(account, atIso);
  const nonce = crypto.getRandomValues(new Uint8Array(32));
  const { signature } = kp.sign(nep413Hash(message, nonce, PASSKEY_RECIPIENT));
  return { account, message, nonce: b64(nonce), publicKey: kp.getPublicKey().toString(), signature: b64(signature) };
}

type Local = { blob: string; credentialId: string };
function readLocal(account: string): Local | null {
  try {
    const v = JSON.parse(localStorage.getItem(blobKey(account)) ?? "null");
    return v && typeof v.blob === "string" && typeof v.credentialId === "string" ? v : null;
  } catch {
    return null;
  }
}
const writeLocal = (account: string, v: Local) => {
  try {
    localStorage.setItem(blobKey(account), JSON.stringify(v));
  } catch {
    /* private mode: the server copy is enough */
  }
};

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/passkey/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(typeof json.error === "string" && json.error !== "not configured" ? json.error : "Passkeys are not available right now.");
  return json as T;
}

const options = (purpose: "register" | "fetch" | "add" | "remove", account: string) =>
  post<{ challenge: string; rpId: string }>("options", { purpose, account });

function cancelled(e: unknown): boolean {
  const name = e instanceof WebAuthnError ? (e.cause as Error | undefined)?.name : (e as Error | undefined)?.name;
  return name === "NotAllowedError" || name === "AbortError";
}

async function ceremony<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    throw cancelled(e) ? new PasskeyCancelledError() : e;
  }
}

const randomChallenge = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
const b64url = (b: Uint8Array) => b64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** WebAuthn sign-in with PRF. `only` limits the prompt to one credential. */
async function assert(challenge: string, rpId: string, only?: string): Promise<Resp> {
  return (await ceremony(() =>
    startAuthentication({
      optionsJSON: {
        challenge,
        rpId,
        userVerification: "required",
        timeout: 120_000,
        allowCredentials: only ? [{ id: only, type: "public-key" }] : [],
        extensions: { prf: { eval: { first: PRF_SALT } } } as never,
      },
    }),
  )) as unknown as Resp;
}

/** Make a new passkey and return it with its PRF secret (one extra prompt if the device only reports PRF on sign-in). */
async function create(account: string, challenge: string, rpId: string): Promise<{ attestation: Resp; secret: Uint8Array }> {
  const attestation = (await ceremony(() =>
    startRegistration({
      optionsJSON: {
        challenge,
        rp: { id: rpId, name: "Bridle" },
        user: { id: randomChallenge(), name: account, displayName: account },
        pubKeyCredParams: [
          { alg: -8, type: "public-key" },
          { alg: -7, type: "public-key" },
          { alg: -257, type: "public-key" },
        ],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        attestation: "none",
        timeout: 120_000,
        extensions: { prf: { eval: { first: PRF_SALT } } } as never,
      },
    }),
  )) as unknown as Resp;
  if (isPrfResult(attestation.clientExtensionResults)) return { attestation, secret: prfBytes(attestation.clientExtensionResults) };
  if (attestation.clientExtensionResults?.prf?.enabled === false) throw new PasskeyUnsupportedError();
  const again = await assert(randomChallenge(), rpId, attestation.id);
  if (!isPrfResult(again.clientExtensionResults)) throw new PasskeyUnsupportedError();
  return { attestation, secret: prfBytes(again.clientExtensionResults) };
}

/** WebAuthn is here and this device has a built-in passkey maker (Face ID, Touch ID, Windows Hello, a phone screen lock). */
export async function passkeySupported(): Promise<boolean> {
  try {
    return typeof window !== "undefined" && !!window.PublicKeyCredential && (await platformAuthenticatorIsAvailable());
  } catch {
    return false;
  }
}

/** Back up `secretKey` (a full-access key of `account`) with a new passkey. */
export async function backUpWithPasskey(account: string, secretKey: string): Promise<{ credentialId: string }> {
  const { challenge, rpId } = await options("register", account);
  const { attestation, secret } = await create(account, challenge, rpId);
  const blob = await wrapKey(secret, secretKey, account);
  const body = { account, attestation: withoutPrf(attestation), blob, proof: signProof(account, secretKey) };
  // A brand-new account's key can take a few seconds to be final on NEAR: try again before giving up.
  let credentialId: string | undefined;
  for (let i = 0; !credentialId; i++) {
    try {
      ({ credentialId } = await post<{ credentialId: string }>("register", body));
    } catch (e) {
      if (i >= 2 || !(e instanceof Error) || e.message !== "Could not verify") throw e;
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  writeLocal(account, { blob, credentialId });
  return { credentialId };
}

/** Get the account key back with a passkey. One prompt. Uses the copy on this device when it matches, else the server's. */
export async function restoreWithPasskey(account: string): Promise<{ key: string; keyPublic: string | null; credentialId: string }> {
  const local = readLocal(account);
  let opts: { challenge: string; rpId: string } | null = null;
  try {
    opts = await options("fetch", account);
  } catch (e) {
    if (!local) throw e;
  }
  const rpId = opts?.rpId ?? process.env.NEXT_PUBLIC_PASSKEY_RP_ID ?? location.hostname;
  const assertion = await assert(opts?.challenge ?? randomChallenge(), rpId, opts ? undefined : local!.credentialId);
  if (!isPrfResult(assertion.clientExtensionResults)) throw new PasskeyUnsupportedError();
  const secret = prfBytes(assertion.clientExtensionResults);
  if (local && local.credentialId === assertion.id) {
    try {
      return { key: await unwrapKey(secret, local.blob, account), keyPublic: null, credentialId: assertion.id };
    } catch {
      /* stale local copy: ask the server */
    }
  }
  if (!opts) throw new Error("Could not reach Bridle to fetch your backup. Check your connection.");
  const got = await post<{ blob: string; credentialId: string; keyPublic: string | null }>("fetch", { account, assertion: withoutPrf(assertion) });
  const key = await unwrapKey(secret, got.blob, account);
  writeLocal(account, { blob: got.blob, credentialId: got.credentialId });
  return { key, keyPublic: got.keyPublic, credentialId: got.credentialId };
}

export type Restored = { account: string; key: string; keyPublic: string | null; credentialId: string };

/**
 * Sign in with whichever passkey the person picks, with no account typed: the device lists its
 * Bridle passkeys by account name, and Bridle says which account the chosen one backs up. One prompt.
 */
export async function signInWithAnyPasskey(): Promise<Restored> {
  const { challenge, rpId } = await post<{ challenge: string; rpId: string }>("options", { purpose: "signin" });
  const assertion = await assert(challenge, rpId);
  if (!isPrfResult(assertion.clientExtensionResults)) throw new PasskeyUnsupportedError();
  const secret = prfBytes(assertion.clientExtensionResults);
  let got: { account: string; blob: string; credentialId: string; keyPublic: string | null };
  try {
    got = await post("signin", { assertion: withoutPrf(assertion) });
  } catch (e) {
    if (e instanceof Error && e.message === "Could not verify")
      throw new Error("Bridle has no backup for that passkey. It may have been removed. Sign in with your wallet or your saved key instead.");
    throw e;
  }
  const key = await unwrapKey(secret, got.blob, got.account);
  writeLocal(got.account, { blob: got.blob, credentialId: got.credentialId });
  return { account: got.account, key, keyPublic: got.keyPublic, credentialId: got.credentialId };
}

/** Add another passkey (say, on a second device), approved by one the account already has. */
export async function addPasskey(account: string, secretKey: string): Promise<{ credentialId: string }> {
  const { challenge, rpId } = await options("add", account);
  const assertion = await assert(challenge, rpId);
  const { attestation, secret } = await create(account, challenge, rpId);
  const blob = await wrapKey(secret, secretKey, account);
  return post<{ credentialId: string }>("add", { account, assertion: withoutPrf(assertion), attestation: withoutPrf(attestation), blob });
}

/** Remove one of the account's passkeys, approved by any of them. The server refuses to remove the last. */
export async function removePasskey(account: string, credentialId: string): Promise<void> {
  const { challenge, rpId } = await options("remove", account);
  const assertion = await assert(challenge, rpId);
  await post("remove", { account, assertion: withoutPrf(assertion), credentialId });
  if (readLocal(account)?.credentialId === credentialId) localStorage.removeItem(blobKey(account));
}

export type PasskeyInfo = { credentialId: string; createdAt: string; lastUsedAt: string | null; keyPublic: string | null };

/** The account's passkeys, or null when passkeys are not switched on here. */
export async function listPasskeys(account: string): Promise<PasskeyInfo[] | null> {
  const res = await fetch(`/api/passkey/list?account=${encodeURIComponent(account)}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load passkeys.");
  const j = (await res.json()) as { passkeys: PasskeyInfo[]; enabled: boolean };
  return j.enabled ? j.passkeys : null;
}

/** The passkeys a step-up prompt may accept: only the signed-in account's own. */
export function presenceAllow(credentialIds: string[]): { id: string; type: "public-key" }[] {
  if (!credentialIds.length) throw new Error("Sign in with your passkey again to continue.");
  return credentialIds.map((id) => ({ id, type: "public-key" as const }));
}

/** Ask for one of the account's passkeys again (Face ID, a fingerprint, the device PIN) before a sensitive action. Nothing is sent anywhere. */
export async function requireUserPresence(credentialIds: string[]): Promise<void> {
  const rpId = process.env.NEXT_PUBLIC_PASSKEY_RP_ID ?? location.hostname;
  const allowCredentials = presenceAllow(credentialIds);
  let r: { id: string };
  try {
    r = await startAuthentication({ optionsJSON: { challenge: randomChallenge(), rpId, userVerification: "required", timeout: 120_000, allowCredentials } });
  } catch (e) {
    if (cancelled(e)) throw new Error("Cancelled. Nothing was sent.");
    throw e;
  }
  if (!credentialIds.includes(r.id)) throw new Error("Use a passkey of this account. Nothing was sent.");
}
