/** Rule names over Supabase's REST API with the server-only service key. */
const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;
export const ruleNamesConfigured = () => Boolean(URL_() && KEY());

async function rest(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${URL_()}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: KEY()!, authorization: `Bearer ${KEY()}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(8000),
  });
}

export async function getNames(account: string): Promise<Record<string, string>> {
  const res = await rest(`bridle_rule_names?account=eq.${encodeURIComponent(account)}&select=rule_id,name`);
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  const rows = (await res.json()) as { rule_id: number; name: string }[];
  return Object.fromEntries(rows.map((r) => [String(r.rule_id), r.name]));
}

export async function putName(account: string, ruleId: number, name: string): Promise<void> {
  const res = name
    ? await rest("bridle_rule_names?on_conflict=account,rule_id", {
        method: "POST",
        headers: { prefer: "resolution=merge-duplicates" },
        body: JSON.stringify({ account, rule_id: ruleId, name, updated_at: new Date().toISOString() }),
      })
    : await rest(`bridle_rule_names?account=eq.${encodeURIComponent(account)}&rule_id=eq.${ruleId}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
}
