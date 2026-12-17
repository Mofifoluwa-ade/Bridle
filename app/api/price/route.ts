import { NextResponse } from "next/server";
import { isPriceAsset, usdPrice } from "@/lib/price";

export const dynamic = "force-dynamic";

const memo = new Map<string, { usd: number; at: number }>();

/** Live USD price of XLM, NEAR or ETH: { usd } or { usd: null } when no source answers. Cached for a minute. */
export async function GET(req: Request) {
  const asset = new URL(req.url).searchParams.get("asset");
  if (!isPriceAsset(asset)) return NextResponse.json({ error: "Ask for xlm, near or eth." }, { status: 400 });
  const hit = memo.get(asset);
  if (hit && Date.now() - hit.at < 60_000) return ok(hit.usd);
  const usd = await usdPrice(asset);
  if (usd === null) return NextResponse.json({ usd: null }, { headers: { "cache-control": "no-store" } });
  memo.set(asset, { usd, at: Date.now() });
  return ok(usd);
}

const ok = (usd: number) => NextResponse.json({ usd }, { headers: { "cache-control": "public, s-maxage=60, stale-while-revalidate=300" } });
