import { NextResponse } from "next/server";
import { clientIp, tooMany } from "@/lib/telegram/limit";
import { checkProof } from "@/lib/telegram/proof";
import { createCode, telegramConfigured } from "@/lib/telegram/store";

export const dynamic = "force-dynamic";
const BOT = process.env.TELEGRAM_BOT_USERNAME ?? "bitforbridlebot";

/** The owner signs a short message with their wallet. We check it, then hand back a one-time link to the bot. */
export async function POST(req: Request) {
  if (!telegramConfigured()) return NextResponse.json({ error: "Telegram alerts are not switched on yet." }, { status: 503 });
  if (tooMany(clientIp(req))) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const body = await req.json().catch(() => null);
  const proof = await checkProof("link", body ?? {});
  if ("error" in proof) return NextResponse.json({ error: proof.error }, { status: 400 });
  try {
    const code = await createCode(proof.key);
    return NextResponse.json({ url: `https://t.me/${BOT}?start=${code}` });
  } catch {
    return NextResponse.json({ error: "Could not save that. Try again." }, { status: 502 });
  }
}
