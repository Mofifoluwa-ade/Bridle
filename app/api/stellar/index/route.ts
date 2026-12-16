import { NextResponse } from "next/server";
import { indexStellarEvents, stellarHistoryConfigured } from "@/lib/stellar/history";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Copies new Stellar contract events into storage. Called every 5 minutes by the scheduled workflow. */
async function run(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!stellarHistoryConfigured()) return NextResponse.json({ error: "Storage is not configured" }, { status: 503 });
  try {
    return NextResponse.json(await indexStellarEvents());
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Index failed" }, { status: 502 });
  }
}

export const GET = run;
export const POST = run;
