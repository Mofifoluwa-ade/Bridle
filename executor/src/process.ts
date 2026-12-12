// One pass over one proposal. All I/O is injected so the logic can be tested without a network.
import { assemble } from "./signature.js";
import type { Proposal, SigningRecord } from "./types.js";

/** The EVM chains the executor can broadcast to. Everything else is left alone. */
export type EvmChainName = "Base" | "Robinhood";
export const isEvmChain = (c: string): c is EvmChainName => c === "Base" || c === "Robinhood";

export type Fees = { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; gasLimit: bigint };

/**
 * Per-(chain, mandate address) EVM nonce reservations (audit M3).
 *
 * The pending transaction count does not move until a transaction reaches the mempool, so two
 * proposals for the same mandate processed before either broadcasts would both be signed with
 * the same nonce and only one could ever mine. This allocator serialises signature requests
 * per mandate address and remembers every nonce that produced a stored signing record, so the
 * next request starts above it even while the earlier transaction is still unbroadcast.
 *
 * A nonce is only consumed when a signing record actually exists afterwards: if the signer
 * never answers (the contract frees the slot) or the request fails before storing a record,
 * the nonce stays available instead of leaving a gap no later transaction can mine past.
 *
 * Restart safety comes from `observe`: seed it with the nonce of every existing signing
 * record (the index pass does this before processing) and a signed-but-unbroadcast
 * transaction's nonce will not be handed out again. It cannot stop a second executor
 * instance running at the same time; run one instance (see README).
 */
export class NonceReservations {
  /** Next nonce to hand out per key, once one has been reserved or observed. */
  private next = new Map<string, number>();
  /** Per-key promise chain serialising allocations. */
  private tails = new Map<string, Promise<unknown>>();

  private key(chain: EvmChainName, address: `0x${string}`): string {
    return `${chain}:${address.toLowerCase()}`;
  }

  /** Record that `nonce` is already committed to a stored signing record for this address. */
  observe(chain: EvmChainName, address: `0x${string}`, nonce: number): void {
    const k = this.key(chain, address);
    const cur = this.next.get(k);
    if (cur === undefined || nonce + 1 > cur) this.next.set(k, nonce + 1);
  }

  /**
   * Allocate a nonce and run `use` with it, serialised per (chain, address).
   * The nonce is max(pending count, highest reserved/observed + 1). It is consumed
   * only if `use` resolves to a non-null signing record; a null result or a throw
   * leaves it available for the next proposal.
   */
  async allocate(
    chain: EvmChainName,
    address: `0x${string}`,
    pending: () => Promise<number>,
    use: (nonce: number) => Promise<SigningRecord | null>,
  ): Promise<SigningRecord | null> {
    const k = this.key(chain, address);
    const run = async (): Promise<SigningRecord | null> => {
      const reserved = this.next.get(k);
      const nonce = Math.max(await pending(), reserved ?? 0);
      const rec = await use(nonce);
      if (rec) this.next.set(k, Math.max(this.next.get(k) ?? 0, nonce + 1));
      return rec;
    };
    const prev = this.tails.get(k) ?? Promise.resolve();
    const result = prev.then(run, run);
    // Keep the chain alive without leaking rejections into later allocations.
    this.tails.set(k, result.then(() => {}, () => {}));
    return result;
  }
}

export type Deps = {
  mandateAddress(mandateId: number): `0x${string}`;
  getSigning(proposalId: number): Promise<SigningRecord | null>;
  nextNonce(chain: EvmChainName, address: `0x${string}`): Promise<number>;
  fees(chain: EvmChainName): Promise<Fees>;
  requestSignature(proposalId: number, nonce: number, fees: Fees): Promise<void>;
  broadcast(chain: EvmChainName, raw: `0x${string}`): Promise<void>;
  /** "success" | "reverted" | "pending" after waiting a bounded time. */
  receipt(chain: EvmChainName, hash: `0x${string}`): Promise<"success" | "reverted" | "pending">;
  reportExecution(proposalId: number, hash: string): Promise<void>;
  reportFailure(proposalId: number, reason: string): Promise<void>;
  log(msg: string): void;
  /** Shared across every proposal this process handles; see NonceReservations. */
  nonces: NonceReservations;
};

export type Outcome = "skipped" | "requested" | "waiting" | "reported" | "failed" | "error";

export async function processProposal(p: Proposal, d: Deps): Promise<Outcome> {
  if (p.status !== "Signing") return "skipped";
  if (!isEvmChain(p.chain)) {
    d.log(`#${p.id}: ${p.chain} signing is not built; leaving it to time out`);
    return "skipped";
  }
  const chain = p.chain;
  const from = d.mandateAddress(p.mandate_id);
  let rec = await d.getSigning(p.id);
  if (rec) d.nonces.observe(chain, from, rec.nonce);

  if (!rec) {
    rec = await d.nonces.allocate(chain, from, () => d.nextNonce(chain, from), async (nonce) => {
      const fees = await d.fees(chain);
      d.log(`#${p.id}: requesting signature (nonce ${nonce}) for ${from}`);
      try {
        await d.requestSignature(p.id, nonce, fees);
      } catch (e) {
        // The request may have stored a record before failing (e.g. a timed-out NEAR call).
        // If it did, that nonce is committed and must not be handed out again.
        const stored = await d.getSigning(p.id).catch(() => null);
        if (stored) return stored;
        throw e;
      }
      return d.getSigning(p.id);
    });
    if (!rec) {
      d.log(`#${p.id}: the signer did not answer; will retry`);
      return "requested";
    }
  }
  if (rec.state !== "Signed" || rec.r == null || rec.s == null || rec.recovery_id == null) {
    d.log(`#${p.id}: signature still pending`);
    return "waiting";
  }

  let tx;
  try {
    tx = await assemble(rec.unsigned_tx, { r: rec.r, s: rec.s, recovery_id: rec.recovery_id }, from);
  } catch (e) {
    d.log(`#${p.id}: ${(e as Error).message}`);
    return "error"; // never broadcast, never report success; the proposal times out normally
  }
  await d.broadcast(chain, tx.raw);
  d.log(`#${p.id}: broadcast ${tx.hash}`);
  const status = await d.receipt(chain, tx.hash);
  if (status === "success") {
    await d.reportExecution(p.id, tx.hash);
    return "reported";
  }
  if (status === "reverted") {
    await d.reportFailure(p.id, `${chain} transaction reverted: ${tx.hash}`);
    return "failed";
  }
  d.log(`#${p.id}: no receipt yet; will check again`);
  return "waiting";
}
