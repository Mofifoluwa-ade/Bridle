import type { Rail } from "./rail.ts";

/**
 * Getting-started steps for the guide modal and the spotlight tour, one
 * list per chain. `go` must be a page the chain has (checked in
 * scripts/stellar-rail.test.mts).
 */
export type TourStep = {
  id: number;
  questNumber: string;
  targetId: string;
  fallbackTargetId?: string;
  title: string;
  description: string;
  actionText: string;
  route: string;
  /** Page the step's action button opens. */
  go?: string;
};

/** Getting-started steps on the NEAR chain. */
export const NEAR_TOUR_STEPS: TourStep[] = [
  {
    id: 1,
    questNumber: "STEP 1",
    targetId: "tour-wallet-btn",
    title: "Connect your wallet",
    description:
      "Connect your NEAR wallet, or sign in with a passkey if you backed up an account with one, to manage your spending rules and approve payments for your AI agent.",
    actionText: "Connect wallet",
    route: "/app",
  },
  {
    id: 2,
    questNumber: "STEP 2",
    targetId: "tour-new-mandate-btn",
    fallbackTargetId: "tour-nav-new-mandate",
    title: "Create spending rules",
    description:
      "Set daily limits, max payment amounts, and who your agent can pay. Your agent can never spend more than this.",
    actionText: "New rule",
    route: "/app",
    go: "/app/mandates/new",
  },
  {
    id: 3,
    questNumber: "STEP 3",
    targetId: "tour-nav-agent",
    fallbackTargetId: "tour-nav-agent",
    title: "Check agent addresses",
    description:
      "See the multi-chain addresses your agent uses to send payments on Base without touching private keys.",
    actionText: "View agent",
    route: "/app",
    go: "/app/agent",
  },
  {
    id: 4,
    questNumber: "STEP 4",
    targetId: "tour-stress-test-btn",
    fallbackTargetId: "tour-nav-dashboard",
    title: "Send a test payment",
    description:
      "Try sending a test payment to see how your rules automatically approve or block requests in real time.",
    actionText: "Test payment",
    route: "/app",
    go: "/app/agent",
  },
];

/** Getting-started steps on the Stellar chain (bridle_policy on Soroban testnet). */
export const STELLAR_TOUR_STEPS: TourStep[] = [
  {
    id: 1,
    questNumber: "STEP 1",
    targetId: "tour-wallet-btn",
    title: "Connect a Stellar wallet",
    description:
      "Connect any Stellar wallet on testnet: Varial (Freighter), xBull, Lobstr, Albedo and more, or sign in with a passkey if you backed up an account with one. You approve every rule change yourself; Bridle never holds your keys.",
    actionText: "Connect wallet",
    route: "/app",
  },
  {
    id: 2,
    questNumber: "STEP 2",
    targetId: "tour-new-mandate-btn",
    fallbackTargetId: "tour-nav-new-mandate",
    title: "Create a spending rule",
    description:
      "Set your agent's Stellar address, who it can pay, a per-payment cap, a total cap, an expiry and a review threshold. The Soroban contract enforces them.",
    actionText: "New rule",
    route: "/app",
    go: "/app/mandates/new",
  },
  {
    id: 3,
    questNumber: "STEP 3",
    targetId: "tour-nav-mandates",
    fallbackTargetId: "tour-nav-mandates",
    title: "Fund the rule's escrow",
    description:
      "Deposit test XLM into that rule's own escrow from Manage. The agent can only pay out of it, and you can withdraw what is left.",
    actionText: "Open rules",
    route: "/app",
    go: "/app/mandates",
  },
  {
    id: 4,
    questNumber: "STEP 4",
    targetId: "tour-nav-agent",
    fallbackTargetId: "tour-nav-dashboard",
    title: "Test your agent",
    description:
      "Check a payment against the rule and see whether the contract would pay it, hold it for your approval or block it. Checking signs nothing.",
    actionText: "Test payment",
    route: "/app",
    go: "/app/agent",
  },
];

export function tourStepsFor(rail: Rail): TourStep[] {
  return rail === "stellar" ? STELLAR_TOUR_STEPS : NEAR_TOUR_STEPS;
}

