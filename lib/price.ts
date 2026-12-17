/**
 * Live USD prices for XLM, NEAR and ETH, looked up on the server so a phone's network or region
 * cannot block them. Several public sources in turn; null when none answers, never a made-up number.
 */
export const PRICE_ASSETS = ["xlm", "near", "eth"] as const;
export type PriceAsset = (typeof PRICE_ASSETS)[number];
export const isPriceAsset = (a: unknown): a is PriceAsset => PRICE_ASSETS.includes(a as PriceAsset);

const SYMBOL: Record<PriceAsset, string> = { xlm: "XLM", near: "NEAR", eth: "ETH" };
const GECKO: Record<PriceAsset, string> = { xlm: "stellar", near: "near", eth: "ethereum" };

type Source = (a: PriceAsset, f: typeof fetch) => Promise<unknown>;

const json = async (f: typeof fetch, url: string) => {
  const r = await f(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(4000) });
  return r.ok ? r.json() : null;
};

const SOURCES: Source[] = [
  async (a, f) => (await json(f, `https://api.coinbase.com/v2/prices/${SYMBOL[a]}-USD/spot`))?.data?.amount,
  async (a, f) => {
    const r = (await json(f, `https://api.kraken.com/0/public/Ticker?pair=${SYMBOL[a]}USD`))?.result;
    const first = r && Object.values(r)[0];
    return (first as { c?: string[] } | undefined)?.c?.[0];
  },
  async (a, f) => (await json(f, `https://api.coingecko.com/api/v3/simple/price?ids=${GECKO[a]}&vs_currencies=usd`))?.[GECKO[a]]?.usd,
  async (a, f) => (await json(f, `https://api.binance.com/api/v3/ticker/price?symbol=${SYMBOL[a]}USDT`))?.price,
];

export async function usdPrice(asset: PriceAsset, f: typeof fetch = fetch): Promise<number | null> {
  for (const source of SOURCES) {
    try {
      const p = Number(await source(asset, f));
      if (Number.isFinite(p) && p > 0) return p;
    } catch {
      /* next source */
    }
  }
  return null;
}

/** In the browser: the price from Bridle's own server. Null when it has none. */
export async function serverUsdPrice(asset: PriceAsset): Promise<number | null> {
  try {
    const r = await fetch(`/api/price?asset=${asset}`);
    if (!r.ok) return null;
    const p = Number((await r.json())?.usd);
    return Number.isFinite(p) && p > 0 ? p : null;
  } catch {
    return null;
  }
}
