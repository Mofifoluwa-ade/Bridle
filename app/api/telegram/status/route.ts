import { NextResponse } from "next/server";
import { clientIp, tooMany } from "@/lib/telegram/limit";
import { validAccount } from "@/lib/telegram/proof";
import { isLinked, telegramConfigured } from "@/lib/telegram/store";

export const dynamic = "force-dynamic";

/** Whether alerts are available, and whether this account has a chat linked. Reveals nothing else. */
export async function GET(req: Request) {
  if (!telegramConfigured()) return NextResponse.json({ available: false, linked: false });
  if (tooMany(clientIp(req), 60)) return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  const account = new URL(req.url).searchParams.get("account");
  if (!validAccount(account)) return NextResponse.json({ available: true, linked: false });
  try {
    return NextResponse.json({ available: true, linked: await isLinked(account) });
  } catch {
    return NextResponse.json({ available: true, linked: false });
  }
}
