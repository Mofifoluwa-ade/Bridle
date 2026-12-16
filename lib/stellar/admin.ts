/**
 * Stellar side of the owner Monitor page: every rule in the bridle_policy
 * contract plus recent contract activity, and the numbers built from them.
 *
 * Rules are read by id from 0 upward until the contract reports none.
 * Activity comes from Soroban RPC events, which testnet RPC keeps for about
 * 7 days, so activity charts cover that window. All-time money totals come
 * from the rules themselves (each rule records what it has spent).
 */
import { STELLAR } from "./config.ts";
import type { StellarPolicyEvent } from "./events.ts";
import { mergeEvents } from "./historyClient.ts";
import { latestLedger, mandateStatus, readMandate, recentStellarEvents, type MandateStatus, type StellarMandateView } from "./read.ts";

const isAccount = (s: string) => /^G[A-Z2-7]{55}$/.test(s);

/** The account that deployed bridle_policy on testnet. */
export const STELLAR_DEPLOYER = "GBU2SQRGJ3UGKANUFYCRNTVSVBBSHBQ7GCR7JGWFUAVDGJCHD5GV7YM7";

/**
 * Stellar accounts allowed to open the Monitor, besides the NEAR contract
 * account. NEXT_PUBLIC_STELLAR_ADMINS (comma separated) replaces the default.
 */
export const STELLAR_ADMINS: readonly string[] = (process.env.NEXT_PUBLIC_STELLAR_ADMINS || STELLAR_DEPLOYER)
  .split(",")
  .map((s) => s.trim())
  .filter(isAccount);

export const isStellarAdmin = (address: string | null | undefined, admins: readonly string[] = STELLAR_ADMINS) =>
  !!address && admins.includes(address);

/** Testnet closes a ledger about every 5 seconds. */
export const LEDGER_MS = 5_000;
/** Days of activity to ask RPC for; just under its ~7 day retention. */
export const ACTIVITY_DAYS = 6;
const MAX_RULES = 1_000;

export interface StellarOverview {
  mandates: StellarMandateView[];
  /** Newest first. */
  events: StellarPolicyEvent[];
  latestLedger: number | null;
  /** When the data was read, for turning ledgers into times. */
  readAt: number;
  /** Days of activity actually covered (0 when activity could not be read). */
  activityDays: number;
  activityError: string | null;
  truncated: boolean;
}

/** Every rule, by id from 0 until the first missing one. */
export async function scanAllMandates(
  read: (id: number) => Promise<StellarMandateView | null> = readMandate,
  max = MAX_RULES,
  batch = 10,
): Promise<{ mandates: StellarMandateView[]; truncated: boolean }> {
  const out: StellarMandateView[] = [];
  for (let start = 0; start < max; start += batch) {
    const ids = Array.from({ length: Math.min(batch, max - start) }, (_, i) => start + i);
    const rows = await Promise.all(ids.map((id) => read(id)));
    for (const m of rows) {
      if (!m) return { mandates: out.sort((a, b) => b.id - a.id), truncated: false };
      out.push(m);
    }
  }
  return { mandates: out.sort((a, b) => b.id - a.id), truncated: true };
}

export async function loadStellarOverview(deps: {
  read?: (id: number) => Promise<StellarMandateView | null>;
  events?: (lookbackLedgers: number) => Promise<StellarPolicyEvent[]>;
  latest?: () => Promise<number>;
  /** Stored history older than RPC retention. Default: the app's history endpoint in the browser. */
  history?: () => Promise<StellarPolicyEvent[]>;
  appUrl?: string;
  now?: () => number;
} = {}): Promise<StellarOverview> {
  const appUrl = deps.appUrl ?? (typeof window !== "undefined" ? window.location.origin : "https://usebridle.xyz");
  const events =
    deps.events ?? ((lookbackLedgers: number) => recentStellarEvents({ lookbackLedgers, maxPages: 20, appUrl }));
  const history =
    deps.history ??
    (typeof window !== "undefined"
      ? () => import("./historyClient.ts").then((h) => h.fetchStoredStellarEvents({ limit: 1000 }))
      : async () => [] as StellarPolicyEvent[]);
  const [scan, activity, ledger, stored] = await Promise.all([
    scanAllMandates(deps.read),
    (async () => {
      // Ask for the widest window RPC still holds; fall back to one day.
      for (const days of [ACTIVITY_DAYS, 1]) {
        try {
          return { events: await events(Math.round((days * 86_400_000) / LEDGER_MS)), days, error: null as string | null };
        } catch (e) {
          if (days === 1) return { events: [], days: 0, error: e instanceof Error ? e.message : String(e) };
        }
      }
      return { events: [], days: 0, error: "unreachable" };
    })(),
    (deps.latest ?? (() => latestLedger()))().catch(() => null),
    history().catch(() => [] as StellarPolicyEvent[]),
  ]);
  const allEvents = mergeEvents(stored, activity.events);
  // Stored history can reach further back than RPC's week.
  let days = activity.days;
  if (stored.length && ledger !== null) {
    const oldest = Math.min(...stored.map((e) => e.ledger));
    days = Math.max(days, Math.ceil(((ledger - oldest) * LEDGER_MS) / 86_400_000));
  }
  return {
    mandates: scan.mandates,
    truncated: scan.truncated,
    events: allEvents,
    activityDays: days,
    activityError: activity.error,
    latestLedger: ledger,
    readAt: (deps.now ?? Date.now)(),
  };
}

/** Approximate wall-clock time of a ledger. */
export const ledgerTime = (ledger: number, latest: number, readAt: number) => readAt - (latest - ledger) * LEDGER_MS;

const stroops = (s: string | undefined) => {
  try {
    return s && /^-?\d+$/.test(s) ? BigInt(s) : 0n;
  } catch {
    return 0n;
  }
};
export const xlmNumber = (v: bigint) => Number(v) / 1e7;

export interface StellarStats {
  rules: number;
  byStatus: Record<MandateStatus, number>;
  owners: number;
  agents: number;
  escrow: bigint;
  spent: bigint;
  cap: bigint;
  /** Timed activity points for the charts ({ ts, v }). */
  payments: { ts: number; v: number }[];
  paid: { ts: number; v: number }[];
  created: { ts: number; v: number }[];
  deposits: bigint;
  withdrawals: bigint;
  approvals: number;
  revokes: number;
  largestPayment: bigint;
  attention: {
    unfunded: StellarMandateView[];
    lowEscrow: StellarMandateView[];
    expiringSoon: StellarMandateView[];
  };
}

const SOON_S = 3 * 86_400;

export function stellarStats(o: StellarOverview, nowSeconds = Math.floor(o.readAt / 1000)): StellarStats {
  const byStatus: Record<MandateStatus, number> = { Active: 0, Unfunded: 0, Frozen: 0, Revoked: 0, Expired: 0, Spent: 0 };
  const owners = new Set<string>();
  const agents = new Set<string>();
  let escrow = 0n;
  let spent = 0n;
  let cap = 0n;
  const unfunded: StellarMandateView[] = [];
  const lowEscrow: StellarMandateView[] = [];
  const expiringSoon: StellarMandateView[] = [];
  for (const m of o.mandates) {
    const st = mandateStatus(m, nowSeconds);
    byStatus[st]++;
    owners.add(m.owner);
    agents.add(m.agent);
    escrow += m.escrow ?? 0n;
    spent += m.spent;
    cap += m.totalCap;
    if (st === "Unfunded") unfunded.push(m);
    if (st === "Active") {
      const left = m.totalCap - m.spent;
      const need = left < m.perTxCap ? left : m.perTxCap;
      if (m.escrow !== null && m.escrow !== undefined && m.escrow < need) lowEscrow.push(m);
      if (m.expiry - nowSeconds < SOON_S) expiringSoon.push(m);
    }
  }
  const latest = o.latestLedger ?? Math.max(0, ...o.events.map((e) => e.ledger));
  const at = (e: StellarPolicyEvent) => ledgerTime(e.ledger, latest, o.readAt);
  const payments: { ts: number; v: number }[] = [];
  const paid: { ts: number; v: number }[] = [];
  const created: { ts: number; v: number }[] = [];
  let deposits = 0n;
  let withdrawals = 0n;
  let approvals = 0;
  let revokes = 0;
  let largestPayment = 0n;
  for (const e of o.events) {
    const amount = stroops(e.data.amount);
    if (e.kind === "payment_made") {
      payments.push({ ts: at(e), v: 1 });
      paid.push({ ts: at(e), v: xlmNumber(amount) });
      if (amount > largestPayment) largestPayment = amount;
    } else if (e.kind === "mandate_created") created.push({ ts: at(e), v: 1 });
    else if (e.kind === "deposited") deposits += amount;
    else if (e.kind === "withdrawn") withdrawals += amount;
    else if (e.kind === "payment_approved") approvals++;
    else if (e.kind === "mandate_revoked") revokes++;
  }
  return {
    rules: o.mandates.length,
    byStatus,
    owners: owners.size,
    agents: agents.size,
    escrow,
    spent,
    cap,
    payments,
    paid,
    created,
    deposits,
    withdrawals,
    approvals,
    revokes,
    largestPayment,
    attention: { unfunded, lowEscrow, expiringSoon },
  };
}

