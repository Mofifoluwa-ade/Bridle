import { NextResponse } from "next/server";
import { insightConfigured, pruneOld } from "@/lib/insight/store";

export const dynamic = "force-dynamic";

/** Daily retention job: drops anything not seen for 13 months. Same bearer secret as the alert check. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!insightConfigured()) return NextResponse.json({ ok: true, pruned: 0 });
  try {
    return NextResponse.json({ ok: true, pruned: await pruneOld() });
  } catch {
    return NextResponse.json({ error: "Could not prune." }, { status: 502 });
  }
}
