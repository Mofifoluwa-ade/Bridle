// The read-only Bridle connector (https://<host>/mcp/read). It can look things up and nothing else:
// no tool prepares, signs or sends a transaction, and its sign-in carries only an account name, never a key.

/** The only tools the read-only connector serves. Anything else is refused as an unknown tool. */
export const READ_TOOL_NAMES = [
  "list_mandates",
  "get_mandate",
  "list_proposals",
  "get_proposal",
  "get_payment_receipt",
  "get_supported_networks",
  "get_claim_link",
  "list_claim_links",
] as const;

export type ReadToolName = (typeof READ_TOOL_NAMES)[number];

export const isReadTool = (name: unknown): name is ReadToolName =>
  typeof name === "string" && (READ_TOOL_NAMES as readonly string[]).includes(name);

export const READ_INSTRUCTIONS =
  "This is the read-only Bridle connector. It shows the spending rules an account owns or is named in, the payments made under them, receipts, and claim links on NEAR and Stellar. " +
  "It cannot move money, sign anything, or change a rule, and there are no tools for that. If the user asks you to pay, send, or change a rule, say this connector only reads and that they do it in Bridle themselves. " +
  "Call list_mandates first to find the rules for the signed-in account (NEAR rules only; for a Stellar account, use list_claim_links), then get_mandate for limits, list_proposals for recent payments, and get_payment_receipt for a finished one. " +
  "This is testnet: amounts have no real value. Be brief. Never paste a long account id on its own line; shorten it (first 8 and last 6 characters) unless asked.";

type Tool = { name: string; title?: string; description: string; inputSchema: unknown; annotations?: unknown };

const READ_ANN = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const OVERRIDES: Partial<Record<ReadToolName, Partial<Tool>>> = {
  list_mandates: {
    title: "List rules",
    description: "The spending rules (mandates) an account owns or is named in as the agent, with each rule's state and limits in one line. Defaults to the signed-in account.",
    inputSchema: { type: "object", properties: { account_id: { type: "string", description: "A NEAR account. Defaults to the signed-in account" } } },
  },
  get_mandate: {
    description: "Read one rule: per-payment cap, daily cap and what is left today, the review threshold, and the approved recipients.",
  },
  get_proposal: {
    description: "Read one payment under a rule: blocked, waiting for the owner, flagged, vetoed, cleared or executed, with the reason.",
    inputSchema: { type: "object", properties: { proposal_id: { type: "integer", minimum: 0, description: "The payment id, from list_proposals" } }, required: ["proposal_id"] },
  },
  list_proposals: {
    title: "List recent payments",
    description: "Recent payments under a rule, newest first, with each one's status and reason.",
  },
  get_payment_receipt: {
    description: "For a finished payment: the destination transaction hash and an explorer link.",
  },
  get_supported_networks: {
    description: "The testnet networks and assets Bridle rules cover, and the chains that are planned.",
  },
};

/** The read-only tool list, built from the full list so shared schemas stay in step. */
export function readOnlyTools(all: readonly Tool[]): Tool[] {
  return READ_TOOL_NAMES.map((name) => {
    const base = all.find((t) => t.name === name);
    if (!base) throw new Error(`Missing tool definition: ${name}`);
    return { ...base, ...OVERRIDES[name], annotations: READ_ANN };
  });
}

/** Rules an account owns or is the agent of. */
export function rulesFor<M extends { owner: string; agent: string }>(list: readonly M[], account: string): M[] {
  return list.filter((m) => m.owner === account || m.agent === account);
}

/** A NEAR account name or a Stellar address. Only names; a read-only sign-in never holds a key. */
export function readAccountOk(a: unknown): a is string {
  if (typeof a !== "string" || a.length < 2 || a.length > 64) return false;
  return /^[0-9a-z]([0-9a-z._-]*[0-9a-z])?$/.test(a) || /^G[A-Z2-7]{55}$/.test(a);
}
