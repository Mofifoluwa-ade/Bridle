/**
 * One-call Telegram registration: webhook plus scoped command menus.
 * Kept free of Next.js so it can be tested with a mock fetch; the route in
 * app/api/telegram/setup/route.ts owns auth, env and the HTTP response.
 *
 * Any stale BotFather default command list is cleared with deleteMyCommands
 * (default scope), but only after both scoped lists have been set
 * successfully: deleting it first could leave private chats with no menu at
 * all if a scoped call then failed. If either scoped call fails, the default
 * is left in place and the response says so.
 */
import { SCOPED_COMMAND_MENUS } from "./commands.ts";

export type TelegramCallResult = { ok: boolean; description: string | null };
export type TelegramSetupResult = {
  ok: boolean;
  webhook: TelegramCallResult;
  commands: Record<string, TelegramCallResult>;
  /** Clearing the stale BotFather default menu; skipped unless both scoped menus succeeded. */
  defaultCommands: TelegramCallResult & { skipped?: boolean };
};

type FetchFn = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{
  json: () => Promise<unknown>;
}>;

async function callTelegram(fetchFn: FetchFn, token: string, method: string, body: unknown): Promise<TelegramCallResult> {
  try {
    const res = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    return { ok: !!out.ok, description: out.description ?? null };
  } catch (err) {
    return { ok: false, description: err instanceof Error ? err.message : "request failed" };
  }
}

export async function registerTelegramSetup(opts: {
  token: string;
  webhookSecret: string;
  appUrl: string;
  fetchFn?: FetchFn;
}): Promise<TelegramSetupResult> {
  const fetchFn = opts.fetchFn ?? (fetch as unknown as FetchFn);
  const webhook = await callTelegram(fetchFn, opts.token, "setWebhook", {
    url: `${opts.appUrl}/api/telegram/webhook`,
    secret_token: opts.webhookSecret,
    allowed_updates: ["message"],
    drop_pending_updates: true,
  });

  // Menus are registered even if the webhook call failed, and each result is
  // reported separately, so a partial failure is visible and re-running the
  // setup call is safe (every call here is idempotent).
  const commands: Record<string, TelegramCallResult> = {};
  for (const menu of SCOPED_COMMAND_MENUS) {
    commands[menu.scope.type] = await callTelegram(fetchFn, opts.token, "setMyCommands", {
      commands: menu.commands,
      scope: menu.scope,
    });
  }

  const scopedOk = Object.values(commands).every((r) => r.ok);
  const defaultCommands = scopedOk
    ? await callTelegram(fetchFn, opts.token, "deleteMyCommands", { scope: { type: "default" } })
    : { ok: false, description: "skipped: scoped menus not both set, default menu left in place", skipped: true };

  return { ok: webhook.ok && scopedOk && defaultCommands.ok, webhook, commands, defaultCommands };
}
