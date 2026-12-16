/**
 * Wrap an account key with a passkey's PRF secret, so only that passkey can unwrap it.
 * Blob: base64url of 0x01 | 12-byte iv | AES-256-GCM ciphertext. The AES key comes from
 * HKDF-SHA256 over the PRF secret; the account id is the additional data, so a blob cannot be
 * moved to another account. Web Crypto only: runs in browsers and Node.
 */
const VERSION = 1;
const INFO = new TextEncoder().encode("bridle-passkey-wrap-v1");

/** The PRF input every Bridle passkey evaluates. Changing it orphans every existing backup. */
export const PRF_SALT = new TextEncoder().encode("bridle-key-wrap-v1");

function b64url(b: Uint8Array): string {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): Uint8Array {
  const t = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(t, (c) => c.charCodeAt(0));
}

async function aesKey(secret: Uint8Array): Promise<CryptoKey> {
  if (secret.length < 32) throw new Error("The passkey secret is too short.");
  const base = await crypto.subtle.importKey("raw", secret as BufferSource, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: INFO },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

export async function wrapKey(secret: Uint8Array, key: string, account: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(account) }, await aesKey(secret), new TextEncoder().encode(key)),
  );
  const out = new Uint8Array(1 + iv.length + ct.length);
  out[0] = VERSION;
  out.set(iv, 1);
  out.set(ct, 13);
  return b64url(out);
}

export async function unwrapKey(secret: Uint8Array, blob: string, account: string): Promise<string> {
  const raw = unb64url(blob);
  if (raw[0] !== VERSION) throw new Error("unsupported backup version");
  if (raw.length < 13 + 16) throw new Error("The backup is damaged.");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: raw.slice(1, 13), additionalData: new TextEncoder().encode(account) },
    await aesKey(secret),
    raw.slice(13),
  );
  return new TextDecoder().decode(pt);
}
