import { NextResponse } from "next/server";
import { clientIp, tooMany } from "@/lib/telegram/limit";
import { checkProof } from "@/lib/telegram/proof";
import { telegramConfigured, unlinkAccount } from "@/lib/telegram/store";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!telegramConfigured()) return NextResponse.json({ error: "Telegram alerts are not switched on yet." }, { status: 503 });
  if (tooMany(clientIp(req))) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const body = await req.json().catch(() => null);
  const proof = await checkProof("unlink", body ?? {});
  if ("error" in proof) return NextResponse.json({ error: proof.error }, { status: 400 });
  try {
    await unlinkAccount(proof.key);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not disconnect. Try again." }, { status: 502 });
  }
}
