import { NextResponse } from "next/server";
import { readStellarHistory, stellarHistoryConfigured } from "@/lib/stellar/history";

export const dynamic = "force-dynamic";

/** Stored Stellar contract events (public on-chain data), newest first. ?mandate=<id>&limit=<n>&before=<ledger> */
export async function GET(req: Request) {
  if (!stellarHistoryConfigured()) return NextResponse.json({ events: [], configured: false });
  const u = new URL(req.url);
  const int = (k: string) => {
    const v = u.searchParams.get(k);
    return v !== null && /^\d{1,12}$/.test(v) ? Number(v) : undefined;
  };
  try {
    const events = await readStellarHistory({ mandateId: int("mandate"), limit: int("limit"), beforeLedger: int("before") });
    return NextResponse.json({ events, configured: true }, { headers: { "cache-control": "public, max-age=30" } });
  } catch {
    return NextResponse.json({ error: "History is unavailable" }, { status: 502 });
  }
}
