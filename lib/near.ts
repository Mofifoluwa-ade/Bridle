import { CONFIG } from "./config";
import { rpcFetch } from "./rpcFetch";
import type { AgentPaymentDetails, Mandate, Proposal, RegisteredAgentRecipient, Chain } from "./types";
import { ruleWords } from "./ruleWords";

/** Read-only call over JSON-RPC. No wallet needed. */
export async function view<T>(method: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!CONFIG.contractId) throw new Error("NEXT_PUBLIC_BRIDLE_CONTRACT is not set");
  const res = await rpcFetch(
    JSON.stringify({
      jsonrpc: "2.0",
      id: "bridle",
      method: "query",
      params: {
        request_type: "call_function",
        finality: "optimistic",
        account_id: CONFIG.contractId,
        method_name: method,
        args_base64: btoa(JSON.stringify(args)),
      },
    }),
    { endpoints: [CONFIG.rpc, ...CONFIG.rpcFallbacks] },
  );
  if (!res.ok) throw new Error(`RPC returned ${res.status}`);
  const body = await res.json();
  if (body.error) {
    const msg = body.error.data ?? body.error.message ?? "RPC error";
    throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
  }
  const result = body.result;
  if (result?.error) throw new Error(String(result.error));
  const text = new TextDecoder().decode(new Uint8Array(result.result));
  return JSON.parse(text) as T;
}

export const api = {
  mandatesFor: (account: string) =>
    view<Mandate[]>("list_mandates_for", { account_id: account, from: 0, limit: 100 }),
  mandatesForEvm: (evmOwner: string) =>
    view<Mandate[]>("list_mandates_for_evm", { evm_owner: evmOwner, from: 0, limit: 100 }),
  evmOwner: (mandateId: number) => view<string | null>("get_evm_owner", { mandate_id: mandateId }),
  evmNonce: (evmOwner: string) => view<number>("get_evm_nonce", { evm_owner: evmOwner }),
  mandate: (id: number) => view<Mandate | null>("get_mandate", { mandate_id: id }),
  agentRecipient: (agent: string, chain: Chain) => view<RegisteredAgentRecipient | null>("get_agent_recipient", { agent, chain }),
  agentPaymentDetails: (proposalId: number) => view<AgentPaymentDetails | null>("get_agent_payment_details", { proposal_id: proposalId }),
  proposal: (id: number) => view<Proposal | null>("get_proposal", { proposal_id: id }),
  proposals: (mandateId: number | null, limit = 50) =>
    view<Proposal[]>("list_proposals", { mandate_id: mandateId, from: 0, limit }),
  proposalsPage: (from: number, limit = 100) =>
    view<Proposal[]>("list_proposals", { mandate_id: null, from, limit }),
  counts: async () => ({ mandates: await view<number>("count_mandates"), proposals: await view<number>("count_proposals") }),
  /** Open claim links this account funded (needs a contract with its own claim links). */
  claimsBy: (account: string) =>
    view<{ key: string; amount: string; state: "Pending" | "Open" | "Claiming" | "Cancelling"; expires_at: string }[]>("list_claims_by", { sender: account }),
  nearBalance: (id: number) => view<string>("get_near_balance", { mandate_id: id }),
  config: () => view<{ executor: string; flag_bond_divisor: number }>("get_config"),
};

/** "unsupported" means the deployed contract predates the emergency pause (no `is_paused`). */
export type PauseState = "on" | "off" | "unsupported";

/** Whether the contract's emergency pause is on. Any failure other than a missing method throws. */
export async function pauseState(): Promise<PauseState> {
  try {
    return (await view<boolean>("is_paused")) ? "on" : "off";
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/MethodNotFound|MethodResolveError|method .* not found|no such method/i.test(msg)) return "unsupported";
    throw e;
  }
}

/** `legacy` is true when the contract predates fees (no `get_fee_config`), so it has no `create_linkdrop` either. */
export type Fees = { mandateFee: bigint; claimFee: bigint; legacy: boolean };

/**
 * Protocol fees the contract currently charges. A contract that predates fees has no such method,
 * which means no fees. Any other failure throws: guessing zero would make the wallet attach too
 * little and the transaction fail, or hide a fee from the person paying it.
 */
export async function feeConfig(): Promise<Fees> {
  try {
    const f = await view<{ mandate_fee: string; claim_fee: string }>("get_fee_config");
    return { mandateFee: BigInt(f.mandate_fee), claimFee: BigInt(f.claim_fee), legacy: false };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/MethodNotFound|MethodResolveError|method .* not found|no such method/i.test(msg)) return { mandateFee: BigInt(0), claimFee: BigInt(0), legacy: true };
    throw new Error("Could not read the current fees. Try again in a moment.");
  }
}

/** Turn a wallet or RPC failure into one plain sentence. */
export function explainError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const m = raw.match(/Smart contract panicked: ([^"\\]+)/);
  if (m) return ruleWords(m[1].trim());
  if (/User rejected|rejected the request|closed the window/i.test(raw)) return "You cancelled the request in your wallet.";
  if (/does not exist while viewing|CodeDoesNotExist|no contract code/i.test(raw))
    return "Bridle could not reach its contract on testnet. Try again in a moment.";
  return raw.length > 220 ? raw.slice(0, 220) + "…" : raw;
}

/**
 * Whether a NEAR account exists. Returns null when the network cannot tell us, so a flaky
 * connection never blocks a payment by itself.
 */
export async function accountExists(accountId: string): Promise<boolean | null> {
  try {
    const res = await fetch(CONFIG.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "bridle",
        method: "query",
        params: { request_type: "view_account", finality: "optimistic", account_id: accountId },
      }),
    });
    if (!res.ok) return null;
    const body = await res.json();
    if (body.result && !body.result.error) return true;
    const text = JSON.stringify(body.error ?? body.result ?? "");
    if (/UnknownAccount|does not exist|doesn't exist/i.test(text)) return false;
    return null;
  } catch {
    return null;
  }
}

/**
 * Did this transaction succeed? Reads its outcome over RPC. "unknown" means the network could not
 * tell us (not found yet, or RPC trouble), so callers should not claim success or failure.
 */
export async function txOutcome(hash: string, signer: string): Promise<"ok" | "failed" | "unknown"> {
  try {
    const res = await fetch(CONFIG.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "bridle", method: "tx", params: { tx_hash: hash, sender_account_id: signer, wait_until: "EXECUTED_OPTIMISTIC" } }),
    });
    if (!res.ok) return "unknown";
    const body = await res.json();
    if (body.error || !body.result) return "unknown";
    const r = body.result;
    const failed = (s: unknown) => !!s && typeof s === "object" && "Failure" in (s as object);
    if (failed(r.status) || (r.receipts_outcome ?? []).some((o: { outcome?: { status?: unknown } }) => failed(o.outcome?.status))) return "failed";
    return r.status && "SuccessValue" in r.status ? "ok" : "unknown";
  } catch {
    return "unknown";
  }
}

/** The contract account's own balance in yoctoNEAR. It pays for storage, so it is worth watching. */
export async function contractBalance(): Promise<string | null> {
  if (!CONFIG.contractId) return null;
  const res = await fetch(CONFIG.rpc, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "bridle",
      method: "query",
      params: { request_type: "view_account", finality: "optimistic", account_id: CONFIG.contractId },
    }),
  });
  if (!res.ok) return null;
  const body = await res.json();
  return typeof body?.result?.amount === "string" ? body.result.amount : null;
}
