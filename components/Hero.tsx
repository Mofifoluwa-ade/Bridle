import Link from "next/link";
import { Container, Eyebrow, PrimaryButton, SecondaryButton } from "./Container";
import { ChainLogo } from "./ChainLogo";
import { HeroGrid } from "./HeroGrid";
import { MandateCard } from "./MandateCard";
import { CONFIG } from "@/lib/config";

export function Hero() {
  return (
    <div className="relative overflow-x-clip">
      <div aria-hidden className="hero-grid pointer-events-none absolute inset-x-0 -top-24 h-[640px]" />
      <HeroGrid />
      <div aria-hidden className="hero-glow pointer-events-none absolute right-[-6rem] top-0 h-[420px] w-[420px] rounded-full bg-accent/[0.07] blur-3xl dark:bg-accent-dark/[0.08]" />
    <Container className="relative pb-20 sm:pb-28 pt-8 sm:pt-16">
      <div id="top" className="relative grid items-center gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(360px,0.95fr)] lg:gap-16">
        <div className="min-w-0">
          <div className="mb-7 inline-flex items-center gap-2 rounded-full border border-line bg-white/80 px-3.5 py-2 shadow-sm dark:border-dark-border dark:bg-dark-card/80">
            <ChainLogo chain="near" size={18} />
            <ChainLogo chain="base" size={18} className="-ml-0.5" />
            <ChainLogo chain="robinhood" size={18} className="-ml-0.5" />
            <ChainLogo chain="stellar" size={18} className="-ml-0.5" />
            <span className="font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.12em] text-mute dark:text-dark-mute">
              Testnet
            </span>
          </div>
          <Eyebrow>Policy-bound payments for autonomous agents</Eyebrow>
          <h1 className="max-w-[760px] text-[clamp(36px,4.7vw,62px)] font-semibold leading-[1.015] tracking-display text-ink dark:text-white">
            <span className="hero-word-mask"><span className="hero-word" style={{ animationDelay: "0ms" }}>Steer</span></span>{" "}
            <span className="hero-word-mask"><span className="hero-word" style={{ animationDelay: "30ms" }}>your</span></span>{" "}
            <span className="hero-word-mask"><span className="hero-word" style={{ animationDelay: "60ms" }}>agents,</span></span>
            <br />
            <span className="text-[#7A8494] dark:text-[#9BA3AF]">
              <span className="hero-word-mask"><span className="hero-word" style={{ animationDelay: "90ms" }}>don&rsquo;t</span></span>{" "}
              <span className="hero-word-mask"><span className="hero-word" style={{ animationDelay: "120ms" }}>trust</span></span>{" "}
              <span className="hero-word-mask"><span className="hero-word" style={{ animationDelay: "150ms" }}>them.</span></span>
            </span>
          </h1>
          <p className="mt-5 sm:mt-7 max-w-[520px] text-[17px] sm:text-[19px] leading-[1.65] text-mute dark:text-dark-mute">
            Bridle lets an AI agent pay without holding a key to your funds. You sign the limits once, on NEAR or on Stellar. The contract enforces them, and you keep the veto.
          </p>
          <div className="mt-7 sm:mt-9 flex flex-wrap gap-3">
            <PrimaryButton href="/app/mandates/new" large>
              Create a rule <span aria-hidden className="ml-2">↗</span>
            </PrimaryButton>
            <SecondaryButton href="/mcp">Connect an agent</SecondaryButton>
          </div>
          <div className="mt-5 flex flex-col gap-1.5 text-[14px] leading-[1.6] text-mute dark:text-dark-mute sm:flex-row sm:flex-wrap sm:gap-x-6">
            <span>
              No wallet yet?{" "}
              <Link href="/break" className="font-medium text-ink underline underline-offset-2 hover:text-accent dark:text-white dark:hover:text-accent-dark">
                Try to break a rule
              </Link>
            </span>
            <span>
              Building an agent?{" "}
              <Link href="/mcp" className="font-medium text-ink underline underline-offset-2 hover:text-accent dark:text-white dark:hover:text-accent-dark">
                MCP setup
              </Link>{" "}
              or the{" "}
              <Link href="/sdk" className="font-medium text-ink underline underline-offset-2 hover:text-accent dark:text-white dark:hover:text-accent-dark">
                SDK
              </Link>
            </span>
          </div>
          <p className="mt-6 max-w-[520px] text-[13px] leading-[1.65] text-mute dark:text-dark-mute">
            Your agent can only propose payments: on NEAR with a restricted function-call key, on Stellar from the rule&rsquo;s own escrow. It cannot change the rule or move funds directly.
          </p>
          <p className="mt-3 max-w-[520px] text-[13px] leading-[1.65] text-mute dark:text-dark-mute">
            Test tokens only, nothing real is at stake.{" "}
            {CONFIG.contractId ? (
              <a href={`${CONFIG.explorer}/address/${CONFIG.contractId}`} target="_blank" rel="noopener noreferrer" className="inline-block py-1 underline underline-offset-2 hover:text-ink dark:hover:text-white">
                See the contract on the explorer
              </a>
            ) : null}
            {CONFIG.contractId ? " · " : null}
            <a href="https://github.com/Mofifoluwa-ade/Bridle" target="_blank" rel="noopener noreferrer" className="inline-block py-1 underline underline-offset-2 hover:text-ink dark:hover:text-white">
              Source on GitHub
            </a>
          </p>
          <div className="mt-7 flex flex-wrap gap-x-5 gap-y-2 border-t border-line pt-5 font-mono text-[10px] uppercase tracking-[0.1em] text-mute dark:border-dark-border dark:text-dark-mute">
            <span className="inline-flex items-center gap-2"><ChainLogo chain="near" size={16} />Native payments</span>
            <span className="inline-flex items-center gap-2"><ChainLogo chain="stellar" size={16} />Native XLM</span>
            <span className="inline-flex items-center gap-2"><ChainLogo chain="base" size={16} /><ChainLogo chain="robinhood" size={16} className="-ml-1" />Via Chain Signatures</span>
            <span className="inline-flex items-center gap-2"><ChainLogo chain="solana" size={16} />Planned</span>
          </div>
        </div>
        <div className="w-full min-w-0 lg:pl-2">
          <MandateCard />
        </div>
      </div>
    </Container>
    </div>
  );
}
