/**
 * How much XLM an account can really send. Stellar keeps a minimum balance in every account
 * (0.5 XLM for each of 2 base entries, plus 0.5 per subentry or sponsored entry), and the network
 * fee is taken before the payment runs. A send over this fails on-chain and still costs the fee.
 */
import { formatXlm, parseXlm } from "./xlm.ts";

const HALF_XLM = 5_000_000n;
/** Room left for the network fee. A contract transfer costs well under this. */
export const FEE_ROOM = 100_000n;

export type HorizonAccountBalances = {
  balances?: { asset_type: string; balance: string; selling_liabilities?: string }[];
  subentry_count?: number;
  num_sponsoring?: number;
  num_sponsored?: number;
};

export function spendableStroops(a: HorizonAccountBalances): bigint {
  const native = a.balances?.find((b) => b.asset_type === "native");
  if (!native) return 0n;
  const balance = parseXlm(native.balance) ?? 0n;
  const selling = parseXlm(native.selling_liabilities ?? "0") ?? 0n;
  const entries = 2 + (a.subentry_count ?? 0) + (a.num_sponsoring ?? 0) - (a.num_sponsored ?? 0);
  const left = balance - selling - BigInt(Math.max(entries, 2)) * HALF_XLM - FEE_ROOM;
  return left > 0n ? left : 0n;
}

const WHY = "Stellar keeps 1 XLM in every account, plus a little for the network fee. Nothing was sent.";

/**
 * Why `stroops` cannot leave this account, or null when it can. `held` is XLM that leaves on top of
 * the amount (a claim link's deposit), so the most quoted is what can be typed in.
 */
export function overSpendMessage(a: HorizonAccountBalances, stroops: bigint, held = 0n): string | null {
  const room = spendableStroops(a) - held;
  const free = room > 0n ? room : 0n;
  if (stroops <= free) return null;
  return free === 0n ? `This account has no XLM free to send. ${WHY}` : `You can send at most ${formatXlm(free)} XLM from this account. ${WHY}`;
}

/** Check against the account as Horizon sees it now. Null when fine, or when Horizon cannot be reached (the network still decides). */
export async function checkSpendable(horizon: string, account: string, stroops: bigint, held = 0n, f: typeof fetch = fetch): Promise<string | null> {
  try {
    const r = await f(`${horizon}/accounts/${account}`);
    if (!r.ok) return null;
    return overSpendMessage((await r.json()) as HorizonAccountBalances, stroops, held);
  } catch {
    return null;
  }
}

/** The XLM an invocation takes out of the signer's own account: a native transfer or a rule deposit. Null for anything else. */
export function nativeOutflow(inv: { contractId: string; method: string; args: Record<string, unknown> }, nativeAsset: string, policyContract: string): bigint | null {
  const amount = typeof inv.args.amount === "string" && /^\d+$/.test(inv.args.amount) ? BigInt(inv.args.amount) : null;
  if (inv.method === "transfer" && inv.contractId === nativeAsset) return amount;
  if (inv.method === "deposit" && inv.contractId === policyContract) return amount;
  return null;
}
