import { NextResponse } from "next/server";
import { cleanRuleName, ruleNameMessageValid } from "@/lib/ruleNamesProof";
import { getNames, putName, ruleNamesConfigured } from "@/lib/ruleNamesStore";
import { clientIp, tooMany } from "@/lib/telegram/limit";
import { checkSigned, validAccount } from "@/lib/telegram/proof";

export const dynamic = "force-dynamic";

/** The names this account has given its rules. Nicknames only: nothing here moves money. */
export async function GET(req: Request) {
  if (!ruleNamesConfigured()) return NextResponse.json({ names: {}, synced: false });
  const account = new URL(req.url).searchParams.get("account");
  if (!validAccount(account)) return NextResponse.json({ error: "Invalid account." }, { status: 400 });
  if (tooMany(clientIp(req), 60)) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  try {
    return NextResponse.json({ names: await getNames(account), synced: true });
  } catch {
    return NextResponse.json({ error: "Could not load names." }, { status: 502 });
  }
}

/** Save or clear one name. The wallet must sign the exact rule, name and account. */
export async function POST(req: Request) {
  if (!ruleNamesConfigured()) return NextResponse.json({ error: "Saving names to your wallet is not switched on yet." }, { status: 503 });
  if (tooMany(clientIp(req))) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const body = await req.json().catch(() => null);
  const ruleId = Number(body?.ruleId);
  const name = cleanRuleName(typeof body?.name === "string" ? body.name : "");
  if (!Number.isSafeInteger(ruleId) || ruleId < 0) return NextResponse.json({ error: "Invalid rule." }, { status: 400 });
  const bad = await checkSigned(body ?? {}, (m) => ruleNameMessageValid(m, body.account, ruleId, name, Date.now()));
  if (bad) return NextResponse.json({ error: bad }, { status: 400 });
  try {
    await putName(body.account, ruleId, name);
    return NextResponse.json({ ok: true, name });
  } catch {
    return NextResponse.json({ error: "Could not save that. Try again." }, { status: 502 });
  }
}
