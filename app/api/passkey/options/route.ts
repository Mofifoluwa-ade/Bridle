import { NextResponse } from "next/server";
import { NOT_CONFIGURED, passkeysConfigured, realDeps } from "@/lib/passkey/deps";
import { handleOptions } from "@/lib/passkey/server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const r = passkeysConfigured() ? await handleOptions(await req.json().catch(() => null), realDeps(req)) : NOT_CONFIGURED;
  return NextResponse.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
}
