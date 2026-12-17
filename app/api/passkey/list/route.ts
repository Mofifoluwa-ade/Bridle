import { NextResponse } from "next/server";
import { passkeysConfigured, realDeps } from "@/lib/passkey/deps";
import { listPasskeys } from "@/lib/passkey/server";
import { clientIp, tooMany } from "@/lib/telegram/limit";

export const dynamic = "force-dynamic";

/** Which passkeys an account has (ids and dates only), so the app knows whether to offer passkey sign-in. */
export async function GET(req: Request) {
  if (!passkeysConfigured()) return NextResponse.json({ passkeys: [], enabled: false });
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!/^[a-z\d._-]{2,64}$/.test(account)) return NextResponse.json({ error: "Invalid account." }, { status: 400 });
  if (tooMany(clientIp(req), 30)) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  try {
    return NextResponse.json({ passkeys: await listPasskeys(account, realDeps(req)), enabled: true }, { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load passkeys." }, { status: 502 });
  }
}
