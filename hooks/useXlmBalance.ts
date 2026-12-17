"use client";

import { useEffect, useState } from "react";
import { usePoll } from "@/hooks/usePoll";
import { STELLAR } from "@/lib/stellar/config";
import { serverUsdPrice } from "@/lib/price";

const PRICE_KEY = "bridle:xlm_price";
const PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
let cachedPrice: { price: number; timestamp: number } | null = null;

function storedPrice(): number | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(PRICE_KEY) ?? "null");
    const p = Number(parsed?.price);
    const t = Number(parsed?.timestamp);
    if (p > 0 && Number.isFinite(p) && Number.isFinite(t) && Date.now() - t < PRICE_MAX_AGE_MS) return p;
  } catch {}
  return null;
}

/** Live XLM/USD at market rate, or null when no fresh quote exists (never a made-up number). */
export async function fetchXlmUsdPrice(): Promise<number | null> {
  const now = Date.now();
  if (cachedPrice && now - cachedPrice.timestamp < 60_000) return cachedPrice.price;
  const save = (p: number) => {
    // XLM trades well under $1, so keep 4 decimals.
    const price = +p.toFixed(4);
    cachedPrice = { price, timestamp: now };
    try {
      localStorage.setItem(PRICE_KEY, JSON.stringify(cachedPrice));
    } catch {}
    return price;
  };
  const fromServer = await serverUsdPrice("xlm");
  if (fromServer) return save(fromServer);
  try {
    const r = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=XLMUSDT");
    if (r.ok) {
      const p = Number((await r.json())?.price);
      if (p > 0) return save(p);
    }
  } catch {}
  try {
    const r = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=usd", {
      headers: { Accept: "application/json" },
    });
    if (r.ok) {
      const p = Number((await r.json())?.stellar?.usd);
      if (p > 0) return save(p);
    }
  } catch {}
  return storedPrice();
}

export function useXlmPrice(): number | null {
  const [price, setPrice] = useState<number | null>(() =>
    cachedPrice ? cachedPrice.price : typeof window === "undefined" ? null : storedPrice(),
  );
  useEffect(() => {
    let off = false;
    const load = async () => {
      const p = await fetchXlmUsdPrice();
      if (!off) setPrice((prev) => p ?? prev);
    };
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      off = true;
      clearInterval(t);
    };
  }, []);
  return price;
}

const usdFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

/**
 * Native XLM balance of a Stellar account from Horizon, with its value at the
 * live XLM market rate. Same shape and wording as the NEAR balance.
 */
export function useXlmBalance(address: string | null) {
  const poll = usePoll(
    address ? `xlm-balance:${address}` : null,
    async () => {
      const res = await fetch(`${STELLAR.horizon}/accounts/${address}`);
      if (res.status === 404) return "0";
      if (!res.ok) throw new Error(`Horizon answered ${res.status}`);
      const body = (await res.json()) as { balances?: { asset_type: string; balance: string }[] };
      return body.balances?.find((b) => b.asset_type === "native")?.balance ?? "0";
    },
    30_000,
  );
  const price = useXlmPrice();
  const xlm = poll.data === null ? 0 : +Number(poll.data).toFixed(2);
  return {
    raw: poll.data,
    xlm,
    xlmFormatted: `${xlm.toLocaleString("en-US", { maximumFractionDigits: 2 })} XLM`,
    usd: price === null ? "—" : usdFmt.format(+(xlm * price).toFixed(2)),
    price,
    priceKnown: price !== null,
    loading: poll.data === null && poll.loading,
    stale: poll.error !== null && poll.data !== null,
    error: poll.error,
    refresh: poll.refresh,
  };
}
