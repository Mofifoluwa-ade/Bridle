export type Chain = "Base" | "Solana" | "Near" | "Robinhood";
/** Chains whose addresses are 20-byte EVM addresses, compared without regard to letter case. */
export const isEvmChain = (c: Chain) => c === "Base" || c === "Robinhood";
export type MandateState = "Active" | "Revoked";
export type ProposalStatus =
  | "Rejected" | "Waiting" | "Ready" | "Flagged" | "Cancelled"
  | "Vetoed" | "Expired" | "Signing" | "Executed";

export type Mandate = {
  id: number;
  owner: string;
  agent: string;
  chains: Chain[];
  assets: string[];
  allowlist: { chain: Chain; address: string }[];
  per_tx_cap: string;
  daily_cap: string;
  cooling_threshold: string;
  challenge_window_s: number;
  bond: string;
  bond_posted: string;
  expires_at: string;
  state: MandateState;
  day_index: number;
  spent_today: string;
  created_at: string;
  pending_limits: {
    per_tx_cap: string; daily_cap: string; cooling_threshold: string;
    challenge_window_s: number; effective_at: string;
  } | null;
};

export type Proposal = {
  id: number;
  mandate_id: number;
  chain: Chain;
  asset: string;
  amount: string;
  recipient: string;
  status: ProposalStatus;
  reason: string | null;
  created_at: string;
  executable_at: string;
  flagger: string | null;
  flag_reason: string | null;
  flag_bond: string;
  tx_hash: string | null;
};

export type RegisteredAgent = { agent: string; mandate_id: number; chain: Chain; address: string; updated_at: string };
export type AgentPaymentDetails = { originating_agent: string; recipient_agent: string; purpose: string };
