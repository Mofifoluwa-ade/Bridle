/** Server-side check that a request really comes from the owner of a NEAR account. */
import { CONFIG } from "../config";
import { LINK_RECIPIENT, proofMessageValid, verifyNep413, type ProofAction } from "./nep413";

export type Proof = { account: string; message: string; nonce: string; publicKey: string; signature: string };

const NEAR_ACCOUNT = /^([a-z\d]+[-_])*[a-z\d]+(\.([a-z\d]+[-_])*[a-z\d]+)*$/;
export const validAccount = (a: unknown): a is string => typeof a === "string" && a.length >= 2 && a.length <= 64 && NEAR_ACCOUNT.test(a);

async function hasFullAccessKey(account: string, publicKey: string): Promise<boolean> {
  const res = await fetch(CONFIG.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "bridle-proof",
      method: "query",
      params: { request_type: "view_access_key", finality: "final", account_id: account, public_key: publicKey },
    }),
    signal: AbortSignal.timeout(8000),
  });
  const body = await res.json();
  return body?.result?.permission === "FullAccess";
}

/** Same checks for any signed text: the caller supplies whether the message is the one it expects. */
export async function checkSigned(p: Partial<Proof>, messageOk: (message: string) => boolean): Promise<string | null> {
  if (!validAccount(p.account) || typeof p.message !== "string" || typeof p.nonce !== "string" || typeof p.publicKey !== "string" || typeof p.signature !== "string") {
    return "Missing or invalid fields.";
  }
  if (!messageOk(p.message)) return "The signed message is wrong or too old. Try again.";
  const nonce = new Uint8Array(Buffer.from(p.nonce, "base64"));
  if (!verifyNep413({ message: p.message, nonce, recipient: LINK_RECIPIENT, publicKey: p.publicKey, signature: p.signature })) {
    return "The signature does not match.";
  }
  try {
    if (!(await hasFullAccessKey(p.account, p.publicKey))) return "That key does not belong to this account.";
  } catch {
    return "Could not check the key on NEAR right now. Try again.";
  }
  return null;
}

/** Returns an error message, or null when the proof is good. */
export async function checkProof(action: ProofAction, p: Partial<Proof>): Promise<string | null> {
  if (!validAccount(p.account) || typeof p.message !== "string" || typeof p.nonce !== "string" || typeof p.publicKey !== "string" || typeof p.signature !== "string") {
    return "Missing or invalid fields.";
  }
  if (!proofMessageValid(action, p.message, p.account, Date.now())) return "The signed message is wrong or too old. Try again.";
  const nonce = new Uint8Array(Buffer.from(p.nonce, "base64"));
  if (!verifyNep413({ message: p.message, nonce, recipient: LINK_RECIPIENT, publicKey: p.publicKey, signature: p.signature })) {
    return "The signature does not match.";
  }
  try {
    if (!(await hasFullAccessKey(p.account, p.publicKey))) return "That key does not belong to this account.";
  } catch {
    return "Could not check the key on NEAR right now. Try again.";
  }
  return null;
}
