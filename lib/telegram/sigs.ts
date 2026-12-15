/** Signed-message checks for EVM (EIP-191) and Stellar (SEP-53) wallets. Pure, no network. */
import { secp256k1 } from "@noble/curves/secp256k1";
import { ed25519 } from "@noble/curves/ed25519";
import { keccak_256 } from "@noble/hashes/sha3";
import { sha256 } from "@noble/hashes/sha256";
import { validId } from "./identity.ts";

const hexBytes = (h: string) => {
  const s = h.startsWith("0x") ? h.slice(2) : h;
  if (!/^[0-9a-fA-F]*$/.test(s) || s.length % 2) throw new Error("bad hex");
  return Uint8Array.from(s.match(/../g) ?? [], (b) => parseInt(b, 16));
};
const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** EIP-191 personal_sign: the address that signed `message`, or null. */
export function recoverEvmSigner(message: string, signature: string): string | null {
  try {
    const sig = hexBytes(signature);
    if (sig.length !== 65) return null;
    let v = sig[64];
    if (v >= 27) v -= 27;
    if (v !== 0 && v !== 1) return null;
    const body = new TextEncoder().encode(message);
    const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${body.length}`);
    const all = new Uint8Array(prefix.length + body.length);
    all.set(prefix);
    all.set(body, prefix.length);
    const pub = secp256k1.Signature.fromCompact(sig.slice(0, 64)).addRecoveryBit(v).recoverPublicKey(keccak_256(all)).toRawBytes(false);
    return `0x${toHex(keccak_256(pub.slice(1)).slice(-20))}`;
  } catch {
    return null;
  }
}

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function crc16xmodem(data: Uint8Array): number {
  let crc = 0;
  for (const byte of data) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** The 32-byte ed25519 key inside a Stellar G… account id, or null if it is malformed. */
export function stellarPublicKey(account: string): Uint8Array | null {
  if (!validId("stellar", account)) return null;
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of account) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const raw = Uint8Array.from(out);
  if (raw.length !== 35 || raw[0] !== 6 << 3) return null; // version byte for ed25519 public keys
  const crc = crc16xmodem(raw.slice(0, 33));
  if (raw[33] !== (crc & 0xff) || raw[34] !== crc >> 8) return null;
  return raw.slice(1, 33);
}

/** SEP-53: ed25519 over sha256("Stellar Signed Message:\n" + message). */
export function sep53Hash(message: string): Uint8Array {
  const body = new TextEncoder().encode(message);
  const prefix = new TextEncoder().encode("Stellar Signed Message:\n");
  const all = new Uint8Array(prefix.length + body.length);
  all.set(prefix);
  all.set(body, prefix.length);
  return sha256(all);
}

export function verifyStellarMessage(account: string, message: string, signatureB64: string): boolean {
  try {
    const pk = stellarPublicKey(account);
    const sig = new Uint8Array(Buffer.from(signatureB64, "base64"));
    if (!pk || sig.length !== 64) return false;
    return ed25519.verify(sig, sep53Hash(message), pk);
  } catch {
    return false;
  }
}

