"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CONFIG } from "@/lib/config";
import { explainError } from "@/lib/near";
import { pollDelay } from "@/lib/rpcFetch";

export type Live<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
  updatedAt: number | null;
};

/** Load once, then refresh on an interval while the tab is visible. `key` null = do not load. */
export function usePoll<T>(key: string | null, load: () => Promise<T>, ms: number = CONFIG.pollMs): Live<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!key);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const loader = useRef(load);
  const requestId = useRef(0);
  const failures = useRef(0);
  loader.current = load;

  const run = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const d = await loader.current();
      if (id !== requestId.current) return;
      failures.current = 0;
      setData(d);
      setError(null);
      setUpdatedAt(Date.now());
    } catch (e) {
      if (id !== requestId.current) return;
      failures.current += 1;
      // The last good data stays on screen; only the error banner changes.
      setError(explainError(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // A new key represents a different data owner/query. Never leave the prior
    // result visible while that request is in flight.
    requestId.current += 1;
    setData(null);
    setError(null);
    setUpdatedAt(null);
    setLoading(Boolean(key));

    if (!key) return;

    failures.current = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    // Wait longer after each failure (up to 60s) so a rate-limited RPC gets room to recover.
    const loop = async () => {
      if (document.visibilityState === "visible") await run();
      if (stopped) return;
      timer = setTimeout(loop, pollDelay(ms, failures.current));
    };
    void run().then(() => {
      if (!stopped) timer = setTimeout(loop, pollDelay(ms, failures.current));
    });

    return () => {
      stopped = true;
      // Ignore any request from this key that resolves after it is replaced.
      requestId.current += 1;
      clearTimeout(timer);
    };
  }, [key, ms, run]);

  return { data, error, loading, refresh: run, updatedAt };
}

/** Re-render every second for countdowns. */
export function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
