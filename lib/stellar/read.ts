/**
 * Read-only access to the bridle_policy contract for the Stellar dashboard.
 *
 * Reads are simulations: nothing is signed or submitted, so no wallet or
 * funded account is needed (the source is the all-zero null account, as
 * stellar-sdk's contract client does for reads).
 */
import { STELLAR } from "./config.ts";
import { pollStellarEvents, type StellarPolicyEvent } from "./events.ts";
import type { StellarMandate } from "./mandate.ts";
import { contractErrorName, encodeInvocationArgs } from "./transport.ts";
import { argToScVal, loadStellarSdk } from "./sdk.ts";

/** Account used as the source of read-only simulations. */
export const NULL_ACCOUNT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

export interface StellarMandateView extends Omit<StellarMandate, "escrow"> {
  id: number;
  /** Null when the deployed contract predates per-mandate escrow. */
  escrow: bigint | null;
  /** Fee rate fixed at creation, in basis points (0 on contracts without fees). */
  feeBps: number;
  /** Accounts that can freeze agent payments (empty before contract v2). */
  watchers: string[];
  /** How long one freeze lasts, in seconds. */
  holdSecs: number;
  /** Unix seconds; agent payments refused until then. 0 = not frozen. */
  frozenUntil: number;
}

const big = (v: unknown): bigint => {
  if (typeof v === "bigint") return v;
  if (typeof v === "number" || typeof v === "string") return BigInt(v);
  throw new Error(`expected an integer, got ${typeof v}`);
};

/** Map get_mandate's decoded return value (snake_case struct) to a view. */
export function mandateFromNative(id: number, v: unknown): StellarMandateView {
  if (!v || typeof v !== "object") throw new Error("get_mandate returned no struct");
  const m = v as Record<string, unknown>;
  return {
    id,
    owner: String(m.owner),
    agent: String(m.agent),
    asset: String(m.asset),
    perTxCap: big(m.per_tx_cap),
    totalCap: big(m.total_cap),
    payees: Array.isArray(m.payees) ? m.payees.map(String) : [],
    expiry: Number(big(m.expiry)),
    reviewThreshold: big(m.review_threshold),
    spent: big(m.spent),
    revoked: Boolean(m.revoked),
    escrow: m.escrow === undefined ? null : big(m.escrow),
    feeBps: m.fee_bps === undefined ? 0 : Number(m.fee_bps),
    watchers: Array.isArray(m.watchers) ? m.watchers.map(String) : [],
    holdSecs: m.hold_secs === undefined ? 0 : Number(big(m.hold_secs)),
    frozenUntil: m.frozen_until === undefined ? 0 : Number(big(m.frozen_until)),
  };
}

export type MandateStatus = "Active" | "Revoked" | "Expired" | "Frozen" | "Spent" | "Unfunded";

export function mandateStatus(m: StellarMandateView, nowSeconds: number): MandateStatus {
  if (m.revoked) return "Revoked";
  if (nowSeconds >= m.expiry) return "Expired";
  if (nowSeconds < m.frozenUntil) return "Frozen";
  if (m.spent >= m.totalCap) return "Spent";
  if (m.escrow !== null && m.escrow <= 0n) return "Unfunded";
  return "Active";
}

/** Role of `address` on a mandate, for "yours" labels and filters. */
export function roleOf(m: StellarMandateView, address: string | null): "owner" | "agent" | "watcher" | null {
  if (!address) return null;
  if (m.owner === address) return "owner";
  if (m.agent === address) return "agent";
  if (m.watchers.includes(address)) return "watcher";
  return null;
}

async function simulateRead(method: "get_mandate", mandateId: number): Promise<unknown> {
  const sdk = await loadStellarSdk();
  const rpc = new sdk.rpc.Server(STELLAR.rpc);
  const contract = new sdk.Contract(STELLAR.policyContract);
  const args = encodeInvocationArgs({
    contractId: STELLAR.policyContract,
    method,
    signer: "none",
    args: { mandate_id: mandateId },
  }).map((a) => argToScVal(sdk, a));
  const tx = new sdk.TransactionBuilder(new sdk.Account(NULL_ACCOUNT, "0"), {
    fee: sdk.BASE_FEE,
    networkPassphrase: STELLAR.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await rpc.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!sdk.rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("Simulation returned no result");
  return sdk.scValToNative(sim.result.retval);
}

/**
 * The contract's emergency pause. "unsupported" for the first contract
 * version, which has no pause (its simulation fails with a missing function).
 */
export async function stellarPauseState(): Promise<"on" | "off" | "unsupported"> {
  const sdk = await loadStellarSdk();
  const rpc = new sdk.rpc.Server(STELLAR.rpc);
  const tx = new sdk.TransactionBuilder(new sdk.Account(NULL_ACCOUNT, "0"), {
    fee: sdk.BASE_FEE,
    networkPassphrase: STELLAR.networkPassphrase,
  })
    .addOperation(new sdk.Contract(STELLAR.policyContract).call("is_paused"))
    .setTimeout(30)
    .build();
  const sim = await rpc.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) {
    if (/non-existent|MissingValue|function not found|not found/i.test(sim.error)) return "unsupported";
    throw new Error(sim.error);
  }
  if (!sdk.rpc.Api.isSimulationSuccess(sim) || !sim.result) throw new Error("Simulation returned no result");
  return sdk.scValToNative(sim.result.retval) === true ? "on" : "off";
}

/** One mandate, or null when the contract says MandateNotFound. */
export async function readMandate(id: number): Promise<StellarMandateView | null> {
  try {
    return mandateFromNative(id, await simulateRead("get_mandate", id));
  } catch (e) {
    if (contractErrorName(e instanceof Error ? e.message : String(e)) === "MandateNotFound") return null;
    throw e;
  }
}

/**
 * The rules the connected account (`scanFor`) owns, is the agent of, or
 * watches. `ids` are rules this browser remembers; they are read first but
 * kept only if that account has a role on them, so a rule made by another
 * wallet in the same browser never shows. Other ids are found by reading from
 * 0 until the contract reports MandateNotFound (capped at `scanLimit`).
 * With no account connected there is nothing to show.
 */
export async function readMandates(args: {
  ids: number[];
  scanFor?: string | null;
  scanLimit?: number;
  read?: (id: number) => Promise<StellarMandateView | null>;
}): Promise<StellarMandateView[]> {
  const read = args.read ?? readMandate;
  if (!args.scanFor) return [];
  const found = new Map<number, StellarMandateView>();
  const tracked = await Promise.all(args.ids.map(async (id) => [id, await read(id)] as const));
  for (const [id, m] of tracked) if (m && roleOf(m, args.scanFor)) found.set(id, m);

  {
    const limit = args.scanLimit ?? 50;
    const batch = 8;
    outer: for (let start = 0; start < limit; start += batch) {
      const ids = Array.from({ length: Math.min(batch, limit - start) }, (_, i) => start + i);
      const rows = await Promise.all(ids.map(async (id) => [id, found.get(id) ?? (await read(id))] as const));
      for (const [id, m] of rows) {
        if (!m) break outer;
        if (roleOf(m, args.scanFor)) found.set(id, m);
      }
    }
  }
  return [...found.values()].sort((a, b) => b.id - a.id);
}

/** Latest ledger sequence, via plain JSON-RPC (no SDK response parsing). */
export async function latestLedger(fetchFn: typeof fetch = fetch): Promise<number> {
  const res = await fetchFn(STELLAR.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "bridle-latest-ledger", method: "getLatestLedger" }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Stellar RPC HTTP ${res.status}`);
  const body = (await res.json()) as { result?: { sequence?: number }; error?: { message?: string } };
  if (body.error || typeof body.result?.sequence !== "number") {
    throw new Error(`Stellar RPC getLatestLedger: ${body.error?.message ?? "no ledger sequence"}`);
  }
  return body.result.sequence;
}

/**
 * Recent policy-contract events, newest first. Looks back `lookbackLedgers`
 * (~5s each; RPC keeps about 7 days) and pages forward up to `maxPages`.
 */
export async function recentStellarEvents(args: {
  lookbackLedgers?: number;
  maxPages?: number;
  appUrl: string;
  fetchFn?: typeof fetch;
}): Promise<StellarPolicyEvent[]> {
  const latest = await latestLedger(args.fetchFn);
  const startLedger = Math.max(1, latest - (args.lookbackLedgers ?? 17_280 * 3));
  let state = { cursor: null as string | null, seenIds: [] as string[] };
  const events: StellarPolicyEvent[] = [];
  for (let page = 0; page < (args.maxPages ?? 5); page++) {
    const res = await pollStellarEvents({
      rpcUrl: STELLAR.rpc,
      contractId: STELLAR.policyContract,
      state,
      startLedger: state.cursor ? undefined : startLedger,
      appUrl: args.appUrl,
      explorerTx: STELLAR.explorerTx,
      fetchFn: args.fetchFn,
    });
    events.push(...res.events);
    if (res.events.length === 0 || res.state.cursor === state.cursor) break;
    state = res.state;
  }
  return events.sort((a, b) => b.ledger - a.ledger || b.id.localeCompare(a.id));
}
