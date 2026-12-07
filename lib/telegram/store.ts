/** Storage for Telegram links, over Supabase's REST API with the server-only service key. */
import { randomBytes } from "node:crypto";

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;

export const storeConfigured = () => Boolean(URL_() && KEY());
export const telegramConfigured = () =>
  Boolean(storeConfigured() && process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_WEBHOOK_SECRET);

async function rest(path: string, init: RequestInit = {}, prefer?: string): Promise<Response> {
  return fetch(`${URL_()}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: KEY()!,
      authorization: `Bearer ${KEY()}`,
      "content-type": "application/json",
      ...(prefer ? { prefer } : {}),
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(8000),
  });
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  return (await res.json()) as T;
}

const enc = encodeURIComponent;

/** A one-time code the user sends to the bot. 15 minutes, single use. */
export async function createCode(account: string): Promise<string> {
  const code = randomBytes(12).toString("base64url");
  const expires = new Date(Date.now() + 15 * 60_000).toISOString();
  const res = await rest("bridle_tg_codes", { method: "POST", body: JSON.stringify({ code, account, expires_at: expires }) });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  return code;
}

export async function claimCode(code: string, chatId: number, username: string | null): Promise<string | null> {
  // Delete-and-return makes the code single use even if two requests race.
  const rows = await json<{ account: string; expires_at: string }[]>(
    await rest(`bridle_tg_codes?code=eq.${enc(code)}`, { method: "DELETE" }, "return=representation"),
  );
  const row = rows[0];
  if (!row || Date.parse(row.expires_at) < Date.now()) return null;
  const res = await rest(
    "bridle_tg_links?on_conflict=account",
    { method: "POST", body: JSON.stringify({ account: row.account, chat_id: chatId, username, linked_at: new Date().toISOString() }) },
    "resolution=merge-duplicates",
  );
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  return row.account;
}

export async function accountsForChat(chatId: number): Promise<string[]> {
  const rows = await json<{ account: string }[]>(await rest(`bridle_tg_links?chat_id=eq.${chatId}&select=account`));
  return rows.map((r) => r.account);
}

export async function unlinkChat(chatId: number): Promise<void> {
  const res = await rest(`bridle_tg_links?chat_id=eq.${chatId}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
}

export async function unlinkAccount(account: string): Promise<void> {
  const res = await rest(`bridle_tg_links?account=eq.${enc(account)}`, { method: "DELETE" });
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
}

export async function isLinked(account: string): Promise<boolean> {
  const rows = await json<unknown[]>(await rest(`bridle_tg_links?account=eq.${enc(account)}&select=account&limit=1`));
  return rows.length > 0;
}

/** chat id per account, for the accounts that have linked one. */
export async function chatsFor(accounts: string[]): Promise<Record<string, number>> {
  if (!accounts.length) return {};
  const list = accounts.map((a) => `"${a.replace(/"/g, "")}"`).join(",");
  const rows = await json<{ account: string; chat_id: number }[]>(await rest(`bridle_tg_links?account=in.(${enc(list)})&select=account,chat_id`));
  return Object.fromEntries(rows.map((r) => [r.account, r.chat_id]));
}

/**
 * Atomically claim an alert key. True only for the caller that inserted it, so two overlapping
 * scheduler runs cannot both send the same alert. Throws if storage fails (never guess "not sent").
 */
export async function claimSent(key: string): Promise<boolean> {
  const rows = await json<unknown[]>(
    await rest(
      "bridle_tg_sent?on_conflict=key",
      { method: "POST", body: JSON.stringify({ key }) },
      "resolution=ignore-duplicates,return=representation",
    ),
  );
  return rows.length > 0;
}

/** Give a claim back after a failed send so the next run retries it. */
export async function releaseSent(key: string): Promise<void> {
  await rest(`bridle_tg_sent?key=eq.${enc(key)}`, { method: "DELETE" });
}
