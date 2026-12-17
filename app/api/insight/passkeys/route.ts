import { NextResponse } from "next/server";
import { insightConfigured, passphraseCheck } from "@/lib/insight/store";
import { passkeyStatRows, passkeyStoreConfigured } from "@/lib/passkeyStore";
import { summarizePasskeys } from "@/lib/passkey/summary";
import { clientIp, tooMany } from "@/lib/telegram/limit";

export const dynamic = "force-dynamic";

/** Owner read: passkey totals, behind the same passphrase as the visitor counters. Counts only. */
export async function POST(req: Request) {
  if (!insightConfigured() || !passkeyStoreConfigured()) return NextResponse.json({ error: "Passkeys are not configured." }, { status: 503 });
  if (tooMany(clientIp(req), 10)) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { token?: unknown } | null;
  if (!b || typeof b.token !== "string" || !b.token || b.token.length > 200) return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  const check = await passphraseCheck(b.token);
  if (check === "error") return NextResponse.json({ error: "Could not check the passphrase. Try again shortly." }, { status: 502 });
  if (check === "wrong") return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  try {
    return NextResponse.json(summarizePasskeys(await passkeyStatRows(), Date.now()), { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load." }, { status: 502 });
  }
}
