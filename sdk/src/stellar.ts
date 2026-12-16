// Bridle on Stellar for agents: read a rule, dry-run a payment, and pay as the agent.
// The bridle_policy Soroban contract decides; this only mirrors its checks so an agent can
// ask before it acts. Same file in mcp/src and sdk/src (keep them identical).
// Deliberately absent: create, deposit, approve, revoke, withdraw, watchers. Those are owner actions.

/** Native XLM uses 7 decimals (stroops). */
export const XLM_DECIMALS = 7;
export const STELLAR_TESTNET = {
  rpc: "https://soroban-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  contract: "CCZRQSU3XTSUMBQSOMHYRJOEW5VCL5XR3OWWUM4A237ZDSW5HFL5IQHM",
  explorerTx: (h: string) => `https://stellar.expert/explorer/testnet/tx/${h}`,
};

/** Contract error codes (#n in `Error(Contract, #n)`). */
export const STELLAR_ERRORS: Record<number, string> = {
  1: "MandateNotFound", 2: "InvalidCap", 3: "InvalidExpiry", 4: "NoPayees", 5: "TooManyPayees",
  6: "Revoked", 7: "Expired", 8: "InvalidAmount", 9: "OverPerTxCap", 10: "OverTotalCap",
  11: "PayeeNotAllowed", 12: "NeedsReview", 13: "NotOwner", 14: "InsufficientEscrow",
  15: "Paused", 16: "NoPendingAdmin", 17: "Frozen", 18: "NotWatcher", 19: "InvalidFee", 20: "InvalidWatchers",
};

const REASONS: Record<string, string> = {
  MandateNotFound: "There is no rule with that number",
  Revoked: "The owner revoked this rule",
  Expired: "This rule has expired",
  InvalidAmount: "The amount must be above zero",
  OverPerTxCap: "The amount is above the per-payment cap",
  OverTotalCap: "The payment would go over the rule's total cap",
  PayeeNotAllowed: "That payee is not approved for this rule",
  NeedsReview: "The amount is above the review threshold and the owner has not approved this exact payment",
  InsufficientEscrow: "The rule's escrow does not cover this payment. The owner needs to deposit more",
  Paused: "Bridle on Stellar is paused. Payments are on hold until it resumes; do not retry until then",
  Frozen: "A watcher froze this rule. Payments wait until the freeze ends or the owner lifts it",
};

export interface StellarRule {
  id: number;
  owner: string;
  agent: string;
  asset: string;
  perTxCap: bigint;
  totalCap: bigint;
  payees: string[];
  expiry: number;
  reviewThreshold: bigint;
  spent: bigint;
  revoked: boolean;
  escrow: bigint;
  feeBps: number;
  frozenUntil: number;
}

export type StellarVerdict =
  | { outcome: "allowed"; fee: bigint }
  | { outcome: "review" | "blocked"; rule: string; reason: string };

/** Parse "1.5" XLM into stroops; null when invalid. */
export function parseXlm(s: string): bigint | null {
  const t = s.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(t)) return null;
  const [w, f = ""] = t.split(".");
  return BigInt(w) * 10_000_000n + BigInt((f + "0000000").slice(0, 7));
}

export function formatXlm(v: bigint): string {
  const neg = v < 0n;
  const a = neg ? -v : v;
  const w = a / 10_000_000n;
  const f = (a % 10_000_000n).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${w}${f ? "." + f : ""}`;
}

const big = (v: unknown) => (typeof v === "bigint" ? v : BigInt(String(v ?? 0)));

/** get_mandate's decoded struct to a rule (fields added in contract v2 default when absent). */
export function ruleFromNative(id: number, v: unknown): StellarRule {
  const m = (v ?? {}) as Record<string, unknown>;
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
    escrow: big(m.escrow),
    feeBps: m.fee_bps === undefined ? 0 : Number(m.fee_bps),
    frozenUntil: m.frozen_until === undefined ? 0 : Number(big(m.frozen_until)),
  };
}

/**
 * Mirror of propose_payment's checks, in contract order. `paused` is the contract's emergency stop.
 * Over-threshold payments come back as "review": they need a one-time owner approval first.
 */
export function checkStellarPayment(
  r: StellarRule,
  p: { payee: string; amount: bigint; nowSeconds: number; paused?: boolean },
): StellarVerdict {
  const block = (rule: string): StellarVerdict => ({ outcome: "blocked", rule, reason: REASONS[rule] ?? rule });
  if (p.paused) return block("Paused");
  if (r.revoked) return block("Revoked");
  if (p.nowSeconds >= r.expiry) return block("Expired");
  if (p.nowSeconds < r.frozenUntil) return block("Frozen");
  if (p.amount <= 0n) return block("InvalidAmount");
  if (p.amount > r.perTxCap) return block("OverPerTxCap");
  if (r.spent + p.amount > r.totalCap) return block("OverTotalCap");
  if (!r.payees.includes(p.payee)) return block("PayeeNotAllowed");
  if (r.reviewThreshold > 0n && p.amount > r.reviewThreshold)
    return { outcome: "review", rule: "NeedsReview", reason: REASONS.NeedsReview };
  const fee = (p.amount * BigInt(r.feeBps)) / 10_000n;
  if (p.amount + fee > r.escrow) return block("InsufficientEscrow");
  return { outcome: "allowed", fee };
}

/** Name of the contract error in an RPC/simulation message, or null. */
export function stellarErrorName(message: string): string | null {
  const m = message.match(/Error\(Contract,\s*#(\d+)\)/);
  return m ? STELLAR_ERRORS[Number(m[1])] ?? null : null;
}

export function explainStellar(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const name = stellarErrorName(raw);
  if (name) return `${REASONS[name] ?? name} (${name}).`;
  return raw.length > 240 ? raw.slice(0, 240) + "…" : raw;
}

export interface StellarDeps {
  contract: string;
  /** The agent's public account (G...), when a secret is configured. */
  agent: string | null;
  read: (ruleId: number) => Promise<StellarRule | null>;
  paused: () => Promise<boolean>;
  nowSeconds: () => Promise<number>;
  /** Signs and submits propose_payment as the agent; returns the tx hash. */
  pay?: (args: { ruleId: number; payee: string; amount: bigint }) => Promise<string>;
  explorerTx?: (hash: string) => string;
}

export class StellarToolError extends Error {}

async function load(d: StellarDeps, id: number): Promise<StellarRule> {
  const r = await d.read(id);
  if (!r) throw new StellarToolError(`No Stellar rule with number ${id}.`);
  return r;
}

export async function stellarGetRule(d: StellarDeps, a: { rule_id: number }) {
  const [r, now] = await Promise.all([load(d, a.rule_id), d.nowSeconds()]);
  const notes: string[] = [];
  if (d.agent && r.agent !== d.agent) notes.push(`This rule's agent is ${r.agent}, not ${d.agent}. A payment would be refused.`);
  if (now < r.frozenUntil) notes.push(`A watcher froze this rule until ${new Date(r.frozenUntil * 1000).toISOString()}.`);
  if (r.escrow <= 0n) notes.push("The escrow is empty, so no payment can go through until the owner deposits.");
  if (r.feeBps > 0) notes.push(`A ${(r.feeBps / 100).toFixed(2)}% fee is taken from escrow on top of each payment.`);
  const left = r.totalCap - r.spent;
  return {
    summary: r.revoked
      ? `Stellar rule ${r.id} is revoked. Nothing can be paid.`
      : `Stellar rule ${r.id}: up to ${formatXlm(r.perTxCap)} XLM per payment, ${formatXlm(left)} XLM left of ${formatXlm(r.totalCap)}, ${formatXlm(r.escrow)} XLM in escrow, to ${r.payees.length} approved payee${r.payees.length === 1 ? "" : "s"}.${r.reviewThreshold > 0n ? ` Payments over ${formatXlm(r.reviewThreshold)} XLM need the owner's approval first.` : ""}`,
    rule_id: r.id,
    owner: r.owner,
    agent: r.agent,
    per_payment_cap_xlm: formatXlm(r.perTxCap),
    total_cap_xlm: formatXlm(r.totalCap),
    spent_xlm: formatXlm(r.spent),
    escrow_xlm: formatXlm(r.escrow),
    review_threshold_xlm: r.reviewThreshold > 0n ? formatXlm(r.reviewThreshold) : null,
    approved_payees: r.payees,
    expires_at: new Date(r.expiry * 1000).toISOString(),
    revoked: r.revoked,
    notes,
  };
}

function parseArgs(a: { amount: string; payee: string }) {
  const amount = parseXlm(a.amount);
  if (amount === null) throw new StellarToolError(`Amount "${a.amount}" is not valid. Use a plain decimal in XLM, such as 2.5 (up to 7 decimals).`);
  const payee = a.payee.trim();
  if (!/^G[A-Z2-7]{55}$/.test(payee)) throw new StellarToolError("The payee must be a Stellar account (G..., 56 characters).");
  return { amount, payee };
}

export async function stellarCheckPayment(d: StellarDeps, a: { rule_id: number; payee: string; amount: string }) {
  const { amount, payee } = parseArgs(a);
  const [r, now, paused] = await Promise.all([load(d, a.rule_id), d.nowSeconds(), d.paused().catch(() => false)]);
  const v = checkStellarPayment(r, { payee, amount, nowSeconds: now, paused });
  const base = { rule_id: r.id, payee, amount_xlm: formatXlm(amount), dry_run: true };
  if (v.outcome === "allowed")
    return { summary: `Would be paid now: ${formatXlm(amount)} XLM to ${payee}${v.fee > 0n ? ` (plus a ${formatXlm(v.fee)} XLM fee from escrow)` : ""}. Nothing was sent.`, outcome: "allowed", ...base };
  if (v.outcome === "review")
    return { summary: `Needs the owner first. ${v.reason}. Ask your owner to approve exactly ${formatXlm(amount)} XLM to ${payee}. Nothing was sent.`, outcome: "review", rule: v.rule, ...base };
  return { summary: `Would be blocked. ${v.reason}. Nothing was sent.`, outcome: "blocked", rule: v.rule, ...base };
}

export async function stellarPay(d: StellarDeps, a: { rule_id: number; payee: string; amount: string }) {
  if (!d.pay || !d.agent) throw new StellarToolError("No Stellar agent key is configured, so this can only read and dry-run. Set BRIDLE_STELLAR_AGENT_SECRET to pay.");
  const { amount, payee } = parseArgs(a);
  const [r, now, paused] = await Promise.all([load(d, a.rule_id), d.nowSeconds(), d.paused().catch(() => false)]);
  if (r.agent !== d.agent) throw new StellarToolError(`This rule's agent is ${r.agent}, not ${d.agent}. Nothing was sent.`);
  const v = checkStellarPayment(r, { payee, amount, nowSeconds: now, paused });
  // An approved over-threshold payment passes on-chain, so only hard blocks stop here.
  if (v.outcome === "blocked") throw new StellarToolError(`Not sent. ${v.reason}.`);
  const hash = await d.pay({ ruleId: r.id, payee, amount });
  return {
    summary: `Paid ${formatXlm(amount)} XLM to ${payee} from Stellar rule ${r.id}.`,
    outcome: "paid",
    rule_id: r.id,
    tx_hash: hash,
    explorer: (d.explorerTx ?? STELLAR_TESTNET.explorerTx)(hash),
  };
}
