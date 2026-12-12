/**
 * Scoped agent keys (audit M4). The agent account's own key is full-access, so a link
 * carrying it can sign anything as the agent. Instead, the browser uses that key once to
 * add a second key to the agent account as a NEAR function-call access key restricted to
 * `propose_payment` on the Bridle contract, and the link carries only that scoped key.
 * A leaked scoped link cannot drain gas, withdraw the bond, or add keys. Rotation adds a
 * fresh scoped key and deletes the old one in the same transaction, which revokes every
 * copy of the old link immediately.
 *
 * The full-access key stays in the owner's browser (never in a link) and is still what
 * provisions/rotates scoped keys and what the wallet-derived restore recreates.
 */
import { KeyPair, KeyType, type KeyPairString } from "@near-js/crypto";
import { Signature, SignedTransaction, actionCreators, createTransaction, encodeTransaction } from "@near-js/transactions";
import { baseDecode } from "@near-js/utils";
import { newScopedAgent, type AgentIdentity } from "./agentLink";
import { CONFIG } from "./config";

/** The only contract method hosted MCP ever calls as the agent (all other tools are views). */
export const SCOPED_METHODS = ["propose_payment"];
/** Gas+deposit budget for the scoped key. propose_payment attaches no deposit; this bounds
 *  total gas a leaked link can burn before the key stops working and must be rotated. */
export const SCOPED_ALLOWANCE = BigInt("100000000000000000000000"); // 0.1 NEAR

async function rpc<T = any>(method: string, params: unknown): Promise<T> {
  const res = await fetch(CONFIG.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "bridle", method, params }),
  });
  if (!res.ok) throw new Error(`RPC returned ${res.status}`);
  const body = await res.json();
  if (body.error) throw new Error(typeof body.error.data === "string" ? body.error.data : body.error.message ?? "RPC error");
  return body.result as T;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Sign a transaction on the agent account with its full-access key and send it. */
async function agentTx(agent: AgentIdentity, actions: ReturnType<typeof actionCreators.addKey>[]): Promise<string> {
  if (agent.scoped) throw new Error("A scoped link cannot manage keys. Open Bridle with the wallet that owns this agent.");
  const kp = KeyPair.fromString(agent.secret as KeyPairString);
  const pk = kp.getPublicKey();
  const ak = await rpc<{ nonce: number | string }>("query", {
    request_type: "view_access_key",
    finality: "optimistic",
    account_id: agent.account,
    public_key: pk.toString(),
  });
  const block = await rpc<{ header: { hash: string } }>("block", { finality: "final" });
  const tx = createTransaction(agent.account, pk, agent.account, BigInt(ak.nonce) + BigInt(1), actions, baseDecode(block.header.hash));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encodeTransaction(tx) as BufferSource));
  const signed = new SignedTransaction({
    transaction: tx,
    signature: new Signature({ keyType: KeyType.ED25519, data: kp.sign(digest).signature }),
  });
  const out = await rpc<any>("send_tx", { signed_tx_base64: toBase64(encodeTransaction(signed)), wait_until: "EXECUTED_OPTIMISTIC" });
  const failed = (s: unknown) => !!s && typeof s === "object" && "Failure" in (s as object);
  if (failed(out.status) || (out.receipts_outcome ?? []).some((o: any) => failed(o.outcome?.status))) {
    throw new Error("The key change was rejected. Is the agent account funded with a little NEAR for gas?");
  }
  return out.transaction.hash as string;
}

const addScoped = (scoped: AgentIdentity, contractId: string) =>
  actionCreators.addKey(
    KeyPair.fromString(scoped.secret as KeyPairString).getPublicKey(),
    actionCreators.functionCallAccessKey(contractId, SCOPED_METHODS, SCOPED_ALLOWANCE),
  );

/** Create a scoped link for this agent: add its key on-chain, return the identity to share. */
export async function provisionScopedAgent(agent: AgentIdentity, contractId: string): Promise<AgentIdentity> {
  const scoped = newScopedAgent(agent.account);
  await agentTx(agent, [addScoped(scoped, contractId)]);
  return scoped;
}

/** Rotate: add a fresh scoped key and delete the old one atomically. Old links die at once. */
export async function rotateScopedAgent(agent: AgentIdentity, old: AgentIdentity, contractId: string): Promise<AgentIdentity> {
  const scoped = newScopedAgent(agent.account);
  const oldPk = KeyPair.fromString(old.secret as KeyPairString).getPublicKey();
  await agentTx(agent, [addScoped(scoped, contractId), actionCreators.deleteKey(oldPk)]);
  return scoped;
}

/** Revoke a scoped link without replacing it. */
export async function revokeScopedAgent(agent: AgentIdentity, old: AgentIdentity): Promise<void> {
  const oldPk = KeyPair.fromString(old.secret as KeyPairString).getPublicKey();
  await agentTx(agent, [actionCreators.deleteKey(oldPk)]);
}
