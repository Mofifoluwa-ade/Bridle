/**
 * Nicknames for rules, such as "Rent agent". The contract has no name field, so they are saved per
 * wallet on the server (signed by the wallet) and cached in this browser. Without a NEAR wallet, or
 * if saving to the server is not switched on, a name stays in this browser only.
 */
import { NAME_PROOF_RECIPIENT, cleanRuleName, ruleNameMessage } from "./ruleNamesProof";

export const RULE_NAMES_EVENT = "bridle:rule-names";
const legacyKey = (id: number | string) => `bridle:rule-name:${id}`;
const key = (account: string, id: number | string) => `bridle:rule-name:${account}:${id}`;

export function getRuleName(id: number | string, account?: string | null): string {
  try {
    return (account ? localStorage.getItem(key(account, id)) : null) ?? localStorage.getItem(legacyKey(id)) ?? "";
  } catch {
    return "";
  }
}

function setLocal(account: string | null | undefined, id: number | string, name: string) {
  try {
    const k = account ? key(account, id) : legacyKey(id);
    if (name) localStorage.setItem(k, name);
    else localStorage.removeItem(k);
    // A cleared name must not fall back to an old browser-only one.
    if (account && !name) localStorage.removeItem(legacyKey(id));
  } catch {}
}

const announce = () => window.dispatchEvent(new Event(RULE_NAMES_EVENT));

const fetched = new Map<string, { at: number; p: Promise<void> }>();

/** Pull this wallet's saved names into the browser cache. Shared by every card on the page. */
export function syncRuleNames(account: string): Promise<void> {
  const hit = fetched.get(account);
  if (hit && Date.now() - hit.at < 30_000) return hit.p;
  const p = (async () => {
    try {
      const res = await fetch(`/api/rule-names?account=${encodeURIComponent(account)}`);
      if (!res.ok) return;
      const body = (await res.json()) as { names?: Record<string, string> };
      for (const [id, name] of Object.entries(body.names ?? {})) setLocal(account, id, name);
      announce();
    } catch {}
  })();
  fetched.set(account, { at: Date.now(), p });
  return p;
}

type Sign = (message: string, recipient: string, nonce: Uint8Array) => Promise<{ signature: string; publicKey: string }>;

/** Save a name. Returns the saved name and whether it reached the server (false: this browser only). */
export async function saveRuleName(
  account: string | null,
  id: number,
  name: string,
  sign: Sign | null,
): Promise<{ name: string; synced: boolean }> {
  const clean = cleanRuleName(name);
  if (!account || !sign) {
    setLocal(account, id, clean);
    announce();
    return { name: clean, synced: false };
  }
  const at = new Date().toISOString();
  const nonce = crypto.getRandomValues(new Uint8Array(32));
  const message = ruleNameMessage(account, id, clean, at);
  const signed = await sign(message, NAME_PROOF_RECIPIENT, nonce);
  const res = await fetch("/api/rule-names", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ account, ruleId: id, name: clean, message, nonce: btoa(String.fromCharCode(...nonce)), publicKey: signed.publicKey, signature: signed.signature }),
  });
  if (res.status === 503) {
    // Server saving is not switched on: keep it in this browser rather than lose it.
    setLocal(account, id, clean);
    announce();
    return { name: clean, synced: false };
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(body.error ?? "Could not save that name.");
  setLocal(account, id, clean);
  fetched.delete(account);
  announce();
  return { name: clean, synced: true };
}
