import type { Metadata } from "next";
import { ogMeta } from "@/lib/og";
import Link from "next/link";
import { CodeBlock, CopyPromptButton } from "@/components/CopyButton";
import { Container, Eyebrow } from "@/components/Container";
import { Footer } from "@/components/Footer";
import { Nav } from "@/components/Nav";
import { ChainLogo } from "@/components/ChainLogo";
import { AGENT_PROMPT } from "@/lib/agentPrompt";

export const metadata: Metadata = ogMeta({
  path: "/mcp",
  kind: "MCP server",
  title: "Give your agent a spending rule over MCP",
  sub: "Read limits, check a payment, propose one. Owner actions are never exposed.",
  description: "Let an AI agent read its spending limits, check a payment and propose one through MCP. Owner actions are deliberately not exposed.",
});

const tools = [
  ["list_mandates", "Find the rules that name you as the agent."],
  ["get_mandate", "Caps, what is left today, review threshold, approved recipients."],
  ["check_payment", "Dry run: allowed, held for review, or blocked, and which rule decides. Sends nothing."],
  ["propose_payment", "Propose a payment. The contract decides. Needs the agent key."],
  ["check_agent_payment", "Resolve a registered agent destination, then dry-run this payer's own mandate rules."],
  ["propose_agent_payment", "Propose a direct payment to a registered agent with a purpose. The contract decides."],
  ["get_proposal", "Where one proposal stands, and why."],
  ["list_proposals", "Recent proposals for a rule."],
  ["get_supported_networks", "Live testnet payment networks and assets; planned chains are clearly marked."],
  ["get_agent_status", "Your agent identity, rule counts and available permissions."],
  ["get_payment_receipt", "Destination transaction hash and explorer link after execution."],
  ["get_claim_link", "What happened to a claim link on NEAR or Stellar: waiting, claimed and by whom, taken back or expired. Read-only."],
  ["list_claim_links", "The claim links a NEAR account or Stellar address has made, with each one's outcome. Read-only."],
  ["stellar_get_rule", "A Stellar rule's caps, what is left, escrow, payees, expiry and any freeze."],
  ["stellar_check_payment", "Dry run on Stellar: allowed, needs the owner, or blocked. Sends nothing."],
  ["stellar_pay", "Pay XLM from the rule's escrow. The contract checks and pays at once. Needs the Stellar secret."],
];

const env = [
  ["BRIDLE_CONTRACT", "Yes", "The NEAR account the contract is deployed to, e.g. bridle.testnet."],
  ["BRIDLE_AGENT_ACCOUNT", "To propose", "The agent's NEAR account."],
  ["BRIDLE_AGENT_KEY", "To propose", "ed25519 secret key for that account. Read only when a payment is proposed."],
  ["BRIDLE_RPC", "No", "Defaults to https://test.rpc.fastnear.com."],
  ["BRIDLE_EXPLORER", "No", "Defaults to https://testnet.nearblocks.io."],
  ["BRIDLE_STELLAR_AGENT_SECRET", "To pay on Stellar", "S... secret seed of the rule's agent account. Read once at start-up."],
  ["BRIDLE_STELLAR_CONTRACT", "No", "Defaults to Bridle's bridle_policy contract on Stellar testnet."],
  ["BRIDLE_STELLAR_RPC", "No", "Defaults to https://soroban-testnet.stellar.org."],
];

const clientConfig = `{
  "mcpServers": {
    "bridle": {
      "command": "npx",
      "args": ["-y", "bridle-mcp"],
      "env": {
        "BRIDLE_CONTRACT": "bridle.testnet",
        "BRIDLE_AGENT_ACCOUNT": "your-agent.testnet",
        "BRIDLE_AGENT_KEY": "ed25519:..."
      }
    }
  }
}`;

const claudeCode = `claude mcp add bridle \\
  -e BRIDLE_CONTRACT=bridle.testnet \\
  -e BRIDLE_AGENT_ACCOUNT=your-agent.testnet \\
  -e BRIDLE_AGENT_KEY=ed25519:... \\
  -- npx -y bridle-mcp`;

const h2 = "text-[clamp(24px,3.4vw,38px)] font-semibold leading-[1.1] tracking-heading text-ink dark:text-white";
const body = "text-[15px] sm:text-base leading-[1.65] text-mute dark:text-dark-mute";
const link = "font-medium text-ink underline underline-offset-4 decoration-rule hover:decoration-current dark:text-white dark:decoration-dark-border";

export default function McpPage() {
  return (
    <main>
      <Nav />
      <Container className="pt-14 sm:pt-24 pb-16 sm:pb-28">
        <Eyebrow>For agents</Eyebrow>
        <h1 className="max-w-[760px] text-[clamp(32px,5vw,56px)] font-semibold leading-[1.05] tracking-heading text-ink dark:text-white">
          Give your agent a rule, over MCP
        </h1>
        <p className={`mt-5 max-w-[640px] text-base sm:text-lg ${body}`}>
          The Bridle MCP server lets an agent read its limits, check a payment before sending it, and propose it. For agent-to-agent payments it resolves the recipient agent's registered address, then applies the payer's own allowlist, caps and review rules. The
          contract decides. The agent can submit on-chain proposals but cannot directly call destination transfer methods; a cleared proposal may later be executed by the configured executor under the rule.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-4">
          <CopyPromptButton text={AGENT_PROMPT} label="Copy agent prompt" />
          <a href="/agents.md" className={`text-[15px] ${link}`}>
            Read it as markdown
          </a>
        </div>

        <nav aria-label="MCP setup guide" className="mt-10 grid gap-3 sm:grid-cols-3">
          {[
            ["01", "Install the server", "See the client configuration", "#install-title"],
            ["02", "Choose agent tools", "Understand what each tool can do", "#tools-title"],
            ["03", "Review the guardrails", "See what keys and limits allow", "#limits-title"],
          ].map(([number, title, description, href]) => (
            <a key={number} href={href} className="rounded-2xl border border-line dark:border-dark-border bg-white/70 dark:bg-dark-card/70 p-4 transition-colors hover:border-accent/50">
              <span className="font-mono text-[10px] text-accent dark:text-[#46D9A4]">{number}</span>
              <span className="mt-2 block text-sm font-semibold text-ink dark:text-white">{title}</span>
              <span className="mt-1 block text-xs text-mute dark:text-dark-mute">{description}</span>
            </a>
          ))}
        </nav>

        <section className="mt-16 sm:mt-20" aria-labelledby="prompt-title">
          <h2 id="prompt-title" className={h2}>What the prompt says</h2>
          <p className={`mt-4 max-w-[640px] ${body}`}>
            This is exactly what the button copies. Paste it into your agent, then set up the server below.
          </p>
          <div className="mt-6">
            <CodeBlock code={AGENT_PROMPT} label="Agent prompt" wrap />
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="install-title">
          <h2 id="install-title" className={h2}>Set it up</h2>
          <p className={`mt-4 max-w-[640px] ${body}`}>
            The server is the npm package <code className="font-mono text-[13px]">bridle-mcp</code>. It runs locally over stdio and needs Node 22.22.2 or newer. There is nothing to install or build: your client runs it with <code className="font-mono text-[13px]">npx</code>.
          </p>
          <div className="mt-6 rounded-2xl border border-line bg-white/70 p-5 dark:border-dark-border dark:bg-dark-card/70">
            <h3 className="text-base font-semibold text-ink dark:text-white">Connect without a local install</h3>
            <p className={`mt-2 ${body}`}>Use Bridle’s hosted MCP endpoint with OAuth 2.1. Create or restore your agent, approve the AI app in Bridle, and connect without copying an agent key.</p>
            <p className="mt-3 break-all font-mono text-[13px] text-ink dark:text-white">https://usebridle.xyz/mcp</p>
            <Link href="/app/connect" className={`mt-4 inline-flex ${link}`}>Connect your agent in Bridle</Link>
          </div>
          <div className="mt-4 rounded-2xl border border-line bg-white/70 p-5 dark:border-dark-border dark:bg-dark-card/70">
            <h3 className="text-base font-semibold text-ink dark:text-white">Read-only connector</h3>
            <p className={`mt-2 ${body}`}>Lets an AI app look up your rules, the payments under them, receipts and claim links. It cannot make a payment, sign anything or change a rule. You approve it with your wallet, and Bridle gives the app your account name only, never a key.</p>
            <p className="mt-3 break-all font-mono text-[13px] text-ink dark:text-white">https://usebridle.xyz/mcp/read</p>
          </div>
          <div className="mt-6 grid gap-4">
            <CodeBlock code={clientConfig} label="Local: Claude Desktop, Cursor, most MCP clients" />
            <CodeBlock code={claudeCode} label="Or: Claude Code" />
          </div>
          <p className={`mt-5 max-w-[640px] ${body}`}>
            Without the agent account and key the local server is read-only: everything but <code className="font-mono text-[13px]">propose_payment</code> and <code className="font-mono text-[13px]">propose_agent_payment</code> still works. To run from source instead, see the{" "}
            <a className={link} href="https://github.com/Mofifoluwa-ade/Bridle/tree/main/mcp" target="_blank" rel="noopener noreferrer">repo</a>.
          </p>
          <div className="mt-8 overflow-x-auto">
            <table className="w-full min-w-[520px] border-collapse text-left text-[14.5px]">
              <thead>
                <tr className="border-b border-rule dark:border-dark-border font-mono text-xs uppercase tracking-label text-mute dark:text-dark-mute">
                  <th className="py-2 pr-4 font-medium">Variable</th>
                  <th className="py-2 pr-4 font-medium">Needed</th>
                  <th className="py-2 font-medium">Meaning</th>
                </tr>
              </thead>
              <tbody>
                {env.map(([k, n, d]) => (
                  <tr key={k} className="border-b border-line dark:border-dark-border align-top">
                    <td className="py-3 pr-4 font-mono text-[13px] text-ink dark:text-white">{k}</td>
                    <td className="py-3 pr-4 text-mute dark:text-dark-mute">{n}</td>
                    <td className="py-3 text-mute dark:text-dark-mute">{d}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="tools-title">
          <h2 id="tools-title" className={h2}>The tools</h2>
          <ul className="mt-6 divide-y divide-rule dark:divide-dark-border border-y border-rule dark:border-dark-border">
            {tools.map(([name, desc]) => (
              <li key={name} className="grid gap-1 py-4 sm:grid-cols-[190px_1fr] sm:gap-6">
                <span className="font-mono text-[13.5px] text-ink dark:text-white">{name}</span>
                <span className={`text-[15px] ${body}`}>{desc}</span>
              </li>
            ))}
          </ul>
          <p className={`mt-5 max-w-[640px] ${body}`}>
            Amounts are decimals in the chain&apos;s asset: USDC on Base, USDG on Robinhood, NEAR on Near (<code className="font-mono text-[13px]">18.50</code>). The server converts to the contract&apos;s smallest unit.
          </p>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="limits-title">
          <h2 id="limits-title" className={h2}>What an agent cannot do</h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            There are no tools to create, loosen, revoke or veto a rule, flag a payment, or withdraw a bond. Those
            are owner actions, and a test fails if one is ever added. An agent cannot widen its own limits, add a
            recipient, or send to anyone off the approved list.
          </p>
          <h3 className="mt-8 text-lg font-semibold tracking-[-0.02em] text-ink dark:text-white">The agent key</h3>
          <p className={`mt-3 max-w-[680px] ${body}`}>
            <code className="font-mono text-[13px]">propose_payment</code> and <code className="font-mono text-[13px]">propose_agent_payment</code> are NEAR transactions signed by the agent account. Use a function-call access key limited to the proposal method or methods the agent needs on the Bridle contract: it identifies the agent and cannot move funds or change a rule. Put it in the MCP config yourself, not in a chat.
          </p>
          <h3 className="mt-8 text-lg font-semibold tracking-[-0.02em] text-ink dark:text-white">Where this stands</h3>
          <p className={`mt-3 max-w-[680px] ${body}`}>
            On testnet for now. A2A tools are source-only until their contract version is deployed. The local tool suite uses a mock chain, and Base and Robinhood Chain transfers have run end to end on testnet. A cleared proposal is not
            a completed transfer: use get_proposal or get_payment_receipt to verify execution and retrieve a destination
            transaction hash when one has been recorded. Solana signing and execution are not yet available.
          </p>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="stellar-title">
          <h2 id="stellar-title" className={`${h2} flex items-center gap-3`}>
            <ChainLogo chain="stellar" size={26} label={false} />
            Agents on Stellar
          </h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            The local server also speaks to the{" "}
            <code className="font-mono text-[13px]">bridle_policy</code> Soroban contract on Stellar testnet through three
            tools: <code className="font-mono text-[13px]">stellar_get_rule</code>,{" "}
            <code className="font-mono text-[13px]">stellar_check_payment</code> and{" "}
            <code className="font-mono text-[13px]">stellar_pay</code>. Set{" "}
            <code className="font-mono text-[13px]">BRIDLE_STELLAR_AGENT_SECRET</code> to the agent&apos;s own Stellar account
            to pay; without it the tools read and dry-run only. A Stellar-only agent can leave{" "}
            <code className="font-mono text-[13px]">BRIDLE_CONTRACT</code> unset. The hosted endpoint is NEAR-only for now,
            so use the npm package for Stellar.
          </p>
          <p className={`mt-3 max-w-[680px] ${body}`}>
            Stellar has no key limited to one contract call, so the secret controls the whole agent account. Give the agent
            its own account with only enough XLM for fees. The escrow stays in the contract.
          </p>
          <p className={`mt-3 max-w-[680px] ${body}`}>
            The same limits hold: per-payment cap, total cap, approved recipients, expiry, and a review threshold above
            which the owner approves once. The contract only pays XLM from that rule&apos;s own escrow, which the owner
            deposits and can withdraw at any time. The agent account cannot change the rule or touch any other rule&apos;s
            funds. Method names, arguments and error codes are in the{" "}
            <Link href="/docs#stellar" className="underline underline-offset-2 hover:text-ink dark:hover:text-white">Stellar docs</Link>.
          </p>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="more-title">
          <h2 id="more-title" className={h2}>For machines and for reading</h2>
          <ul className={`mt-5 grid gap-2 ${body}`}>
            <li><a className={link} href="/agents.md">/agents.md</a>: setup, tools, amounts and rules on one page</li>
            <li><a className={link} href="/bridle-agent-skill.md">/bridle-agent-skill.md</a>: how an agent should behave inside a rule</li>
            <li><a className={link} href="/llms.txt">/llms.txt</a>: index for agents</li>
            <li><a className={link} href="https://github.com/Mofifoluwa-ade/Bridle/tree/main/mcp" target="_blank" rel="noopener noreferrer">Server source</a> on GitHub</li>
            <li><Link className={link} href="/docs">Docs</Link>: the tool schema and rules</li>
            <li><Link className={link} href="/sdk">SDK</Link>: the same rules from your own code</li>
          </ul>
        </section>
      </Container>
      <Footer />
    </main>
  );
}
