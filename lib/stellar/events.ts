/**
 * Executor/watcher polling for `bridle_policy` contract events.
 *
 * Polls Soroban RPC `getEvents` for the policy contract, decodes the six
 * contract events (mandate_created, payment_made, payment_approved,
 * mandate_revoked, deposited, withdrawn), dedupes by event id, advances a cursor, and shapes
 * alerts like the existing watcher (`lib/alerts/notifier.ts` WatcherAlert)
 * so the same Telegram/Discord/webhook dispatcher can deliver them.
 *
 * The RPC call is plain JSON-RPC over fetch (injectable for tests); ScVal
 * decoding is injectable too, defaulting to a lazy stellar-sdk import.
 * Cursor + seen ids are caller-owned state (persist them like
 * scripts/watcher-bot.mts persists .watcher-state.json).
 */
import type { WatcherAlert } from "../alerts/notifier.ts";

export type StellarEventKind =
  | "mandate_created"
  | "payment_made"
  | "payment_approved"
  | "mandate_revoked"
  | "deposited"
  | "withdrawn"
  | "rule_frozen"
  | "rule_unfrozen"
  | "watchers_set"
  | "unknown";

export interface StellarPolicyEvent {
  /** RPC event id; the dedupe key. */
  id: string;
  kind: StellarEventKind;
  mandateId: number | null;
  ledger: number;
  txHash: string;
  /** Decoded non-topic fields (payee, amount, per_tx_cap, ...). */
  data: Record<string, string>;
}

export interface RawRpcEvent {
  id: string;
  type?: string;
  ledger: number;
  txHash: string;
  contractId?: string;
  topic?: string[];
  value?: string;
}

export type ScValDecoder = (base64Xdr: string) => Promise<unknown> | unknown;

let decoderPromise: Promise<ScValDecoder> | null = null;
/** Default decoder: lazy stellar-sdk scValToNative. */
export function defaultScValDecoder(): Promise<ScValDecoder> {
  decoderPromise ??= import("@stellar/stellar-sdk").then((sdk) => (b64: string) =>
    sdk.scValToNative(sdk.xdr.ScVal.fromXDR(b64, "base64")),
  );
  return decoderPromise;
}

const KINDS: Record<string, StellarEventKind> = {
  mandate_created: "mandate_created",
  MandateCreated: "mandate_created",
  payment_made: "payment_made",
  PaymentMade: "payment_made",
  payment_approved: "payment_approved",
  PaymentApproved: "payment_approved",
  mandate_revoked: "mandate_revoked",
  MandateRevoked: "mandate_revoked",
  deposited: "deposited",
  Deposited: "deposited",
  withdrawn: "withdrawn",
  Withdrawn: "withdrawn",
  rule_frozen: "rule_frozen",
  RuleFrozen: "rule_frozen",
  rule_unfrozen: "rule_unfrozen",
  RuleUnfrozen: "rule_unfrozen",
  watchers_set: "watchers_set",
  WatchersSet: "watchers_set",
};

function toDataRecord(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object") return {};
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    out[k] = typeof x === "bigint" ? x.toString() : String(x);
  }
  return out;
}

/**
 * Parse one RPC event given its decoded topics/value. Contract events put
 * the event name in topic[0] and the #[topic] mandate_id in topic[1]; the
 * remaining fields are the value map. Unknown shapes stay "unknown" with
 * whatever could be decoded — never dropped silently, never invented.
 */
export function parseDecodedEvent(
  raw: RawRpcEvent,
  topics: unknown[],
  value: unknown,
): StellarPolicyEvent {
  const name = typeof topics[0] === "string" ? topics[0] : "";
  const kind = KINDS[name] ?? "unknown";
  const idTopic = topics[1];
  const mandateId =
    typeof idTopic === "bigint"
      ? Number(idTopic)
      : typeof idTopic === "number"
        ? idTopic
        : null;
  return {
    id: raw.id,
    kind,
    mandateId,
    ledger: raw.ledger,
    txHash: raw.txHash,
    data: toDataRecord(value),
  };
}

export async function decodeRpcEvent(
  raw: RawRpcEvent,
  decode: ScValDecoder,
): Promise<StellarPolicyEvent> {
  const topics: unknown[] = [];
  for (const t of raw.topic ?? []) {
    try {
      topics.push(await decode(t));
    } catch {
      topics.push(null);
    }
  }
  let value: unknown = null;
  if (raw.value) {
    try {
      value = await decode(raw.value);
    } catch {
      value = null;
    }
  }
  return parseDecodedEvent(raw, topics, value);
}

/** XLM SAC amounts are stroops (7 decimals). */
export function formatStroops(raw: string | undefined): string {
  if (raw === undefined) return "?";
  try {
    const n = BigInt(raw);
    const whole = n / 10_000_000n;
    const frac = (n % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : whole.toString();
  } catch {
    return raw;
  }
}

/** Shape a policy event as a watcher alert (same dispatcher as NEAR). */
export function stellarEventAlert(
  ev: StellarPolicyEvent,
  opts: { appUrl: string; explorerTx: (hash: string) => string; nowMs: number },
): WatcherAlert | null {
  if (ev.kind === "unknown" || ev.mandateId === null) return null;
  const url = `${opts.appUrl}/app/watch?chain=stellar`;
  const base = {
    kind: "stellar_event" as const,
    mandateId: ev.mandateId,
    url,
    timestamp: opts.nowMs,
  };
  switch (ev.kind) {
    case "mandate_created":
      return {
        ...base,
        title: `Stellar rule #${ev.mandateId} created`,
        summary: `A Stellar testnet rule was created with a per-payment cap of ${formatStroops(ev.data.per_tx_cap)} XLM.`,
        details: { "Per-payment cap": `${formatStroops(ev.data.per_tx_cap)} XLM`, Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "payment_made":
      return {
        ...base,
        title: `Stellar payment sent (rule #${ev.mandateId})`,
        summary: `The agent paid ${formatStroops(ev.data.amount)} XLM to ${ev.data.payee ?? "an approved payee"} inside rule #${ev.mandateId}.`,
        details: {
          Amount: `${formatStroops(ev.data.amount)} XLM`,
          ...(ev.data.fee && ev.data.fee !== "0" ? { Fee: `${formatStroops(ev.data.fee)} XLM` } : {}),
          Payee: ev.data.payee ?? "unknown",
          Ledger: ev.ledger,
          Tx: ev.txHash,
        },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "payment_approved":
      return {
        ...base,
        title: `Stellar payment approved (rule #${ev.mandateId})`,
        summary: `The owner pre-approved one ${formatStroops(ev.data.amount)} XLM payment above the review threshold on rule #${ev.mandateId}.`,
        details: { Amount: `${formatStroops(ev.data.amount)} XLM`, Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "deposited":
      return {
        ...base,
        title: `Stellar escrow funded (rule #${ev.mandateId})`,
        summary: `The owner deposited ${formatStroops(ev.data.amount)} XLM into rule #${ev.mandateId}'s escrow (now ${formatStroops(ev.data.escrow)} XLM).`,
        details: { Amount: `${formatStroops(ev.data.amount)} XLM`, Escrow: `${formatStroops(ev.data.escrow)} XLM`, Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "withdrawn":
      return {
        ...base,
        title: `Stellar escrow withdrawn (rule #${ev.mandateId})`,
        summary: `The owner withdrew ${formatStroops(ev.data.amount)} XLM from rule #${ev.mandateId}'s escrow (${formatStroops(ev.data.escrow)} XLM left).`,
        details: { Amount: `${formatStroops(ev.data.amount)} XLM`, Escrow: `${formatStroops(ev.data.escrow)} XLM`, Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "rule_frozen":
      return {
        ...base,
        title: `Stellar rule #${ev.mandateId} frozen by a watcher`,
        summary: `A watcher froze agent payments on rule #${ev.mandateId} until ${new Date(Number(ev.data.until ?? 0) * 1000).toUTCString()}. You can lift the freeze or revoke the rule.`,
        details: { Watcher: ev.data.watcher ?? "unknown", Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "rule_unfrozen":
      return {
        ...base,
        title: `Stellar rule #${ev.mandateId} freeze lifted`,
        summary: `The owner lifted the freeze on rule #${ev.mandateId}. The agent can pay again.`,
        details: { Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "watchers_set":
      return {
        ...base,
        title: `Stellar rule #${ev.mandateId} watchers updated`,
        summary: `The owner changed who can freeze rule #${ev.mandateId}.`,
        details: { Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
    case "mandate_revoked":
      return {
        ...base,
        title: `Stellar rule #${ev.mandateId} revoked`,
        summary: `Rule #${ev.mandateId} was revoked. The agent can no longer pay from it.`,
        details: { Ledger: ev.ledger, Tx: ev.txHash },
        actions: [{ label: "View transaction", url: opts.explorerTx(ev.txHash) }],
      };
  }
}

export interface StellarPollState {
  /** RPC pagination cursor; null before the first poll. */
  cursor: string | null;
  /** Event ids already alerted (bounded by the caller when persisting). */
  seenIds: string[];
}

export interface StellarPollResult {
  events: StellarPolicyEvent[];
  alerts: WatcherAlert[];
  /** Event id per alert, same order as `alerts` (for delivery retry). */
  alertEventIds: string[];
  state: StellarPollState;
  latestLedger: number | null;
}

type FetchFn = typeof fetch;

/**
 * One getEvents poll. First poll (no cursor) starts at `startLedger`
 * (caller picks latestLedger - lookback; RPC retention is ~7 days).
 * Later polls resume from the cursor. Events whose id was already seen
 * are dropped from both `events` and `alerts` (dedupe across restarts
 * when the caller persists state).
 */
export async function pollStellarEvents(args: {
  rpcUrl: string;
  contractId: string;
  state: StellarPollState;
  startLedger?: number;
  limit?: number;
  appUrl: string;
  explorerTx: (hash: string) => string;
  nowMs?: number;
  fetchFn?: FetchFn;
  decode?: ScValDecoder;
}): Promise<StellarPollResult> {
  const fetchFn = args.fetchFn ?? fetch;
  const decode = args.decode ?? (await defaultScValDecoder());
  const params: Record<string, unknown> = {
    filters: [{ type: "contract", contractIds: [args.contractId] }],
    pagination: { limit: args.limit ?? 100 },
  };
  if (args.state.cursor) {
    (params.pagination as Record<string, unknown>).cursor = args.state.cursor;
  } else if (args.startLedger !== undefined) {
    params.startLedger = args.startLedger;
  } else {
    throw new Error("pollStellarEvents needs a cursor or a startLedger for the first poll");
  }

  const res = await fetchFn(args.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "bridle-stellar-watcher", method: "getEvents", params }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Stellar RPC HTTP ${res.status}`);
  const body = (await res.json()) as {
    error?: { message?: string };
    result?: { events?: RawRpcEvent[]; cursor?: string; latestLedger?: number };
  };
  if (body.error) throw new Error(`Stellar RPC getEvents: ${body.error.message ?? JSON.stringify(body.error)}`);
  const rawEvents = body.result?.events ?? [];
  const cursor = body.result?.cursor ?? args.state.cursor;

  const seen = new Set(args.state.seenIds);
  const events: StellarPolicyEvent[] = [];
  for (const raw of rawEvents) {
    if (seen.has(raw.id)) continue;
    seen.add(raw.id);
    events.push(await decodeRpcEvent(raw, decode));
  }
  const nowMs = args.nowMs ?? Date.now();
  const alerts: WatcherAlert[] = [];
  const alertEventIds: string[] = [];
  for (const ev of events) {
    const alert = stellarEventAlert(ev, { appUrl: args.appUrl, explorerTx: args.explorerTx, nowMs });
    if (alert) {
      alerts.push(alert);
      alertEventIds.push(ev.id);
    }
  }

  return {
    events,
    alerts,
    alertEventIds,
    state: { cursor, seenIds: [...seen] },
    latestLedger: body.result?.latestLedger ?? null,
  };
}
