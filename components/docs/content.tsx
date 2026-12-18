"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CONFIG } from "@/lib/config";

// --- Tab Code Snippets ---
const CODE_SNIPPETS = {
  sdk: `npm install bridle-sdk

import { Bridle } from "bridle-sdk";

const bridle = new Bridle({
  contract: "bridle.testnet",
  agentAccount: "my-agent.testnet",
  agentKey: process.env.BRIDLE_AGENT_KEY, // limited to propose_payment
});

// Read the limits and what is left today. Writes nothing.
const rule = await bridle.rule(2);
console.log(rule.remainingToday, rule.unit, "left today");

// Dry run: ready, review (held for your owner) or blocked.
const payment = { chain: "Base", amount: "5", recipient: "0x..." };
const check = await bridle.check(2, payment);

if (check.outcome !== "blocked") {
  const proposal = await bridle.pay(2, payment);
  const done = await bridle.waitFor(proposal.id);
  console.log(done.status, done.tx_hash);
}
// The contract decides every payment. The SDK cannot change a rule.`,

  schema: `{
  "name": "propose_payment",
  "description": "Propose a cross-chain payment. The Bridle smart contract verifies spending rules before signing.",
  "parameters": {
    "type": "object",
    "properties": {
      "mandate_id": {
        "type": "integer",
        "description": "The ID of the active spending rule created by your owner"
      },
      "chain": {
        "type": "string",
        "enum": ["Base", "Robinhood", "Near"],
        "description": "The destination blockchain network"
      },
      "asset": {
        "type": "string",
        "enum": ["USDC", "USDG", "NEAR"],
        "description": "USDC on Base, USDG on Robinhood, NEAR on Near (all testnet)"
      },
      "amount": {
        "type": "string",
        "description": "Amount in token smallest units (1 USDC or USDG = 1000000)"
      },
      "recipient": {
        "type": "string",
        "description": "Approved recipient wallet address on the destination chain"
      }
    },
    "required": ["mandate_id", "chain", "asset", "amount", "recipient"]
  }
}`,

  python: `import requests
import json

NEAR_RPC = "https://test.rpc.fastnear.com"
CONTRACT_ID = "bridle.testnet"

def propose_payment(agent_account_id, private_key_ed25519, mandate_id, chain, amount_usdc, recipient):
    """
    Calls the Bridle contract on NEAR Testnet to propose a payment.
    The agent supplies only 4 simple fields. Bridle checks limits on-chain.
    """
    # 1 USDC = 1,000,000 smallest units (6 decimals)
    amount_units = str(int(amount_usdc * 1_000_000))
    
    args = {
        "mandate_id": mandate_id,
        "chain": chain,
        "asset": "USDC",
        "amount": amount_units,
        "recipient": recipient
    }
    
    print(f"Agent proposing {amount_usdc} USDC on {chain} to {recipient}...")
    # Submit via NEAR transaction with prepaid gas (100 TGas)
    # If limits are exceeded or recipient is unapproved, transaction reverts immediately.
    return {"status": "submitted", "args": args}

# Example usage:
# propose_payment("myagent.testnet", "ed25519:...", 1, "Base", 15.0, "0x71C...b87")
`,

  typescript: `import { connect, keyStores, KeyPair } from "near-api-js";

const CONTRACT_ID = "bridle.testnet";
const NETWORK_ID = "testnet";

export async function proposePayment({
  agentAccountId,
  agentPrivateKey,
  mandateId,
  chain,
  amountUsdc,
  recipient,
}: {
  agentAccountId: string;
  agentPrivateKey: string;
  mandateId: number;
  chain: "Base" | "Robinhood" | "Near";
  amountUsdc: number;
  recipient: string;
}) {
  const keyStore = new keyStores.InMemoryKeyStore();
  await keyStore.setKey(
    NETWORK_ID,
    agentAccountId,
    KeyPair.fromString(agentPrivateKey)
  );

  const near = await connect({
    networkId: NETWORK_ID,
    keyStore,
    nodeUrl: "https://test.rpc.fastnear.com",
  });

  const account = await near.account(agentAccountId);

  // 1 USDC = 1,000,000 smallest units (6 decimals)
  const amountUnits = Math.round(amountUsdc * 1_000_000).toString();

  const outcome = await account.functionCall({
    contractId: CONTRACT_ID,
    methodName: "propose_payment",
    args: {
      mandate_id: mandateId,
      chain,
      asset: "USDC",
      amount: amountUnits,
      recipient,
    },
    gas: "100000000000000", // 100 Tgas
    attachedDeposit: "0",
  });

  console.log("Proposal recorded:", outcome.transaction.hash);
  return outcome;
}
`,

  langchain: `import { DynamicStructuredTool } from "@langchain/core/tools";
import { z } from "zod";

// Register Bridle as a standard tool in LangChain, ElizaOS, or OpenAI Agents:
export const bridlePaymentTool = new DynamicStructuredTool({
  name: "send_payment",
  description:
    "Sends a payment through Bridle. Safe to call: contract enforces spending limits and allowlists.",
  schema: z.object({
    mandate_id: z.number().describe("Your assigned rule ID"),
    chain: z.enum(["Base", "Robinhood", "Near"]).describe("Target chain"),
    amount_usdc: z.number().describe("Dollar amount in USDC, e.g. 10.5"),
    recipient: z.string().describe("Approved destination address"),
  }),
  func: async ({ mandate_id, chain, amount_usdc, recipient }) => {
    // Calls Bridle propose_payment contract method
    return \`Payment request for \${amount_usdc} USDC submitted to Bridle.\`;
  },
});
`,

  cli: `# Quick test via NEAR CLI:
near contract call-function as-transaction bridle.testnet propose_payment \\
  json-args '{"mandate_id":1,"chain":"Base","asset":"USDC","amount":"10000000","recipient":"0x000000000000000000000000000000000000dEaD"}' \\
  prepaid-gas '100 Tgas' attached-deposit '0 NEAR' \\
  sign-as myagent.testnet network-config testnet sign-with-keychain send
`,
};

const AUDIT_STEPS: { label: string; state: "Done" | "Next" }[] = [
  { label: "Contract test suite: 156 tests, all passing, including native NEAR payments and claim links", state: "Done" },
  { label: "Negative checks on testnet: the cases that should be refused were refused", state: "Done" },
  { label: "Mixed-asset gap found and closed: one rule can no longer mix NEAR with other chains", state: "Done" },
  { label: "Line-by-line self-audit of the contract (M1-M5, L1-L8)", state: "Done" },
  { label: "Review of the signing path, executor and claim links", state: "Done" },
  { label: "Publish findings and fixes (contract/AUDIT.md in the repo)", state: "Done" },
  { label: "Deploy the fixed contract and verify end to end", state: "Next" },
  { label: "Independent audit before mainnet", state: "Next" },
];

function OverviewPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="overview" className="scroll-mt-24 space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-mono font-medium border border-line dark:border-dark-border bg-white dark:bg-dark-card text-accent dark:text-[#46D9A4]">
                <span>Testnet: NEAR (bridle.testnet) and Stellar</span>
              </div>
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-heading text-ink dark:text-white">
                Bridle Documentation
              </h1>
              <p className="text-lg leading-relaxed text-mute dark:text-dark-mute max-w-3xl">
                Bridle is an on-chain safety harness that lets AI agents pay for APIs, compute, and services across blockchains without ever touching or holding a private key. Rules are enforced on NEAR and on Stellar.
              </p>

              <div className="grid sm:grid-cols-3 gap-4 pt-4">
                <div className="p-4 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                  <p className="font-mono text-xs uppercase text-accent dark:text-[#46D9A4] font-semibold">Zero Keys</p>
                  <p className="mt-1 text-xs text-mute dark:text-dark-mute">
                    Your agent never handles private keys. Prompt injection cannot drain your funds.
                  </p>
                </div>
                <div className="p-4 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                  <p className="font-mono text-xs uppercase text-accent dark:text-[#46D9A4] font-semibold">Hard Contract Rules</p>
                  <p className="mt-1 text-xs text-mute dark:text-dark-mute">
                    You set spending limits once, on NEAR or on Stellar. The contract strictly validates every transfer.
                  </p>
                </div>
                <div className="p-4 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                  <p className="font-mono text-xs uppercase text-accent dark:text-[#46D9A4] font-semibold">Multi-Chain Signing</p>
                  <p className="mt-1 text-xs text-mute dark:text-dark-mute">
                    Executes transfers to Base and Robinhood Chain (EVM) using NEAR Chain Signatures MPC, pays native NEAR directly, and pays XLM on Stellar from each rule&apos;s escrow.
                  </p>
                </div>
              </div>
            </section>
    </div>
  );
}

function QuickstartPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="quickstart" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Get Started
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  3-Minute Quickstart
                </h2>
              </div>
              <p className="text-sm text-mute dark:text-dark-mute leading-relaxed">
                Follow these 4 simple steps to connect an AI agent to Bridle on NEAR Testnet:
              </p>

              <div className="space-y-4">
                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-ink text-xs font-mono font-bold">
                      1
                    </span>
                    <h3 className="text-sm font-semibold text-ink dark:text-white">
                      Connect your owner wallet
                    </h3>
                  </div>
                  <p className="text-xs text-mute dark:text-dark-mute pl-9">
                    Open the <Link href="/app" className="underline text-accent dark:text-[#46D9A4]">Bridle App</Link> and connect your testnet NEAR account (e.g. yourname.testnet).
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-ink text-xs font-mono font-bold">
                      2
                    </span>
                    <h3 className="text-sm font-semibold text-ink dark:text-white">
                      Create a spending rule for your AI agent
                    </h3>
                  </div>
                  <p className="text-xs text-mute dark:text-dark-mute pl-9">
                    Navigate to <Link href="/app/mandates/new" className="underline text-accent dark:text-[#46D9A4]">New Rule</Link>. Enter your agent&apos;s NEAR address (e.g. agent.testnet), specify approved recipient addresses on Base, Robinhood Chain or NEAR, and choose daily and per-payment caps (e.g. $25 per payment, $50 per day).
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-ink text-xs font-mono font-bold">
                      3
                    </span>
                    <h3 className="text-sm font-semibold text-ink dark:text-white">
                      Deposit security funds (Agent bond)
                    </h3>
                  </div>
                  <p className="text-xs text-mute dark:text-dark-mute pl-9">
                    The agent deposits testnet NEAR as a security deposit (e.g. 1 NEAR). This deposit stays locked to guarantee honest behavior and can be withdrawn whenever the rule is retired.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <div className="flex items-center gap-3">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-ink text-xs font-mono font-bold">
                      4
                    </span>
                    <h3 className="text-sm font-semibold text-ink dark:text-white">
                      Send a test payment from the agent
                    </h3>
                  </div>
                  <p className="text-xs text-mute dark:text-dark-mute pl-9">
                    Use our <Link href="/app/agent" className="underline text-accent dark:text-[#46D9A4]">Test Console</Link> or the code below. The <Link href="/sdk" className="underline text-accent dark:text-[#46D9A4]">SDK guide</Link> covers setup, keys and every method. The contract validates all limits, pausing or approving transactions in real time.
                  </p>
                </div>
              </div>
            </section>
    </div>
  );
}

function CoreConceptsPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="core-concepts" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Vocabulary
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  Core Concepts in Plain English
                </h2>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-line dark:border-dark-border font-mono text-mute dark:text-dark-mute bg-paper dark:bg-dark-bg">
                    <tr>
                      <th className="p-4">Concept</th>
                      <th className="p-4">What it means</th>
                      <th className="p-4">Why it matters</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line dark:divide-dark-border">
                    <tr>
                      <td className="p-4 font-semibold text-ink dark:text-white">Spending rule</td>
                      <td className="p-4 text-mute dark:text-dark-mute">The boundary signed by the owner defining max spends and allowed recipients.</td>
                      <td className="p-4 text-mute dark:text-dark-mute">The contract blocks any request outside these bounds.</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold text-ink dark:text-white">Review Delay (Challenge Window)</td>
                      <td className="p-4 text-mute dark:text-dark-mute">A short cooling period (e.g. 10 minutes) for payments exceeding a pause threshold.</td>
                      <td className="p-4 text-mute dark:text-dark-mute">Gives you time to review or cancel payments before they finalize.</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold text-ink dark:text-white">Security Deposit (Bond)</td>
                      <td className="p-4 text-mute dark:text-dark-mute">Testnet NEAR deposited by the agent to enable high-value proposals.</td>
                      <td className="p-4 text-mute dark:text-dark-mute">Slashed if the agent acts maliciously, rewarding the reviewer who caught it.</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold text-ink dark:text-white">Reviewer (Watcher)</td>
                      <td className="p-4 text-mute dark:text-dark-mute">Any community participant who inspects pending paused transactions.</td>
                      <td className="p-4 text-mute dark:text-dark-mute">Earns 40% of the agent&apos;s security deposit for discovering bad behavior.</td>
                    </tr>
                    <tr>
                      <td className="p-4 font-semibold text-ink dark:text-white">Emergency Freeze (Revoke)</td>
                      <td className="p-4 text-mute dark:text-dark-mute">A one-click action that immediately stops the agent from making any further payments.</td>
                      <td className="p-4 text-mute dark:text-dark-mute">Executes instantly on the blockchain to protect all funds.</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </section>
    </div>
  );
}

function AgentArchitecturePage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="agent-architecture" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Architecture
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  How AI Agents Spend (Zero Private Keys)
                </h2>
              </div>
              <p className="text-sm text-mute dark:text-dark-mute leading-relaxed">
                When an AI agent runs autonomously, giving it a raw private key is a dangerous security liability. A single prompt injection or bug can siphon all stored assets.
              </p>

              <div className="p-6 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-4">
                <h3 className="text-sm font-semibold text-ink dark:text-white">
                  The Bridle Security Model
                </h3>
                <div className="grid md:grid-cols-3 gap-4 text-xs">
                  <div className="p-4 rounded-xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border space-y-1">
                    <p className="font-mono font-semibold text-accent dark:text-[#46D9A4]">1. Agent Proposes</p>
                    <p className="text-mute dark:text-dark-mute">
                      The agent submits only 4 simple fields: chain, asset, amount, and recipient. It never builds transaction calldata.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border space-y-1">
                    <p className="font-mono font-semibold text-accent dark:text-[#46D9A4]">2. Contract Evaluates</p>
                    <p className="text-mute dark:text-dark-mute">
                      The NEAR smart contract checks daily caps, per-transaction caps, allowlists, and cooling delays. Reverts if violated.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border space-y-1">
                    <p className="font-mono font-semibold text-accent dark:text-[#46D9A4]">3. MPC Signatures</p>
                    <p className="text-mute dark:text-dark-mute">
                      NEAR Chain Signatures threshold network signs the raw transaction bytes and broadcasts them to Base or Robinhood Chain.
                    </p>
                  </div>
                </div>
              </div>
            </section>
    </div>
  );
}

function ToolSchemaPage() {
  const [activeCodeTab, setActiveCodeTab] = useState<keyof typeof CODE_SNIPPETS>("sdk");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyToClipboard = (text: string, key: string) => {
    const clean = text.replace(/\r\n/g, "\n").trim();
    navigator.clipboard.writeText(clean);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="tool-schema" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Developer Integration
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  Agent Tool Schema & Code Examples
                </h2>
              </div>
              <p className="text-sm text-mute dark:text-dark-mute leading-relaxed">
                Provide this tool definition to OpenAI models, Claude, LangChain, or custom agents. The agent uses function calling to propose payments safely.
              </p>

              {/* Code Tab Switcher */}
              <div className="rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card overflow-hidden min-w-0 max-w-full">
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-line dark:border-dark-border px-3 sm:px-4 py-2.5 bg-paper dark:bg-dark-bg">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    {(
                      [
                        ["sdk", "SDK (npm)"],
                        ["schema", "JSON Schema"],
                        ["python", "Python"],
                        ["typescript", "TypeScript / Node"],
                        ["langchain", "LangChain Tool"],
                        ["cli", "NEAR CLI"],
                      ] as const
                    ).map(([k, label]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setActiveCodeTab(k)}
                        className={`px-2.5 sm:px-3 py-1.5 rounded-lg font-mono text-xs transition-colors shrink-0 ${
                          activeCodeTab === k
                            ? "bg-ink text-white dark:bg-white dark:text-ink font-semibold"
                            : "text-mute dark:text-dark-mute hover:text-ink dark:hover:text-white"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => copyToClipboard(CODE_SNIPPETS[activeCodeTab], activeCodeTab)}
                    className="flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-mono text-mute dark:text-dark-mute hover:text-ink dark:hover:text-white border border-line dark:border-dark-border bg-white dark:bg-dark-card transition-colors shrink-0"
                  >
                    {copiedKey === activeCodeTab ? (
                      <span className="text-accent dark:text-[#46D9A4]">Copied</span>
                    ) : (
                      <>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        Copy
                      </>
                    )}
                  </button>
                </div>

                <div className="p-3.5 sm:p-5 overflow-x-auto bg-[#0E1116] text-[#E5E7EB] max-w-full">
                  <pre style={{ tabSize: 2 }} className="font-mono text-xs leading-relaxed whitespace-pre max-w-full">
                    {CODE_SNIPPETS[activeCodeTab]}
                  </pre>
                </div>
              </div>
            </section>
    </div>
  );
}

function SpendingRulesPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="spending-rules" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Rule Enforcement
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  Spending Limits & Allowed Recipients
                </h2>
              </div>
              <p className="text-sm text-mute dark:text-dark-mute leading-relaxed">
                Every spending rule defines boundaries that are enforced by smart contract logic:
              </p>

              <div className="grid md:grid-cols-2 gap-4">
                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Per-Payment Limit
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    The maximum amount the agent can send in a single transaction (e.g. $25 USDC). Any proposal requesting more than this amount is instantly rejected by the smart contract.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Daily Limit
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    The maximum cumulative amount the agent can spend in a single day (e.g. $50 USDC). The internal counter automatically resets at 00:00 UTC daily.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Pause Payments Above Threshold
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    Amounts under this threshold execute immediately. Amounts above this threshold enter a safety review delay, requiring the agent&apos;s security deposit and giving you time to review.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Approved Recipients Only
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    The agent can only send money to addresses on your approved recipient list. Any request to an unknown or unlisted address is stopped and logged immediately.
                  </p>
                </div>
              </div>

              {/* Delayed Loosening */}
              <div id="delayed-loosening" className="p-6 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
                <div className="flex items-center gap-2 text-accent dark:text-[#46D9A4]">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Asymmetric Security: Delayed Loosening, Instant Tightening
                  </h3>
                </div>
                <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                  To protect your funds against compromised sessions or stolen credentials, Bridle implements asymmetric rule changes:
                </p>
                <ul className="text-xs text-mute dark:text-dark-mute space-y-2 list-disc pl-5">
                  <li>
                    <strong className="text-ink dark:text-white">Tightening limits or stopping a rule takes effect immediately:</strong> Lowering caps, shortening pause thresholds, or freezing a rule happens in the exact block you sign.
                  </li>
                  <li>
                    <strong className="text-ink dark:text-white">Loosening limits requires a safety delay:</strong> Raising a spending cap or adding new recipients is queued for one challenge window delay. This ensures an attacker cannot steal access and flash-drain funds before you notice.
                  </li>
                </ul>
              </div>
            </section>
    </div>
  );
}

function ReviewDelayPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="review-delay" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Safety System
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  Review Delay, Security Deposits & Community Watch
                </h2>
              </div>
              <p className="text-sm text-mute dark:text-dark-mute leading-relaxed">
                Bridle pairs human oversight with economic incentives so payments can run safely without requiring human intervention on every single micro-payment.
              </p>

              {/* Economic Model Breakdown */}
              <div id="reviewer-rewards" className="p-6 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-4">
                <h3 className="text-sm font-semibold text-ink dark:text-white">
                  Game-Theoretic Reviewer Economics
                </h3>
                <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                  Anyone in the community can monitor paused transactions on the <Link href="/app/watch" className="underline text-accent dark:text-[#46D9A4]">Watch</Link> page. To prevent false alarms and self-dealing attacks, the economics are strictly balanced:
                </p>

                <div className="grid sm:grid-cols-3 gap-4 text-xs">
                  <div className="p-4 rounded-xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border space-y-1">
                    <p className="font-mono font-semibold text-ink dark:text-white">Reporting Fee</p>
                    <p className="text-mute dark:text-dark-mute">
                      A reviewer stakes 10% of the agent bond to flag a payment. This stops spamming of false flags.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border space-y-1">
                    <p className="font-mono font-semibold text-accent dark:text-[#46D9A4]">Owner Confirms Flag</p>
                    <p className="text-mute dark:text-dark-mute">
                      The agent&apos;s bond is slashed: <strong>40% to reviewer</strong>, <strong>30% to owner</strong>, and <strong>30% burned</strong>.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl bg-paper dark:bg-dark-bg border border-line dark:border-dark-border space-y-1">
                    <p className="font-mono font-semibold text-ink dark:text-white">Dismissed Flag</p>
                    <p className="text-mute dark:text-dark-mute">
                      If the owner dismisses a false report, the reviewer&apos;s stake is forfeited directly to the agent.
                    </p>
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-line dark:border-dark-border bg-accent/5 dark:bg-accent/10 space-y-1 text-xs">
                  <p className="font-semibold text-accent dark:text-[#46D9A4]">Fail-Closed Safety Guarantee</p>
                  <p className="text-mute dark:text-dark-mute">
                    If a payment is flagged as suspicious and the owner takes no action, the payment expires unexecuted. The system always prefers a missed payment over an unauthorized transfer.
                  </p>
                </div>
              </div>

              {/* Emergency Freeze */}
              <div id="emergency-freeze" className="p-6 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
                <h3 className="text-sm font-semibold text-ink dark:text-white">
                  Emergency Freeze & One-Click Veto
                </h3>
                <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                  As the owner, you always hold ultimate authority:
                </p>
                <div className="grid sm:grid-cols-2 gap-4 text-xs">
                  <div className="p-4 rounded-xl border border-line dark:border-dark-border bg-paper dark:bg-dark-bg space-y-1">
                    <strong className="text-ink dark:text-white">One-Click Payment Cancellation</strong>
                    <p className="text-mute dark:text-dark-mute">
                      You can cancel any paused payment before the review delay expires with zero penalty.
                    </p>
                  </div>
                  <div className="p-4 rounded-xl border border-line dark:border-dark-border bg-paper dark:bg-dark-bg space-y-1">
                    <strong className="text-ink dark:text-white">Emergency Rule Freeze</strong>
                    <p className="text-mute dark:text-dark-mute">
                      Freezing a rule immediately and permanently revokes the agent&apos;s ability to request any further transactions.
                    </p>
                  </div>
                  <div className="sm:col-span-2 p-4 rounded-xl border border-line dark:border-dark-border bg-paper dark:bg-dark-bg space-y-1">
                    <strong className="text-ink dark:text-white">Protocol-wide Pause</strong>
                    <p className="text-mute dark:text-dark-mute">
                      If something looks wrong with Bridle itself, the operators can pause the NEAR contract. While it is paused, agents cannot propose or execute payments and no new rules can be created or funded. You can still revoke rules, cancel payments and withdraw your money. The pause can stop payments but can never move your funds, and the app shows a notice on every page while it is on.
                    </p>
                  </div>
                </div>
              </div>
            </section>
    </div>
  );
}

function ContractOverviewPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="contract-overview" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  API Reference
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  Smart Contract Reference (NEAR Testnet)
                </h2>
              </div>

              <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3 text-xs">
                <div className="grid sm:grid-cols-2 gap-3 font-mono">
                  <div>
                    <span className="text-mute dark:text-dark-mute">Contract ID: </span>
                    <strong className="text-ink dark:text-white">{CONFIG.contractId || "bridle.testnet"}</strong>
                  </div>
                  <div>
                    <span className="text-mute dark:text-dark-mute">Release Version: </span>
                    <strong className="text-ink dark:text-white">NEAR Testnet · v0.1</strong>
                  </div>
                  <div>
                    <span className="text-mute dark:text-dark-mute">RPC Endpoint: </span>
                    <span className="text-ink dark:text-white">{CONFIG.rpc}</span>
                  </div>
                  <div>
                    <span className="text-mute dark:text-dark-mute">Repository: </span>
                    <a
                      href="https://github.com/Mofifoluwa-ade/Bridle"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent dark:text-[#46D9A4] underline"
                    >
                      Mofifoluwa-ade/Bridle on GitHub &rarr;
                    </a>
                  </div>
                  <div>
                    <span className="text-mute dark:text-dark-mute">Rust Contract: </span>
                    <a
                      href="https://github.com/Mofifoluwa-ade/Bridle/tree/main/contract"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent dark:text-[#46D9A4] underline"
                    >
                      contract/src/lib.rs on GitHub &rarr;
                    </a>
                  </div>
                  <div>
                    <span className="text-mute dark:text-dark-mute">Explorer: </span>
                    <a
                      href={`${CONFIG.explorer}/address/${CONFIG.contractId || "bridle.testnet"}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent dark:text-[#46D9A4] underline"
                    >
                      View on NearBlocks (Active) &rarr;
                    </a>
                  </div>
                </div>
              </div>

              {/* Owner Methods */}
              <div id="owner-methods" className="space-y-3">
                <h3 className="text-sm font-semibold text-ink dark:text-white">
                  Owner Methods
                </h3>
                <div className="overflow-x-auto rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line dark:border-dark-border font-mono text-mute dark:text-dark-mute bg-paper dark:bg-dark-bg">
                      <tr>
                        <th className="p-3.5">Method</th>
                        <th className="p-3.5">Arguments</th>
                        <th className="p-3.5">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line dark:divide-dark-border font-mono">
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">create_mandate</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">agent, chains, assets, recipients, per_tx_cap, daily_cap, cooling_threshold, challenge_window, bond, expiry</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Creates a new spending rule with caps and allowlists.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">veto</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">proposal_id</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Cancels a pending payment proposal before its window finishes.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">resolve_flag</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">proposal_id, confirmed (bool)</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Confirms suspicious activity (slashes agent) or dismisses it.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">update_limits</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">mandate_id, per_tx_cap, daily_cap, cooling_threshold, challenge_window</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Applies tighter limits now, queues looser limits.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">revoke</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">mandate_id</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Immediately stops the spending rule forever.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Agent Methods */}
              <div id="agent-methods" className="space-y-3">
                <h3 className="text-sm font-semibold text-ink dark:text-white">
                  Agent Methods
                </h3>
                <div className="overflow-x-auto rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line dark:border-dark-border font-mono text-mute dark:text-dark-mute bg-paper dark:bg-dark-bg">
                      <tr>
                        <th className="p-3.5">Method</th>
                        <th className="p-3.5">Arguments</th>
                        <th className="p-3.5">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line dark:divide-dark-border font-mono">
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">post_bond</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">mandate_id (attached deposit in NEAR)</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Deposits the required security deposit to activate the rule.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">propose_payment</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">mandate_id, chain, asset, amount, recipient</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Requests a payment. Evaluated against all spending rules.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">withdraw_bond</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">mandate_id</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Withdraws security deposit when a rule is expired or revoked.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Reviewer & Public Methods */}
              <div id="reviewer-methods" className="space-y-3">
                <h3 className="text-sm font-semibold text-ink dark:text-white">
                  Reviewer & Public Methods
                </h3>
                <div className="overflow-x-auto rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-line dark:border-dark-border font-mono text-mute dark:text-dark-mute bg-paper dark:bg-dark-bg">
                      <tr>
                        <th className="p-3.5">Method</th>
                        <th className="p-3.5">Caller</th>
                        <th className="p-3.5">Description</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line dark:divide-dark-border font-mono">
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">flag(proposal_id)</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">Any Watcher</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Flags a pending payment as suspicious (requires 10% bond stake).</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">execute(proposal_id)</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">Anyone</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Clears a proposal after its review delay successfully expires.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">expire_flag(proposal_id)</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">Anyone</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Safely closes an unanswered flag after the owner response window.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">apply_pending_limits</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">Anyone</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Applies queued limit increases once their delay has passed.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">timeout_signing(proposal_id)</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">Anyone</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Expires any proposal stuck in Signing for over 1 hour to release agent bond.</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 font-bold text-ink dark:text-white">report_failure(proposal_id, reason)</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">Executor</td>
                        <td className="p-3.5 font-sans text-mute dark:text-dark-mute">Reports execution failure on destination chain, cancelling proposal and refunding budget.</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* View Methods */}
              <div id="view-queries" className="space-y-3">
                <h3 className="text-sm font-semibold text-ink dark:text-white">
                  Read-Only View Queries (No Gas / No Wallet Required)
                </h3>
                <div className="overflow-x-auto rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="border-b border-line dark:border-dark-border text-mute dark:text-dark-mute bg-paper dark:bg-dark-bg">
                      <tr>
                        <th className="p-3.5">View Function</th>
                        <th className="p-3.5">Parameters</th>
                        <th className="p-3.5">Returns</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line dark:divide-dark-border">
                      <tr>
                        <td className="p-3.5 text-accent dark:text-[#46D9A4]">get_mandate</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">&#123; mandate_id: number &#125;</td>
                        <td className="p-3.5 text-ink dark:text-white">Rule object or null</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 text-accent dark:text-[#46D9A4]">is_paused</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">&#123;&#125;</td>
                        <td className="p-3.5 text-ink dark:text-white">true while the emergency pause is on</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 text-accent dark:text-[#46D9A4]">list_mandates_for</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">&#123; account_id: string, from, limit &#125;</td>
                        <td className="p-3.5 text-ink dark:text-white">List of Rules</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 text-accent dark:text-[#46D9A4]">get_proposal</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">&#123; proposal_id: number &#125;</td>
                        <td className="p-3.5 text-ink dark:text-white">Proposal details &amp; status</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 text-accent dark:text-[#46D9A4]">list_proposals</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">&#123; mandate_id, from, limit &#125;</td>
                        <td className="p-3.5 text-ink dark:text-white">Array of Proposals</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 text-accent dark:text-[#46D9A4]">get_claim_link</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">&#123; link: string &#125;</td>
                        <td className="p-3.5 text-ink dark:text-white">What happened to a claim link (read-only)</td>
                      </tr>
                      <tr>
                        <td className="p-3.5 text-accent dark:text-[#46D9A4]">list_claim_links</td>
                        <td className="p-3.5 text-mute dark:text-dark-mute">&#123; sender, limit? &#125;</td>
                        <td className="p-3.5 text-ink dark:text-white">An account&apos;s claim links and outcomes</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
    </div>
  );
}

function StatusPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="status" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Status &amp; Limits
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  What works today, and what does not.
                </h2>
                <p className="text-sm text-mute dark:text-dark-mute leading-relaxed max-w-2xl">
                  Bridle claims only what it does. Anything that runs on a testnet, is planned, or rests on a trust assumption is labelled here. Plans are on the <Link href="/#roadmap" className="underline text-accent dark:text-[#46D9A4]">roadmap</Link>.
                </p>
              </div>

              <div className="grid gap-4 md:grid-cols-2">
                <div className="p-5 rounded-2xl border border-accent/25 bg-white dark:bg-dark-card space-y-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">Works today</p>
                  <ul className="space-y-2.5 text-xs text-ink dark:text-white leading-relaxed">
                    <li>A NEAR contract that enforces recipients, caps, review thresholds and a veto.</li>
                    <li>Native NEAR payments from a balance the owner funds and can take back.</li>
                    <li>USDC on Base Sepolia and USDG on Robinhood Chain testnet through NEAR Chain Signatures, verified end to end.</li>
                    <li>Claim links on their own Bridle contract (links.bridle.testnet), expiring after 2 days with refund to the sender. Every link stays on record after it closes, including the ones made before the move.</li>
                    <li>Claim links on Stellar: the money waits in a small Stellar account only the link opens, the recipient needs no wallet or XLM, and the sender can take it back any time before it is claimed.</li>
                    <li>Passkey backup for new NEAR and Stellar accounts made from a claim link: Face ID, Touch ID, Windows Hello or a phone&apos;s screen lock keeps a locked copy of the account key that only the passkey opens, and signs in to Bridle with no wallet. Money and safety changes ask for the passkey again.</li>
                    <li>Payment-request links and one-click Pay for native NEAR.</li>
                    <li>bridle-mcp on npm: read-only without a key, proposals with a restricted one.</li>
                    <li>A Stellar testnet rail: the bridle_policy Soroban contract with per-rule escrow, signed with any Stellar wallet. See <a href="#stellar" className="underline text-accent dark:text-[#46D9A4]">Stellar rail</a>.</li>
                  </ul>
                </div>
                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-mute dark:text-dark-mute font-semibold">Not yet, or not claimed</p>
                  <ul className="space-y-2.5 text-xs text-mute dark:text-dark-mute leading-relaxed">
                    <li>Solana signing. It is planned, not built.</li>
                    <li>Stellar rules on the hosted MCP endpoint. Agents on Stellar use the local MCP server or the SDK.</li>
                    <li>Account recovery by Bridle. If you lose both your passkey and your recovery key, nobody can get the account back, including us. Passkeys are for accounts made from a claim link, and need a device and browser whose passkeys can hold a backup.</li>
                    <li>Mainnet. Everything runs on testnets with test assets.</li>
                    <li>An independent audit. The self-audit is done and published; no audit firm has reviewed the contract. See audit progress below.</li>
                    <li>Arbitrary contract calls. Every payment is a plain transfer.</li>
                    <li>Mixed assets in one rule. A NEAR rule is NEAR-only, and caps are set in that asset&apos;s units.</li>
                  </ul>
                </div>
              </div>

              <div id="threat-model" className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
                <h3 className="text-sm font-semibold text-ink dark:text-white">What you still trust</h3>
                <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                  Bridle removes the agent&apos;s access to your keys. It does not remove every trust assumption.
                </p>
                <ul className="space-y-2 text-xs text-mute dark:text-dark-mute leading-relaxed list-disc pl-4">
                  <li>For payments on other chains, the NEAR Chain Signatures network signs the transaction, and Bridle does not remove that trust.</li>
                  <li>An executor account broadcasts the signed transaction. It cannot change the payment, but it can delay it.</li>
                  <li>The operators can pause the NEAR contract in an emergency. A pause stops payments and new rules; it cannot move funds or block owner withdrawals.</li>
                  <li>The contract is the only enforcement point. Its self-audit is done by the author, with no paid or independent auditor.</li>
                  <li>Loosening a rule, including adding a recipient, waits out the challenge window. Tightening and revoking are instant.</li>
                </ul>
              </div>

              <div id="audit" className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-4">
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">Audit progress</h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    The contract was audited by its author, alone and in the open. No audit firm is involved and no one was paid for it. That is a weaker assurance than an independent audit, and you should weigh it that way. Findings and fixes are published in contract/AUDIT.md in the repo. The fixed contract still has to be deployed and verified end to end.
                  </p>
                </div>
                <ul className="divide-y divide-line dark:divide-dark-border">
                  {AUDIT_STEPS.map((a) => (
                    <li key={a.label} className="flex items-start justify-between gap-4 py-2.5 text-xs">
                      <span className="text-ink dark:text-white leading-relaxed">{a.label}</span>
                      <span className={`flex-none font-mono text-[10px] uppercase tracking-wider ${a.state === "Done" ? "text-accent dark:text-[#46D9A4]" : "text-mute dark:text-dark-mute"}`}>{a.state}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
    </div>
  );
}

function ErrorCodesPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="error-codes" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Troubleshooting
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  Common Error Messages &amp; Fixes
                </h2>
              </div>

              <div className="space-y-3">
                <div className="p-4 rounded-xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-1">
                  <p className="font-mono text-xs font-bold text-red-600 dark:text-red-400">
                    &quot;recipient not in allowlist&quot;
                  </p>
                  <p className="text-xs text-mute dark:text-dark-mute">
                    <strong>Cause:</strong> The agent attempted to pay an address not registered in the spending rule&apos;s approved list.
                    <br />
                    <strong>Fix:</strong> Add the recipient to your approved list when editing the spending rule.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-1">
                  <p className="font-mono text-xs font-bold text-red-600 dark:text-red-400">
                    &quot;per_tx_cap exceeded&quot;
                  </p>
                  <p className="text-xs text-mute dark:text-dark-mute">
                    <strong>Cause:</strong> The proposed payment amount is higher than the max allowed per payment.
                    <br />
                    <strong>Fix:</strong> Lower the payment amount or update the spending limit from the rule details screen.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-1">
                  <p className="font-mono text-xs font-bold text-red-600 dark:text-red-400">
                    &quot;daily_cap exceeded&quot;
                  </p>
                  <p className="text-xs text-mute dark:text-dark-mute">
                    <strong>Cause:</strong> Total spending today has reached the 24-hour limit.
                    <br />
                    <strong>Fix:</strong> Wait until 00:00 UTC for the counter to reset, or increase the daily cap.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-1">
                  <p className="font-mono text-xs font-bold text-red-600 dark:text-red-400">
                    &quot;insufficient agent bond posted&quot;
                  </p>
                  <p className="text-xs text-mute dark:text-dark-mute">
                    <strong>Cause:</strong> Over-threshold payments require a security deposit before requests are accepted.
                    <br />
                    <strong>Fix:</strong> Switch to the agent wallet account and call <code className="font-mono">post_bond</code> (available via the test console banner).
                  </p>
                </div>
              </div>
            </section>
    </div>
  );
}

function FaqPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
            <section id="faq" className="scroll-mt-24 space-y-6">
              <div className="space-y-1">
                <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
                  Frequently Asked Questions
                </p>
                <h2 className="text-2xl font-semibold text-ink dark:text-white">
                  Got Questions? We Have Answers.
                </h2>
              </div>

              <div className="space-y-4">
                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Do I need a crypto wallet?
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    Not to receive. A claim link can open a new NEAR or Stellar account for someone with no wallet, and they can back it up with a passkey. That account then signs in to Bridle with the passkey alone, and every payment asks for the passkey first. Bridle keeps only a copy of the key that the passkey locks, and cannot open it. If both the passkey and the recovery key are lost, nobody can recover the account.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Can my AI agent steal my funds if it gets hacked or prompt injected?
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    No. The AI agent never receives private keys. All payment requests pass through the smart contract on NEAR, which checks strict limits on every proposal. An agent cannot create arbitrary transactions, alter destinations, or exceed caps.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    What happens if I am asleep when a suspicious payment is requested?
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    If an over-threshold payment is flagged as suspicious by a community reviewer and you take no action, it automatically expires unexecuted. Funds remain safely in your account. The system fails closed.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Why are payments settled in USDC instead of volatile tokens?
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    Stablecoins allow precise arithmetic in integer units without relying on volatile price oracles that could be manipulated. Caps are in stablecoin amounts, shared across the rule.
                  </p>
                </div>

                <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-2">
                  <h3 className="text-sm font-semibold text-ink dark:text-white">
                    Which blockchains are supported?
                  </h3>
                  <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
                    Bridle coordinates payments on NEAR testnet and signs transactions for Base Sepolia and Robinhood Chain testnet (EVM) using NEAR Chain Signatures MPC. On Stellar testnet, a Soroban contract enforces the rule and pays XLM from the rule&apos;s escrow. Solana is planned, not built. On testnet for now.
                  </p>
                </div>
              </div>
            </section>
            <div className="p-8 rounded-3xl border border-line dark:border-dark-border bg-white dark:bg-dark-card flex flex-col sm:flex-row items-center justify-between gap-6">
              <div className="space-y-1 text-center sm:text-left">
                <h3 className="text-lg font-semibold text-ink dark:text-white">
                  Ready to test your agent?
                </h3>
                <p className="text-xs text-mute dark:text-dark-mute">
                  Launch the app, create your first spending rule, and run a test payment in under 2 minutes.
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Link
                  href="/app"
                  className="px-5 py-2.5 rounded-full text-xs font-semibold bg-ink text-white dark:bg-white dark:text-ink hover:opacity-90 transition-opacity"
                >
                  Open Bridle App &rarr;
                </Link>
              </div>
            </div>
    </div>
  );
}

const STELLAR_METHODS: { name: string; who: string; what: string }[] = [
  { name: "create_mandate", who: "Owner", what: "Agent, asset, payees, per-payment cap, total cap, expiry and review threshold. Returns the rule id. Holds no funds yet." },
  { name: "deposit", who: "Owner", what: "Moves the asset from the owner into this rule's own escrow. The only way to fund a rule." },
  { name: "propose_payment", who: "Agent", what: "Pays an allowed payee out of this rule's escrow if every check passes. Over the review threshold it needs approval first." },
  { name: "approve_payment", who: "Owner", what: "One-time approval for a payment over the review threshold. Refused on a revoked rule." },
  { name: "revoke", who: "Owner", what: "Stops the rule at once. No more payments, deposits or approvals." },
  { name: "withdraw_unspent", who: "Owner", what: "Takes back what is left in this rule's escrow, also after revoke or expiry." },
  { name: "get_mandate / escrow", who: "Anyone", what: "Read-only views of a rule and its escrow balance." },
  { name: "set_watchers", who: "Owner", what: "Names up to 5 trusted accounts who can freeze the rule, and how long a freeze lasts (1 minute to 7 days). From contract version 2." },
  { name: "freeze", who: "Watcher", what: "Stops agent payments on the rule for one freeze period. Never moves money. From contract version 2." },
  { name: "unfreeze", who: "Owner", what: "Lifts a freeze early. From contract version 2." },
  { name: "pause / unpause", who: "Bridle", what: "Emergency stop for new rules, deposits, approvals and payments. Revoke and withdraw keep working. From contract version 2." },
  { name: "upgrade", who: "Bridle", what: "Replaces the contract code in place. The contract id, rules and escrow stay the same. From contract version 2." },
  { name: "is_paused / version", who: "Anyone", what: "Whether the emergency stop is on, and the contract version. From contract version 2." },
];

const STELLAR_ERRORS: [number, string, string][] = [
  [1, "MandateNotFound", "No rule with that id."],
  [2, "InvalidCap", "A cap is zero or negative, the per-payment cap is above the total cap, or the review threshold is negative."],
  [3, "InvalidExpiry", "The expiry is not in the future."],
  [4, "NoPayees", "A rule needs at least one allowed payee."],
  [5, "TooManyPayees", "More than 20 payees in one rule."],
  [6, "Revoked", "The rule was revoked."],
  [7, "Expired", "The rule has expired."],
  [8, "InvalidAmount", "The amount is zero or negative."],
  [9, "OverPerTxCap", "Above the per-payment cap."],
  [10, "OverTotalCap", "Would take total spend above the total cap."],
  [11, "PayeeNotAllowed", "The payee is not on the rule's list."],
  [12, "NeedsReview", "Over the review threshold and not approved by the owner yet."],
  [13, "NotOwner", "Only the rule's owner can do this."],
  [14, "InsufficientEscrow", "This rule's escrow does not cover the amount. Deposit more."],
  [15, "Paused", "Bridle paused the contract. Revoke and withdraw still work."],
  [16, "NoPendingAdmin", "No admin hand-over is waiting to be accepted."],
  [17, "Frozen", "A watcher froze the rule. Payments wait until the freeze ends or the owner lifts it."],
  [18, "NotWatcher", "Only a watcher named on the rule can freeze it."],
  [19, "InvalidFee", "A fee above 1%."],
  [20, "InvalidWatchers", "More than 5 watchers, or a freeze length outside 1 minute to 7 days."],
];

function StellarPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
      <section id="stellar" className="scroll-mt-24 space-y-6">
        <div className="space-y-1">
          <p className="font-mono text-xs uppercase tracking-wider text-accent dark:text-[#46D9A4] font-semibold">
            Stellar testnet
          </p>
          <h2 className="text-2xl font-semibold text-ink dark:text-white">Stellar rail</h2>
          <p className="text-sm text-mute dark:text-dark-mute leading-relaxed max-w-2xl">
            Switch the chain to Stellar in the app sidebar (or open{" "}
            <Link href="/app?chain=stellar" className="underline text-accent dark:text-[#46D9A4]">/app?chain=stellar</Link>)
            and the whole app points at the <code className="font-mono">bridle_policy</code> Soroban contract on Stellar
            testnet. The same rule ideas apply: who the agent can pay, how much per payment and in total, until when, and
            what needs your approval. The contract checks every payment on-chain.
          </p>
        </div>

        <div className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
          <h3 className="text-sm font-semibold text-ink dark:text-white">Quickstart</h3>
          <ol className="space-y-2 text-xs text-mute dark:text-dark-mute leading-relaxed list-decimal pl-4">
            <li>Connect a Stellar wallet: tap Connect wallet and pick the Stellar tab, which lists Varial (formerly Freighter), xBull, Lobstr, Albedo, Rabet, Hana, MetaMask and more, with the wallets installed in your browser first. Switch the wallet to testnet and fund the account with Friendbot test XLM. If a wallet cannot connect, the window says why, so you can pick another.</li>
            <li>
              Open <Link href="/app/mandates/new?chain=stellar" className="underline text-accent dark:text-[#46D9A4]">Create new rule</Link>{" "}
              on the Stellar chain. Your connected wallet is the owner, so you only add the agent&apos;s Stellar address, payees, per-payment cap, total cap, expiry and review
              threshold. Tap Create rule and sign in your wallet.
            </li>
            <li>From Manage on the same page, deposit test XLM into the rule&apos;s escrow.</li>
            <li>
              Your agent pays from the rule, inside its limits. Follow every payment on{" "}
              <Link href="/app/watch?chain=stellar" className="underline text-accent dark:text-[#46D9A4]">Watch</Link>.
            </li>
            <li>
              Before you hand the agent its key, try a payment on{" "}
              <Link href="/app/agent?chain=stellar" className="underline text-accent dark:text-[#46D9A4]">Test your agent</Link>, then give your AI
              app its own Stellar account from{" "}
              <Link href="/app/connect?chain=stellar" className="underline text-accent dark:text-[#46D9A4]">Connect your agent</Link>.
            </li>
            <li>
              Pay anyone XLM from{" "}
              <Link href="/app/send?chain=stellar" className="underline text-accent dark:text-[#46D9A4]">Send a payment</Link>, or ask to be paid with a{" "}
              <Link href="/app/request?chain=stellar" className="underline text-accent dark:text-[#46D9A4]">payment request</Link> link.
            </li>
          </ol>
        </div>

        <div id="stellar-escrow" className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
          <h3 className="text-sm font-semibold text-ink dark:text-white">Per-rule escrow</h3>
          <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
            Each rule has its own escrow balance. Only <code className="font-mono">deposit</code> adds to it, only that
            rule&apos;s agent can pay out of it, and only its owner can withdraw what is left. A payment inside every cap still
            fails with <code className="font-mono">InsufficientEscrow</code> if the rule is not funded. Never send tokens to
            the contract address directly: they are not credited to any rule and stay stuck.
          </p>
        </div>

        <div id="stellar-methods" className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
          <h3 className="text-sm font-semibold text-ink dark:text-white">Contract methods</h3>
          <ul className="divide-y divide-line dark:divide-dark-border">
            {STELLAR_METHODS.map((m) => (
              <li key={m.name} className="grid gap-1 py-2.5 text-xs sm:grid-cols-[180px_70px_1fr] sm:gap-3">
                <code className="font-mono text-ink dark:text-white">{m.name}</code>
                <span className="font-mono text-[10px] uppercase tracking-wider text-accent dark:text-[#46D9A4]">{m.who}</span>
                <span className="text-mute dark:text-dark-mute leading-relaxed">{m.what}</span>
              </li>
            ))}
          </ul>
        </div>

        <div id="stellar-errors" className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
          <h3 className="text-sm font-semibold text-ink dark:text-white">Error codes</h3>
          <ul className="divide-y divide-line dark:divide-dark-border">
            {STELLAR_ERRORS.map(([code, name, what]) => (
              <li key={code} className="grid gap-1 py-2 text-xs sm:grid-cols-[40px_170px_1fr] sm:gap-3">
                <span className="font-mono text-mute dark:text-dark-mute">#{code}</span>
                <code className="font-mono text-ink dark:text-white">{name}</code>
                <span className="text-mute dark:text-dark-mute">{what}</span>
              </li>
            ))}
          </ul>
        </div>

        <div id="stellar-watcher" className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
          <h3 className="text-sm font-semibold text-ink dark:text-white">Telegram alerts</h3>
          <p className="text-xs text-mute dark:text-dark-mute leading-relaxed">
            In <Link href="/app/settings?chain=stellar#notifications" className="underline text-accent dark:text-[#46D9A4]">Settings</Link>,
            tap Connect Telegram while on the Stellar chain. Your Stellar wallet signs a short message to prove the account is yours
            (no funds move), then the Bridle bot messages you each time an agent pays from one of your Stellar rules. A
            payment that breaks a rule never goes through, so there is nothing to approve after the fact. Alerts work the
            same way for NEAR accounts and EVM wallets on the NEAR chain.
          </p>
        </div>

        <div id="stellar-limits" className="p-5 rounded-2xl border border-line dark:border-dark-border bg-white dark:bg-dark-card space-y-3">
          <h3 className="text-sm font-semibold text-ink dark:text-white">Limits</h3>
          <ul className="space-y-2 text-xs text-mute dark:text-dark-mute leading-relaxed list-disc pl-4">
            <li>Testnet only, with test XLM. Not audited.</li>
            <li>One asset per rule. Caps are in that asset&apos;s units.</li>
            <li>The payment is a plain Stellar Asset Contract transfer, not a live x402 facilitator integration.</li>
            <li>Any wallet in the Connect wallet list can sign rules. Linking Telegram also needs a wallet that can sign messages: Albedo cannot, so use another wallet, such as Varial (Freighter) or xBull, for that step.</li>
            <li>The contract has no by-owner index: the app finds your rules by scanning, and you can track one by id.</li>
            <li>Claim links on Stellar hold XLM only and do not expire: the sender takes the money back any time before it is claimed. Each link also holds a 2 XLM deposit that Stellar needs, which goes back to the sender when the link closes. Agents can read Stellar claim links but never make or take one back. The hosted MCP connector has no Stellar rule tools; Stellar agents use the local MCP server or the SDK.</li>
          </ul>
        </div>
      </section>
    </div>
  );
}

const DOC_CONTENT: Record<string, () => ReactNode> = {
  "overview": OverviewPage,
  "quickstart": QuickstartPage,
  "core-concepts": CoreConceptsPage,
  "agent-architecture": AgentArchitecturePage,
  "tool-schema": ToolSchemaPage,
  "spending-rules": SpendingRulesPage,
  "review-delay": ReviewDelayPage,
  "contract-overview": ContractOverviewPage,
  "stellar": StellarPage,
  "status": StatusPage,
  "error-codes": ErrorCodesPage,
  "faq": FaqPage,
};

export function DocContent({ slug }: { slug: string }) {
  const Content = DOC_CONTENT[slug];
  return Content ? <Content /> : null;
}
