/**
 * Stellar claim links.
 *
 * A link is a fresh Stellar account that holds the money. Its secret key lives only in the
 * link (after the #), and the sender is added as a second signer, so the sender can take the
 * money back at any time until it is claimed. Claiming needs no wallet and no XLM: the link
 * account pays its own network fee, sends the amount to the claimer (opening a new account for
 * them if needed), then closes itself and returns what is left to the sender.
 *
 * The link account keeps LINK_RESERVE on top of the amount: the network's minimum balance for
 * an account with one extra signer is 1.5 XLM, and the rest covers fees. All of it goes back to
 * the sender when the link closes, either way.
 *
 * No contract is involved. Everything here is plain Stellar operations on testnet, read through
 * Horizon.
 */
import { formatXlm, isStellarAccount, parseXlm } from "./xlm.ts";

type Sdk = typeof import("@stellar/stellar-sdk");

/** Marks a link account, so the sender's open links can be found from any device. */
export const LINK_HOME_DOMAIN = "usebridle.xyz";
/** Memo on the transaction that makes a link; how a sender's history is found. */
export const LINK_MEMO = "Bridle claim link";
/** Kept in the link account for its minimum balance and fees, then returned to the sender. */
export const LINK_RESERVE = 20_000_000n;
/** The smallest link: enough to open a new Stellar account for someone who has none. */
export const MIN_LINK = 10_000_000n;
/** Most a link transaction may pay per operation. Testnet charges the 100-stroop base fee. */
const FEE_PER_OP = 10_000;

export const isStellarSecret = (s: string) => /^S[A-Z2-7]{55}$/.test(s.trim());

/** The amount a link account holds for its claimer: its balance less the reserve. */
export function linkAmount(balance: bigint): bigint {
  return balance > LINK_RESERVE ? balance - LINK_RESERVE : 0n;
}

export type HorizonSigner = { key: string; weight: number; type?: string };

/** The sender behind a link: its one extra signer. Null if there is none. */
export function linkHome(linkId: string, signers: HorizonSigner[]): string | null {
  const s = signers.find((x) => x.key !== linkId && x.weight > 0 && isStellarAccount(x.key));
  return s ? s.key : null;
}

/* ----------------------------------------------------------- transactions */

/** The sender's transaction: open the link account with amount + reserve, add the sender as its signer. */
export function buildFundLink(sdk: Sdk, opts: { sender: string; sequence: string; linkId: string; stroops: bigint; networkPassphrase: string }) {
  if (opts.stroops < MIN_LINK) throw new Error(`A claim link needs at least ${formatXlm(MIN_LINK)} XLM.`);
  return new sdk.TransactionBuilder(new sdk.Account(opts.sender, opts.sequence), {
    fee: String(FEE_PER_OP),
    networkPassphrase: opts.networkPassphrase,
  })
    .addOperation(sdk.Operation.createAccount({ destination: opts.linkId, startingBalance: formatXlm(opts.stroops + LINK_RESERVE) }))
    .addOperation(
      sdk.Operation.setOptions({
        source: opts.linkId,
        signer: { ed25519PublicKey: opts.sender, weight: 1 },
        homeDomain: LINK_HOME_DOMAIN,
      }),
    )
    .addMemo(sdk.Memo.text(LINK_MEMO))
    .setTimeout(600)
    .build();
}

/**
 * The claim, signed by the link's own key: pay the claimer (opening their account when it does
 * not exist yet), drop the extra signers, and close the link account into the sender.
 */
export function buildClaim(
  sdk: Sdk,
  opts: { linkId: string; sequence: string; signers: HorizonSigner[]; to: string; toExists: boolean; stroops: bigint; networkPassphrase: string },
) {
  if (opts.stroops <= 0n) throw new Error("This link holds nothing to claim.");
  if (!opts.toExists && opts.stroops < MIN_LINK) throw new Error(`Opening a new Stellar account takes at least ${formatXlm(MIN_LINK)} XLM. Claim to an account that is already open.`);
  if (opts.to === opts.linkId) throw new Error("A link cannot be claimed into itself.");
  const home = linkHome(opts.linkId, opts.signers);
  const extra = opts.signers.filter((s) => s.key !== opts.linkId && s.weight > 0);
  const b = new sdk.TransactionBuilder(new sdk.Account(opts.linkId, opts.sequence), {
    fee: String(FEE_PER_OP),
    networkPassphrase: opts.networkPassphrase,
  });
  const amount = formatXlm(opts.stroops);
  b.addOperation(
    opts.toExists
      ? sdk.Operation.payment({ destination: opts.to, asset: sdk.Asset.native(), amount })
      : sdk.Operation.createAccount({ destination: opts.to, startingBalance: amount }),
  );
  // An account with signers cannot be merged; remove them first.
  for (const s of extra) b.addOperation(sdk.Operation.setOptions({ signer: { ed25519PublicKey: s.key, weight: 0 } }));
  b.addOperation(sdk.Operation.accountMerge({ destination: home ?? opts.to }));
  return b.setTimeout(300).build();
}

/** The sender's take-back: as the link's signer, drop that signer and close the link into the sender. */
export function buildTakeBack(sdk: Sdk, opts: { sender: string; sequence: string; linkId: string; networkPassphrase: string }) {
  return new sdk.TransactionBuilder(new sdk.Account(opts.sender, opts.sequence), {
    fee: String(FEE_PER_OP),
    networkPassphrase: opts.networkPassphrase,
  })
    .addOperation(sdk.Operation.setOptions({ source: opts.linkId, signer: { ed25519PublicKey: opts.sender, weight: 0 } }))
    .addOperation(sdk.Operation.accountMerge({ source: opts.linkId, destination: opts.sender }))
    .setTimeout(600)
    .build();
}

/* ------------------------------------------------------------------ reads */

export type LinkAccount = { id: string; sequence: string; balance: bigint; signers: HorizonSigner[]; homeDomain: string | null };

type HorizonAccount = {
  id: string;
  sequence: string;
  home_domain?: string;
  balances: { asset_type: string; balance: string }[];
  signers: HorizonSigner[];
};

export function toLinkAccount(a: HorizonAccount): LinkAccount {
  const native = a.balances.find((b) => b.asset_type === "native");
  return { id: a.id, sequence: a.sequence, balance: parseXlm(native?.balance ?? "0") ?? 0n, signers: a.signers, homeDomain: a.home_domain ?? null };
}

/** An account by id. Null when it does not exist (never opened, or closed); throws when Horizon cannot be reached. */
export async function loadAccount(horizon: string, id: string, f: typeof fetch = fetch): Promise<LinkAccount | null> {
  const r = await f(`${horizon}/accounts/${id}`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("Stellar did not answer. Try again in a moment.");
  return toLinkAccount((await r.json()) as HorizonAccount);
}

/** The sender's links that are still open: accounts they sign for, marked as Bridle links. */
export async function openLinksOf(horizon: string, sender: string, f: typeof fetch = fetch): Promise<LinkAccount[]> {
  const r = await f(`${horizon}/accounts?signer=${sender}&limit=200`);
  if (!r.ok) throw new Error("Stellar did not answer. Try again in a moment.");
  const j = (await r.json()) as { _embedded?: { records?: HorizonAccount[] } };
  return (j._embedded?.records ?? [])
    .filter((a) => a.id !== sender && a.home_domain === LINK_HOME_DOMAIN)
    .map(toLinkAccount);
}

type HorizonOp = {
  type: string;
  transaction_hash: string;
  created_at: string;
  source_account?: string;
  funder?: string;
  account?: string;
  starting_balance?: string;
  to?: string;
  from?: string;
  amount?: string;
  asset_type?: string;
  into?: string;
  transaction?: { memo?: string; memo_type?: string };
};

export type MadeLink = { id: string; amount: bigint; createdAt: number; hash: string };

/** Every link this sender made, newest first, from the memo on the funding transaction. */
export async function linksMadeBy(horizon: string, sender: string, f: typeof fetch = fetch, limit = 200): Promise<MadeLink[]> {
  const r = await f(`${horizon}/accounts/${sender}/operations?order=desc&limit=${limit}&join=transactions`);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error("Stellar did not answer. Try again in a moment.");
  const j = (await r.json()) as { _embedded?: { records?: HorizonOp[] } };
  return madeFromOps(sender, j._embedded?.records ?? []);
}

export function madeFromOps(sender: string, ops: HorizonOp[]): MadeLink[] {
  return ops
    .filter((o) => o.type === "create_account" && o.funder === sender && o.account && o.transaction?.memo === LINK_MEMO)
    .map((o) => ({
      id: o.account!,
      amount: linkAmount(parseXlm(o.starting_balance ?? "0") ?? 0n),
      createdAt: Date.parse(o.created_at),
      hash: o.transaction_hash,
    }));
}

export type LinkClose = { state: "claimed"; by: string; at: number; hash: string } | { state: "taken-back"; at: number; hash: string };

/** How a closed link ended, from its own operations: claimed by someone, or taken back. */
export function closeFromOps(linkId: string, home: string | null, ops: HorizonOp[]): LinkClose | null {
  const merge = ops.find((o) => o.type === "account_merge" && o.account === linkId);
  if (!merge) return null;
  const at = Date.parse(merge.created_at);
  const paid = ops.find(
    (o) =>
      o.transaction_hash === merge.transaction_hash &&
      ((o.type === "payment" && o.from === linkId && o.asset_type === "native") || (o.type === "create_account" && o.funder === linkId)),
  );
  if (paid) return { state: "claimed", by: (paid.to ?? paid.account)!, at, hash: merge.transaction_hash };
  if (!home || merge.into === home) return { state: "taken-back", at, hash: merge.transaction_hash };
  return { state: "claimed", by: merge.into!, at, hash: merge.transaction_hash };
}

export async function closeOf(horizon: string, linkId: string, home: string | null, f: typeof fetch = fetch): Promise<LinkClose | null> {
  const r = await f(`${horizon}/accounts/${linkId}/operations?order=desc&limit=20`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error("Stellar did not answer. Try again in a moment.");
  const j = (await r.json()) as { _embedded?: { records?: HorizonOp[] } };
  return closeFromOps(linkId, home, j._embedded?.records ?? []);
}

/* ----------------------------------------------------------------- submit */

/** Plain words for a classic transaction Horizon refused. */
export function horizonRefusal(codes: { transaction?: string; operations?: string[] } | undefined): string {
  const tx = codes?.transaction ?? "";
  const ops = codes?.operations ?? [];
  if (tx === "tx_too_late") return "The transaction expired before it was signed. Nothing changed. Try again.";
  if (tx === "tx_bad_seq") return "Another transaction went through first. Nothing changed. Try again.";
  if (tx === "tx_insufficient_balance" || ops.includes("op_underfunded") || ops.includes("op_low_reserve"))
    return "There is not enough XLM for this. Nothing changed.";
  if (tx === "tx_bad_auth" || ops.includes("op_bad_auth")) return "The signature did not match. Nothing changed.";
  if (tx === "tx_no_source_account") return "This link is no longer open. It was claimed or taken back.";
  if (ops.includes("op_already_exists")) return "That account was just opened by someone else. Pick another and try again. Nothing changed.";
  if (ops.includes("op_no_destination")) return "That account is not open on Stellar yet. Nothing changed.";
  return `Stellar refused the transaction${tx ? ` (${tx}${ops.length ? `: ${ops.join(", ")}` : ""})` : ""}. Nothing changed.`;
}

/** Submit a signed classic transaction through Horizon and wait for its result. */
export async function submitClassic(horizon: string, xdr: string, f: typeof fetch = fetch): Promise<string> {
  let r: Response;
  try {
    r = await f(`${horizon}/transactions`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ tx: xdr }).toString(),
    });
  } catch {
    throw new Error("Could not reach Stellar. Check your connection. The transaction may not have been sent.");
  }
  const j = (await r.json().catch(() => ({}))) as { hash?: string; extras?: { result_codes?: { transaction?: string; operations?: string[] } } };
  if (r.ok && j.hash) return j.hash;
  throw new Error(horizonRefusal(j.extras?.result_codes));
}

/* ------------------------------------------------------------ this device */

/** Links made in this browser, with their secrets, so the sender can copy them again. */
export type SavedStellarLink = { id: string; secret: string; amount: string; memo: string; createdAt: number; from: string };

const KEY = "bridle.stellar.links";

export function savedStellarLinks(): SavedStellarLink[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((l) => l && isStellarAccount(l.id ?? "") && isStellarSecret(l.secret ?? "")) : [];
  } catch {
    return [];
  }
}

function write(list: SavedStellarLink[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    // storage blocked: the link can still be shared now, just not copied again later
  }
}

export function saveStellarLink(l: SavedStellarLink) {
  write([l, ...savedStellarLinks().filter((x) => x.id !== l.id)]);
}

export function forgetStellarLink(id: string) {
  write(savedStellarLinks().filter((x) => x.id !== id));
}
