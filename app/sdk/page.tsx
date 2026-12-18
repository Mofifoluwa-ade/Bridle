import type { Metadata } from "next";
import { ogMeta } from "@/lib/og";
import Link from "next/link";
import { CodeBlock } from "@/components/CopyButton";
import { Container, Eyebrow } from "@/components/Container";
import { Footer } from "@/components/Footer";
import { Nav } from "@/components/Nav";
import { ChainLogo } from "@/components/ChainLogo";

export const metadata: Metadata = ogMeta({
  kind: "SDK",
  title: "Build Bridle into your app",
  sub: "Read a rule, check a payment, propose it. The contract decides.",
  description: "bridle-sdk lets your code or agent read a Bridle spending rule, dry-run a payment and propose it on NEAR or Stellar testnet. It can never change a rule.",
  path: "/sdk",
});

const install = `npm install bridle-sdk`;

const envFile = `# .env (never commit this file)
BRIDLE_AGENT_ACCOUNT=7f3c0de5…   # the part of the scoped link between bk2_ and the dot
BRIDLE_AGENT_KEY=ed25519:4Qm…    # "ed25519:" plus the part after the dot`;

const splitLink = `// A scoped agent link looks like bk2_<account>.<key>
export function fromScopedLink(link: string) {
  const m = /^bk2_([0-9a-f]{64})\\.([1-9A-HJ-NP-Za-km-z]+)$/.exec(link.trim());
  if (!m) throw new Error("Use a scoped agent link (it starts with bk2_).");
  return { agentAccount: m[1], agentKey: \`ed25519:\${m[2]}\` };
}`;

const quickStart = `import { Bridle } from "bridle-sdk";

const bridle = new Bridle({
  contract: "bridle.testnet",
  agentAccount: process.env.BRIDLE_AGENT_ACCOUNT, // only needed for pay()
  agentKey: process.env.BRIDLE_AGENT_KEY,         // limited to propose_payment
});

// Which rules name this agent?
const [rule] = await bridle.rules();
if (!rule) throw new Error("No rule names this agent yet. Ask the owner to create one.");
console.log(\`\${rule.remainingToday} \${rule.unit} left today\`);

// A dry run. Writes nothing on-chain.
const payment = { chain: "Base", amount: "5", recipient: "0x…" } as const;
const check = await bridle.check(rule.mandateId, payment);

if (check.outcome === "blocked") {
  // Tell the owner. Do not retry with a different amount or address.
  console.log("Stopped by", check.rule, "-", check.reason);
} else {
  const proposal = await bridle.pay(rule.mandateId, payment);
  const done = await bridle.waitFor(proposal.id, { timeoutMs: 120_000 });
  console.log(done.status, done.tx_hash);
}`;

const readOnly = `import { Bridle } from "bridle-sdk";

// No agent key: everything but pay() works.
const bridle = new Bridle({ contract: "bridle.testnet" });

const rules = await bridle.rules("7f3c0de5…"); // the rules that name this agent
for (const r of rules) {
  console.log(r.mandateId, r.state, \`\${r.remainingToday}/\${r.dailyCap} \${r.unit} left today\`);
}
const recent = await bridle.proposals(rules[0].mandateId, 5);`;

const stellar = `import { BridleStellar } from "bridle-sdk";

const stellar = new BridleStellar({
  agentSecret: process.env.BRIDLE_STELLAR_AGENT_SECRET, // only needed for pay()
});

const verdict = await stellar.check(2, "GA2P…", "1.5"); // XLM, not stroops
if (verdict.outcome === "allowed") {
  const paid = await stellar.pay(2, "GA2P…", "1.5");
  console.log(paid.tx_hash, paid.explorer);
}`;

const links = `import { BridleLinks } from "bridle-sdk";

const links = new BridleLinks();
const one = await links.get("https://usebridle.xyz/claim#ed25519:…");
console.log(one.status, one.claimed_by);

const sent = await links.listBy("maya.testnet");    // NEAR
const onStellar = await links.listBy("GABC…");     // Stellar`;

const errors = `import { Bridle, BridleError, isFinal } from "bridle-sdk";

try {
  const p = await bridle.pay(2, payment);
  if (p.status === "Rejected") {
    // The contract said no. This is an answer, not an error.
    console.log(p.reason);
  } else if (!isFinal(p)) {
    // Waiting for the owner, or cleared and waiting to run.
  }
} catch (e) {
  if (e instanceof BridleError) console.log(e.message); // one plain sentence
  else throw e;
}`;

const methods: [string, string, string][] = [
  ["rule(id)", "Limits, what is left today, approved recipients and expiry.", "No"],
  ["rules(account?)", "Every rule that names this account as the agent. Defaults to agentAccount.", "No"],
  ["check(id, payment)", "Dry run: ready, review (held for the owner) or blocked, with the rule that stopped it.", "No"],
  ["pay(id, payment)", "Proposes the payment. The contract clears it, holds it for the owner, or rejects it.", "Yes"],
  ["proposal(id)", "Where one payment stands.", "No"],
  ["proposals(ruleId, limit?)", "Recent payments under a rule, newest first. Default 10.", "No"],
  ["waitFor(proposalId, opts?)", "Polls until the payment is final or timeoutMs passes, then returns its latest state.", "No"],
  ["paused()", "True when the Bridle contract is paused and nothing can be proposed.", "No"],
];

const stellarMethods: [string, string, string][] = [
  ["summary(id)", "Caps, what is left, escrow, review threshold, payees, expiry and any freeze.", "No"],
  ["rule(id)", "The raw rule, amounts in stroops.", "No"],
  ["check(id, payee, amount)", "Dry run: allowed, review (the owner approves first) or blocked.", "No"],
  ["pay(id, payee, amount)", "Pays XLM from the rule's escrow. Throws before sending if it would be blocked.", "Yes"],
];

const outcomes: [string, string][] = [
  ["ready", "Inside every limit and below the review threshold. pay() will clear."],
  ["review", "Allowed, but over the review threshold. The owner has a window to stop it; executableAt says when it can run."],
  ["blocked", "A rule stops it: wrong recipient, over a cap, expired or revoked. rule names which one. Tell the owner."],
];

const h2 = "text-[clamp(24px,3.4vw,38px)] font-semibold leading-[1.1] tracking-heading text-ink dark:text-white";
const h3 = "text-lg font-semibold tracking-[-0.02em] text-ink dark:text-white";
const body = "text-[15px] sm:text-base leading-[1.65] text-mute dark:text-dark-mute";
const link = "font-medium text-ink underline underline-offset-4 decoration-rule hover:decoration-current dark:text-white dark:decoration-dark-border";
const code = "font-mono text-[13px]";

function MethodTable({ rows, keyLabel }: { rows: [string, string, string][]; keyLabel: string }) {
  return (
    <div className="mt-6 overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-left text-[14.5px]">
        <thead>
          <tr className="border-b border-rule dark:border-dark-border font-mono text-xs uppercase tracking-label text-mute dark:text-dark-mute">
            <th className="py-2 pr-4 font-medium">Method</th>
            <th className="py-2 pr-4 font-medium">What it does</th>
            <th className="py-2 font-medium">{keyLabel}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([m, what, key]) => (
            <tr key={m} className="border-b border-rule dark:border-dark-border align-top">
              <td className="py-3 pr-4 font-mono text-[13px] text-ink dark:text-white whitespace-nowrap">{m}</td>
              <td className={`py-3 pr-4 ${body}`}>{what}</td>
              <td className={`py-3 ${body}`}>{key}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SdkPage() {
  return (
    <main>
      <Nav />
      <Container className="pt-14 sm:pt-24 pb-16 sm:pb-28">
        <Eyebrow>For developers</Eyebrow>
        <h1 className="max-w-[760px] text-[clamp(32px,5vw,56px)] font-semibold leading-[1.05] tracking-heading text-ink dark:text-white">
          Build Bridle into your app
        </h1>
        <p className={`mt-5 max-w-[640px] text-base sm:text-lg ${body}`}>
          <code className={code}>bridle-sdk</code> lets your code, or the agent you are building, read the spending rule its
          owner signed, check a payment before sending it, and propose it. The contract decides every payment. The SDK has
          no way to change a rule, widen a limit or approve a held payment.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3">
          <a href="https://www.npmjs.com/package/bridle-sdk" target="_blank" rel="noopener noreferrer" className={`text-[15px] ${link}`}>
            bridle-sdk on npm
          </a>
          <a href="https://github.com/Mofifoluwa-ade/Bridle/tree/main/sdk" target="_blank" rel="noopener noreferrer" className={`text-[15px] ${link}`}>
            Source
          </a>
          <Link href="/mcp" className={`text-[15px] ${link}`}>
            Using an AI app instead? Set up MCP
          </Link>
        </div>

        <nav aria-label="SDK guide" className="mt-10 grid gap-3 sm:grid-cols-3">
          {[
            ["01", "Install", "Add the package", "#install-title"],
            ["02", "Get an agent key", "From your Bridle dashboard", "#key-title"],
            ["03", "Make a payment", "Check it, then propose it", "#quick-title"],
          ].map(([number, title, description, href]) => (
            <a key={number} href={href} className="rounded-2xl border border-line dark:border-dark-border bg-white/70 dark:bg-dark-card/70 p-4 transition-colors hover:border-accent/50">
              <span className="font-mono text-[10px] text-accent dark:text-[#46D9A4]">{number}</span>
              <span className="mt-2 block text-sm font-semibold text-ink dark:text-white">{title}</span>
              <span className="mt-1 block text-xs text-mute dark:text-dark-mute">{description} →</span>
            </a>
          ))}
        </nav>

        <section className="mt-16 sm:mt-20" aria-labelledby="install-title">
          <h2 id="install-title" className={h2}>Install</h2>
          <p className={`mt-4 max-w-[640px] ${body}`}>
            Needs Node 22.22.2 or newer. TypeScript types are included. Everything runs on testnet: NEAR testnet, Base
            Sepolia, Robinhood Chain testnet and Stellar testnet.
          </p>
          <div className="mt-6">
            <CodeBlock code={install} label="Terminal" />
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="key-title">
          <h2 id="key-title" className={h2}>Get an agent key</h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            Reading a rule needs nothing. To propose a payment, your code signs as the agent, so it needs the agent&apos;s
            account and a key that can only propose payments.
          </p>
          <ol className={`mt-5 max-w-[680px] list-decimal space-y-2 pl-5 ${body}`}>
            <li>
              Open <Link className={link} href="/app/connect">Connect your agent</Link>, create the agent and fund it.
            </li>
            <li>
              Create a rule for it in <Link className={link} href="/app/mandates/new">Create a rule</Link>: chains, approved
              recipients and caps.
            </li>
            <li>
              Back on Connect your agent, open <strong className="text-ink dark:text-white">Advanced: a personal link instead</strong> and choose <strong className="text-ink dark:text-white">Create a scoped link</strong>.
              It starts with <code className={code}>bk2_</code>. Its key can only call <code className={code}>propose_payment</code> on
              the Bridle contract, so a leak cannot move the agent&apos;s own funds.
            </li>
            <li>Split it into an account and a key, and keep both in your server&apos;s environment.</li>
          </ol>
          <div className="mt-6 grid gap-4">
            <CodeBlock code={envFile} label=".env" />
            <CodeBlock code={splitLink} label="Or split it in code" />
          </div>
          <p className={`mt-5 max-w-[680px] ${body}`}>
            Never use an old link that starts with <code className={code}>bk_</code> without the 2: that is a full-access key.
            Keep the key on a server, never in a browser bundle, a chat or a git repository. To revoke it, rotate the scoped
            link or revoke the rule.
          </p>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="quick-title">
          <h2 id="quick-title" className={h2}>Make a payment</h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            Amounts are plain decimals in the rule&apos;s asset: USDC on Base, USDG on Robinhood, NEAR on Near. Never
            smallest units.
          </p>
          <div className="mt-6">
            <CodeBlock code={quickStart} label="TypeScript" />
          </div>

          <h3 className={`mt-10 ${h3}`}>What check() can say</h3>
          <ul className="mt-4 divide-y divide-rule dark:divide-dark-border border-y border-rule dark:border-dark-border">
            {outcomes.map(([o, d]) => (
              <li key={o} className="grid gap-1 py-4 sm:grid-cols-[120px_1fr] sm:gap-6">
                <span className="font-mono text-[13.5px] text-ink dark:text-white">{o}</span>
                <span className={`text-[15px] ${body}`}>{d}</span>
              </li>
            ))}
          </ul>
          <p className={`mt-5 max-w-[680px] ${body}`}>
            check() mirrors the contract so you can ask first. If the two ever disagree, the contract wins. A cleared payment
            is not yet a finished transfer: waitFor() until the status is <code className={code}>Executed</code>, then
            read <code className={code}>tx_hash</code>.
          </p>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="methods-title">
          <h2 id="methods-title" className={h2}>Methods</h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            <code className={code}>new Bridle({"{ contract, rpc?, agentAccount?, agentKey? }"})</code>. A payment
            is <code className={code}>{"{ chain, amount, recipient, asset? }"}</code> with chain{" "}
            <code className={code}>Base</code>, <code className={code}>Robinhood</code> or <code className={code}>Near</code>.
          </p>
          <MethodTable rows={methods} keyLabel="Needs the key" />

          <h3 className={`mt-10 ${h3}`}>Read-only use</h3>
          <p className={`mt-3 max-w-[680px] ${body}`}>
            Leave the key out to build a dashboard, an alert or a report on an agent&apos;s rules and payments.
          </p>
          <div className="mt-5">
            <CodeBlock code={readOnly} label="TypeScript" />
          </div>

          <h3 className={`mt-10 ${h3}`}>Errors and rejections</h3>
          <p className={`mt-3 max-w-[680px] ${body}`}>
            A payment the contract turns down comes back as a proposal with status <code className={code}>Rejected</code> and
            a reason. Bad input, a missing key or a network failure throws a <code className={code}>BridleError</code> with
            one plain sentence.
          </p>
          <div className="mt-5">
            <CodeBlock code={errors} label="TypeScript" />
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="stellar-title">
          <h2 id="stellar-title" className={`${h2} flex items-center gap-3`}>
            <ChainLogo chain="stellar" size={26} label={false} />
            Stellar
          </h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            Stellar rules pay XLM from an escrow the owner deposits into the rule. Defaults to Bridle&apos;s testnet
            contract; pass <code className={code}>contract</code> and <code className={code}>rpc</code> to change them.
          </p>
          <div className="mt-6">
            <CodeBlock code={stellar} label="TypeScript" />
          </div>
          <MethodTable rows={stellarMethods} keyLabel="Needs the secret" />
          <p className={`mt-5 max-w-[680px] ${body}`}>
            Stellar has no key limited to one contract call, so the secret controls the whole agent account. Give the agent
            its own account with only enough XLM for fees. The escrow stays in the contract.
          </p>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="links-title">
          <h2 id="links-title" className={h2}>Claim links</h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            Read what happened to a claim link on NEAR or Stellar: waiting, claimed and by whom, taken back or expired.
            get() works out the public key and looks up only that; the secret never leaves your code. There is no way to make
            or cancel a link here, because a link pays whoever opens it, outside any rule.
          </p>
          <div className="mt-6">
            <CodeBlock code={links} label="TypeScript" />
          </div>
        </section>

        <section className="mt-16 sm:mt-20" aria-labelledby="limits-title">
          <h2 id="limits-title" className={h2}>What the SDK cannot do</h2>
          <p className={`mt-4 max-w-[680px] ${body}`}>
            It cannot create, loosen, revoke or veto a rule, add a recipient, approve a held payment or withdraw a bond.
            Those are the owner&apos;s, in the Bridle dashboard. If a payment is blocked, the right move is to tell the owner,
            not to retry with a different amount or address.
          </p>
          <p className={`mt-3 max-w-[680px] ${body}`}>
            On testnet for now; amounts have no real value. Solana is planned and not payable. There is no bug bounty yet.
            One may be planned in the future, but not now.
          </p>
          <ul className={`mt-6 grid gap-2 ${body}`}>
            <li><a className={link} href="https://github.com/Mofifoluwa-ade/Bridle/tree/main/sdk#readme" target="_blank" rel="noopener noreferrer">SDK readme</a> on GitHub</li>
            <li><Link className={link} href="/docs">Docs</Link>: how rules, review and execution work</li>
            <li><Link className={link} href="/mcp">MCP setup</Link>: the same rules for AI apps</li>
          </ul>
        </section>
      </Container>
      <Footer />
    </main>
  );
}
