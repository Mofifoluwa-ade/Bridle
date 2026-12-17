/**
 * The server's own layer over a stored passkey backup: AES-256-GCM with PASSKEY_AT_REST_KEY
 * (32 bytes, base64). A database leak alone then yields nothing. The inner layer, which only the
 * person's passkey can open, is untouched. Server only.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function key(): Buffer {
  const k = Buffer.from(process.env.PASSKEY_AT_REST_KEY ?? "", "base64");
  if (k.length !== 32) throw new Error("not configured");
  return k;
}

/** base64url of 12-byte iv | ciphertext | 16-byte tag. */
export function sealAtRest(blob: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(blob, "utf8"), c.final()]);
  return Buffer.concat([iv, ct, c.getAuthTag()]).toString("base64url");
}

export function openAtRest(sealed: string): string {
  const raw = Buffer.from(sealed, "base64url");
  if (raw.length < 12 + 16) throw new Error("The backup is damaged.");
  const d = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([d.update(raw.subarray(12, raw.length - 16)), d.final()]).toString("utf8");
}
