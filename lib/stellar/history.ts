/**
 * Stellar event history in Supabase. Soroban RPC only keeps about 7 days of
 * events, so a scheduled job copies every bridle_policy event into
 * `bridle_stellar_events` (see supabase/stellar_events.sql) and the app reads
 * older history from there.
 */
import { STELLAR } from "./config.ts";
import { pollStellarEvents, type StellarEventKind, type StellarPolicyEvent } from "./events.ts";

type Rest = (path: string, init?: RequestInit) => Promise<Response>;

const URL_ = () => process.env.NEXT_PUBLIC_SUPABASE_URL;
const KEY = () => process.env.SUPABASE_SERVICE_ROLE_KEY;
export const stellarHistoryConfigured = () => Boolean(URL_() && KEY());

const supabaseRest: Rest = (path, init = {}) =>
  fetch(`${URL_()}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: KEY()!, authorization: `Bearer ${KEY()}`, "content-type": "application/json", ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(8000),
  });

/** RPC keeps ~7 days; start a little inside that so the first request is accepted. */
const RETENTION_LEDGERS = 17_280 * 7 - 720;

interface Row {
  id: string;
  contract: string;
  kind: string;
  mandate_id: number | null;
  ledger: number;
  tx_hash: string;
  data: Record<string, string>;
}

export function toRow(ev: StellarPolicyEvent, contract: string): Row {
  return { id: ev.id, contract, kind: ev.kind, mandate_id: ev.mandateId, ledger: ev.ledger, tx_hash: ev.txHash, data: ev.data };
}

export function fromRow(r: Row): StellarPolicyEvent {
  return {
    id: r.id,
    kind: r.kind as StellarEventKind,
    mandateId: r.mandate_id === null ? null : Number(r.mandate_id),
    ledger: Number(r.ledger),
    txHash: r.tx_hash,
    data: r.data ?? {},
  };
}

export interface IndexDeps {
  rest?: Rest;
  poll?: typeof pollStellarEvents;
  latest?: () => Promise<number>;
  contract?: string;
  maxPages?: number;
}

/**
 * Copy new events into storage. Resumes from the saved RPC cursor; if there
 * is none (or RPC no longer accepts it) it starts from the oldest ledger RPC
 * still holds. Safe to run often and concurrently: rows are keyed by event id.
 */
export async function indexStellarEvents(deps: IndexDeps = {}): Promise<{ added: number; lastLedger: number }> {
  const rest = deps.rest ?? supabaseRest;
  const poll = deps.poll ?? pollStellarEvents;
  const contract = deps.contract ?? STELLAR.policyContract;

  const cur = await rest(`bridle_stellar_cursor?contract=eq.${encodeURIComponent(contract)}&select=cursor,last_ledger`);
  if (!cur.ok) throw new Error(`Storage error ${cur.status}`);
  const saved = ((await cur.json()) as { cursor: string | null; last_ledger: number }[])[0];

  const fresh = async () => {
    const latest: number = deps.latest ? await deps.latest() : await (await import("./read.ts")).latestLedger();
    return Math.max(1, Math.max(Number(saved?.last_ledger ?? 0) + 1, latest - RETENTION_LEDGERS));
  };

  let state = { cursor: saved?.cursor ?? null, seenIds: [] as string[] };
  let startLedger: number | undefined = state.cursor ? undefined : await fresh();
  let added = 0;
  let lastLedger = Number(saved?.last_ledger ?? 0);
  const common = { rpcUrl: STELLAR.rpc, contractId: contract, appUrl: "", explorerTx: STELLAR.explorerTx };

  for (let page = 0; page < (deps.maxPages ?? 10); page++) {
    let res;
    try {
      res = await poll({ ...common, state, startLedger });
    } catch (e) {
      // A cursor older than RPC retention is refused: restart from what RPC still holds.
      if (page === 0 && state.cursor) {
        state = { cursor: null, seenIds: [] };
        startLedger = await fresh();
        res = await poll({ ...common, state, startLedger });
      } else {
        throw e;
      }
    }
    startLedger = undefined;
    if (res.events.length) {
      const ins = await rest("bridle_stellar_events?on_conflict=id", {
        method: "POST",
        headers: { prefer: "resolution=ignore-duplicates,return=minimal" },
        body: JSON.stringify(res.events.map((e) => toRow(e, contract))),
      });
      if (!ins.ok) throw new Error(`Storage error ${ins.status}`);
      added += res.events.length;
      lastLedger = Math.max(lastLedger, ...res.events.map((e) => e.ledger));
    }
    const moved = res.state.cursor !== state.cursor;
    state = { cursor: res.state.cursor, seenIds: res.state.seenIds.slice(-500) };
    if (res.events.length === 0 || !moved) break;
  }

  const up = await rest("bridle_stellar_cursor?on_conflict=contract", {
    method: "POST",
    headers: { prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ contract, cursor: state.cursor, last_ledger: lastLedger, updated_at: new Date().toISOString() }),
  });
  if (!up.ok) throw new Error(`Storage error ${up.status}`);
  return { added, lastLedger };
}

/** Stored events, newest first. */
export async function readStellarHistory(
  args: { mandateId?: number; limit?: number; beforeLedger?: number; contract?: string },
  rest: Rest = supabaseRest,
): Promise<StellarPolicyEvent[]> {
  const contract = args.contract ?? STELLAR.policyContract;
  const limit = Math.min(Math.max(1, args.limit ?? 200), 1000);
  const q = [
    `contract=eq.${encodeURIComponent(contract)}`,
    args.mandateId !== undefined ? `mandate_id=eq.${args.mandateId}` : "",
    args.beforeLedger !== undefined ? `ledger=lt.${args.beforeLedger}` : "",
    "select=id,contract,kind,mandate_id,ledger,tx_hash,data",
    "order=ledger.desc,id.desc",
    `limit=${limit}`,
  ].filter(Boolean);
  const res = await rest(`bridle_stellar_events?${q.join("&")}`);
  if (!res.ok) throw new Error(`Storage error ${res.status}`);
  return ((await res.json()) as Row[]).map(fromRow);
}

export { mergeEvents } from "./historyClient.ts";
