/**
 * Signed, short-lived passkey challenges: base64url(nonce).expiry.hmac. The HMAC covers the purpose
 * and the account, so a challenge made for one cannot be used for another. Single use is enforced
 * by the caller, which spends the nonce in storage. Server only.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/** "signin" challenges carry no account: the passkey itself says which account it backs up. */
export type ChallengePurpose = "register" | "fetch" | "add" | "remove" | "signin";
const TTL_MS = 2 * 60_000;

function mac(nonce: string, expiry: number, purpose: ChallengePurpose, account: string): string {
  const secret = process.env.PASSKEY_CHALLENGE_SECRET;
  if (!secret) throw new Error("not configured");
  return createHmac("sha256", secret).update(`${nonce}.${expiry}.${purpose}.${account}`).digest("base64url");
}

export function makeChallenge(purpose: ChallengePurpose, account: string, now = Date.now()): string {
  const nonce = randomBytes(24).toString("base64url");
  const expiry = now + TTL_MS;
  return `${nonce}.${expiry}.${mac(nonce, expiry, purpose, account)}`;
}

export function checkChallenge(challenge: string, purpose: ChallengePurpose, account: string, now = Date.now()): boolean {
  const parts = challenge.split(".");
  if (parts.length !== 3) return false;
  const [nonce, exp, sig] = parts;
  const expiry = Number(exp);
  if (!nonce || !Number.isSafeInteger(expiry) || now > expiry || expiry - now > TTL_MS) return false;
  const want = Buffer.from(mac(nonce, expiry, purpose, account));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The nonce part, for spending it in storage. */
export const challengeNonce = (challenge: string): string => challenge.split(".")[0] ?? "";

/** When the challenge stops being valid, for the nonce's expiry in storage. */
export const challengeExpiry = (challenge: string): Date => new Date(Number(challenge.split(".")[1]) || 0);
