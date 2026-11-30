/**
 * Verify a NEP-413 signed message: proof that the person at the keyboard controls an account's key.
 * https://github.com/near/NEPs/blob/master/neps/nep-0413.md
 */
import { baseDecode } from "@near-js/utils";
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha256";

const TAG = 2147484061; // 2^31 + 413

function borshString(s: string): Uint8Array {
  const body = new TextEncoder().encode(s);
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, body.length, true);
  out.set(body, 4);
  return out;
}

/** The 32 bytes a wallet signs for this message. */
export function nep413Hash(message: string, nonce: Uint8Array, recipient: string): Uint8Array {
  if (nonce.length !== 32) throw new Error("nonce must be 32 bytes");
  const parts = [borshString(message), nonce, borshString(recipient), Uint8Array.of(0)]; // no callbackUrl
  const tag = new Uint8Array(4);
  new DataView(tag.buffer).setUint32(0, TAG, true);
  const all = new Uint8Array(4 + parts.reduce((n, p) => n + p.length, 0));
  all.set(tag, 0);
  let at = 4;
  for (const p of parts) {
    all.set(p, at);
    at += p.length;
  }
  return sha256(all);
}

function decodeSignature(sig: string): Uint8Array {
  return sig.startsWith("ed25519:") ? baseDecode(sig.slice(8)) : new Uint8Array(Buffer.from(sig, "base64"));
}

export function verifyNep413(args: { message: string; nonce: Uint8Array; recipient: string; publicKey: string; signature: string }): boolean {
  try {
    if (!args.publicKey.startsWith("ed25519:")) return false;
    const pk = baseDecode(args.publicKey.slice(8));
    const sig = decodeSignature(args.signature);
    if (pk.length !== 32 || sig.length !== 64) return false;
    return ed25519.verify(sig, nep413Hash(args.message, args.nonce, args.recipient), pk);
  } catch {
    return false;
  }
}

export const LINK_RECIPIENT = "bridle-telegram";

export type ProofAction = "link" | "unlink";

export function proofMessage(action: ProofAction, account: string, atIso: string): string {
  return action === "link"
    ? `Link Telegram alerts to the Bridle account ${account}. Time: ${atIso}`
    : `Unlink Telegram alerts from the Bridle account ${account}. Time: ${atIso}`;
}

/** Check the text names this account, matches the action, and was signed recently. */
export function proofMessageValid(action: ProofAction, message: string, account: string, nowMs: number, maxAgeMs = 10 * 60_000): boolean {
  const re = action === "link"
    ? /^Link Telegram alerts to the Bridle account (.+)\. Time: (.+)$/
    : /^Unlink Telegram alerts from the Bridle account (.+)\. Time: (.+)$/;
  const m = re.exec(message);
  if (!m || m[1] !== account) return false;
  const t = Date.parse(m[2]);
  return Number.isFinite(t) && Math.abs(nowMs - t) <= maxAgeMs;
}
