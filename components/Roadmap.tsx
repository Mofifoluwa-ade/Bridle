import Link from "next/link";
import { Container, Eyebrow } from "./Container";
import { TimelineScroller } from "./TimelineScroller";

type Stage = {
  tag: string;
  title: string;
  state: "live" | "next" | "later";
  items: string[];
};

const stages: Stage[] = [
  {
    tag: "Now",
    title: "Live on testnet",
    state: "live",
    items: [
      "Spending rules enforced by a NEAR contract",
      "Native NEAR, USDC on Base Sepolia, and USDG on Robinhood Chain",
      "Stellar rules enforced by a Soroban contract, paid in XLM",
      "Telegram alerts on every chain",
      "Payment-request links, claim links and one-click Pay",
      "bridle-mcp for agents",
    ],
  },
  {
    tag: "Next",
    title: "Hardening",
    state: "next",
    items: [
      "Self-audit findings fixed and published in the docs",
      "Deploy the fixed contract and verify end to end",
      "A separate executor account",
      "On-chain payment requests",
    ],
  },
  {
    tag: "Then",
    title: "Mainnet",
    state: "next",
    items: [
      "Launch on NEAR and Stellar mainnet once testnet holds up",
      "Real assets, with limits kept small at first",
    ],
  },
  {
    tag: "Later",
    title: "More chains",
    state: "later",
    items: [
      "Solana signing",
      "More chains and assets behind the same rule",
    ],
  },
  {
    tag: "Exploring",
    title: "Agent to agent",
    state: "later",
    items: [
      "Agents paying other agents, each under its own rule",
    ],
  },
  {
    tag: "Always",
    title: "In the open",
    state: "later",
    items: [
      "Source on GitHub, built in public",
      "Tell us what to build next",
    ],
  },
];

const dot: Record<Stage["state"], string> = {
  live: "bg-accent dark:bg-accent-dark border-accent dark:border-accent-dark",
  next: "bg-white dark:bg-dark-card border-accent dark:border-accent-dark",
  later: "bg-white dark:bg-dark-card border-line dark:border-dark-border",
};

export function Roadmap() {
  return (
    <Container className="pb-20 pt-16 sm:pb-28 sm:pt-24">
      <section id="roadmap" aria-labelledby="roadmap-title">
        <Eyebrow>Roadmap</Eyebrow>
        <h2 id="roadmap-title" className="max-w-[680px] text-[clamp(29px,4.4vw,50px)] font-semibold leading-[1.06] tracking-display text-ink dark:text-white">
          Where Bridle is going.
        </h2>
        <p className="mt-4 max-w-[560px] text-[16px] leading-[1.65] text-mute dark:text-dark-mute">
          These are plans, in order, without dates. What works today and what it still trusts are written out in the{" "}
          <Link href="/docs#status" className="text-accent underline underline-offset-4 dark:text-accent-dark">docs</Link>.
        </p>

        <div className="mt-20 sm:mt-24">
          <TimelineScroller>
            <div className="relative md:w-max md:pr-10">
              <span aria-hidden className="absolute left-[11px] top-3 bottom-3 w-px bg-line dark:bg-dark-border md:left-3 md:right-0 md:top-[11px] md:h-px md:w-auto md:bottom-auto" />
              <ol className="relative grid gap-8 md:flex md:gap-5">
                {stages.map((s, i) => (
                  <li key={s.title} data-reveal-item style={{ "--i": i } as React.CSSProperties} className="relative pl-9 md:w-[280px] md:flex-none md:pl-0 md:pt-9">
                    <span aria-hidden className={`absolute left-0 top-1 h-[23px] w-[23px] rounded-full border-2 md:top-0 ${dot[s.state]}`} />
                    <p className="font-mono text-[10px] uppercase tracking-[0.13em] text-accent dark:text-accent-dark">{s.tag}</p>
                    <h3 className="mt-1.5 text-[19px] font-semibold tracking-heading text-ink dark:text-white">{s.title}</h3>
                    <ul className="mt-3 space-y-2">
                      {s.items.map((it) => (
                        <li key={it} className="text-[14px] leading-[1.55] text-mute dark:text-dark-mute">{it}</li>
                      ))}
                    </ul>
                  </li>
                ))}
                {[0.6, 0.35, 0.18].map((o) => (
                  <li key={o} aria-hidden className="relative hidden md:block md:w-[90px] md:flex-none md:pt-9" style={{ opacity: o }}>
                    <span className="absolute top-0 h-[23px] w-[23px] rounded-full border-2 border-line bg-white dark:border-dark-border dark:bg-dark-card" />
                  </li>
                ))}
              </ol>
            </div>
          </TimelineScroller>
        </div>
      </section>
    </Container>
  );
}
