/**
 * A wallet agent is made from a NEP-413 signature, so the wallet must give the same signature every
 * time. This compares two of them by their bytes (wallets differ in how they write a signature down)
 * and, when they differ, says why, so the page can say something useful.
 */
import { baseDecode } from "@near-js/utils";
import { ed25519 } from "@noble/curves/ed25519";
import { nep413Hash } from "./telegram/nep413.ts";

export type Signed = { signature: string; publicKey: string };
export type Comparison = { same: true } | { same: false; why: "nonce" | "keys" | "other" };

function sigBytes(sig: string): Uint8Array | null {
  try {
    const b = sig.startsWith("ed25519:") ? baseDecode(sig.slice(8)) : Uint8Array.from(atob(sig), (c) => c.charCodeAt(0));
    return b.length === 64 ? b : null;
  } catch {
    return null;
  }
}

function signsOurMessage(args: { message: string; recipient: string; nonce: Uint8Array }, s: Signed): boolean {
  const sig = sigBytes(s.signature);
  if (!sig || !s.publicKey.startsWith("ed25519:")) return false;
  try {
    return ed25519.verify(sig, nep413Hash(args.message, args.nonce, args.recipient), baseDecode(s.publicKey.slice(8)));
  } catch {
    return false;
  }
}

export function compareAgentSignatures(args: { message: string; recipient: string; nonce: Uint8Array }, a: Signed, b: Signed): Comparison {
  const x = sigBytes(a.signature);
  const y = sigBytes(b.signature);
  if (x && y && x.every((v, i) => v === y[i])) return { same: true };
  if (a.publicKey !== b.publicKey) return { same: false, why: "keys" };
  if (x && y && (!signsOurMessage(args, a) || !signsOurMessage(args, b))) return { same: false, why: "nonce" };
  return { same: false, why: "other" };
}

/** Plain words for each reason. */
export function mismatchMessage(why: "nonce" | "keys" | "other"): string {
  const after = "Make a browser-only agent below instead; it works the same, but only in this browser.";
  if (why === "nonce") return `This wallet adds its own random number to each message it signs, so it cannot make the same agent twice. ${after}`;
  if (why === "keys") return `This wallet signed with a different key each time, so it cannot make the same agent twice. ${after}`;
  return `This wallet signs differently each time, so it cannot make the same agent twice. ${after}`;
}
