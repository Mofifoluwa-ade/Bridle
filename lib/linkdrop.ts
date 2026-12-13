import { KeyPair, KeyType, type KeyPairString } from "@near-js/crypto";
import { Signature, SignedTransaction, actionCreators, createTransaction, encodeTransaction } from "@near-js/transactions";
import { baseDecode } from "@near-js/utils";
import { CONFIG } from "./config";

/**
 * Claim links held by Bridle's own contract.
 *
 * The sender locks NEAR against a fresh public key with `create_linkdrop`. The matching secret key
 * lives only in the link, and is a function-call key on the Bridle account that can only call
 * `claim` and `create_account_and_claim`. The methods and arguments match NEAR's linkdrop, so links
 * made before this (held by the `testnet` linkdrop account) still claim: each key is looked up on
 * the Bridle contract first, then on the legacy account.
 */
export const LEGACY_LINKDROP_ACCOUNT = "testnet";
/** The legacy linkdrop contract keeps 1 NEAR of every deposit to pay for the claim. */
export const LEGACY_LINKDROP_FEE = BigInt("1000000000000000000000000");
/** Kept by the Bridle contract per link (storage and the link key's gas). Must equal CLAIM_OVERHEAD in the contract. */
export const CLAIM_OVERHEAD = BigInt("10000000000000000000000");
const CLAIM_GAS = BigInt("100000000000000");

export type Drop = { secret: string; publicKey: string };

export function newDrop(): Drop {
  const kp = KeyPair.fromRandom("ed25519");
  return { secret: kp.toString(), publicKey: kp.getPublicKey().toString() };
}

export function publicKeyOf(secret: string): string | null {
  try {
    return KeyPair.fromString(secret as KeyPairString).getPublicKey().toString();
  } catch {
    return null;
  }
}

async function rpc<T = any>(method: string, params: unknown): Promise<T> {
  const res = await fetch(CONFIG.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "bridle", method, params }),
  });
  if (!res.ok) throw new Error(`RPC returned ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(typeof body.error.data === "string" ? body.error.data : body.error.message ?? "RPC error");
  return body.result as T;
}

async function viewKey(account: string, publicKey: string): Promise<bigint | null | "missing"> {
  const r = await rpc<{ result?: number[]; error?: string }>("query", {
    request_type: "call_function",
    finality: "optimistic",
    account_id: account,
    method_name: "get_key_balance",
    args_base64: btoa(JSON.stringify({ key: publicKey })),
  });
  if (r.error || !r.result) return /MethodNotFound|MethodResolveError|no such method|not found/i.test(r.error ?? "") ? "missing" : null;
  const v = JSON.parse(new TextDecoder().decode(new Uint8Array(r.result)));
  const n = BigInt(String(v));
  return n > BigInt(0) ? n : null;
}

/** True when the deployed Bridle contract holds its own claim links (it has `get_key_balance`). */
export async function ownClaimsSupported(): Promise<boolean> {
  if (!CONFIG.contractId) return false;
  const dummy = KeyPair.fromRandom("ed25519").getPublicKey().toString();
  return (await viewKey(CONFIG.contractId, dummy)) !== "missing";
}

/**
 * Where this key's money is, and how much. Null when neither the Bridle contract nor the legacy
 * linkdrop account knows the key (claimed, cancelled, or not a real link). A network failure throws,
 * so callers can say "could not check" instead of wrongly reporting a live link as claimed.
 */
export async function locate(publicKey: string): Promise<{ account: string; amount: bigint } | null> {
  if (CONFIG.contractId) {
    const own = await viewKey(CONFIG.contractId, publicKey);
    if (typeof own === "bigint") return { account: CONFIG.contractId, amount: own };
  }
  const old = await viewKey(LEGACY_LINKDROP_ACCOUNT, publicKey);
  return typeof old === "bigint" ? { account: LEGACY_LINKDROP_ACCOUNT, amount: old } : null;
}

export async function keyBalance(publicKey: string): Promise<bigint | null> {
  return (await locate(publicKey))?.amount ?? null;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Sign a claim call with the link's own key (an access key on the account that holds the money) and send it. */
async function claimCall(secret: string, method: string, args: Record<string, unknown>): Promise<string> {
  const kp = KeyPair.fromString(secret as KeyPairString);
  const pk = kp.getPublicKey();
  const held = await locate(pk.toString());
  if (!held) throw new Error("This link has already been claimed, or it was cancelled.");
  const LINKDROP_ACCOUNT = held.account;
  const ak = await rpc<{ nonce: number | string }>("query", {
    request_type: "view_access_key",
    finality: "optimistic",
    account_id: LINKDROP_ACCOUNT,
    public_key: pk.toString(),
  });
  const block = await rpc<{ header: { hash: string } }>("block", { finality: "final" });
  const tx = createTransaction(
    LINKDROP_ACCOUNT,
    pk,
    LINKDROP_ACCOUNT,
    BigInt(ak.nonce) + BigInt(1),
    [actionCreators.functionCall(method, args, CLAIM_GAS, BigInt(0))],
    baseDecode(block.header.hash),
  );
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encodeTransaction(tx) as BufferSource));
  const signed = new SignedTransaction({
    transaction: tx,
    signature: new Signature({ keyType: KeyType.ED25519, data: kp.sign(digest).signature }),
  });
  const out = await rpc<any>("send_tx", { signed_tx_base64: toBase64(encodeTransaction(signed)), wait_until: "EXECUTED_OPTIMISTIC" });
  const failed = (s: unknown) => !!s && typeof s === "object" && "Failure" in (s as object);
  if (failed(out.status) || (out.receipts_outcome ?? []).some((o: any) => failed(o.outcome?.status))) {
    throw new Error("The claim was rejected. The link may already have been used.");
  }
  return out.transaction.hash as string;
}

/** Claim into an account that already exists. */
export function claimToAccount(secret: string, accountId: string) {
  return claimCall(secret, "claim", { account_id: accountId });
}

/** Create a new account and claim into it. The new account gets its own, separate key. */
export async function claimToNewAccount(secret: string, newAccountId: string) {
  const fresh = KeyPair.fromRandom("ed25519");
  const hash = await claimCall(secret, "create_account_and_claim", {
    new_account_id: newAccountId,
    new_public_key: fresh.getPublicKey().toString(),
  });
  return { hash, recoveryKey: fresh.toString() };
}

/** A valid top-level name under the linkdrop account, such as `maya` for `maya.testnet`. */
export function validNewName(name: string): boolean {
  return /^[a-z0-9]([a-z0-9_-]{0,52}[a-z0-9])?$/.test(name) && name.length >= 2 && !/[-_]{2}/.test(name);
}

// Links the sender has made, kept in this browser so a lost tab does not mean lost money.
const STORE = "bridle.drops";
export type SavedDrop = { secret: string; publicKey: string; amount: string; memo: string; createdAt: number; from: string };

export function loadDrops(): SavedDrop[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
}
export function saveDrop(d: SavedDrop) {
  try {
    localStorage.setItem(STORE, JSON.stringify([d, ...loadDrops().filter((x) => x.publicKey !== d.publicKey)].slice(0, 50)));
  } catch {}
}

export function claimLink(origin: string, secret: string, memo: string): string {
  const q = memo ? `?m=${encodeURIComponent(memo)}` : "";
  return `${origin}/claim${q}#${secret}`;
}
