/**
 * What the account key signs to put a passkey backup on file. Signed locally with the key being
 * backed up (NEP-413), so the server knows the key is a full-access key of the account.
 */
export const PASSKEY_RECIPIENT = "bridle-passkey";
const MAX_AGE_MS = 10 * 60_000;

export const passkeyProofMessage = (account: string, atIso: string) => `Back up Bridle account ${account} with a passkey. Time: ${atIso}`;

export function passkeyProofValid(message: string, account: string, nowMs: number): boolean {
  const m = / Time: (.+)$/.exec(message);
  if (!m) return false;
  const t = Date.parse(m[1]);
  return Number.isFinite(t) && Math.abs(nowMs - t) <= MAX_AGE_MS && message === passkeyProofMessage(account, m[1]);
}
