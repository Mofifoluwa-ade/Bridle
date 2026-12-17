/**
 * Stellar secret keys (S…) without loading the Stellar SDK: read the seed, derive the G… address,
 * and sign a SEP-53 message the way a Stellar wallet does. Pure, so it runs in the browser and on
 * the server, and in tests.
 */
import { ed25519 } from "@noble/curves/ed25519";
import { sep53Hash } from "../telegram/sigs.ts";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const VERSION_ACCOUNT = 6 << 3;
const VERSION_SEED = 18 << 3;

function crc16xmodem(data: Uint8Array): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function decode(version: number, s: string): Uint8Array | null {
  if (typeof s !== "string" || s.length !== 56 || !/^[A-Z2-7]+$/.test(s)) return null;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const raw = Uint8Array.from(out);
  if (raw.length !== 35 || raw[0] !== version) return null;
  const crc = crc16xmodem(raw.slice(0, 33));
  if (raw[33] !== (crc & 0xff) || raw[34] !== crc >> 8) return null;
  return raw.slice(1, 33);
}

function encode(version: number, payload: Uint8Array): string {
  const body = new Uint8Array(33);
  body[0] = version;
  body.set(payload, 1);
  const crc = crc16xmodem(body);
  const raw = new Uint8Array(35);
  raw.set(body);
  raw[33] = crc & 0xff;
  raw[34] = crc >> 8;
  let out = "";
  let bits = 0;
  let value = 0;
  for (const byte of raw) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

/** The 32-byte ed25519 seed inside a Stellar secret key, or null when it is not one. */
export const decodeStellarSeed = (secret: string): Uint8Array | null => decode(VERSION_SEED, secret?.trim?.() ?? "");

/** The G… address a Stellar secret key controls. Throws when it is not a secret key. */
export function stellarAddressOfSecret(secret: string): string {
  const seed = decodeStellarSeed(secret);
  if (!seed) throw new Error("Not a Stellar secret key.");
  return encode(VERSION_ACCOUNT, ed25519.getPublicKey(seed));
}

/** SEP-53 signature (base64) of `message` by this secret key, as a Stellar wallet signs it. */
export function signSep53(secret: string, message: string): string {
  const seed = decodeStellarSeed(secret);
  if (!seed) throw new Error("Not a Stellar secret key.");
  const sig = ed25519.sign(sep53Hash(message), seed);
  let bin = "";
  for (const b of sig) bin += String.fromCharCode(b);
  return btoa(bin);
}
