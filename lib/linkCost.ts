/**
 * What making a NEAR claim link costs, and where it goes. One plan feeds both the cost shown on the
 * page and the transaction that is sent, so the two cannot disagree. This matters most for passkey
 * accounts, which sign on the page with no wallet screen to show the real deposit.
 */

/** The legacy linkdrop contract keeps 1 NEAR of every deposit to pay for the claim. */
export const LEGACY_LINKDROP_FEE = BigInt("1000000000000000000000000");
/** Kept per link for storage and the link key's gas. Must equal LINK_OVERHEAD in the links contract and CLAIM_OVERHEAD in the rules contract. */
export const CLAIM_OVERHEAD = BigInt("10000000000000000000000");

export type LinkRoute = {
  /** links: the links contract. rules: the rules contract. legacy: NEAR's `testnet` linkdrop. */
  kind: "links" | "rules" | "legacy";
  /** Kept on top of the amount for storage and the claim's gas. */
  overhead: bigint;
  /** Bridle's claim fee, attached on top. Zero when there is none. */
  claimFee: bigint;
};

export type RouteFacts = {
  linksReady: boolean;
  linksClaimFee?: bigint;
  /** The rules contract predates fees, so links go straight to the legacy linkdrop. */
  rulesLegacy?: boolean;
  rulesClaimFee?: bigint;
  /** The rules contract keeps its own claim links instead of forwarding to the legacy linkdrop. */
  rulesOwnClaims?: boolean;
};

/** Pick where a new link goes and what it costs, from facts read on chain. */
export function linkRoute(f: RouteFacts): LinkRoute {
  if (f.linksReady) return { kind: "links", overhead: CLAIM_OVERHEAD, claimFee: f.linksClaimFee ?? BigInt(0) };
  if (f.rulesLegacy) return { kind: "legacy", overhead: LEGACY_LINKDROP_FEE, claimFee: BigInt(0) };
  return {
    kind: "rules",
    overhead: f.rulesOwnClaims ? CLAIM_OVERHEAD : LEGACY_LINKDROP_FEE,
    claimFee: f.rulesClaimFee ?? BigInt(0),
  };
}

/** Everything attached to the transaction. */
export const linkDeposit = (r: LinkRoute, amount: bigint) => amount + r.overhead + r.claimFee;

/** True when two plans would attach different amounts. */
export const sameCost = (a: LinkRoute, b: LinkRoute) => a.kind === b.kind && a.overhead === b.overhead && a.claimFee === b.claimFee;
