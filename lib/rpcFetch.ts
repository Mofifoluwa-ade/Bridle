/**
 * POST a JSON-RPC body to the first endpoint that answers. A network error, a timeout, a 429 or
 * a 5xx moves on to the next endpoint, then retries the whole list after a short wait. Anything
 * else (a 4xx, or a JSON-RPC error inside a 200) is the caller's to read, not retried.
 */
export type RpcOptions = {
  endpoints: string[];
  rounds?: number;
  timeoutMs?: number;
  waitMs?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const retryable = (status: number) => status === 429 || status >= 500;

export async function rpcFetch(body: string, opts: RpcOptions): Promise<Response> {
  const { endpoints, rounds = 2, timeoutMs = 10_000, waitMs = 600 } = opts;
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: unknown = new Error("No RPC endpoint is configured");
  for (let round = 0; round < rounds; round++) {
    if (round > 0) await sleep(waitMs * round);
    for (const url of endpoints) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        const res = await doFetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: ctl.signal });
        if (!retryable(res.status)) return res;
        last = new Error(`RPC returned ${res.status}`);
      } catch (e) {
        last = e instanceof Error && e.name === "AbortError" ? new Error("The RPC did not answer in time") : e;
      } finally {
        clearTimeout(timer);
      }
    }
  }
  throw last instanceof Error ? last : new Error(String(last));
}

/** Delay before the next refresh: the normal interval, doubled per consecutive failure, capped at 60s. */
export function pollDelay(ms: number, failures: number): number {
  return Math.min(60_000, ms * 2 ** Math.min(failures, 6));
}
