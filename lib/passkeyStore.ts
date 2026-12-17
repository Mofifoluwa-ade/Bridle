/** Passkey backups over Supabase's REST API with the server-only service key. See supabase/passkeys.sql. */
const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;
export const passkeyStoreConfigured = () => Boolean(URL_() && KEY());

export type PasskeyRow = {
  credentialId: string;
  account: string;
  /** The passkey's own public key (base64url COSE), for checking its signatures. */
  publicKey: string;
  counter: number;
  /** The wrapped account key, sealed at rest. */
  blob: string;
  /** The account key this backup holds (ed25519:…), to spot a backup whose key was removed. */
  keyPublic: string | null;
  createdAt: string;
  lastUsedAt: string | null;
};

type Raw = {
  credential_id: string;
  account: string;
  public_key: string;
  counter: number;
  blob: string;
  key_public: string | null;
  created_at: string;
  last_used_at: string | null;
};

const COLS = "credential_id,account,public_key,counter,blob,key_public,created_at,last_used_at";
const fromRaw = (r: Raw): PasskeyRow => ({
  credentialId: r.credential_id,
  account: r.account,
  publicKey: r.public_key,
  counter: Number(r.counter),
  blob: r.blob,
  keyPublic: r.key_public,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
});

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(`${URL_()}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: KEY()!, authorization: `Bearer ${KEY()}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  return res;
}

const q = encodeURIComponent;

export async function getPasskeys(account: string): Promise<PasskeyRow[]> {
  const res = await rest(`bridle_passkeys?account=eq.${q(account)}&select=${COLS}&order=created_at.asc`);
  return ((await res.json()) as Raw[]).map(fromRaw);
}

export async function getPasskey(credentialId: string): Promise<PasskeyRow | null> {
  const res = await rest(`bridle_passkeys?credential_id=eq.${q(credentialId)}&select=${COLS}`);
  const rows = (await res.json()) as Raw[];
  return rows[0] ? fromRaw(rows[0]) : null;
}

export async function putPasskey(row: PasskeyRow): Promise<void> {
  await rest("bridle_passkeys", {
    method: "POST",
    headers: { prefer: "return=minimal" },
    body: JSON.stringify({
      credential_id: row.credentialId,
      account: row.account,
      public_key: row.publicKey,
      counter: row.counter,
      blob: row.blob,
      key_public: row.keyPublic,
      created_at: row.createdAt,
      last_used_at: row.lastUsedAt,
    }),
  });
}

export async function deletePasskey(credentialId: string): Promise<void> {
  await rest(`bridle_passkeys?credential_id=eq.${q(credentialId)}`, { method: "DELETE" });
}

export async function touchPasskey(credentialId: string, counter: number): Promise<void> {
  await rest(`bridle_passkeys?credential_id=eq.${q(credentialId)}`, {
    method: "PATCH",
    body: JSON.stringify({ counter, last_used_at: new Date().toISOString() }),
  });
}

/** Spend a challenge nonce. False if it was already spent. */
export async function useNonce(nonce: string, expiresAt: Date): Promise<boolean> {
  const res = await rest("rpc/bridle_passkey_use_nonce", {
    method: "POST",
    body: JSON.stringify({ p_nonce: nonce, p_expires: expiresAt.toISOString() }),
  });
  return (await res.json()) === true;
}

/** Count one hit against a rate-limit bucket. False once it is over `max` in the window. */
export async function hitLimit(bucket: string, max: number, windowSecs: number): Promise<boolean> {
  const res = await rest("rpc/bridle_passkey_hit", {
    method: "POST",
    body: JSON.stringify({ p_bucket: bucket, p_max: max, p_window_secs: windowSecs }),
  });
  return (await res.json()) === true;
}

/** Every passkey's account and dates, for the owner's totals. Never keys or blobs. */
export async function passkeyStatRows(): Promise<{ account: string; created_at: string; last_used_at: string | null }[]> {
  const res = await rest(`bridle_passkeys?select=account,created_at,last_used_at&limit=10000`);
  return res.json();
}
