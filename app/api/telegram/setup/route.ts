import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const APP = (process.env.BRIDLE_APP_URL ?? "https://bridle-agent.vercel.app").replace(/\/+$/, "");

/**
 * One-call webhook registration. POST with `Authorization: Bearer <CRON_SECRET>` after a deploy and
 * the server tells Telegram where to send updates, using its own bot token and webhook secret
 * (neither ever leaves the server).
 */
export async function POST(req: Request) {
  const cron = process.env.CRON_SECRET;
  if (!cron || req.headers.get("authorization") !== `Bearer ${cron}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!token || !secret) return NextResponse.json({ error: "Telegram is not configured" }, { status: 503 });

  const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url: `${APP}/api/telegram/webhook`, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: true }),
  });
  const out = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
  return NextResponse.json({ ok: !!out.ok, description: out.description ?? null }, { status: out.ok ? 200 : 502 });
}
