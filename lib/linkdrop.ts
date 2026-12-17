import { KeyPair, KeyType, type KeyPairString } from "@near-js/crypto";
import { Signature, SignedTransaction, actionCreators, createTransaction, encodeTransaction } from "@near-js/transactions";
import { baseDecode } from "@near-js/utils";
import { CONFIG } from "./config";
import { rpcFetch } from "./rpcFetch";
import { linkRoute, type LinkRoute } from "./linkCost";
import { feeConfig } from "./near";

/**
 * Claim links.
 *
 * New links live on the links contract (`CONFIG.linksContract`): the sender locks NEAR against a
 * fresh public key with `create_link`. The matching secret key lives only in the link, and is a
 * function-call key on the links account that can only call `claim` and `create_account_and_claim`.
 * Closed links stay there as history.
 *
 * Links made earlier live on the rules contract (`create_linkdrop`) or, before that, NEAR's `testnet`
 * linkdrop. The claim methods and arguments are the same on all three, so every link still claims:
 * each key is looked up on the links contract, the rules contract and the legacy account.
 */
export const LEGACY_LINKDROP_ACCOUNT = "testnet";
export { CLAIM_OVERHEAD, LEGACY_LINKDROP_FEE } from "./linkCost";
/**
 * Gas for a claim, paid from the link key's allowance. NEAR checks the whole prepaid amount
 * against the allowance at about 10x the reported gas price, so the gas asked for must stay well
 * inside it: Bridle link keys carry 0.1 NEAR (CLAIM_KEY_ALLOWANCE in the contract), legacy
 * `testnet` links 1 NEAR. `claim` needs a transfer plus a 15 TGas callback; create_account_and_claim
 * adds the registrar's 30 TGas.
 */
const TGAS = BigInt("1000000000000");
const CLAIM_GAS = BigInt(30) * TGAS;
const CREATE_GAS = BigInt(70) * TGAS;
const LEGACY_GAS = BigInt(100) * TGAS;

export type Drop = { secret: string; publicKey: string };

export function newDrop(): Drop {
  const kp = KeyPair.fromRandom("ed25519");
  return { secret: kp.toString(), publicKey: kp.getPublicKey().toString() };
}

export function publicKeyOf(secret: string): string | null {
  try {
    return KeyPair.fromString(secret as KeyPairString).getPublicKey().toString();
  } catch {
    return null;
  }
}

/** The node ran the view and the contract refused (panic, missing method). The network itself worked. */
export class ContractViewError extends Error {}

/** JSON-RPC error causes that mean the contract answered, not that the network failed. */
const CONTRACT_CAUSES = new Set(["CONTRACT_EXECUTION_ERROR", "NO_CONTRACT_CODE", "UNKNOWN_ACCOUNT"]);

async function rpc<T = any>(method: string, params: unknown): Promise<T> {
  const res = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: "bridle", method, params }), { endpoints: [CONFIG.rpc, ...CONFIG.rpcFallbacks] });
  if (!res.ok) throw new Error(`RPC returned ${res.status}`);
  const body = await res.json();
  if (body.error) {
    const e = body.error;
    const cause = e.cause?.name as string | undefined;
    // The specific reason (InvalidTxError, NotEnoughAllowance, ...) is in `data`; `cause.info` is often empty.
    const info = [e.cause?.info, e.data].filter((x) => x && typeof x === "object" && Object.keys(x).length).map((x) => JSON.stringify(x)).join(" ");
    const msg = typeof e.data === "string" ? e.data : e.message ?? "RPC error";
    // Newer nodes report a contract panic as a top-level error instead of inside the result.
    if ((cause && CONTRACT_CAUSES.has(cause)) || /wasm execution failed|Smart contract panicked|MethodNotFound|MethodResolveError/i.test(`${msg} ${info}`))
      throw new ContractViewError(`${msg} ${info}`.trim());
    // "Server error" alone says nothing; the reason is in the cause (for example NotEnoughAllowance).
    if (cause === "INVALID_TRANSACTION" || /InvalidTxError|NotEnoughAllowance|InvalidNonce|Expired/i.test(info)) {
      if (/NotEnoughAllowance/.test(info))
        throw new Error("This link was made before an update and needs a quick refresh from Bridle before it can be claimed. The money is safe in the link. Ask the sender, or try again later.");
      const reason = /InvalidNonce/.test(info)
          ? "it was already sent"
          : /Expired/.test(info)
            ? "it took too long"
            : (info.match(/"InvalidTxError":\{?"?([A-Za-z]+)/)?.[1] ?? "invalid transaction");
      throw new Error(`The network refused the transaction (${reason}). Nothing was claimed. Try again in a moment.`);
    }
    throw new Error(info ? `${msg}: ${info.slice(0, 200)}` : msg);
  }
  return body.result as T;
}

const METHOD_MISSING = /MethodNotFound|MethodResolveError|no such method|method .* not found/i;

/**
 * The balance this account holds for the key. "missing" when the account has no claim-link
 * contract; null when it holds nothing for this key. A contract that panics for an unknown key
 * (the legacy `testnet` linkdrop answers "Key is missing") holds nothing for it: the node ran the
 * view, so that is an answer, not a network failure. Only a failure to reach the network throws.
 */
async function viewKey(account: string, publicKey: string): Promise<bigint | null | "missing"> {
  let r: { result?: number[]; error?: string };
  try {
    r = await rpc<{ result?: number[]; error?: string }>("query", {
      request_type: "call_function",
      finality: "optimistic",
      account_id: account,
      method_name: "get_key_balance",
      args_base64: btoa(JSON.stringify({ key: publicKey })),
    });
  } catch (e) {
    if (e instanceof ContractViewError) return METHOD_MISSING.test(e.message) ? "missing" : null;
    throw e;
  }
  if (r.error || !r.result) {
    if (r.error) return METHOD_MISSING.test(r.error) ? "missing" : null;
    throw new Error("RPC returned no result");
  }
  const v = JSON.parse(new TextDecoder().decode(new Uint8Array(r.result)));
  const n = BigInt(String(v));
  return n > BigInt(0) ? n : null;
}

/**
 * True when the deployed Bridle contract holds its own claim links (it has `get_key_balance`).
 * An RPC failure answers false: the sender then attaches the legacy 1 NEAR overhead, which a
 * contract with its own links simply adds to the payout (recoverable by cancelling), instead
 * of underfunding the legacy path during the deploy window.
 */
export async function ownClaimsSupported(): Promise<boolean> {
  if (!CONFIG.contractId) return false;
  const dummy = KeyPair.fromRandom("ed25519").getPublicKey().toString();
  try {
    return (await viewKey(CONFIG.contractId, dummy)) !== "missing";
  } catch {
    return false;
  }
}

/**
 * Where this key's money is, and how much. Null when neither the Bridle contract nor the legacy
 * linkdrop account knows the key (claimed, cancelled, or not a real link). A network failure throws,
 * so callers can say "could not check" instead of wrongly reporting a live link as claimed.
 * Both accounts are checked and the larger amount wins: anyone can register a minimum link
 * under a known public key on the other account, and that shadow must not hide the real link.
 */
export async function locate(publicKey: string): Promise<{ account: string; amount: bigint } | null> {
  const accounts = [CONFIG.linksContract, CONFIG.contractId, LEGACY_LINKDROP_ACCOUNT].filter((a, i, all): a is string => !!a && all.indexOf(a) === i);
  const results = await Promise.allSettled(accounts.map((a) => viewKey(a, publicKey)));
  const found: { account: string; amount: bigint }[] = [];
  results.forEach((res, i) => {
    if (res.status === "fulfilled" && typeof res.value === "bigint") found.push({ account: accounts[i], amount: res.value });
  });
  // If any lookup failed to reach the network we cannot rule out a larger amount there, unless
  // the link was found on a Bridle contract (the only places links are made).
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  const ownFound = found.some((f) => f.account === CONFIG.linksContract || f.account === CONFIG.contractId);
  if (failed && !ownFound) throw failed.reason;
  found.sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  return found[0] ?? null;
}

/** A read-only call on any account. Contract refusals throw ContractViewError. */
async function viewOn<T>(account: string, method: string, args: Record<string, unknown> = {}): Promise<T> {
  const r = await rpc<{ result?: number[]; error?: string }>("query", {
    request_type: "call_function",
    finality: "optimistic",
    account_id: account,
    method_name: method,
    args_base64: btoa(JSON.stringify(args)),
  });
  if (r.error) throw new ContractViewError(r.error);
  if (!r.result) throw new Error("RPC returned no result");
  return JSON.parse(new TextDecoder().decode(new Uint8Array(r.result))) as T;
}

let linksReadyCache: Promise<boolean> | null = null;

/**
 * True once the links contract is deployed (it answers `version`). Until then new links are made
 * on the rules contract as before. A network failure answers false and is not remembered.
 */
export function linksReady(): Promise<boolean> {
  if (!CONFIG.linksContract) return Promise.resolve(false);
  if (!linksReadyCache) {
    linksReadyCache = viewOn<number>(CONFIG.linksContract, "version")
      .then((v) => Number(v) >= 1)
      .catch((e) => {
        // Not deployed is an answer worth keeping for this page; a network failure is not.
        if (!(e instanceof ContractViewError)) linksReadyCache = null;
        return false;
      });
  }
  return linksReadyCache;
}

/** The claim fee the links contract charges now, and whether it is paused. */
export async function linksTerms(): Promise<{ claimFee: bigint; paused: boolean }> {
  const [config, paused] = await Promise.all([
    viewOn<{ claim_fee: string }>(CONFIG.linksContract, "get_config"),
    viewOn<boolean>(CONFIG.linksContract, "is_paused"),
  ]);
  return { claimFee: BigInt(config.claim_fee), paused };
}

/** Where a new link goes now and what it costs. Throws when links are paused or a read fails. */
export async function planLink(): Promise<LinkRoute> {
  if (await linksReady()) {
    const terms = await linksTerms();
    if (terms.paused) throw new Error("Bridle links are paused");
    return linkRoute({ linksReady: true, linksClaimFee: terms.claimFee });
  }
  const fees = await feeConfig();
  if (fees.legacy) return linkRoute({ linksReady: false, rulesLegacy: true });
  return linkRoute({ linksReady: false, rulesClaimFee: fees.claimFee, rulesOwnClaims: await ownClaimsSupported() });
}

export type LinkState = "Pending" | "Open" | "Claiming" | "Cancelling" | "Claimed" | "Cancelled" | "Failed";
/** One link as the links contract records it. Times are nanoseconds; `source` is set for history copied from the old contract. */
export type LinkRecord = {
  key: string;
  sender: string;
  amount: string;
  fee: string;
  state: LinkState;
  created_at: string;
  expires_at: string;
  closed_at: string | null;
  claimed_by: string | null;
  source: string | null;
};

/** Every link `sender` has made on the links contract, newest first, history included. Empty before it is deployed. */
export async function linksBy(sender: string, limit = 100): Promise<LinkRecord[]> {
  if (!(await linksReady())) return [];
  return viewOn<LinkRecord[]>(CONFIG.linksContract, "list_links_by", { sender, from: 0, limit });
}

export async function keyBalance(publicKey: string): Promise<bigint | null> {
  return (await locate(publicKey))?.amount ?? null;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const failed = (st: unknown) => !!st && typeof st === "object" && "Failure" in (st as object);

/** Build, sign with `kp` and send one transaction; returns the send_tx result. */
async function sendTx(kp: KeyPair, signer: string, receiver: string, actions: ReturnType<typeof actionCreators.transfer>[]) {
  const pk = kp.getPublicKey();
  const ak = await rpc<{ nonce: number | string }>("query", {
    request_type: "view_access_key",
    finality: "optimistic",
    account_id: signer,
    public_key: pk.toString(),
  });
  const block = await rpc<{ header: { hash: string } }>("block", { finality: "final" });
  const tx = createTransaction(signer, pk, receiver, BigInt(ak.nonce) + BigInt(1), actions, baseDecode(block.header.hash));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encodeTransaction(tx) as BufferSource));
  const signed = new SignedTransaction({
    transaction: tx,
    signature: new Signature({ keyType: KeyType.ED25519, data: kp.sign(digest).signature }),
  });
  return rpc<any>("send_tx", { signed_tx_base64: toBase64(encodeTransaction(signed)), wait_until: "EXECUTED_OPTIMISTIC" });
}

const anyFailed = (out: any) => failed(out.status) || (out.receipts_outcome ?? []).some((o: any) => failed(o.outcome?.status));

/** Sign a claim call with the link's own key (an access key on the account that holds the money) and send it. */
async function claimCall(secret: string, method: string, args: Record<string, unknown>, gas: bigint): Promise<string> {
  const kp = KeyPair.fromString(secret as KeyPairString);
  const held = await locate(kp.getPublicKey().toString());
  if (!held) throw new Error("This link has already been claimed, or it was cancelled.");
  const out = await sendTx(kp, held.account, held.account, [
    actionCreators.functionCall(method, args, held.account === LEGACY_LINKDROP_ACCOUNT ? LEGACY_GAS : gas, BigInt(0)),
  ]);
  if (anyFailed(out)) throw new ClaimRejected(out.transaction.hash as string);
  return out.transaction.hash as string;
}

/** A receipt in the claim failed. The payout may still have landed (a failing callback), so callers check. */
class ClaimRejected extends Error {
  readonly hash: string;
  constructor(hash: string) {
    super("The claim was rejected. The link may already have been used.");
    this.hash = hash;
  }
}

/** Claim into an account that already exists. */
export function claimToAccount(secret: string, accountId: string) {
  return claimCall(secret, "claim", { account_id: accountId }, CLAIM_GAS);
}

/** Create a new account and claim into it in one step. The new account gets its own, separate key. */
export async function claimToNewAccount(secret: string, newAccountId: string): Promise<{ hash: string; recoveryKey: string }> {
  const fresh = KeyPair.fromRandom("ed25519");
  const recoveryKey = fresh.toString();
  try {
    const hash = await claimCall(
      secret,
      "create_account_and_claim",
      { new_account_id: newAccountId, new_public_key: fresh.getPublicKey().toString() },
      CREATE_GAS,
    );
    return { hash, recoveryKey };
  } catch (e) {
    // If the account was created anyway, the money is in it and only this key opens it: never
    // drop the key because a later receipt failed.
    if (e instanceof ClaimRejected && (await accountKeyed(newAccountId, fresh.getPublicKey().toString())))
      return { hash: e.hash, recoveryKey };
    throw e;
  }
}

/** Whether `accountId` exists and holds `publicKey`, i.e. the claim created it for us. */
async function accountKeyed(accountId: string, publicKey: string): Promise<boolean> {
  for (let i = 0; i < 4; i++) {
    try {
      await rpc("query", { request_type: "view_access_key", finality: "optimistic", account_id: accountId, public_key: publicKey });
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return false;
}

/** A valid top-level name under the linkdrop account, such as `maya` for `maya.testnet`. */
export function validNewName(name: string): boolean {
  return /^[a-z0-9]([a-z0-9_-]{0,52}[a-z0-9])?$/.test(name) && name.length >= 2 && !/[-_]{2}/.test(name);
}

// Links the sender has made, kept in this browser so a lost tab does not mean lost money.
const STORE = "bridle.drops";
export type SavedDrop = {
  secret: string;
  publicKey: string;
  amount: string;
  memo: string;
  createdAt: number;
  from: string;
  /** Set when the sender asked to take the link back, so a closed link reads "Taken back", not "Claimed". */
  cancelled?: boolean;
};

export function loadDrops(): SavedDrop[] {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "[]");
  } catch {
    return [];
  }
}
export function saveDrop(d: SavedDrop) {
  try {
    localStorage.setItem(STORE, JSON.stringify([d, ...loadDrops().filter((x) => x.publicKey !== d.publicKey)].slice(0, 50)));
  } catch {}
}

/** Remember that the sender took this link back. Set before the cancel is sent: while the link is still open on chain it shows as waiting regardless. */
export function markCancelled(publicKey: string) {
  try {
    localStorage.setItem(STORE, JSON.stringify(loadDrops().map((x) => (x.publicKey === publicKey ? { ...x, cancelled: true } : x))));
  } catch {}
}

/** Forget a saved link (a failed attempt, or one that is already claimed). */
export function removeDrop(publicKey: string) {
  try {
    localStorage.setItem(STORE, JSON.stringify(loadDrops().filter((x) => x.publicKey !== publicKey)));
  } catch {}
}

export { claimLink } from "./claimUrl";

export type LinksOverview = {
  stats: { created: number; claimed: number; cancelled: number; imported: number; held: bigint };
  open: number;
  fees: bigint;
  claimFee: bigint;
  paused: boolean;
  recent: LinkRecord[];
};

/** The links contract's own totals and newest links, for the owner page. */
export async function linksOverview(): Promise<LinksOverview> {
  const c = CONFIG.linksContract;
  const [s, fees, cfg, paused, recent] = await Promise.all([
    viewOn<{ created: number; claimed: number; cancelled: number; imported: number; held: string }>(c, "stats"),
    viewOn<string>(c, "fees_accrued"),
    viewOn<{ claim_fee: string }>(c, "get_config"),
    viewOn<boolean>(c, "is_paused"),
    viewOn<LinkRecord[]>(c, "list_links", { from: 0, limit: 5 }),
  ]);
  const stats = { created: s.created, claimed: s.claimed, cancelled: s.cancelled, imported: s.imported, held: BigInt(s.held) };
  return { stats, open: Math.max(0, s.created + s.imported - s.claimed - s.cancelled), fees: BigInt(fees), claimFee: BigInt(cfg.claim_fee), paused, recent };
}
