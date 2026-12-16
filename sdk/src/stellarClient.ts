import {
  checkStellarPayment, formatXlm, parseXlm, STELLAR_TESTNET, StellarToolError,
  stellarCheckPayment, stellarGetRule, stellarPay, type StellarDeps, type StellarRule,
} from "./stellar.js";
import { makeStellarDeps } from "./stellarRpc.js";

export type BridleStellarOptions = {
  /** The bridle_policy contract (C...). Defaults to Bridle's testnet contract. */
  contract?: string;
  /** Soroban RPC endpoint. Defaults to the public testnet RPC. */
  rpc?: string;
  /** Network passphrase. Defaults to testnet. */
  passphrase?: string;
  /** The agent's secret seed (S...). Only needed for pay(). Keep it out of source control. */
  agentSecret?: string;
  /** Replace the network layer, for tests. */
  deps?: StellarDeps;
};

/**
 * Bridle on Stellar for an agent: read a rule, dry-run a payment, pay. Amounts are XLM decimals
 * such as "2.5". The contract enforces every limit; check() only mirrors it so you can ask first.
 */
export class BridleStellar {
  readonly deps: StellarDeps;

  constructor(opts: BridleStellarOptions = {}) {
    this.deps = opts.deps ?? makeStellarDeps({ contract: opts.contract, rpc: opts.rpc, passphrase: opts.passphrase, secret: opts.agentSecret ?? null });
  }

  /** The agent's public account, when a secret was given. */
  get agent(): string | null {
    return this.deps.agent;
  }

  /** Raw rule, amounts in stroops. Null when it does not exist. */
  rule(ruleId: number): Promise<StellarRule | null> {
    return this.deps.read(ruleId);
  }

  /** A readable summary of a rule's limits, amounts in XLM. */
  summary(ruleId: number) {
    return stellarGetRule(this.deps, { rule_id: ruleId });
  }

  /** Dry run: "allowed", "review" (owner must approve first) or "blocked", with the reason. Sends nothing. */
  check(ruleId: number, payee: string, amount: string) {
    return stellarCheckPayment(this.deps, { rule_id: ruleId, payee, amount });
  }

  /** Pay XLM from the rule's escrow. Throws before sending when the payment would be blocked. */
  pay(ruleId: number, payee: string, amount: string) {
    return stellarPay(this.deps, { rule_id: ruleId, payee, amount });
  }
}

export { checkStellarPayment, formatXlm, parseXlm, STELLAR_TESTNET, StellarToolError };
export type { StellarDeps, StellarRule };
