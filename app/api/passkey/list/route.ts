import { NextResponse } from "next/server";
import { passkeysConfigured, realDeps } from "@/lib/passkey/deps";
import { handleList } from "@/lib/passkey/server";
import { clientIp, tooMany } from "@/lib/telegram/limit";

export const dynamic = "force-dynamic";

/** Which passkeys an account (NEAR name or Stellar address) has, ids and dates only, so the app knows whether to offer passkey sign-in. */
export async function GET(req: Request) {
  if (!passkeysConfigured()) return NextResponse.json({ passkeys: [], enabled: false });
  if (tooMany(clientIp(req), 30)) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const r = await handleList(new URL(req.url).searchParams.get("account") ?? "", realDeps(req));
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
