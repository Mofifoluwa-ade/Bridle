import { NextResponse } from "next/server";
import { buildProposalAlert } from "@/lib/alerts/build";
import { telegramKeyboard, telegramText } from "@/lib/alerts/notifier";
import { api } from "@/lib/near";
import { sendText } from "@/lib/telegram/send";
import { chatsFor, claimSent, releaseSent, telegramConfigured } from "@/lib/telegram/store";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const APP = (process.env.BRIDLE_APP_URL ?? "https://bridle-agent.vercel.app").replace(/\/+$/, "");

/**
 * Run every few minutes by a scheduler (Vercel cron or the GitHub workflow). Looks at the latest
 * proposals and messages each owner who linked Telegram about payments that need a decision.
 * Each (proposal, status) is sent at most once.
 */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!telegramConfigured()) return NextResponse.json({ error: "Telegram is not configured" }, { status: 503 });

  const now = Date.now();
  const proposals = (await api.proposals(null, 50)).filter((p) => p.status === "Waiting" || p.status === "Flagged");
  const owners = new Map<number, string>();
  for (const id of new Set(proposals.map((p) => p.mandate_id))) {
    const m = await api.mandate(id).catch(() => null);
    if (m) owners.set(id, m.owner);
  }
  const chats = await chatsFor([...new Set(owners.values())]);

  let sent = 0;
  let failed = 0;
  for (const p of proposals) {
    const owner = owners.get(p.mandate_id);
    const chat = owner ? chats[owner] : undefined;
    if (!chat) continue;
    const key = `${p.id}:${p.status}`;
    const alert = buildProposalAlert(p, now, APP);
    if (!alert) continue;
    try {
      if (!(await claimSent(key))) continue;
    } catch {
      failed++;
      continue;
    }
    const ok = await sendText(chat, telegramText(alert), { parse_mode: "HTML", reply_markup: telegramKeyboard(alert) });
    if (ok) {
      sent++;
    } else {
      failed++;
      await releaseSent(key).catch(() => {});
    }
  }
  return NextResponse.json({ checked: proposals.length, sent, failed }, { status: failed > 0 && sent === 0 ? 502 : 200 });
}

export const GET = run;
export const POST = run;
