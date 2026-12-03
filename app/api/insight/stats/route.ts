import { NextResponse } from "next/server";
import { insightConfigured, passphraseOk, summary } from "@/lib/insight/store";
import { clientIp, tooMany } from "@/lib/telegram/limit";

export const dynamic = "force-dynamic";

/** Owner read. Same passphrase as the visitor counters, checked inside the database. */
export async function POST(req: Request) {
  if (!insightConfigured()) return NextResponse.json({ error: "Visitor insight is not configured." }, { status: 503 });
  if (tooMany(clientIp(req), 10)) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { token?: unknown; days?: unknown } | null;
  if (!b || typeof b.token !== "string" || !b.token || b.token.length > 200) return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  if (!(await passphraseOk(b.token))) return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  const days = Math.min(90, Math.max(7, Number(b.days) || 30));
  try {
    return NextResponse.json(await summary(days), { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load." }, { status: 502 });
  }
}
