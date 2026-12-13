import { NextResponse } from "next/server";
import { handleUpdate, type TgUpdate } from "@/lib/telegram/bot";
import { sendText } from "@/lib/telegram/send";
import { accountsForChat, claimCode, telegramConfigured, unlinkChat } from "@/lib/telegram/store";

export const dynamic = "force-dynamic";
const BOT = process.env.TELEGRAM_BOT_USERNAME ?? "Bridlecontrolbot";
const OWNER_CHAT_ID = Number(process.env.TELEGRAM_OWNER_CHAT_ID) || null;

/** Telegram calls this for every message to the bot. Only requests carrying our secret are accepted. */
export async function POST(req: Request) {
  if (!telegramConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  if (req.headers.get("x-telegram-bot-api-secret-token") !== process.env.TELEGRAM_WEBHOOK_SECRET) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const update = (await req.json().catch(() => null)) as TgUpdate | null;
  if (update) {
    try {
      await handleUpdate(update, { botUsername: BOT, ownerChatId: OWNER_CHAT_ID, claimCode, accountsForChat, unlinkChat, reply: async (id, text) => void (await sendText(id, text)) });
    } catch (e) {
      console.error("[telegram webhook]", e instanceof Error ? e.message : e);
    }
  }
  // Always 200 once authenticated, so Telegram does not keep retrying an update we cannot handle.
  return NextResponse.json({ ok: true });
}
