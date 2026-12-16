import { KeyPair, KeyType, type KeyPairString } from "@near-js/crypto";
import { Signature, SignedTransaction, actionCreators, createTransaction, encodeTransaction } from "@near-js/transactions";
import { baseDecode } from "@near-js/utils";
import { CONFIG } from "./config";
import { rpcFetch } from "./rpcFetch";

/**
 * Claim links held by Bridle's own contract.
 *
 * The sender locks NEAR against a fresh public key with `create_linkdrop`. The matching secret key
 * lives only in the link, and is a function-call key on the Bridle account that can only call
 * `claim` and `create_account_and_claim`. The methods and arguments match NEAR's linkdrop, so links
 * made before this (held by the `testnet` linkdrop account) still claim: each key is looked up on
 * the Bridle contract first, then on the legacy account.
 */
export const LEGACY_LINKDROP_ACCOUNT = "testnet";
/** The legacy linkdrop contract keeps 1 NEAR of every deposit to pay for the claim. */
export const LEGACY_LINKDROP_FEE = BigInt("1000000000000000000000000");
/** Kept by the Bridle contract per link (storage and the link key's gas). Must equal CLAIM_OVERHEAD in the contract. */
export const CLAIM_OVERHEAD = BigInt("10000000000000000000000");
/**
 * Gas for a claim. A Bridle link key may only spend its allowance on gas, and NEAR checks the whole
 * prepaid amount against it up front. Links made now carry 0.01 NEAR (CLAIM_KEY_ALLOWANCE), enough
 * for create_account_and_claim at 80 TGas. Links made before that carry 0.005 NEAR, which fits a
 * plain `claim` (30 TGas) but not a new account, so those go through the two-step route below.
 * Legacy `testnet` links carry a 1 NEAR allowance.
 */
const TGAS = BigInt("1000000000000");
const BRIDLE_CLAIM_GAS = BigInt(30) * TGAS;
const BRIDLE_CREATE_GAS = BigInt(80) * TGAS;
const LEGACY_CLAIM_GAS = BigInt(100) * TGAS;
/** Gas for the new account's own transactions (paid from its balance, unused gas is refunded). */
const ACCOUNT_TX_GAS = BigInt(100) * TGAS;
/** Left in the temporary account while it registers the name: storage plus gas for the last step. */
const IMPLICIT_RESERVE = BigInt("20000000000000000000000"); // 0.02 NEAR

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
      const reason = /NotEnoughAllowance/.test(info)
        ? "the link key cannot cover the gas"
        : /InvalidNonce/.test(info)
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
  const accounts = [CONFIG.contractId, LEGACY_LINKDROP_ACCOUNT].filter((a): a is string => !!a);
  const results = await Promise.allSettled(accounts.map((a) => viewKey(a, publicKey)));
  const found: { account: string; amount: bigint }[] = [];
  results.forEach((res, i) => {
    if (res.status === "fulfilled" && typeof res.value === "bigint") found.push({ account: accounts[i], amount: res.value });
  });
  // If any lookup failed to reach the network we cannot rule out a larger amount there, unless
  // the link was found on the Bridle contract (the only place new links are made).
  const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  const ownFound = found.some((f) => f.account === CONFIG.contractId);
  if (failed && !ownFound) throw failed.reason;
  found.sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : 0));
  return found[0] ?? null;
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
async function claimCall(secret: string, method: string, args: Record<string, unknown>, bridleGas = BRIDLE_CLAIM_GAS): Promise<string> {
  const kp = KeyPair.fromString(secret as KeyPairString);
  const held = await locate(kp.getPublicKey().toString());
  if (!held) throw new Error("This link has already been claimed, or it was cancelled.");
  const gas = held.account === LEGACY_LINKDROP_ACCOUNT ? LEGACY_CLAIM_GAS : bridleGas;
  const out = await sendTx(kp, held.account, held.account, [actionCreators.functionCall(method, args, gas, BigInt(0))]);
  if (anyFailed(out)) throw new Error("The claim was rejected. The link may already have been used.");
  return out.transaction.hash as string;
}

/**
 * True when a Bridle link's key can pay for create_account_and_claim itself, so the new account
 * gets the full amount in one step. False for links made before the allowance was raised, or when
 * the check cannot be made (the two-step route works either way).
 */
async function canCreateInOneStep(account: string, publicKey: string): Promise<boolean> {
  try {
    const [ak, gp] = await Promise.all([
      rpc<{ permission: { FunctionCall?: { allowance: string | null } } | string }>("query", {
        request_type: "view_access_key",
        finality: "optimistic",
        account_id: account,
        public_key: publicKey,
      }),
      rpc<{ gas_price: string }>("gas_price", [null]),
    ]);
    const fc = typeof ak.permission === "object" ? ak.permission.FunctionCall : undefined;
    if (!fc) return false;
    if (fc.allowance === null) return true;
    return BigInt(fc.allowance) >= BRIDLE_CREATE_GAS * BigInt(gp.gas_price);
  } catch {
    return false;
  }
}

/** Whether claiming this link into a new name costs the claimer nothing (the link pays the gas). */
export async function newAccountIsFree(secret: string): Promise<boolean> {
  const pk = KeyPair.fromString(secret as KeyPairString).getPublicKey().toString();
  const held = await locate(pk);
  if (!held) return true;
  return held.account === LEGACY_LINKDROP_ACCOUNT || canCreateInOneStep(held.account, pk);
}

/** Claim into an account that already exists. */
export function claimToAccount(secret: string, accountId: string) {
  return claimCall(secret, "claim", { account_id: accountId });
}

/** The implicit account a key controls: the hex of its 32 public key bytes. */
export function implicitAccountOf(kp: KeyPair): string {
  return Array.from(kp.getPublicKey().data, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function accountBalance(accountId: string): Promise<bigint | null> {
  try {
    const a = await rpc<{ amount: string }>("query", { request_type: "view_account", finality: "optimistic", account_id: accountId });
    return BigInt(a.amount);
  } catch {
    return null;
  }
}

export type NewAccountClaim = {
  hash: string;
  recoveryKey: string;
  /** The account that holds the money: the chosen name, or the key's own account if naming failed. */
  account: string;
  /** True when the chosen name could not be registered; the money is safe in `account`. */
  nameFailed: boolean;
};

/**
 * Create a new account and claim into it. The new account gets its own, separate key.
 *
 * Legacy links, and Bridle links whose key can pay for it, use create_account_and_claim: one step,
 * gas paid by the link, the full amount lands in the new account. Older Bridle links (0.005 NEAR
 * allowance) cannot cover that call, so the link pays out to the implicit account of a fresh key
 * (a plain transfer, well within the allowance), and that account, signing with the fresh key and
 * paying its own gas, registers the chosen name with the same key, then closes and sends what is
 * left to it. If naming fails the money stays in the implicit account, which the same recovery key
 * controls.
 */
export async function claimToNewAccount(secret: string, newAccountId: string): Promise<NewAccountClaim> {
  const fresh = KeyPair.fromRandom("ed25519");
  const recoveryKey = fresh.toString();
  const linkKey = KeyPair.fromString(secret as KeyPairString).getPublicKey().toString();
  const held = await locate(linkKey);
  if (!held) throw new Error("This link has already been claimed, or it was cancelled.");

  if (held.account === LEGACY_LINKDROP_ACCOUNT || (await canCreateInOneStep(held.account, linkKey))) {
    const hash = await claimCall(
      secret,
      "create_account_and_claim",
      { new_account_id: newAccountId, new_public_key: fresh.getPublicKey().toString() },
      BRIDLE_CREATE_GAS,
    );
    return { hash, recoveryKey, account: newAccountId, nameFailed: false };
  }

  const implicit = implicitAccountOf(fresh);
  const hash = await claimCall(secret, "claim", { account_id: implicit });
  const fallback = { hash, recoveryKey, account: implicit, nameFailed: true };

  // The payout lands in the implicit account; give the network a moment if it is not visible yet.
  let bal: bigint | null = null;
  for (let i = 0; i < 6 && (bal === null || bal === BigInt(0)); i++) {
    bal = await accountBalance(implicit);
    if (bal === null || bal === BigInt(0)) await new Promise((res) => setTimeout(res, 1500));
  }
  if (bal === null || bal <= IMPLICIT_RESERVE) return fallback;

  try {
    const create = await sendTx(fresh, implicit, LEGACY_LINKDROP_ACCOUNT, [
      actionCreators.functionCall(
        "create_account",
        { new_account_id: newAccountId, new_public_key: fresh.getPublicKey().toString() },
        ACCOUNT_TX_GAS,
        bal - IMPLICIT_RESERVE,
      ),
    ]);
    if (anyFailed(create) || (await accountBalance(newAccountId)) === null) return fallback;
  } catch {
    return fallback;
  }

  // Close the temporary account and move what is left to the named one. If this fails, the
  // remainder simply stays in the implicit account under the same key.
  try {
    await sendTx(fresh, implicit, implicit, [actionCreators.deleteAccount(newAccountId)]);
  } catch {}
  return { hash, recoveryKey, account: newAccountId, nameFailed: false };
}

/** A valid top-level name under the linkdrop account, such as `maya` for `maya.testnet`. */
export function validNewName(name: string): boolean {
  return /^[a-z0-9]([a-z0-9_-]{0,52}[a-z0-9])?$/.test(name) && name.length >= 2 && !/[-_]{2}/.test(name);
}

// Links the sender has made, kept in this browser so a lost tab does not mean lost money.
const STORE = "bridle.drops";
export type SavedDrop = { secret: string; publicKey: string; amount: string; memo: string; createdAt: number; from: string };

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

/** Forget a saved link (a failed attempt, or one that is already claimed). */
export function removeDrop(publicKey: string) {
  try {
    localStorage.setItem(STORE, JSON.stringify(loadDrops().filter((x) => x.publicKey !== publicKey)));
  } catch {}
}

export function claimLink(origin: string, secret: string, memo: string): string {
  const q = memo ? `?m=${encodeURIComponent(memo)}` : "";
  return `${origin}/claim${q}#${secret}`;
}
