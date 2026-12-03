/** Server-only storage for visitor insight, over Supabase's REST API with the service-role key. */
import { CONFIG } from "@/lib/config";
import type { Attribution, Summary } from "./shared";

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;

export const insightConfigured = () => Boolean(URL_() && KEY());

async function rpc<T = unknown>(fn: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${URL_()}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { apikey: KEY()!, authorization: `Bearer ${KEY()}`, "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

export const recordVisit = (vid: string, a: Attribution) =>
  rpc("bridle_insight_visit", {
    p_vid: vid,
    p_source: a.source,
    p_medium: a.medium,
    p_campaign: a.campaign,
    p_referrer: a.referrerHost,
    p_landing: a.landing,
  });

export const recordAccount = (account: string, vid: string | null, signedIn: boolean) =>
  rpc("bridle_insight_connect", { p_account: account, p_vid: vid, p_is_signin: signedIn });

export const forgetVisitor = (vid: string) => rpc("bridle_insight_forget", { p_vid: vid });
export const pruneOld = () => rpc<number>("bridle_insight_prune", {});
export const summary = (days: number) => rpc<Summary>("bridle_insight_summary", { p_days: days });

/** The owner passphrase is checked inside the database by the existing counter function. A wrong one raises. */
/** "ok" | "wrong" | "error". A storage failure must not look like a wrong passphrase. */
export async function passphraseCheck(token: string): Promise<"ok" | "wrong" | "error"> {
  try {
    const res = await fetch(`${URL_()}/rest/v1/rpc/bridle_stats`, {
      method: "POST",
      headers: { apikey: KEY()!, authorization: `Bearer ${KEY()}`, "content-type": "application/json" },
      body: JSON.stringify({ p_token: token, p_days: 1 }),
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) return "ok";
    const text = await res.text().catch(() => "");
    return res.status === 400 && /unauthorized/i.test(text) ? "wrong" : "error";
  } catch {
    return "error";
  }
}

const known = new Map<string, number>();

/**
 * True when the account exists on NEAR, so made-up ids cannot fill the table.
 * An RPC failure counts as "not confirmed" and the event is simply skipped.
 */
export async function accountExists(account: string): Promise<boolean> {
  const hit = known.get(account);
  if (hit && Date.now() - hit < 6 * 3600_000) return true;
  try {
    const res = await fetch(CONFIG.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "i",
        method: "query",
        params: { request_type: "view_account", finality: "final", account_id: account },
      }),
      signal: AbortSignal.timeout(4000),
    });
    const j = (await res.json()) as { result?: unknown };
    if (!j.result) return false;
    if (known.size > 5000) known.clear();
    known.set(account, Date.now());
    return true;
  } catch {
    return false;
  }
}
