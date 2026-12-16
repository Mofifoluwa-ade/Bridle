import type { StellarPolicyErrorName } from "./mandate.ts";

/** Plain-language reason for each bridle_policy refusal, for owners rather than developers. */
const TEXT: Record<StellarPolicyErrorName, string> = {
  MandateNotFound: "there is no rule with that number.",
  InvalidCap: "the caps must be above zero, the per-payment cap no higher than the total cap, and the review threshold not negative.",
  InvalidExpiry: "the expiry must be in the future.",
  NoPayees: "add at least one approved payee.",
  TooManyPayees: "a rule can have at most 20 payees.",
  Revoked: "this rule was revoked.",
  Expired: "this rule has expired.",
  InvalidAmount: "the amount must be above zero.",
  OverPerTxCap: "it is above the per-payment cap.",
  OverTotalCap: "it would go over the rule's total cap.",
  PayeeNotAllowed: "that payee is not approved for this rule.",
  NeedsReview: "it is above the review threshold and needs your approval first.",
  NotOwner: "only the rule's owner can do this.",
  InsufficientEscrow: "this rule's escrow does not cover it. Deposit more first.",
  Paused: "Bridle has paused Stellar payments for now. You can still revoke a rule or withdraw its escrow.",
  NoPendingAdmin: "there is no admin hand-over waiting to be accepted.",
  Frozen: "a watcher froze payments on this rule for now. The owner can lift the freeze or revoke the rule.",
  NotWatcher: "only a watcher named on this rule can freeze it.",
  InvalidFee: "the fee must be 1% or less.",
  InvalidWatchers: "a rule can have at most 5 watchers, and a freeze must last between 1 minute and 7 days.",
};

export function stellarErrorText(name: StellarPolicyErrorName): string {
  const t = TEXT[name];
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : String(name);
}
