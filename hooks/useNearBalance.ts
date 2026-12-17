"use client";

import { useCallback, useEffect, useState } from "react";
import { CONFIG } from "@/lib/config";
import { serverUsdPrice } from "@/lib/price";
import { useWallet } from "@/components/app/WalletProvider";

type BalanceState = {
  account: string | null;
  isConnected: boolean;
  yocto: string;
  near: number;
  totalNear: number;
  nearFormatted: string;
  usd: string;
  price: number | null;
  priceKnown: boolean;
  stale: boolean;
  loading: boolean;
  isUpdating: boolean;
  statusText: string;
  refresh: () => void;
};

const PRICE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function storedPrice(): number | null {
  try {
    const parsed = JSON.parse(localStorage.getItem("bridle:near_price") ?? "null");
    const p = Number(parsed?.price);
    const t = Number(parsed?.timestamp);
    if (p > 0 && Number.isFinite(p) && Number.isFinite(t) && Date.now() - t < PRICE_MAX_AGE_MS) return p;
  } catch {}
  return null;
}

let cachedPrice: { price: number; timestamp: number } | null = null;

/** Live NEAR/USD, or null when no fresh quote exists (never a made-up number). */
export async function fetchNearUsdPrice(): Promise<number | null> {
  const now = Date.now();
  if (cachedPrice && now - cachedPrice.timestamp < 60000) {
    return cachedPrice.price;
  }

  // 0. Bridle's own server, which no phone network or region blocks
  const fromServer = await serverUsdPrice("near");
  if (fromServer) {
    const rounded = +fromServer.toFixed(2);
    cachedPrice = { price: rounded, timestamp: now };
    try {
      localStorage.setItem("bridle:near_price", JSON.stringify({ price: rounded, timestamp: now }));
    } catch {}
    return rounded;
  }

  // 1. Try Binance ticker (fast, high rate-limit ceiling)
  try {
    const bRes = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=NEARUSDT");
    if (bRes.ok) {
      const bData = await bRes.json();
      const p = Number(bData?.price);
      if (p && !isNaN(p) && p > 0) {
        const rounded = +p.toFixed(2);
        cachedPrice = { price: rounded, timestamp: now };
        try {
          localStorage.setItem("bridle:near_price", JSON.stringify({ price: rounded, timestamp: now }));
        } catch {}
        return rounded;
      }
    }
  } catch {}

  // 2. Try CoinGecko fallback
  try {
    const res = await fetch(
      "https://api.coingecko.com/api/v3/simple/price?ids=near&vs_currencies=usd",
      { headers: { Accept: "application/json" } }
    );
    if (res.ok) {
      const data = await res.json();
      const p = Number(data?.near?.usd);
      if (p && !isNaN(p) && p > 0) {
        const rounded = +p.toFixed(2);
        cachedPrice = { price: rounded, timestamp: now };
        try {
          localStorage.setItem("bridle:near_price", JSON.stringify({ price: rounded, timestamp: now }));
        } catch {}
        return rounded;
      }
    }
  } catch {}

  // 3. Recent cached quote (under 24h), else unknown
  return storedPrice();
}

export function useNearPrice(): { price: number | null; loading: boolean } {
  const [price, setPrice] = useState<number | null>(() => {
    if (cachedPrice) return cachedPrice.price;
    return typeof window === "undefined" ? null : storedPrice();
  });
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setLoading(true);
      const p = await fetchNearUsdPrice();
      if (!cancelled) {
        setPrice((prev) => p ?? prev);
        setLoading(false);
      }
    };
    load();
    const interval = setInterval(load, 60000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  return { price, loading };
}

function getStoredBalance(account: string | null | undefined) {
  if (!account || typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(`bridle:balance:${account}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.near === "number") {
        return parsed as { yocto: string; near: number; totalNear: number; time: number };
      }
    }
  } catch {}
  return null;
}

export function useAccountBalance(customAccount?: string | null): BalanceState {
  const { accountId } = useWallet();
  const targetAccount = customAccount !== undefined ? customAccount : accountId;
  const { price } = useNearPrice();

  const stored = getStoredBalance(targetAccount);
  const [yocto, setYocto] = useState<string>(() => stored?.yocto ?? "0");
  const [near, setNear] = useState<number>(() => stored?.near ?? 0);
  const [totalNear, setTotalNear] = useState<number>(() => stored?.totalNear ?? 0);
  const [hasLoadedOnce, setHasLoadedOnce] = useState<boolean>(() => Boolean(stored));
  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const [stale, setStale] = useState<boolean>(false);

  const fetchBalance = useCallback(async () => {
    if (!targetAccount) {
      setYocto("0");
      setNear(0);
      setTotalNear(0);
      setHasLoadedOnce(false);
      setIsUpdating(false);
      return;
    }

    setIsUpdating(true);
    try {
      const res = await fetch(CONFIG.rpc, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "balance",
          method: "query",
          params: {
            request_type: "view_account",
            finality: "optimistic",
            account_id: targetAccount,
          },
        }),
      });

      if (!res.ok) throw new Error("RPC error");
      const body = await res.json();
      // NEAR RPC may return HTTP 200 with a JSON-RPC error. Never turn that
      // response into a zero balance or overwrite the last known good value.
      if (body?.error || !body?.result || typeof body.result.amount !== "string") {
        throw new Error(body?.error?.message ?? "Invalid NEAR balance response");
      }
      const amountStr = body.result.amount;
      const storageBytes = Number(body.result.storage_usage ?? 0);
      if (!Number.isFinite(storageBytes) || storageBytes < 0) {
        throw new Error("Invalid NEAR storage usage");
      }

      const availableYocto = BigInt(amountStr);
      const storageYocto = BigInt(storageBytes) * BigInt("10000000000000000000"); // 10^19 yoctoNEAR/byte
      const totalYocto = availableYocto + storageYocto;

      const wholeAvail = Number(availableYocto / BigInt("1000000000000000000000000"));
      const fracAvail = Number(availableYocto % BigInt("1000000000000000000000000")) / 1e24;
      const calcNear = +(wholeAvail + fracAvail).toFixed(2);

      const wholeTotal = Number(totalYocto / BigInt("1000000000000000000000000"));
      const fracTotal = Number(totalYocto % BigInt("1000000000000000000000000")) / 1e24;
      const calcTotal = +(wholeTotal + fracTotal).toFixed(2);

      setYocto(amountStr);
      setNear(calcNear);
      setTotalNear(calcTotal);
      setHasLoadedOnce(true);
      setStale(false);

      try {
        localStorage.setItem(
          `bridle:balance:${targetAccount}`,
          JSON.stringify({ yocto: amountStr, near: calcNear, totalNear: calcTotal, time: Date.now() })
        );
      } catch {}
    } catch {
      // Keep the last known balance but flag it so the UI can say it is old
      setStale(true);
    } finally {
      setIsUpdating(false);
    }
  }, [targetAccount]);

  useEffect(() => {
    if (!targetAccount) {
      setYocto("0");
      setNear(0);
      setTotalNear(0);
      setHasLoadedOnce(false);
      setIsUpdating(false);
      return;
    }
    fetchBalance();
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") {
        fetchBalance();
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [fetchBalance, targetAccount]);

  const usdFormatted =
    price === null
      ? "—"
      : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(+(near * price).toFixed(2));

  const statusText = stale ? "Couldn't refresh balance" : price === null ? "Price unavailable" : isUpdating ? "Updating price…" : "Updated price";

  return {
    account: targetAccount ?? null,
    isConnected: Boolean(targetAccount),
    yocto,
    near,
    totalNear,
    nearFormatted: `${near} NEAR`,
    usd: usdFormatted,
    price,
    priceKnown: price !== null,
    stale,
    loading: !hasLoadedOnce && isUpdating,
    isUpdating,
    statusText,
    refresh: fetchBalance,
  };
}
