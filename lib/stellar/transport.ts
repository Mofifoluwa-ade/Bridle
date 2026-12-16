/**
 * Stellar transport: typed argument encoding + the submit state machine.
 *
 * Pure and dependency-free so it can be unit-tested with a mock RPC and a
 * mock wallet. The real Soroban RPC implementation (stellar-sdk, loaded
 * lazily) lives in `./sdk.ts`; the wallet signer (Stellar Wallets Kit) lives in `./wallet.ts`.
 *
 * Honesty rules enforced here: unsigned (building/simulating/simulated),
 * awaiting-signature, submitted (hash known, not final), confirmed (RPC
 * says SUCCESS) and failed are distinct phases. Nothing reports confirmed
 * before the RPC does, and a poll timeout stays "submitted", never failed
 * or confirmed.
 */
import {
  StellarPolicyError,
  type StellarInvocation,
  type StellarPolicyErrorName,
} from "./mandate.ts";

/** One contract argument, typed exactly as `bridle_policy` declares it. */
export type StellarArg =
  | { name: string; type: "address"; value: string }
  | { name: string; type: "i128"; value: string }
  | { name: string; type: "u64"; value: string }
  | { name: string; type: "vec-address"; value: string[] };

const addr = (name: string, value: unknown): StellarArg => ({
  name,
  type: "address",
  value: String(value),
});
const i128 = (name: string, value: unknown): StellarArg => ({
  name,
  type: "i128",
  value: BigInt(String(value)).toString(),
});
const u64 = (name: string, value: unknown): StellarArg => {
  const v = BigInt(String(value));
  if (v < 0n) throw new Error(`${name} must be a non-negative u64`);
  return { name, type: "u64", value: v.toString() };
};

/**
 * Encode an invocation's args in contract order with contract types:
 * owner/agent/asset/payee Address, caps/amounts i128, expiry/mandate_id
 * u64, payees Vec<Address>. Throws on a missing/ill-typed arg instead of
 * silently encoding garbage.
 */
export function encodeInvocationArgs(inv: StellarInvocation): StellarArg[] {
  const a = inv.args;
  const need = (name: string) => {
    if (a[name] === undefined) throw new Error(`missing arg ${name} for ${inv.method}`);
    return a[name];
  };
  switch (inv.method) {
    case "create_mandate": {
      const payees = need("payees");
      if (!Array.isArray(payees)) throw new Error("payees must be an array");
      return [
        addr("owner", need("owner")),
        addr("agent", need("agent")),
        addr("asset", need("asset")),
        i128("per_tx_cap", need("per_tx_cap")),
        i128("total_cap", need("total_cap")),
        { name: "payees", type: "vec-address", value: [...payees] },
        u64("expiry", need("expiry")),
        i128("review_threshold", need("review_threshold")),
      ];
    }
    case "propose_payment":
    case "approve_payment":
      return [
        u64("mandate_id", need("mandate_id")),
        addr("payee", need("payee")),
        i128("amount", need("amount")),
      ];
    case "set_watchers": {
      const w = need("watchers");
      if (!Array.isArray(w)) throw new Error("watchers must be an array");
      return [u64("mandate_id", need("mandate_id")), { name: "watchers", type: "vec-address", value: [...w] }, u64("hold_secs", need("hold_secs"))];
    }
    case "freeze":
      return [u64("mandate_id", need("mandate_id")), addr("watcher", need("watcher"))];
    case "transfer":
      return [addr("from", need("from")), addr("to", need("to")), i128("amount", need("amount"))];
    case "unfreeze":
    case "revoke":
    case "get_mandate":
    case "remaining":
    case "escrow":
      return [u64("mandate_id", need("mandate_id"))];
    case "deposit":
    case "withdraw_unspent":
      return [u64("mandate_id", need("mandate_id")), i128("amount", need("amount"))];
  }
}

export type TxPhase =
  | "idle"
  | "building"
  | "simulating"
  /** Simulation passed; transaction is assembled but still unsigned. */
  | "simulated"
  | "awaiting-signature"
  | "submitting"
  /** Hash known; RPC has not reported a final status yet. */
  | "submitted"
  | "confirmed"
  | "failed";

export interface TxState {
  phase: TxPhase;
  method?: StellarInvocation["method"];
  hash?: string;
  /** Decoded contract return value, once known (simulated or confirmed). */
  returnValue?: string;
  error?: string;
  /** Phase at which a failure happened, so the UI can say where it stopped. */
  failedAt?: TxPhase;
}

const TRANSITIONS: Record<TxPhase, TxPhase[]> = {
  idle: ["building", "failed"],
  building: ["simulating", "failed"],
  simulating: ["simulated", "failed"],
  simulated: ["awaiting-signature", "failed"],
  "awaiting-signature": ["submitting", "failed"],
  submitting: ["submitted", "failed"],
  submitted: ["submitted", "confirmed", "failed"],
  confirmed: [],
  failed: [],
};

/** Guard the phase order; an out-of-order jump is a bug, not a state. */
export function canTransition(from: TxPhase, to: TxPhase): boolean {
  return TRANSITIONS[from].includes(to);
}

export function transition(state: TxState, patch: Partial<TxState> & { phase: TxPhase }): TxState {
  if (patch.phase !== state.phase && !canTransition(state.phase, patch.phase)) {
    throw new Error(`invalid Stellar tx transition ${state.phase} -> ${patch.phase}`);
  }
  return { ...state, ...patch };
}

/** Map a Soroban contract error (`Error(Contract, #9)`) to its policy name. */
export function contractErrorName(message: string): StellarPolicyErrorName | null {
  const m = message.match(/Error\(Contract,\s*#(\d+)\)/) ?? message.match(/#(\d+)\b/);
  if (!m) return null;
  const code = Number(m[1]);
  for (const [name, c] of Object.entries(StellarPolicyError)) {
    if (c === code) return name as StellarPolicyErrorName;
  }
  return null;
}

export function describeTxError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const name = contractErrorName(raw);
  return name ? `Contract rejected it: ${name}. (${raw})` : raw;
}

/** What a transport (RPC) must provide. XDR strings are opaque here. */
export interface StellarTransport {
  /** Build the unsigned invocation transaction for `source`. */
  build(inv: StellarInvocation, source: string): Promise<{ xdr: string }>;
  /** Simulate; on success return the assembled (still unsigned) XDR. */
  simulate(xdr: string): Promise<{ assembledXdr: string; returnValue?: string }>;
  /** Submit a signed envelope. Resolves once the RPC accepts it. */
  submit(signedXdr: string): Promise<{ hash: string }>;
  /**
   * Poll until final or attempts run out. `pending` means still submitted,
   * not failed and not confirmed.
   */
  poll(hash: string): Promise<
    | { status: "confirmed"; returnValue?: string }
    | { status: "failed"; error: string }
    | { status: "pending" }
  >;
}

/** What a signer (wallet) must provide. */
export interface StellarSigner {
  sign(xdr: string, opts: { networkPassphrase: string; address: string }): Promise<string>;
}

/**
 * Run build -> simulate -> sign -> submit -> poll, reporting every phase.
 * Never throws for an expected failure: the returned state says where it
 * stopped. A poll timeout returns phase "submitted" with the hash so the
 * caller can keep checking instead of guessing.
 */
export async function submitInvocation(args: {
  transport: StellarTransport;
  signer: StellarSigner;
  invocation: StellarInvocation;
  source: string;
  networkPassphrase: string;
  onState?: (s: TxState) => void;
}): Promise<TxState> {
  let state: TxState = { phase: "idle", method: args.invocation.method };
  const emit = (patch: Partial<TxState> & { phase: TxPhase }) => {
    state = transition(state, patch);
    args.onState?.(state);
    return state;
  };
  try {
    emit({ phase: "building" });
    const { xdr } = await args.transport.build(args.invocation, args.source);
    emit({ phase: "simulating" });
    const sim = await args.transport.simulate(xdr);
    emit({ phase: "simulated", returnValue: sim.returnValue });
    emit({ phase: "awaiting-signature" });
    const signed = await args.signer.sign(sim.assembledXdr, {
      networkPassphrase: args.networkPassphrase,
      address: args.source,
    });
    emit({ phase: "submitting" });
    const { hash } = await args.transport.submit(signed);
    emit({ phase: "submitted", hash });
    const final = await args.transport.poll(hash);
    if (final.status === "confirmed") {
      return emit({ phase: "confirmed", returnValue: final.returnValue ?? state.returnValue });
    }
    if (final.status === "failed") {
      return emit({ phase: "failed", failedAt: "submitted", error: describeTxError(final.error) });
    }
    return state; // still submitted; caller may poll again
  } catch (e) {
    return emit({
      phase: "failed",
      failedAt: state.phase,
      error: describeTxError(e),
    });
  }
}
