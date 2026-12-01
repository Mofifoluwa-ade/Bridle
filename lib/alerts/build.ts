/** Turns a proposal into the alert an owner should see, or null when there is nothing to say. */
import type { WatcherAlert } from "./notifier.ts";

export type AlertProposal = {
  id: number;
  mandate_id: number;
  chain: string;
  asset: string;
  amount: string;
  recipient: string;
  status: string;
  executable_at: string;
  flagger?: string | null;
  flag_reason?: string | null;
  flag_bond?: string;
};

export function formatDecimals(raw: string, decimals = 6): string {
  try {
    const n = BigInt(raw);
    const div = BigInt(10) ** BigInt(decimals);
    const whole = n / div;
    const frac = (n % div).toString().padStart(decimals, "0").replace(/0+$/, "");
    return frac ? `${whole}.${frac}` : whole.toString();
  } catch {
    return raw;
  }
}

const amountText = (p: AlertProposal) => `${formatDecimals(p.amount, p.asset === "NEAR" ? 24 : 6)} ${p.asset}`;

/** A payment that is flagged, or held for review with time still on the clock. Anything else: null. */
export function buildProposalAlert(p: AlertProposal, nowMs: number, appUrl: string): WatcherAlert | null {
  const url = `${appUrl}/app/proposals/${p.id}`;
  if (p.status === "Flagged") {
    return {
      kind: "flagged_proposal",
      title: `Proposal #${p.id} Flagged by Watcher`,
      summary: `A watcher flagged a pending payment of ${amountText(p)} on Mandate #${p.mandate_id}. Action required by owner.`,
      mandateId: p.mandate_id,
      proposalId: p.id,
      details: {
        Flagger: p.flagger || "unknown",
        Reason: p.flag_reason || "No reason given",
        "Watcher Bond": `${p.flag_bond ? formatDecimals(p.flag_bond, 24) : "0"} NEAR`,
        Recipient: p.recipient,
        Chain: p.chain,
      },
      url,
      actions: [{ label: "Review report", url }],
      timestamp: nowMs,
    };
  }
  if (p.status === "Waiting") {
    const endsMs = Number(BigInt(p.executable_at) / 1_000_000n);
    if (endsMs <= nowMs) return null;
    return {
      kind: "waiting_proposal",
      title: `Payment Over Threshold Queued (#${p.id})`,
      summary: `An agent proposed ${amountText(p)} exceeding the pause threshold. Currently waiting in the review window.`,
      mandateId: p.mandate_id,
      proposalId: p.id,
      details: {
        Amount: amountText(p),
        Recipient: p.recipient,
        Chain: p.chain,
        "Review Window": `${Math.max(0, Math.round((endsMs - nowMs) / 60000))} min remaining`,
      },
      url,
      actions: [
        { label: "Approve", url: `${url}?do=approve` },
        { label: "Block", url: `${url}?do=block` },
      ],
      timestamp: nowMs,
    };
  }
  return null;
}
