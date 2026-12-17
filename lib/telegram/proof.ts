/**
 * Server-side check that a request really comes from whoever controls an account,
 * on any chain Bridle runs on. Each wallet signs the same short text
 * (see nep413.ts proofMessage) in its own standard:
 *   NEAR     NEP-413, and the key must be a full-access key of the account
 *   EVM      EIP-191 personal_sign, recovered to the address
 *   Stellar  SEP-53 signed message, by the account's own ed25519 key
 */
import { CONFIG } from "../config";
import { isChain, linkKey, validId, type AlertChain } from "./identity";
import { recoverEvmSigner, verifyStellarMessage } from "./sigs";
import { LINK_RECIPIENT, proofMessageValid, verifyNep413, type ProofAction } from "./nep413";

export type Proof = {
  chain?: AlertChain;
  account: string;
  message: string;
  signature: string;
  /** NEAR only. */
  nonce?: string;
  publicKey?: string;
};

/** Kept for callers that only know NEAR accounts. */
export const validAccount = (a: unknown): a is string => validId("near", a);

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

/**
 * Same checks for any signed text: the caller supplies whether the message is the one it expects.
 * `recipient` is the NEP-413 recipient the signature must name; features with their own signing keep their own label.
 */
export async function checkSigned(p: Partial<Proof>, messageOk: (message: string) => boolean, recipient: string = LINK_RECIPIENT): Promise<string | null> {
  if (!validAccount(p.account) || typeof p.message !== "string" || typeof p.nonce !== "string" || typeof p.publicKey !== "string" || typeof p.signature !== "string") {
    return "Missing or invalid fields.";
  }
  if (!messageOk(p.message)) return "The signed message is wrong or too old. Try again.";
  const nonce = new Uint8Array(Buffer.from(p.nonce, "base64"));
  if (!verifyNep413({ message: p.message, nonce, recipient, publicKey: p.publicKey, signature: p.signature })) {
    return "The signature does not match.";
  }
  try {
    if (!(await hasFullAccessKey(p.account, p.publicKey))) return "That key does not belong to this account.";
  } catch {
    return "Could not check the key on NEAR right now. Try again.";
  }
  return null;
}

/** The storage key for a good proof, or the reason it was refused. */
export async function checkProof(action: ProofAction, p: Partial<Proof>): Promise<{ key: string } | { error: string }> {
  const chain: AlertChain = p.chain === undefined ? "near" : isChain(p.chain) ? p.chain : ("?" as AlertChain);
  if (!isChain(chain) || !validId(chain, p.account) || typeof p.message !== "string" || typeof p.signature !== "string") {
    return { error: "Missing or invalid fields." };
  }
  if (!proofMessageValid(action, p.message, p.account, Date.now())) return { error: "The signed message is wrong or too old. Try again." };

  if (chain === "evm") {
    const signer = recoverEvmSigner(p.message, p.signature);
    if (!signer || signer !== p.account.toLowerCase()) return { error: "The signature does not match." };
    return { key: linkKey("evm", p.account) };
  }

  if (chain === "stellar") {
    if (!verifyStellarMessage(p.account, p.message, p.signature)) return { error: "The signature does not match." };
    return { key: linkKey("stellar", p.account) };
  }

  if (typeof p.nonce !== "string" || typeof p.publicKey !== "string") return { error: "Missing or invalid fields." };
  const nonce = new Uint8Array(Buffer.from(p.nonce, "base64"));
  if (!verifyNep413({ message: p.message, nonce, recipient: LINK_RECIPIENT, publicKey: p.publicKey, signature: p.signature })) {
    return { error: "The signature does not match." };
  }
  try {
    if (!(await hasFullAccessKey(p.account, p.publicKey))) return { error: "That key does not belong to this account." };
  } catch {
    return { error: "Could not check the key on NEAR right now. Try again." };
  }
  return { key: linkKey("near", p.account) };
}
