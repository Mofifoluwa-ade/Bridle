#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Account, JsonRpcProvider, KeyPairSigner } from "near-api-js";
import { z } from "zod";
import { loadConfig, loadStellarConfig, type Config } from "./config.js";
import { chainTimeNs, view, viewOn } from "./rpc.js";
import * as lk from "./links.js";
import * as t from "./tools.js";
import * as st from "./stellar.js";
import { makeStellarDeps } from "./stellarRpc.js";
import { Keypair } from "@stellar/stellar-sdk";
import type { Proposal } from "./types.js";

const stellarCfg = loadStellarConfig();
// A Stellar-only agent may leave BRIDLE_CONTRACT unset; then only the Stellar tools are offered.
let cfg: Config | null = null;
try {
  cfg = loadConfig();
} catch (e) {
  if (!stellarCfg.configured) throw e;
}
const stellar = makeStellarDeps({ contract: stellarCfg.contract, rpc: stellarCfg.rpc, secret: stellarCfg.secret });

const deps: t.Deps | null = cfg && {
  cfg,
  view: (method, args) => view(cfg!, method, args),
  now: () => chainTimeNs(cfg!),
  propose: async (args) => {
    // Built only when a call is made, so read-only use never touches the key.
    const signer = KeyPairSigner.fromSecretKey(cfg!.agentKey as `ed25519:${string}`);
    const account = new Account(cfg!.agentAccount!, new JsonRpcProvider({ url: cfg!.rpc }), signer);
    const out = await account.callFunction<Proposal>({
      contractId: cfg!.contractId,
      methodName: "propose_payment",
      args,
      gas: 30_000_000_000_000n,
      deposit: 0n,
    });
    return out as Proposal;
  },
  proposeAgent: async (args) => {
    const signer = KeyPairSigner.fromSecretKey(cfg!.agentKey as `ed25519:${string}`);
    const account = new Account(cfg!.agentAccount!, new JsonRpcProvider({ url: cfg!.rpc }), signer);
    const out = await account.callFunction<Proposal>({
      contractId: cfg!.contractId,
      methodName: "propose_agent_payment",
      args,
      gas: 30_000_000_000_000n,
      deposit: 0n,
    });
    return out as Proposal;
  },
};

// Claim links are read-only and work with or without BRIDLE_CONTRACT.
const nearRpc = cfg?.rpc ?? (process.env.BRIDLE_RPC ?? "https://test.rpc.fastnear.com").trim();
const links: lk.LinksDeps = {
  viewOn: (account, method, args) => viewOn(nearRpc, account, method, args),
  linksContract: (process.env.BRIDLE_LINKS_CONTRACT ?? "").trim() || lk.LINKS_CONTRACT,
  rulesContract: cfg?.contractId,
  horizon: (process.env.BRIDLE_STELLAR_HORIZON ?? "").trim() || "https://horizon-testnet.stellar.org",
  stellarPublicKey: (secret) => Keypair.fromSecret(secret).publicKey(),
};

const server = new McpServer(
  { name: "bridle", version: "0.1.0" },
  {
    instructions:
      "Bridle bounds what you may spend. A mandate set by your owner lists the chains, the approved recipients and the caps. " +
      "Call list_mandates to find your mandate, get_mandate to read the limits, and check_payment before propose_payment. " +
      "For a registered agent recipient, call check_agent_payment before propose_agent_payment. A recipient registration only resolves an address; the payer's own allowlist and mandate limits still govern it. " +
      "If a payment is blocked, do not retry it with a different amount or address to get around the rule; tell your owner instead. " +
      "You cannot change a mandate or register recipient addresses, and there is deliberately no tool for those owner actions. Amounts are decimals in the mandate's asset: USDC for Base, for example 18.50, USDG for Robinhood, or NEAR for the Near chain, for example 1.5. " +
      "On Stellar the same idea is a rule: call stellar_get_rule, then stellar_check_payment, then stellar_pay. Stellar amounts are XLM, for example 2.5. " +
      "Claim links are read-only for you, on NEAR and Stellar: get_claim_link says what happened to a link, list_claim_links lists an account's links. You cannot make or cancel one.",
  },
);

const mandateId = z.number().int().nonnegative().describe("The mandate id, from list_mandates");
const payment = {
  mandate_id: mandateId,
  chain: z.enum(["Base", "Robinhood", "Near"]).describe("Destination chain. Base is Base Sepolia (USDC), Robinhood is Robinhood Chain testnet (USDG), Near pays native NEAR to a NEAR account"),
  asset: z.string().optional().describe("Asset symbol: USDC on Base, USDG on Robinhood, NEAR on Near. Defaults to the chain's asset"),
  amount: z.string().describe("Decimal amount in the asset, for example 18.50 USDC or 1.5 NEAR. Not smallest units"),
  recipient: z.string().describe("Destination address. Must match an approved recipient"),
};
const agentPayment = {
  mandate_id: mandateId,
  recipient_agent: z.string().describe("Registered recipient agent account, for example service-b.testnet"),
  chain: z.enum(["Base", "Robinhood", "Near"]).describe("Destination chain registered by the recipient agent's mandate owner"),
  asset: z.string().optional().describe("Asset symbol: USDC on Base, USDG on Robinhood, NEAR on Near"),
  amount: z.string().describe("Decimal amount in the asset, for example 18.50 USDC or 1.5 NEAR"),
  purpose: z.string().min(1).describe("Why the payment is being made (up to 256 printable bytes); recorded with the proposal"),
};

async function run(fn: () => Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await fn(), null, 2) }] };
  } catch (e) {
    const message = e instanceof t.ToolError ? e.message : t.explain(e);
    return { isError: true, content: [{ type: "text" as const, text: message }] };
  }
}

async function runLinks(fn: () => Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await fn(), null, 2) }] };
  } catch (e) {
    const message = e instanceof lk.LinkToolError ? e.message : t.explain(e);
    return { isError: true, content: [{ type: "text" as const, text: message }] };
  }
}

async function runStellar(fn: () => Promise<unknown>) {
  try {
    return { content: [{ type: "text" as const, text: JSON.stringify(await fn(), null, 2) }] };
  } catch (e) {
    const message = e instanceof st.StellarToolError ? e.message : st.explainStellar(e);
    return { isError: true, content: [{ type: "text" as const, text: message }] };
  }
}

const READ = { readOnlyHint: true, destructiveHint: false, openWorldHint: true } as const;

if (deps) {
server.registerTool("list_mandates", {
  title: "List my mandates",
  description: "Find the spending mandates that name you as the agent. Start here to get your mandate id. Uses BRIDLE_AGENT_ACCOUNT unless account_id is given.",
  inputSchema: { account_id: z.string().optional().describe("A NEAR account. Defaults to the configured agent account") },
  annotations: READ,
}, (a) => run(() => t.listMandates(deps!, a)));

server.registerTool("get_mandate", {
  title: "Read a mandate",
  description: "Read the limits that govern you: per-payment cap, daily cap and what is left today, the review threshold, and the approved recipients.",
  inputSchema: { mandate_id: mandateId },
  annotations: READ,
}, (a) => run(() => t.getMandate(deps!, a)));

server.registerTool("check_payment", {
  title: "Check a payment (dry run)",
  description: "Ask whether a payment would be allowed, held for the owner's review, or blocked, and which rule decides. Sends nothing and leaves no record. Prefer this before propose_payment, because a blocked proposal is recorded on-chain for the owner to see.",
  inputSchema: payment,
  annotations: READ,
}, (a) => run(() => t.checkPaymentTool(deps!, a)));

server.registerTool("propose_payment", {
  title: "Propose a payment",
  description: "Create an on-chain payment proposal (USDC on Base, USDG on Robinhood Chain, or native NEAR on the Near chain). The contract may block it, hold it for owner review, or clear it. This call does not itself broadcast a destination transfer, but a cleared proposal may later be executed by the configured executor under the mandate. This is a state-changing action: call it only when the user explicitly asks to propose the payment. Needs BRIDLE_AGENT_ACCOUNT and BRIDLE_AGENT_KEY. Never resend a blocked or waiting payment.",
  inputSchema: payment,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, (a) => run(() => t.proposePayment(deps!, a)));

server.registerTool("check_agent_payment", {
  title: "Check an agent payment (dry run)",
  description: "Resolve a registered recipient agent, then check the payer's own mandate, allowlist, limits, and review rule. Sends nothing and creates no record.",
  inputSchema: agentPayment,
  annotations: READ,
}, (a) => run(() => t.checkAgentPayment(deps!, a)));

server.registerTool("propose_agent_payment", {
  title: "Propose a payment to an agent",
  description: "Propose a direct payment to another registered agent. The destination must still be on this payer mandate's allowlist, and this mandate's caps, review window, expiry and revocation apply. Records the purpose. It does not grant the recipient any spending authority. Requires an agent function-call key restricted to propose_agent_payment.",
  inputSchema: agentPayment,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, (a) => run(() => t.proposeAgentPayment(deps!, a)));

server.registerTool("get_proposal", {
  title: "Read a proposal",
  description: "Check where a proposal stands: blocked, waiting for the owner, flagged, vetoed, cleared or executed.",
  inputSchema: { proposal_id: z.number().int().nonnegative().describe("The proposal id returned by propose_payment") },
  annotations: READ,
}, (a) => run(() => t.getProposal(deps!, a)));

server.registerTool("get_supported_networks", {
  title: "List supported networks",
  description: "List live testnet payment networks and assets, plus planned networks that are not yet payable.",
  inputSchema: {}, annotations: READ,
}, () => run(() => t.getSupportedNetworks(deps!)));

server.registerTool("get_agent_status", {
  title: "Read agent status",
  description: "Show this agent's account, whether an agent key is configured, mandate counts and fixed permission boundaries. Never returns keys.",
  inputSchema: {}, annotations: READ,
}, () => run(() => t.getAgentStatus(deps!)));

server.registerTool("get_payment_receipt", {
  title: "Get a payment receipt",
  description: "Return the destination transaction hash and explorer link for an executed proposal, or explain why no receipt is available yet.",
  inputSchema: { proposal_id: z.number().int().nonnegative().describe("The proposal id returned by propose_payment") },
  annotations: READ,
}, (a) => run(() => t.getPaymentReceipt(deps!, a)));

server.registerTool("list_proposals", {
  title: "List recent proposals",
  description: "Recent proposals for a mandate, newest first, with each one's status and reason.",
  inputSchema: { mandate_id: mandateId, limit: z.number().int().min(1).max(50).optional().describe("How many to return. Default 10") },
  annotations: READ,
}, (a) => run(() => t.listProposals(deps!, a)));
}

const stellarRule = z.number().int().nonnegative().describe("The Stellar rule number, shown on the rule in the Bridle app");
const stellarPayment = {
  rule_id: stellarRule,
  payee: z.string().describe("The Stellar account to pay (G..., 56 characters). Must be an approved payee"),
  amount: z.string().describe("Decimal amount in XLM, for example 2.5. Not stroops"),
};

server.registerTool("stellar_get_rule", {
  title: "Read a Stellar rule",
  description: "Read the limits of a Bridle rule on Stellar: per-payment cap, total cap and what is left, escrow, review threshold, approved payees, expiry and any freeze.",
  inputSchema: { rule_id: stellarRule },
  annotations: READ,
}, (a) => runStellar(() => st.stellarGetRule(stellar, a)));

server.registerTool("stellar_check_payment", {
  title: "Check a Stellar payment (dry run)",
  description: "Ask whether an XLM payment under a Stellar rule would be paid now, need the owner's approval first, or be blocked, and which rule decides. Sends nothing.",
  inputSchema: stellarPayment,
  annotations: READ,
}, (a) => runStellar(() => st.stellarCheckPayment(stellar, a)));

server.registerTool("stellar_pay", {
  title: "Pay under a Stellar rule",
  description: "Pay XLM from a Stellar rule's escrow to an approved payee. The contract checks every limit and pays in the same transaction, so this moves money. Call it only when the user explicitly asks to pay. Needs BRIDLE_STELLAR_AGENT_SECRET. Never resend a blocked payment with a different amount or payee to get around the rule.",
  inputSchema: stellarPayment,
  annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
}, (a) => runStellar(() => st.stellarPay(stellar, a)));

server.registerTool("get_claim_link", {
  title: "Check a claim link",
  description: "Say what happened to a claim link on NEAR or Stellar: waiting, claimed (and by whom), taken back, expired or failed, with the amount and times. Takes the link, its secret, or its public key (a Stellar link account G…); only the public key is looked up, the secret is never sent. Read-only.",
  inputSchema: { link: z.string().describe("The claim link (…/claim#ed25519:… on NEAR, …/claim?chain=stellar#S… on Stellar), its secret key, or its public key") },
  annotations: READ,
}, (a) => runLinks(() => lk.getClaimLink(links, a)));

server.registerTool("list_claim_links", {
  title: "List claim links",
  description: "The claim links an account has made, newest first, with what happened to each: a NEAR account name or a Stellar address (G…). On NEAR this includes links made before claim links moved to their own contract. Read-only.",
  inputSchema: {
    sender: z.string().describe("The NEAR account or Stellar address (G…) that made the links"),
    limit: z.number().int().min(1).max(100).optional().describe("How many to return. Default 20"),
  },
  annotations: READ,
}, (a) => runLinks(() => lk.listClaimLinks(links, a)));

await server.connect(new StdioServerTransport());
console.error(
  `bridle-mcp ready · ${cfg ? `contract ${cfg.contractId} · ${cfg.agentAccount ? "agent " + cfg.agentAccount : "read-only (no agent account)"}` : "NEAR off (BRIDLE_CONTRACT not set)"}` +
    ` · Stellar ${stellar.contract} · ${stellar.agent ? "agent " + stellar.agent : "read-only"}`,
);
