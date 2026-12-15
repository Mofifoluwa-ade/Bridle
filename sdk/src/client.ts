import { Account, JsonRpcProvider, KeyPairSigner } from "near-api-js";
import { checkPayment, effectiveLimits, remainingToday, type Verdict } from "./policy.js";
import { isEvmChain, type Chain, type Mandate, type Proposal } from "./types.js";
import { decimalsOf, formatAmount, parseAmount } from "./units.js";

export type BridleOptions = {
  /** NEAR account the Bridle contract is deployed to, such as "bridle.testnet". */
  contract: string;
  /** NEAR RPC endpoint. Defaults to the public testnet RPC. */
  rpc?: string;
  /** The agent's NEAR account. Only needed for pay(). */
  agentAccount?: string;
  /** The agent's ed25519 key, "ed25519:...". Use a function-call key limited to propose_payment. Only needed for pay(). */
  agentKey?: string;
  /** Replace fetch, for tests or custom networking. */
  fetch?: typeof fetch;
};

export type PaymentRequest = {
  chain: Chain;
  /** A plain decimal in the asset, such as "18.50" USDC or "1.5" NEAR. Not smallest units. */
  amount: string;
  /** Must match an approved recipient. */
  recipient: string;
  /** Defaults to USDC on Base, USDG on Robinhood, and NEAR on Near. */
  asset?: string;
};

export type RuleSummary = {
  mandateId: number;
  state: Mandate["state"];
  owner: string;
  agent: string;
  chains: Chain[];
  unit: "USDC" | "USDG" | "USD" | "NEAR";
  /** All amounts below are decimal strings in `unit`. */
  perPaymentCap: string;
  dailyCap: string;
  remainingToday: string;
  reviewThreshold: string;
  reviewWindowSeconds: number;
  approvedRecipients: { chain: Chain; address: string }[];
  expiresAt: Date;
  raw: Mandate;
};

export type Check =
  | { outcome: "blocked"; rule: string; reason: string }
  | { outcome: "review"; reason: string; executableAt: Date }
  | { outcome: "ready"; reason: string };

/** Thrown for anything the SDK can explain: bad input, a missing key, a contract refusal. */
export class BridleError extends Error {}

const FINAL = new Set<Proposal["status"]>(["Rejected", "Cancelled", "Vetoed", "Expired", "Executed"]);
export const isFinal = (p: Proposal) => FINAL.has(p.status);

/** One plain sentence from a contract panic or RPC failure. */
function explain(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const m = raw.match(/Smart contract panicked: ([^"\\]+)/);
  if (m) return m[1].trim();
  return raw.length > 240 ? raw.slice(0, 240) + "…" : raw;
}

const unitOf = (m: Mandate): "USDC" | "USDG" | "USD" | "NEAR" => {
  if (m.chains.includes("Near")) return "NEAR";
  const hasBase = m.chains.includes("Base");
  const hasRobinhood = m.chains.includes("Robinhood");
  if (hasRobinhood && !hasBase) return "USDG";
  if (hasRobinhood && hasBase) return "USD";
  return "USDC";
};

export class Bridle {
  readonly contract: string;
  readonly rpc: string;
  private agentAccount?: string;
  private agentKey?: string;
  private f: typeof fetch;

  constructor(opts: BridleOptions) {
    if (!opts.contract?.trim()) throw new BridleError("contract is required, for example new Bridle({ contract: \"bridle.testnet\" }).");
    this.contract = opts.contract.trim();
    this.rpc = (opts.rpc ?? "https://test.rpc.fastnear.com").trim();
    this.agentAccount = opts.agentAccount?.trim() || undefined;
    this.agentKey = opts.agentKey?.trim() || undefined;
    this.f = opts.fetch ?? fetch;
  }

  private async rpcCall(method: string, params: unknown): Promise<any> {
    const res = await this.f(this.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: "bridle-sdk", method, params }),
    });
    if (!res.ok) throw new BridleError(`NEAR RPC returned ${res.status}`);
    const body: any = await res.json();
    if (body.error) {
      const msg = body.error.data ?? body.error.message ?? "RPC error";
      throw new BridleError(typeof msg === "string" ? msg : JSON.stringify(msg));
    }
    return body.result;
  }

  private async view<T>(method: string, args: Record<string, unknown> = {}): Promise<T> {
    const result = await this.rpcCall("query", {
      request_type: "call_function",
      finality: "optimistic",
      account_id: this.contract,
      method_name: method,
      args_base64: Buffer.from(JSON.stringify(args)).toString("base64"),
    });
    if (result?.error) throw new BridleError(String(result.error));
    return JSON.parse(Buffer.from(result.result).toString("utf8")) as T;
  }

  /** The chain's own clock, so day rollover and expiry match the contract. */
  private async nowNs(): Promise<bigint> {
    const block = await this.rpcCall("block", { finality: "optimistic" });
    return BigInt(block.header.timestamp_nanosec ?? block.header.timestamp);
  }

  private async mandate(id: number): Promise<Mandate> {
    const m = await this.view<Mandate | null>("get_mandate", { mandate_id: id });
    if (!m) throw new BridleError(`No rule with id ${id}.`);
    return m;
  }

  /** Read a rule: its limits, what is left today, and who may be paid. */
  async rule(id: number): Promise<RuleSummary> {
    const [m, now] = await Promise.all([this.mandate(id), this.nowNs()]);
    const unit = unitOf(m);
    const dec = decimalsOf(unit);
    const lim = effectiveLimits(m, now);
    return {
      mandateId: m.id,
      state: m.state,
      owner: m.owner,
      agent: m.agent,
      chains: m.chains,
      unit,
      perPaymentCap: formatAmount(lim.perTx, dec),
      dailyCap: formatAmount(lim.daily, dec),
      remainingToday: formatAmount(remainingToday(m, now), dec),
      reviewThreshold: formatAmount(lim.threshold, dec),
      reviewWindowSeconds: Number(lim.windowS),
      approvedRecipients: m.allowlist,
      expiresAt: new Date(Number(BigInt(m.expires_at) / 1_000_000n)),
      raw: m,
    };
  }

  /** The rules that name `account` (default: the configured agent) as the agent. */
  async rules(account?: string): Promise<RuleSummary[]> {
    const who = account ?? this.agentAccount;
    if (!who) throw new BridleError("Pass an account, or set agentAccount when creating the client.");
    const list = await this.view<Mandate[]>("list_mandates_for", { account_id: who, from: 0, limit: 100 });
    return Promise.all(list.filter((m) => m.agent === who).map((m) => this.rule(m.id)));
  }

  private normalise(req: PaymentRequest) {
    const defaultAsset = req.chain === "Near" ? "NEAR" : req.chain === "Robinhood" ? "USDG" : "USDC";
    const asset = (req.asset ?? defaultAsset).toUpperCase();
    const dec = decimalsOf(asset);
    const amount = parseAmount(req.amount, dec);
    if (amount === null) {
      throw new BridleError(`Amount "${req.amount}" is not valid. Use a plain decimal in ${asset}, such as ${asset === "NEAR" ? "1.5" : "18.50"} (up to ${dec} decimals).`);
    }
    const recipient = isEvmChain(req.chain) ? req.recipient.trim().toLowerCase() : req.recipient.trim();
    return { asset, amount, recipient };
  }

  /** Whether the contract's emergency pause is on. A contract without the pause reads as false. */
  async paused(): Promise<boolean> {
    try {
      return (await this.view<boolean>("is_paused")) === true;
    } catch {
      return false;
    }
  }

  /** Would this payment be allowed? A dry run that writes nothing on-chain. The contract has the final say. */
  async check(id: number, req: PaymentRequest): Promise<Check> {
    const { asset, amount, recipient } = this.normalise(req);
    const [m, now, paused] = await Promise.all([this.mandate(id), this.nowNs(), this.paused()]);
    if (paused) {
      return { outcome: "blocked", rule: "paused", reason: "Bridle is paused. Payments and new rules are on hold until the operators resume it" };
    }
    const v: Verdict = checkPayment(m, now, { chain: req.chain, asset, amount, recipient });
    if (v.outcome === "blocked") return { outcome: "blocked", rule: v.rule, reason: v.reason };
    if (v.outcome === "review") return { outcome: "review", reason: v.reason, executableAt: new Date(Number(v.executableAtNs / 1_000_000n)) };
    return { outcome: "ready", reason: v.reason };
  }

  /** Propose a payment as the agent. The contract accepts, holds or rejects it; a rejection is returned, not thrown. */
  async pay(id: number, req: PaymentRequest): Promise<Proposal> {
    if (!this.agentAccount || !this.agentKey) {
      throw new BridleError("pay() needs agentAccount and agentKey. Use a key limited to propose_payment on the Bridle contract. check() and the read methods work without one.");
    }
    const { asset, amount, recipient } = this.normalise(req);
    try {
      const signer = KeyPairSigner.fromSecretKey(this.agentKey as `ed25519:${string}`);
      const account = new Account(this.agentAccount, new JsonRpcProvider({ url: this.rpc }), signer);
      return (await account.callFunction<Proposal>({
        contractId: this.contract,
        methodName: "propose_payment",
        args: { mandate_id: id, chain: req.chain, asset, amount: amount.toString(), recipient },
        gas: 30_000_000_000_000n,
        deposit: 0n,
      })) as Proposal;
    } catch (e) {
      throw new BridleError(explain(e));
    }
  }

  async proposal(id: number): Promise<Proposal> {
    const p = await this.view<Proposal | null>("get_proposal", { proposal_id: id });
    if (!p) throw new BridleError(`No proposal with id ${id}.`);
    return p;
  }

  /** Newest first. */
  async proposals(mandateId: number, limit = 10): Promise<Proposal[]> {
    return this.view<Proposal[]>("list_proposals", { mandate_id: mandateId, from: 0, limit: Math.min(Math.max(limit, 1), 50) });
  }

  /**
   * Poll until a proposal is final (executed, rejected, cancelled, vetoed or expired) or the time runs out.
   * A proposal held for the owner's review stays "Waiting" until the owner or the timer decides.
   */
  async waitFor(proposalId: number, opts: { timeoutMs?: number; intervalMs?: number } = {}): Promise<Proposal> {
    const deadline = Date.now() + (opts.timeoutMs ?? 120_000);
    const every = opts.intervalMs ?? 3_000;
    for (;;) {
      const p = await this.proposal(proposalId);
      if (isFinal(p)) return p;
      if (Date.now() + every > deadline) return p;
      await new Promise((r) => setTimeout(r, every));
    }
  }
}
