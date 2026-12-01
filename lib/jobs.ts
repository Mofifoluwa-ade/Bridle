/** Ready-made starting points for a spending rule, named for what people want to do. Amounts are USDC on Base. */
export type Job = {
  id: string;
  title: string;
  blurb: string;
  perTx: string;
  daily: string;
  threshold: string;
  windowMin: string;
  days: string;
  recipients: number;
};

export const JOBS: readonly Job[] = [
  { id: "bills", title: "Pay my bills", blurb: "Rent, power, internet. A few fixed payees.", perTx: "150", daily: "300", threshold: "100", windowMin: "30", days: "30", recipients: 3 },
  { id: "subs", title: "Subscriptions and APIs", blurb: "Small, frequent payments to services.", perTx: "20", daily: "40", threshold: "15", windowMin: "10", days: "30", recipients: 5 },
  { id: "tips", title: "Tips and creators", blurb: "Tiny payments to people you support.", perTx: "5", daily: "25", threshold: "5", windowMin: "10", days: "14", recipients: 5 },
  { id: "allowance", title: "Allowance", blurb: "A steady amount for one person or purpose.", perTx: "10", daily: "15", threshold: "10", windowMin: "10", days: "30", recipients: 1 },
  { id: "team", title: "Team expenses", blurb: "Shared spending with a firm daily cap.", perTx: "100", daily: "300", threshold: "75", windowMin: "30", days: "30", recipients: 5 },
];
