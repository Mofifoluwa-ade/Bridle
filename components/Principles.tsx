import type { ReactNode } from "react";
import { Container, Eyebrow } from "./Container";
import { SpotlightGrid } from "./SpotlightGrid";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

const principles: { number: string; title: string; body: string; icon: ReactNode }[] = [
  {
    number: "01",
    title: "Policy before payment",
    body: "Every proposal is checked on-chain against the rule, by the NEAR or Stellar contract, not by an agent prompt or a dashboard-side rule.",
    icon: <Icon><path d="M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7l8-4z" /><path d="M8.5 12l2.2 2.2 4.8-5" /></Icon>,
  },
  {
    number: "02",
    title: "Authority stays bounded",
    body: "The agent can only propose payments, on NEAR with a restricted function-call key and on Stellar from the rule's escrow. It cannot edit the rule or move funds directly.",
    icon: <Icon><circle cx="8" cy="15" r="4" /><path d="M11 12l9-9M17 6l3 3" /></Icon>,
  },
  {
    number: "03",
    title: "Tighten immediately",
    body: "Owners can reduce limits or revoke access at once. Looser limits wait through a challenge window. The approved recipients are fixed when you sign.",
    icon: <Icon><path d="M12 3v18M5 10l7-7 7 7" /><path d="M5 21h14" /></Icon>,
  },
  {
    number: "04",
    title: "Keep a human veto",
    body: "Threshold payments can wait for review. Watchers can flag suspicious proposals, and the owner keeps the final say.",
    icon: <Icon><circle cx="12" cy="12" r="9" /><path d="M10 9v6M14 9v6" /></Icon>,
  },
];

export function Principles() {
  return (
    <section className="bg-ink text-[#F3F4F6]">
      <Container className="py-16 sm:py-24">
        <div id="principles" aria-labelledby="principles-title">
          <Eyebrow tone="dark">Principles</Eyebrow>
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <h2 id="principles-title" className="max-w-[650px] text-[clamp(30px,4.3vw,48px)] font-semibold leading-[1.07] tracking-heading text-white">
              Your agent can pay without holding your keys.
            </h2>
            <p className="max-w-[330px] text-sm leading-[1.7] text-[#A3ABB8]">
              The agent can ask. The rule decides what is allowed.
            </p>
          </div>
          <SpotlightGrid className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {principles.map((p) => (
              <article key={p.number} data-reveal-item data-spot style={{ "--i": Number(p.number) - 1 } as React.CSSProperties} className="spot rounded-2xl border border-white/10 bg-white/[0.025] p-5 sm:p-6">
                <div className="flex h-[52px] w-[52px] items-center justify-center rounded-full border border-white/15 bg-white/[0.04] text-white">
                  {p.icon}
                </div>
                <h3 className="mt-7 text-[18px] font-semibold tracking-[-0.02em] text-white">{p.title}</h3>
                <p className="mt-3 text-[14px] leading-[1.7] text-[#A3ABB8]">{p.body}</p>
              </article>
            ))}
          </SpotlightGrid>
        </div>
      </Container>
    </section>
  );
}
