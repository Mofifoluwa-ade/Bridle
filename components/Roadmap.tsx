import Link from "next/link";
import { Container, Eyebrow } from "./Container";
import { TimelineScroller } from "./TimelineScroller";

type Item = { text: string; done: boolean };

type Stage = {
  tag: string;
  title: string;
  state: "live" | "next" | "later";
  items: Item[];
};

const done = (text: string): Item => ({ text, done: true });
const todo = (text: string): Item => ({ text, done: false });

const stages: Stage[] = [
  {
    tag: "Now",
    title: "Live on testnet",
    state: "live",
    items: [
      done("Spending rules enforced on-chain, on NEAR and Stellar"),
      done("NEAR, USDC on Base Sepolia, USDG on Robinhood Chain and XLM"),
      done("Pay links, claim links and Telegram alerts"),
      done("Passkey sign-in with no wallet, on NEAR and Stellar"),
      done("bridle-mcp for agents"),
    ],
  },
  {
    tag: "Next",
    title: "Hardening",
    state: "next",
    items: [
      done("Self-audit findings fixed and published"),
      todo("Deploy the fixed contract and verify end to end"),
      todo("A separate executor account"),
      todo("On-chain payment requests"),
    ],
  },
  {
    tag: "Then",
    title: "Mainnet",
    state: "next",
    items: [todo("NEAR and Stellar mainnet once testnet holds up"), todo("Real assets, with small limits at first")],
  },
  {
    tag: "Later",
    title: "More chains",
    state: "later",
    items: [todo("Solana signing"), todo("More chains and assets behind the same rule")],
  },
  {
    tag: "Exploring",
    title: "Agent to agent",
    state: "later",
    items: [todo("Agents paying other agents, each under its own rule")],
  },
  {
    tag: "Always",
    title: "In the open",
    state: "live",
    items: [done("Source on GitHub, built in public"), done("Tell us what to build next")],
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
                    <Progress items={s.items} />
                    <ul className="mt-3 space-y-2">
                      {s.items.map((it) => (
                        <li key={it.text} className="flex gap-2 text-[14px] leading-[1.55]">
                          <span
                            aria-hidden
                            className={`mt-[5px] flex h-3.5 w-3.5 flex-none items-center justify-center rounded-full border ${
                              it.done
                                ? "border-accent bg-accent text-white dark:border-accent-dark dark:bg-accent-dark dark:text-ink"
                                : "border-line dark:border-dark-border"
                            }`}
                          >
                            {it.done && (
                              <svg viewBox="0 0 12 12" className="h-2 w-2" fill="none" stroke="currentColor" strokeWidth="2.2">
                                <path d="M2.5 6.2 5 8.5l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
                              </svg>
                            )}
                          </span>
                          <span className={it.done ? "text-ink dark:text-white" : "text-mute dark:text-dark-mute"}>
                            <span className="sr-only">{it.done ? "Done: " : "To do: "}</span>
                            {it.text}
                          </span>
                        </li>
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

/** "2 of 4 done" with a thin bar, so each stage shows how far along it is. */
function Progress({ items }: { items: Item[] }) {
  const n = items.filter((i) => i.done).length;
  const pct = Math.round((n / items.length) * 100);
  return (
    <div className="mt-2.5">
      <div className="flex items-center justify-between font-mono text-[10.5px] uppercase tracking-[0.1em] text-mute dark:text-dark-mute">
        <span>
          {n} of {items.length} done
        </span>
        <span>{pct}%</span>
      </div>
      <div
        role="progressbar"
        aria-valuenow={n}
        aria-valuemin={0}
        aria-valuemax={items.length}
        aria-label={`${n} of ${items.length} done`}
        className="mt-1.5 h-1 overflow-hidden rounded-full bg-line dark:bg-dark-border"
      >
        <div className="h-full rounded-full bg-accent dark:bg-accent-dark" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
