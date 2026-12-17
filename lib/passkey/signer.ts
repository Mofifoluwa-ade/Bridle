/**
 * Sign and send NEAR transactions with a key held in memory (an account restored from its passkey).
 * Same shape of result and errors as the wallet path in WalletProvider, so callers cannot tell them apart.
 */
import { KeyPair, KeyType, type KeyPairString } from "@near-js/crypto";
import { Signature, SignedTransaction, createTransaction, encodeTransaction, type Action } from "@near-js/transactions";
import { baseDecode } from "@near-js/utils";
import { CONFIG } from "../config.ts";
import { rpcFetch } from "../rpcFetch.ts";
import { nep413Hash } from "../telegram/nep413.ts";

type RpcAnswer = { result?: any; error?: any };
export type Rpc = (method: string, params: unknown) => Promise<RpcAnswer>;

const nodeRpc: Rpc = async (method, params) => {
  const res = await rpcFetch(JSON.stringify({ jsonrpc: "2.0", id: "bridle", method, params }), { endpoints: [CONFIG.rpc, ...CONFIG.rpcFallbacks] });
  if (!res.ok) throw new Error(`RPC returned ${res.status}`);
  return res.json();
};

const keyOf = (secretKey: string) => KeyPair.fromString(secretKey as KeyPairString);

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** NEP-413 signature by a key in memory, in the form the server's checks read (base64). */
export function signMessageLocal(args: { secretKey: string; message: string; recipient: string; nonce: Uint8Array }): { signature: string; publicKey: string } {
  const kp = keyOf(args.secretKey);
  const { signature } = kp.sign(nep413Hash(args.message, args.nonce, args.recipient));
  return { signature: toBase64(signature), publicKey: kp.getPublicKey().toString() };
}

/** Build and sign one transaction. Returns the encoded signed transaction (borsh). */
export async function buildSigned(a: { secretKey: string; accountId: string; receiverId: string; actions: Action[]; nonce: bigint; blockHash: string }): Promise<Uint8Array> {
  const kp = keyOf(a.secretKey);
  const tx = createTransaction(a.accountId, kp.getPublicKey(), a.receiverId, a.nonce, a.actions, baseDecode(a.blockHash));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encodeTransaction(tx) as BufferSource));
  return encodeTransaction(new SignedTransaction({ transaction: tx, signature: new Signature({ keyType: KeyType.ED25519, data: kp.sign(digest).signature }) }));
}

function rpcError(e: any): Error {
  const info = JSON.stringify(e?.data ?? e?.cause ?? e ?? {});
  if (/NotEnoughBalance|LackBalanceForState/.test(info)) return new Error("This account does not have enough NEAR for that, including the network fee.");
  if (/Expired/.test(info)) return new Error("The network took too long. Nothing was sent. Try again.");
  if (/AccessKeyNotFound|InvalidAccessKey/.test(info)) return new Error("This passkey backup no longer matches a key on the account. Sign in with your wallet or recovery key.");
  const msg = typeof e?.data === "string" ? e.data : e?.message ?? "RPC error";
  return new Error(`The network refused the transaction: ${String(msg).slice(0, 200)}`);
}

/** Sign, send, wait for execution. The full outcome, for callers that read receipts. Retries once on a stale nonce. */
export async function sendOutcome(a: { accountId: string; secretKey: string; receiverId: string; actions: Action[] }, rpc: Rpc = nodeRpc): Promise<any> {
  const publicKey = keyOf(a.secretKey).getPublicKey().toString();
  for (let attempt = 0; ; attempt++) {
    const ak = await rpc("query", { request_type: "view_access_key", finality: "optimistic", account_id: a.accountId, public_key: publicKey });
    if (ak.error || !ak.result) throw rpcError(ak.error);
    const block = await rpc("block", { finality: "final" });
    if (block.error || !block.result) throw rpcError(block.error);
    const signed = await buildSigned({ ...a, nonce: BigInt(ak.result.nonce) + 1n, blockHash: block.result.header.hash });
    const out = await rpc("send_tx", { signed_tx_base64: toBase64(signed), wait_until: "EXECUTED_OPTIMISTIC" });
    if (out.error) {
      if (attempt === 0 && /InvalidNonce/.test(JSON.stringify(out.error))) continue;
      throw rpcError(out.error);
    }
    return out.result;
  }
}

/** Sign and send; the transaction hash. Throws, as the wallet path does, when the chain reports the execution failed. */
export async function signAndSend(a: { accountId: string; secretKey: string; receiverId: string; actions: Action[] }, rpc: Rpc = nodeRpc): Promise<string> {
  const out = await sendOutcome(a, rpc);
  const status = out?.status;
  if (status && typeof status === "object" && "Failure" in status && status.Failure) {
    const f = JSON.stringify(status.Failure);
    throw new Error(`The transaction was submitted but failed on-chain: ${f.length > 300 ? f.slice(0, 300) + "…" : f}`);
  }
  return out.transaction.hash as string;
}

/** True when `secretKey` is still a full-access key of `accountId`. A backup whose key was removed reads false. */
export async function keyStillWorks(accountId: string, secretKey: string, rpc: Rpc = nodeRpc): Promise<boolean> {
  const publicKey = keyOf(secretKey).getPublicKey().toString();
  const r = await rpc("query", { request_type: "view_access_key", finality: "final", account_id: accountId, public_key: publicKey });
  if (r.error) {
    if (/AccessKeyDoesNotExist|UNKNOWN_ACCESS_KEY|UNKNOWN_ACCOUNT/.test(JSON.stringify(r.error))) return false;
    throw new Error("Could not check your account on NEAR right now. Try again.");
  }
  return r.result?.permission === "FullAccess";
}
