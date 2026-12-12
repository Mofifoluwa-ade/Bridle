import { secp256k1 } from "@noble/curves/secp256k1";
import { keccak_256 } from "@noble/hashes/sha3";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import type { Chain, Recipient } from "./types.ts";
import { buildEvmOwnerMessage, formatCreateAction, normalizeEvmAddress } from "./evmAuth.ts";

/** Longest a signed action may stay valid. A relayer that spends gas on stale signatures is a free-gas faucet. */
export const MAX_DEADLINE_AHEAD_MS = 10 * 60 * 1000;

/** The action string the owner signed, rebuilt from the relayed call's own arguments. */
export function relayAction(method: string, a: Record<string, unknown>): string | null {
  switch (method) {
    case "create_mandate_evm":
      return formatCreateAction({
        agent: String(a.agent),
        chains: a.chains as Chain[],
        assets: a.assets as string[],
        allowlist: a.allowlist as Recipient[],
        per_tx_cap: String(a.per_tx_cap),
        daily_cap: String(a.daily_cap),
        cooling_threshold: String(a.cooling_threshold),
        challenge_window_s: Number(a.challenge_window_s),
        bond: String(a.bond),
        expiry_days: Number(a.expiry_days),
      });
    case "evm_revoke":
      return `revoke:${Number(a.mandate_id)}`;
    case "evm_veto":
      return `veto:${Number(a.proposal_id)}`;
    case "evm_resolve_flag":
      return `resolve_flag:${Number(a.proposal_id)}:${a.confirm === true}`;
    case "evm_update_limits":
      return `update_limits:${Number(a.mandate_id)}:${a.per_tx_cap}:${a.daily_cap}:${a.cooling_threshold}:${a.challenge_window_s}`;
    case "evm_owner_withdraw":
      return `owner_withdraw:${Number(a.mandate_id)}:${String(a.chain)}:${a.amount}:${normalizeEvmAddress(String(a.recipient))}`;
    default:
      return null;
  }
}

/** EIP-191 personal_sign recovery. Returns the lowercase signer address, or null if the signature is malformed. */
export function recoverPersonalSigner(message: string, signatureHex: string): string | null {
  try {
    const sig = hexToBytes(signatureHex.replace(/^0x/, ""));
    if (sig.length !== 65) return null;
    let v = sig[64];
    if (v >= 27) v -= 27;
    if (v !== 0 && v !== 1) return null;
    const body = utf8ToBytes(message);
    const hash = keccak_256(concat(utf8ToBytes(`\x19Ethereum Signed Message:\n${body.length}`), body));
    const s = secp256k1.Signature.fromCompact(sig.slice(0, 64)).addRecoveryBit(v);
    if (s.hasHighS()) return null; // the contract rejects malleable signatures too
    const pub = s.recoverPublicKey(hash).toRawBytes(false).slice(1);
    return "0x" + bytesToHex(keccak_256(pub).slice(-20));
  } catch {
    return null;
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

export type PrecheckResult = { ok: true } | { ok: false; error: string };

/** Everything the relayer can check for free before it spends gas. The contract still verifies the signature on-chain. */
export function precheckRelay(contractId: string, method: string, a: Record<string, unknown>, nowMs: number): PrecheckResult {
  const owner = typeof a.evm_owner === "string" ? a.evm_owner : "";
  const signature = typeof a.signature === "string" ? a.signature : "";
  const nonce = Number(a.nonce);
  const deadline = Number(a.deadline_ms);
  if (!/^0x[0-9a-fA-F]{40}$/.test(owner)) return { ok: false, error: "Bad owner address." };
  if (!Number.isInteger(nonce) || nonce < 0) return { ok: false, error: "Bad nonce." };
  if (!Number.isFinite(deadline) || deadline <= nowMs) return { ok: false, error: "The signature has expired. Sign again." };
  if (deadline > nowMs + MAX_DEADLINE_AHEAD_MS) return { ok: false, error: "Signature deadline is too far ahead." };
  let action: string | null;
  try {
    action = relayAction(method, a);
  } catch {
    return { ok: false, error: "Malformed arguments." };
  }
  if (!action) return { ok: false, error: "Unsupported method." };
  const message = buildEvmOwnerMessage({ contractId, evmOwner: owner, nonce, deadlineMs: deadline, action });
  const signer = recoverPersonalSigner(message, signature);
  if (!signer || signer !== owner.toLowerCase()) return { ok: false, error: "The signature does not match this owner and action." };
  return { ok: true };
}

/** The contract requires nonce == its stored per-owner nonce exactly. Checking that against a
 * free view call before relaying stops replays of a still-valid signature (and stale-nonce
 * submissions) from burning relayer gas on a guaranteed on-chain failure (audit L5). */
export function checkRelayNonce(supplied: unknown, onChain: unknown): PrecheckResult {
  const want = Number(onChain);
  if (!Number.isInteger(want) || want < 0) return { ok: false, error: "Could not read the current nonce. Try again in a moment." };
  if (Number(supplied) !== want) return { ok: false, error: "This signature's nonce is stale or already used. Sign again." };
  return { ok: true };
}

/** Fixed-window counter. In-memory, so it is per server instance: a speed bump, not a guarantee. */
export class WindowLimiter {
  private hits = new Map<string, { n: number; reset: number }>();
  private max: number;
  private windowMs: number;
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }
  allow(key: string, nowMs: number): boolean {
    const h = this.hits.get(key);
    if (!h || nowMs >= h.reset) {
      if (this.hits.size > 5000) this.hits.clear();
      this.hits.set(key, { n: 1, reset: nowMs + this.windowMs });
      return true;
    }
    if (h.n >= this.max) return false;
    h.n += 1;
    return true;
  }
}
