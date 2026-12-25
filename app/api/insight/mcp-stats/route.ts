import { NextResponse } from "next/server";
import { insightConfigured, passphraseCheck } from "@/lib/insight/store";
import { fetchMcpSummary, mcpLogConfigured } from "@/lib/mcpCallerLog";
import { clientIp, tooMany } from "@/lib/telegram/limit";

export const dynamic = "force-dynamic";

/** Owner read: who is calling the MCP endpoints. Same passphrase as the visitor counters. */
export async function POST(req: Request) {
  if (!insightConfigured() || !mcpLogConfigured())
    return NextResponse.json({ error: "MCP caller logging is not configured." }, { status: 503 });
  if (tooMany(clientIp(req), 10)) return NextResponse.json({ error: "Too many tries. Wait a minute." }, { status: 429 });
  const b = (await req.json().catch(() => null)) as { token?: unknown; days?: unknown } | null;
  if (!b || typeof b.token !== "string" || !b.token || b.token.length > 200)
    return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  const check = await passphraseCheck(b.token);
  if (check === "error") return NextResponse.json({ error: "Could not check the passphrase. Try again shortly." }, { status: 502 });
  if (check === "wrong") return NextResponse.json({ error: "Wrong passphrase" }, { status: 401 });
  const days = Math.min(90, Math.max(7, Number(b.days) || 30));
  try {
    return NextResponse.json(await fetchMcpSummary(days), { headers: { "cache-control": "no-store" } });
  } catch {
    return NextResponse.json(
      { error: "Could not load MCP callers. Has supabase/mcp_calls.sql been run?" },
      { status: 502 },
    );
  }
}
