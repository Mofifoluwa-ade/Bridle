import { NextResponse } from "next/server";
import { registerTelegramSetup } from "@/lib/telegram/setup";

export const dynamic = "force-dynamic";

const APP = (process.env.BRIDLE_APP_URL ?? "https://usebridle.xyz").replace(/\/+$/, "");

/**
 * One-call Telegram registration. POST with `Authorization: Bearer <CRON_SECRET>` after a deploy and
 * the server registers the webhook and the scoped command menus (private chats vs groups) with
 * Telegram, using its own bot token and webhook secret (neither ever leaves the server).
 * The response reports each Telegram call separately, so a partial failure is visible.
 */
export async function POST(req: Request) {
  const cron = process.env.CRON_SECRET;
  if (!cron || req.headers.get("authorization") !== `Bearer ${cron}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !secret) return NextResponse.json({ error: "Telegram is not configured" }, { status: 503 });

  const result = await registerTelegramSetup({ token, webhookSecret: secret, appUrl: APP });
  return NextResponse.json(result, { status: result.ok ? 200 : 502 });
}
