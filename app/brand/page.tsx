import type { Metadata } from "next";
import { ogMeta } from "@/lib/og";
import Link from "next/link";
import { BrandSwatch } from "@/components/BrandSwatch";
import { Container } from "@/components/Container";
import { Footer } from "@/components/Footer";
import { LogoMark, Wordmark } from "@/components/Logo";
import { Nav } from "@/components/Nav";

export const metadata: Metadata = {
  ...ogMeta({
    path: "/brand",
    kind: "Brand",
    title: "How Bridle looks and sounds",
    sub: "The line, the mark, the colours, the type and the voice.",
    description: "How Bridle looks and sounds: the line, the mark, the colours, the type and the voice. Steer your agents, don't trust them.",
  }),
  alternates: { canonical: "/brand" },
};

const sections = [
  ["essence", "Essence"],
  ["personality", "Personality"],
  ["voice", "Voice"],
  ["naming", "Naming"],
  ["logo", "Logo"],
  ["colour", "Colour"],
  ["type", "Type"],
  ["interface", "Interface"],
  ["access", "Accessibility"],
  ["in-use", "In use"],
  ["assets", "Assets"],
] as const;

type Swatch = { name: string; hex: string; use: string; dark?: boolean };
const palette: { title: string; note: string; swatches: Swatch[] }[] = [
  {
    title: "Core",
    note: "Ink and paper do most of the work.",
    swatches: [
      { name: "Ink", hex: "#0E1116", use: "Text, dark surfaces, the primary button.", dark: true },
      { name: "Paper", hex: "#F6F7F9", use: "The page background." },
      { name: "White", hex: "#FFFFFF", use: "Cards on paper." },
    ],
  },
  {
    title: "Neutrals",
    note: "For hierarchy, borders and supporting text.",
    swatches: [
      { name: "Mute", hex: "#5B6470", use: "Secondary text.", dark: true },
      { name: "Faint", hex: "#687180", use: "Quiet text that still needs to be read." },
      { name: "Haze", hex: "#7A8494", use: "Large display text and placeholders only." },
      { name: "Dim", hex: "#A3ABB8", use: "Disabled and tertiary text." },
      { name: "Rule", hex: "#C9CFD8", use: "Dividers and outlines." },
      { name: "Line", hex: "#E3E6EB", use: "Hairlines on cards." },
      { name: "Night", hex: "#2A313C", use: "Raised surfaces on ink.", dark: true },
    ],
  },
  {
    title: "Accent and status",
    note: "Emerald marks what is allowed or active. Red and amber appear only when something is blocked or waiting.",
    swatches: [
      { name: "Emerald", hex: "#0A7C59", use: "The accent on light: active, approved, links.", dark: true },
      { name: "Emerald on dark", hex: "#46D9A4", use: "The accent on ink." },
      { name: "Emerald tint", hex: "#E7F2EE", use: "Background of approved and active labels." },
      { name: "Alert", hex: "#B42318", use: "Blocked, stopped, failed. Never for decoration.", dark: true },
      { name: "Alert tint", hex: "#FDECEA", use: "Background of blocked labels." },
      { name: "Caution", hex: "#B54708", use: "Waiting for a person, needs deposit.", dark: true },
      { name: "Caution tint", hex: "#FEF3E2", use: "Background of review labels." },
    ],
  },
  {
    title: "Dark theme",
    note: "Keep the contrast between cards and the page.",
    swatches: [
      { name: "Dark background", hex: "#0B0E14", use: "The app canvas.", dark: true },
      { name: "Dark card", hex: "#12161F", use: "Raised surfaces.", dark: true },
      { name: "Card hover", hex: "#171D28", use: "Interactive surfaces.", dark: true },
      { name: "Dark subtle", hex: "#181F2C", use: "Nested surfaces.", dark: true },
      { name: "Dark border", hex: "#1E2532", use: "Dividers in the dark theme.", dark: true },
      { name: "Dark mute", hex: "#828D9F", use: "Secondary text in the dark theme.", dark: true },
    ],
  },
];

const traits = [
  { t: "Calm", m: "Reads as something under control, never alarmed.", s: "Generous space, one accent colour, alert colours only when something needs attention." },
  { t: "Exact", m: "Names the number, the rule and the limit.", s: "Stablecoin amounts, plain-language rules, monospace type for values." },
  { t: "Candid", m: "States its limits openly.", s: "An honest-edges section, no overclaiming, a label on any simulated interface." },
];

const principles = [
  { t: "Say the rule, not the feeling.", m: "“Up to $50 a day” beats “stay safe”." },
  { t: "Plain over clever.", m: "Short sentences, under about 20 words. Favour the verbs that match the product: set, sign, propose, veto, revoke." },
  { t: "Be candid about limits.", m: "If version one does not do something, say so. “Transfers only” is a feature of honesty." },
  { t: "Stay calm under attack.", m: "When something is blocked, say what and why. No exclamation marks and no alarm words." },
];

const rewrites = [
  ["Military-grade AI guard keeps your funds 100% safe", "Up to $50 a day, to three approved recipients."],
  ["Transaction rejected!", "Blocked. Recipient not on the list."],
  ["Trustless agent wallet", "An agent wallet with no key to steal."],
  ["No data yet", "Waiting for the agent."],
  ["Your agent was hacked", "The agent tried to overspend. Blocked."],
];

const useWords = ["rule", "propose", "veto", "revoke", "limit", "bond", "approved recipient", "steer", "agent", "contract", "payment", "transfer", "blocked", "waiting", "frozen"];
const avoidWords = ["trustless", "unhackable", "guaranteed", "100% safe", "revolutionary", "AI-powered", "next-gen", "seamless", "drained", "rugged", "exploited", "nuked"];

const contexts = [
  ["Landing page", "Confident and spare", "Steer your agents, don’t trust them."],
  ["Product interface", "Neutral and exact", "Waiting for your veto. Above the $20 threshold."],
  ["Blocked or frozen states", "Calm and specific", "Agent frozen. Every pending payment is cancelled."],
  ["Social posts", "Plain, one idea per post", "Your AI agent doesn’t need your private key. It needs a bridle."],
  ["Docs and README", "Candid", "v1 limits: transfers only, stablecoin caps, one trust assumption."],
] as const;

const mechanics = [
  "Sentence case everywhere, including buttons and headings. “Bridle” is always capitalised.",
  "No em dashes and no exclamation marks. Use a comma, a colon or a full stop.",
  "Numerals for every amount, limit, count and duration: “3 approved recipients”, “10 min”.",
  "Whole units in rules (“$50 a day”, “100 XLM in total”). Two decimals in feeds for dollar stablecoins ($18.00). Approximations start with “≈”.",
  "The ticker follows the amount: “5 XLM”, “20.00 USDC”. Name the chain when it is not obvious: “USDC on Base”.",
  "Values, addresses and amounts are set in monospace. Shorten long addresses in the middle: GDWU…DIAG.",
  "User pages carry no developer instructions: no env vars, CLI commands, JSON or contract method names.",
];

const moments = [
  ["Errors", "What happened, why, and what to do next.", "Wallet is on another network. Switch it to Testnet to sign."],
  ["Empty states", "What we are waiting for and what ends the wait.", "No rules yet. Create one to cap what your agent can spend."],
  ["Confirmations", "Name the effect before the click.", "Stop this rule? The agent can no longer pay from it."],
  ["Success", "Quiet. No celebration.", "Rule created."],
] as const;

const names = [
  ["Bridle", "The product and the company. One word, capital B. Never “BRIDLE” or “Bridle Protocol” in running text."],
  ["Bit", "The Bridle Telegram bot, @bitforbridlebot. Shown as “Bit | Bridle” where a display name appears."],
  ["bridle-mcp", "The MCP server on npm that connects an agent. Lowercase, in monospace."],
  ["Spending rule", "What an owner creates. “Mandate” only in docs, the SDK and contract references."],
  ["usebridle.xyz", "Lowercase, without https:// or www in running text."],
  ["No token", "There is no Bridle token. Never name a ticker, and treat any “Bridle token” as a scam."],
] as const;

const pitches = [
  ["One line", "Your AI agent can pay, inside limits you set once."],
  ["Short", "Bridle lets an AI agent spend without holding your key. You sign a spending rule once, a contract checks every payment, and you keep the veto."],
  ["Boilerplate", "Bridle lets an AI agent spend within a limit you set. The contract enforces the limit and you keep the veto. On testnet for now."],
] as const;

const messages = [
  ["No key to steal", "The agent never holds the owner’s private key."],
  ["Rules, not trust", "A contract checks every payment, not the agent’s good behaviour."],
  ["You keep the veto", "Payments above your threshold pause for review, and you can stop a rule at any time."],
  ["Works across chains", "One rule model for NEAR, Base, Robinhood Chain and Stellar."],
] as const;

const glossary = [
  ["Mandate", "Spending rule"],
  ["Propose a payment", "Payment request"],
  ["Veto", "Block"],
  ["Revoke", "Stop"],
  ["Bond", "Deposit"],
  ["Cooling threshold", "Pause above"],
  ["Challenge window", "Review window"],
  ["Allowlist", "Approved recipients"],
  ["MCP server", "Connect an agent"],
  ["Testnet", "On testnet for now"],
] as const;

type Tone = "ok" | "warn" | "bad" | "neutral";
const ruleStates: [string, Tone, string][] = [
  ["Active", "ok", "The agent can pay inside the rule."],
  ["Needs deposit", "warn", "Exists, but cannot pay until it is funded."],
  ["Expired", "neutral", "The end date has passed. Nothing more can be spent."],
  ["Stopped", "bad", "The owner stopped it. Nothing more can be spent."],
];
const paymentStates: [string, Tone, string][] = [
  ["Blocked", "bad", "Blocked by your spending rules."],
  ["Paused", "warn", "Paused for review. The owner can approve or cancel it."],
  ["Approved", "ok", "Passed all rules. Ready to send."],
  ["Sent", "ok", "Payment sent."],
  ["Cancelled", "neutral", "You cancelled this payment. No money was sent."],
  ["Expired", "neutral", "Timed out without approval. No money was sent."],
];
// Same label styles as the app (components/app/ui.tsx).
const toneCls: Record<Tone, string> = {
  neutral: "bg-paper text-mute border border-line dark:bg-dark-bg dark:text-dark-mute dark:border-dark-border",
  ok: "bg-accent-tint text-accent border border-accent/20 dark:bg-accent-tint/15 dark:text-accent-dark",
  warn: "bg-warn-tint text-warn border border-warn/20 dark:bg-warn-tint/15",
  bad: "bg-bad-tint text-bad border border-bad/20 dark:bg-bad-tint/15",
};

const contrast = [
  ["Ink on paper", "17.64", "All text"],
  ["Mute on white", "6.00", "All text"],
  ["Mute on paper", "5.59", "All text"],
  ["Faint on paper", "4.60", "All text"],
  ["Emerald on white", "5.20", "All text"],
  ["Emerald on paper", "4.85", "All text"],
  ["White on emerald", "5.20", "Buttons and the logo"],
  ["Alert on white", "6.57", "All text"],
  ["Caution on white", "5.43", "All text"],
  ["Dark text on dark card", "16.88", "All text"],
  ["Dark mute on dark card", "5.40", "All text"],
  ["Emerald on dark, on dark card", "10.10", "All text"],
  ["Haze on paper", "3.53", "Text 24 px and up only"],
  ["Mute on ink", "3.15", "Fails. Never use."],
] as const;

const strokes = [
  ["40 px and up, every lockup", "4.5"],
  ["28 to 39 px", "5"],
  ["20 to 27 px", "6"],
  ["16 to 19 px (favicon)", "6.5"],
] as const;

const typeScale = [
  ["Display", "Instrument Sans 600 · 48–76 px · −0.04em", "Hero and page titles"],
  ["Heading", "600 · 28–46 px · −0.03em", "Section titles"],
  ["Subhead", "600 · 18–24 px · −0.02em", "Card titles"],
  ["Body", "400 · 14–16 px · line height 1.65", "Interface and docs"],
  ["Label", "JetBrains Mono · 10–12 px · uppercase · +0.12em", "Eyebrows and card labels"],
  ["Value", "JetBrains Mono 500 · 13–26 px", "Amounts, addresses, rule numbers"],
] as const;

const socialSizes = [
  ["Profile photo", "400 × 400", "The mark alone, centred"],
  ["X header", "1500 × 500", "Key content in the middle third"],
  ["Wide post", "1200 × 675", "The default"],
  ["Link card", "1200 × 630", "One per page"],
  ["LinkedIn banner", "1584 × 396", "Words right of centre"],
  ["Film and slides", "1920 × 1080", "Light and dark"],
] as const;

const assets = [
  ["/bridle-mark.svg", "Mark (SVG)", "Every use of the mark. Takes the text colour."],
  ["/icon.svg", "Favicon (SVG)", "Ink or paper by system theme."],
  ["/logo.png", "Logo (PNG)", "2400 × 1520, for tools that cannot take SVG."],
  ["/bridle-og-v2.png", "Social image (PNG)", "1200 × 630 default link card."],
] as const;

const card = "rounded-[20px] border border-line bg-white p-6 dark:border-dark-border dark:bg-dark-card";
const sub = "text-[22px] font-semibold tracking-[-0.02em] text-ink dark:text-white";
const micro = "font-mono text-[10px] uppercase tracking-[0.13em]";

function Heading({ n, eyebrow, title, copy }: { n: string; eyebrow: string; title: string; copy?: string }) {
  return (
    <div className="mb-10 grid gap-3 md:grid-cols-[130px_1fr] md:gap-8">
      <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-mute dark:text-dark-mute">{n} / {eyebrow}</p>
      <div>
        <h2 className="text-[clamp(28px,4vw,44px)] font-semibold leading-[1.08] tracking-heading text-ink dark:text-white">{title}</h2>
        {copy && <p className="mt-4 max-w-[640px] text-[16px] leading-[1.7] text-mute dark:text-dark-mute">{copy}</p>}
      </div>
    </div>
  );
}


/** The mark's geometry, for the logo examples below. Real uses take LogoMark. */
function MarkSvg({ size = 64, stroke = 4.5, fill = "none", paint = "currentColor", children }: { size?: number; stroke?: number; fill?: string; paint?: string; children?: React.ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden>
      {children}
      <path d="M24 10V58" stroke={paint} strokeWidth={stroke} strokeLinecap="round" />
      <circle cx="35" cy="21" r="11" stroke={paint} strokeWidth={stroke} fill={fill} />
      <circle cx="37" cy="45" r="13" stroke={paint} strokeWidth={stroke} fill={fill} />
    </svg>
  );
}

function LogoTile({ ok = false, label, note, ground, children }: { ok?: boolean; label: string; note: string; ground: string; children: React.ReactNode }) {
  return (
    <figure className="min-w-0 overflow-hidden rounded-[18px] border border-line bg-white dark:border-dark-border dark:bg-dark-card">
      <div className={`relative grid h-36 place-items-center overflow-hidden sm:h-40 ${ground}`}>
        {children}
        <span
          aria-hidden
          className={`absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full text-[13px] font-bold text-white ring-2 ring-white ${ok ? "bg-accent" : "bg-bad"}`}
        >
          {ok ? "✓" : "✕"}
        </span>
      </div>
      <figcaption className="border-t border-line px-4 py-3 dark:border-dark-border">
        <p className="text-[13.5px] font-semibold">
          <span className="sr-only">{ok ? "Allowed: " : "Not allowed: "}</span>
          {label}
        </p>
        <p className="mt-0.5 text-[12.5px] leading-[1.45] text-mute dark:text-dark-mute">{note}</p>
      </figcaption>
    </figure>
  );
}

type LogoExample = { label: string; note: string; ground: string; art: React.ReactNode };

const lockup = (size = 30, text = "text-[22px]") => (
  <span className="flex items-center gap-2.5">
    <LogoMark size={size} strokeWidth={4.5} />
    <Wordmark className={text} />
  </span>
);

const allowedLogos: LogoExample[] = [
  { label: "Ink on white", note: "The default on light grounds.", ground: "bg-white text-ink", art: <LogoMark size={64} strokeWidth={4.5} /> },
  { label: "Ink on paper", note: "Page grounds in light mode.", ground: "bg-paper text-ink", art: <LogoMark size={64} strokeWidth={4.5} /> },
  { label: "White on ink", note: "Dark sections, title cards.", ground: "bg-ink text-white", art: <LogoMark size={64} strokeWidth={4.5} /> },
  { label: "White on emerald", note: "Rare accent moments only.", ground: "bg-accent text-white", art: <LogoMark size={64} strokeWidth={4.5} /> },
  { label: "Horizontal lockup", note: "Headers, docs, partner pages.", ground: "bg-white text-ink", art: lockup() },
  {
    label: "Stacked lockup",
    note: "Square spaces and ink grounds.",
    ground: "bg-ink text-white",
    art: (
      <span className="flex flex-col items-center gap-2">
        <LogoMark size={40} strokeWidth={4.5} />
        <Wordmark className="text-[20px]" />
      </span>
    ),
  },
  {
    label: "App icon",
    note: "White mark on an ink tile.",
    ground: "bg-paper",
    art: (
      <span className="grid h-20 w-20 place-items-center rounded-[22px] bg-ink text-white">
        <LogoMark size={44} strokeWidth={5} />
      </span>
    ),
  },
  {
    label: "Small sizes",
    note: "Heavier stroke as it shrinks.",
    ground: "bg-white text-ink",
    art: (
      <span className="flex items-end gap-4">
        <LogoMark size={40} strokeWidth={4.5} />
        <LogoMark size={28} strokeWidth={5} />
        <LogoMark size={20} strokeWidth={6} />
        <LogoMark size={16} strokeWidth={6.5} />
      </span>
    ),
  },
];

const misuses: LogoExample[] = [
  { label: "Stretched", note: "Never change its proportions.", ground: "bg-white text-ink", art: <span className="inline-block scale-x-[1.6]"><LogoMark size={60} strokeWidth={4.5} /></span> },
  { label: "Rotated", note: "The line is always upright.", ground: "bg-white text-ink", art: <span className="inline-block rotate-[28deg]"><LogoMark size={60} strokeWidth={4.5} /></span> },
  { label: "Recoloured", note: "Ink, white or emerald only.", ground: "bg-white", art: <MarkSvg size={60} paint="#7C3AED" /> },
  {
    label: "Gradient",
    note: "One flat colour at a time.",
    ground: "bg-white",
    art: (
      <MarkSvg size={60} paint="url(#brand-misuse-grad)">
        <defs>
          <linearGradient id="brand-misuse-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#46D9A4" />
            <stop offset="1" stopColor="#2563EB" />
          </linearGradient>
        </defs>
      </MarkSvg>
    ),
  },
  { label: "Filled rings", note: "The rings stay open.", ground: "bg-white text-ink", art: <MarkSvg size={60} fill="currentColor" /> },
  { label: "Wrong weight", note: "Follow the stroke table.", ground: "bg-white text-ink", art: <MarkSvg size={60} stroke={1.4} /> },
  {
    label: "Shadows and glows",
    note: "No effects of any kind.",
    ground: "bg-ink text-accent-dark",
    art: <span className="inline-block [filter:drop-shadow(0_0_10px_#46D9A4)_drop-shadow(4px_6px_0_rgba(255,255,255,0.35))]"><LogoMark size={60} strokeWidth={4.5} /></span>,
  },
  { label: "Low contrast", note: "Mute on ink fails at 3.15:1.", ground: "bg-ink text-mute", art: <LogoMark size={60} strokeWidth={4.5} /> },
  {
    label: "Busy ground",
    note: "Flat, calm grounds only.",
    ground: "text-ink [background:repeating-linear-gradient(45deg,#46D9A4_0_10px,#F6F7F9_10px_20px,#C9CFD8_20px_30px)]",
    art: <LogoMark size={60} strokeWidth={4.5} />,
  },
  {
    label: "Other font",
    note: "The wordmark is Instrument Sans.",
    ground: "bg-white text-ink",
    art: (
      <span className="flex items-center gap-2.5">
        <LogoMark size={30} strokeWidth={4.5} />
        <span className="font-serif text-[24px] italic">bridle</span>
      </span>
    ),
  },
  {
    label: "Rearranged lockup",
    note: "Mark first, at the set gap.",
    ground: "bg-white text-ink",
    art: (
      <span className="flex items-center gap-8">
        <Wordmark className="text-[20px]" />
        <LogoMark size={22} strokeWidth={6} />
      </span>
    ),
  },
  {
    label: "Extra shapes",
    note: "No badges, sparkles or horses.",
    ground: "bg-white text-ink",
    art: (
      <span className="relative grid h-[84px] w-[84px] place-items-center rounded-full border-[3px] border-ink">
        <LogoMark size={44} strokeWidth={4.5} />
        <span className="absolute -right-1 -top-1 text-[18px] text-accent">✦</span>
        <span className="absolute -bottom-1 -left-2 text-[13px] text-accent">✦</span>
      </span>
    ),
  },
];

export default function BrandPage() {
  return (
    <main className="min-h-screen bg-paper text-ink dark:bg-dark-bg dark:text-dark-text">
      <Nav />
      <Container>
        {/* Hero */}
        <div className="border-b border-line pb-12 pt-10 dark:border-dark-border sm:pb-16 sm:pt-16">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <span className="inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-mute dark:border-dark-border dark:text-dark-mute">
              <span className="h-1.5 w-1.5 rounded-full bg-accent dark:bg-accent-dark" /> Brand guidelines
            </span>
            <span className="font-mono text-[11px] text-mute dark:text-dark-mute">Last updated December 2026</span>
          </div>
          <div className="mt-12 grid gap-10 lg:grid-cols-[1.2fr_0.8fr] lg:items-end">
            <div>
              <h1 className="max-w-3xl text-[clamp(40px,7vw,76px)] font-semibold leading-[1] tracking-display text-ink dark:text-white">
                Steer your agents,
                <br />
                <span className="text-haze dark:text-dark-mute">don’t trust them.</span>
              </h1>
              <p className="mt-6 max-w-xl text-[17px] leading-[1.7] text-mute dark:text-dark-mute">
                How Bridle looks and sounds. Use this page when you write about Bridle, build with it or draw next to it.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <a href="#colour" className="inline-flex min-h-[44px] items-center rounded-full bg-ink px-5 text-[14px] font-semibold text-white transition-opacity hover:opacity-85 dark:bg-white dark:text-ink">
                  Jump to colour <span aria-hidden className="ml-2">↓</span>
                </a>
                <a href="#assets" className="inline-flex min-h-[44px] items-center rounded-full border border-rule px-5 text-[14px] font-semibold text-ink transition-colors hover:bg-white dark:border-dark-border dark:text-white dark:hover:bg-dark-card">
                  Download the logo
                </a>
              </div>
            </div>
            <div className="relative overflow-hidden rounded-[24px] bg-ink p-7 text-white sm:p-10">
              <div aria-hidden className="absolute -right-10 -top-12 h-56 w-56 rounded-full border border-white/10" />
              <div aria-hidden className="absolute -right-1 top-8 h-40 w-40 rounded-full border border-white/10" />
              <div className="relative">
                <LogoMark size={60} strokeWidth={3.5} />
                <p className="mt-12 max-w-sm text-[28px] font-semibold leading-[1.15] tracking-heading">
                  You set the limits once.
                  <br />
                  The contract enforces them.
                </p>
                <p className="mt-4 max-w-xs text-[14px] leading-[1.6] text-white/60">You keep the veto.</p>
                <div className="mt-10 flex items-center justify-between border-t border-white/10 pt-4 font-mono text-[10px] uppercase tracking-[0.14em] text-white/50">
                  <span>Bridle</span>
                  <span>Identity 01 to 11</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-[minmax(0,1fr)] gap-12 py-12 lg:grid-cols-[180px_minmax(0,1fr)] lg:gap-16 lg:py-16">
          <aside className="min-w-0 lg:sticky lg:top-8 lg:h-fit">
            <p className={`mb-4 ${micro} text-mute dark:text-dark-mute`}>On this page</p>
            <nav aria-label="On this page" className="flex gap-2 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
              {sections.map(([id, label], i) => (
                <a key={id} href={`#${id}`} className="shrink-0 rounded-lg px-3 py-2 text-[14px] text-mute transition-colors hover:bg-white hover:text-ink dark:text-dark-mute dark:hover:bg-dark-card dark:hover:text-white">
                  <span className="mr-2 font-mono text-[10px] text-accent dark:text-accent-dark">0{i + 1}</span>
                  {label}
                </a>
              ))}
            </nav>
            <p className="mt-6 hidden max-w-[170px] text-[12.5px] leading-[1.6] text-mute dark:text-dark-mute lg:block">Use this page as the source of truth for Bridle brand decisions.</p>
          </aside>

          <div className="min-w-0 space-y-24 sm:space-y-28">
            {/* 01 Essence */}
            <section id="essence" className="scroll-mt-8">
              <Heading n="01" eyebrow="Essence" title="Bridle is the brand of steering." copy="It makes agent autonomy safe by putting a clear, checkable limit around what an agent can do." />
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  ["What it is", "Policy-bound payments for AI agents. The owner signs a spending rule once, the agent pays inside it without holding a key, and a contract checks every payment: on NEAR (for NEAR, Base and Robinhood Chain) and on Stellar."],
                  ["Who it is for", "Developers and teams who want agents to move money and need to cap the downside, and anyone who must grasp the idea in one glance."],
                  ["The promise", "You set the limits once, the contract enforces them, and you keep the veto."],
                  ["What “Bridle” means", "A bridle does not stop a horse. It lets the rider set the direction while the horse does the work. Here the agent does the work, and your rules set where it can go."],
                ].map(([k, v]) => (
                  <div key={k} className={card}>
                    <p className={`${micro} text-accent dark:text-accent-dark`}>{k}</p>
                    <p className="mt-3 text-[16px] leading-[1.65]">{v}</p>
                  </div>
                ))}
              </div>
              <p className="mt-6 max-w-[640px] text-[14px] leading-[1.7] text-mute dark:text-dark-mute">
                What the brand is not: hype, fear or cute. It avoids drain-and-rug language, horse clipart and anything that sounds like a promise of safety it cannot keep.
              </p>
            </section>

            {/* 02 Personality */}
            <section id="personality" className="scroll-mt-8">
              <Heading n="02" eyebrow="Personality" title="Calm, exact, candid." />
              <div className="rounded-[20px] bg-accent-tint p-6 text-ink dark:bg-[#172B25] dark:text-white sm:p-8">
                <div className="grid gap-8 sm:grid-cols-3">
                  {traits.map((t) => (
                    <div key={t.t}>
                      <p className="text-[26px] font-semibold tracking-[-0.03em]">{t.t}</p>
                      <p className="mt-2 text-[15px] leading-[1.6]">{t.m}</p>
                      <p className="mt-3 border-t border-black/10 pt-3 text-[13.5px] leading-[1.6] opacity-70 dark:border-white/15">{t.s}</p>
                    </div>
                  ))}
                </div>
              </div>
            </section>

            {/* 03 Voice */}
            <section id="voice" className="scroll-mt-8">
              <Heading n="03" eyebrow="Voice" title="A precise, unhurried colleague." copy="Bridle states the rule, names the limit and never raises its voice." />
              <ol className="grid gap-x-10 gap-y-8 md:grid-cols-2">
                {principles.map((p, i) => (
                  <li key={p.t} className="border-t border-rule pt-5 dark:border-dark-border">
                    <span className="font-mono text-[12px] text-mute dark:text-dark-mute">0{i + 1}</span>
                    <h3 className="mt-2 text-[20px] font-semibold tracking-[-0.02em]">{p.t}</h3>
                    <p className="mt-2 text-[15px] leading-[1.65] text-mute dark:text-dark-mute">{p.m}</p>
                  </li>
                ))}
              </ol>

              <h3 className={`mt-16 ${sub}`}>Before and after</h3>
              <div className="mt-5 overflow-hidden rounded-[20px] border border-line bg-white dark:border-dark-border dark:bg-dark-card">
                <div className={`hidden grid-cols-2 border-b border-line px-6 py-3 ${micro} text-mute dark:border-dark-border dark:text-dark-mute sm:grid`}>
                  <span>Instead of</span>
                  <span>Write</span>
                </div>
                {rewrites.map(([bad, good]) => (
                  <div key={bad} className="grid gap-1 border-b border-line px-6 py-4 last:border-b-0 dark:border-dark-border sm:grid-cols-2 sm:gap-6">
                    <p className="text-[15px] text-mute line-through decoration-rule dark:text-dark-mute dark:decoration-dark-border">{bad}</p>
                    <p className="text-[15px] font-medium">{good}</p>
                  </div>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>Words</h3>
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <p className={`${micro} text-accent dark:text-accent-dark`}>Use</p>
                  <p className="mt-4 flex flex-wrap gap-2">
                    {useWords.map((w) => (
                      <span key={w} className="rounded-full bg-accent-tint px-3 py-1.5 text-[13px] font-medium text-accent dark:bg-accent-tint/15 dark:text-accent-dark">{w}</span>
                    ))}
                  </p>
                </div>
                <div className={card}>
                  <p className={`${micro} text-bad`}>Avoid</p>
                  <p className="mt-4 flex flex-wrap gap-2">
                    {avoidWords.map((w) => (
                      <span key={w} className="rounded-full bg-bad-tint px-3 py-1.5 text-[13px] font-medium text-bad dark:bg-bad-tint/15">{w}</span>
                    ))}
                  </p>
                </div>
              </div>
              <p className="mt-5 max-w-[680px] text-[14px] leading-[1.7] text-mute dark:text-dark-mute">
                Bridle does not remove trust in the signing network, so any claim of “trustless” would contradict the product’s own limits. They are written out in the <Link href="/docs#status" className="underline underline-offset-4">docs</Link>.
              </p>

              <h3 className={`mt-16 ${sub}`}>Tone by context</h3>
              <div className="mt-5 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
                {contexts.map(([where, tone, ex]) => (
                  <div key={where} className={card}>
                    <p className={`${micro} text-mute dark:text-dark-mute`}>{where}</p>
                    <p className="mt-2 text-[14px] font-semibold">{tone}</p>
                    <p className="mt-4 border-t border-line pt-4 text-[16px] leading-[1.5] tracking-[-0.01em] dark:border-dark-border">{ex}</p>
                  </div>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>Mechanics</h3>
              <ul className="mt-5 max-w-[680px] list-disc space-y-3 pl-5 text-[15px] leading-[1.65] text-mute dark:text-dark-mute">
                {mechanics.map((m) => (
                  <li key={m}>{m}</li>
                ))}
              </ul>

              <h3 className={`mt-16 ${sub}`}>Writing for each moment</h3>
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {moments.map(([k, rule, ex]) => (
                  <div key={k} className={card}>
                    <p className={`${micro} text-mute dark:text-dark-mute`}>{k}</p>
                    <p className="mt-2 text-[14px] font-semibold">{rule}</p>
                    <p className="mt-4 border-t border-line pt-4 text-[15.5px] leading-[1.5] dark:border-dark-border">{ex}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* 04 Naming and messaging */}
            <section id="naming" className="scroll-mt-8">
              <Heading n="04" eyebrow="Naming" title="Say it the same way every time." copy="The names we use, the pitch at three lengths and the four messages behind everything we say." />
              <div className="overflow-hidden rounded-[20px] border border-line bg-white dark:border-dark-border dark:bg-dark-card">
                {names.map(([k, v]) => (
                  <div key={k} className="grid gap-1 border-b border-line px-6 py-4 last:border-b-0 dark:border-dark-border sm:grid-cols-[180px_1fr] sm:gap-6">
                    <p className="font-mono text-[14px] font-medium">{k}</p>
                    <p className="text-[14.5px] leading-[1.6] text-mute dark:text-dark-mute">{v}</p>
                  </div>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>The pitch</h3>
              <div className="mt-5 grid gap-4 md:grid-cols-3">
                {pitches.map(([k, v]) => (
                  <div key={k} className={card}>
                    <p className={`${micro} text-accent dark:text-accent-dark`}>{k}</p>
                    <p className="mt-3 text-[15.5px] leading-[1.6]">{v}</p>
                  </div>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>Key messages</h3>
              <ol className="mt-5 grid gap-x-10 gap-y-6 md:grid-cols-2">
                {messages.map(([t, m], i) => (
                  <li key={t} className="border-t border-rule pt-4 dark:border-dark-border">
                    <span className="font-mono text-[12px] text-mute dark:text-dark-mute">0{i + 1}</span>
                    <p className="mt-1.5 text-[18px] font-semibold tracking-[-0.02em]">{t}</p>
                    <p className="mt-1.5 text-[14.5px] leading-[1.6] text-mute dark:text-dark-mute">{m}</p>
                  </li>
                ))}
              </ol>
            </section>

            {/* 05 Logo */}
            <section id="logo" className="scroll-mt-8">
              <Heading n="05" eyebrow="Logo" title="One line, two rings." copy="The mark is a single vertical line with two rings: a bridle seen side on. It takes the colour of the text around it. Use the supplied files and do not redraw it." />
              <div className="grid gap-4 md:grid-cols-3">
                <div className="grid h-56 place-items-center rounded-[22px] border border-line bg-white text-ink">
                  <LogoMark size={88} strokeWidth={4.5} title="Bridle mark in ink on white" />
                </div>
                <div className="grid h-56 place-items-center rounded-[22px] bg-ink text-white">
                  <LogoMark size={88} strokeWidth={4.5} title="Bridle mark in white on ink" />
                </div>
                <div className="grid h-56 place-items-center rounded-[22px] bg-accent text-white">
                  <LogoMark size={88} strokeWidth={4.5} title="Bridle mark in white on emerald" />
                </div>
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>With the wordmark</p>
                  <div className="mt-5 flex items-center gap-3 text-ink dark:text-white">
                    <LogoMark size={36} strokeWidth={4.5} />
                    <Wordmark className="text-[26px]" />
                  </div>
                  <p className="mt-5 text-[14px] leading-[1.65] text-mute dark:text-dark-mute">Set the name in Instrument Sans, semibold, with tight tracking. Always capitalised.</p>
                </div>
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>Small sizes</p>
                  <div className="mt-5 flex items-end gap-6 text-ink dark:text-white">
                    <LogoMark size={48} strokeWidth={4.5} />
                    <LogoMark size={32} strokeWidth={5} />
                    <LogoMark size={20} strokeWidth={6} />
                  </div>
                  <p className="mt-5 text-[14px] leading-[1.65] text-mute dark:text-dark-mute">Use a heavier stroke as the mark gets small, so the rings stay open.</p>
                </div>
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>Construction</p>
                  <ul className="mt-4 space-y-2.5 text-[14.5px] leading-[1.6] text-mute dark:text-dark-mute">
                    <li>A 64-unit grid. The line runs from (24, 10) to (24, 58).</li>
                    <li>Upper ring at (35, 21), radius 11. Lower ring at (37, 45), radius 13. The rings do not touch the line.</li>
                    <li>Round caps, no fill, one stroke weight.</li>
                    <li>Clear space: the upper ring’s diameter (22 units) on every side.</li>
                    <li>Minimum size: 16 px for the mark, 96 px wide for the lockup.</li>
                  </ul>
                </div>
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>Stroke by size</p>
                  <div className="mt-4 divide-y divide-line dark:divide-dark-border">
                    {strokes.map(([size, w]) => (
                      <div key={size} className="flex items-center justify-between py-2.5 text-[14.5px]">
                        <span>{size}</span>
                        <span className="font-mono">{w}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <h3 className={`mt-16 ${sub}`}>Signature</h3>
              <p className="mt-3 max-w-[640px] text-[15px] leading-[1.65] text-mute dark:text-dark-mute">The mark and the name, locked together. Use one of these arrangements rather than building your own.</p>
              <div className="mt-5 grid gap-4 md:grid-cols-3">
                <div className="grid h-44 place-items-center rounded-[22px] border border-line bg-white text-ink">
                  <div className="flex items-center gap-3"><LogoMark size={34} strokeWidth={4.5} /><Wordmark className="text-[26px]" /></div>
                </div>
                <div className="grid h-44 place-items-center rounded-[22px] bg-ink text-white">
                  <div className="flex flex-col items-center gap-3"><LogoMark size={44} strokeWidth={4.5} /><Wordmark className="text-[24px]" /></div>
                </div>
                <div className="grid h-44 place-items-center rounded-[22px] bg-accent text-white">
                  <div className="flex items-center gap-3"><LogoMark size={34} strokeWidth={4.5} /><Wordmark className="text-[26px]" /></div>
                </div>
              </div>
              <p className="mt-3 text-[13px] text-mute dark:text-dark-mute">Horizontal on light, stacked on ink, horizontal on emerald.</p>

              <h3 className={`mt-16 ${sub}`}>Allowed</h3>
              <p className="mt-3 max-w-[640px] text-[15px] leading-[1.65] text-mute dark:text-dark-mute">These are the only ways the logo appears. Pick the one that suits the ground.</p>
              <div className="mt-5 grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3 sm:gap-4 lg:grid-cols-[repeat(4,minmax(0,1fr))]">
                {allowedLogos.map((l) => (
                  <LogoTile key={l.label} ok label={l.label} note={l.note} ground={l.ground}>
                    {l.art}
                  </LogoTile>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>Not allowed</h3>
              <p className="mt-3 max-w-[640px] text-[15px] leading-[1.65] text-mute dark:text-dark-mute">Each of these breaks the mark. If a layout seems to need one of them, change the layout, not the logo.</p>
              <div className="mt-5 grid grid-cols-[repeat(2,minmax(0,1fr))] gap-3 sm:gap-4 lg:grid-cols-[repeat(4,minmax(0,1fr))]">
                {misuses.map((l) => (
                  <LogoTile key={l.label} label={l.label} note={l.note} ground={l.ground}>
                    {l.art}
                  </LogoTile>
                ))}
              </div>

              <div className="mt-6 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <p className={`${micro} text-accent dark:text-accent-dark`}>Do</p>
                  <ul className="mt-4 space-y-2.5 text-[14.5px] leading-[1.6]">
                    <li>Use the supplied files, or <span className="font-mono text-[13px]">LogoMark</span> in code.</li>
                    <li>Use one colour: ink, white or emerald, from the pairings above.</li>
                    <li>Keep clear space of one upper-ring width on every side.</li>
                    <li>Thicken the stroke at small sizes, following the stroke table.</li>
                    <li>Use the horizontal lockup by default and the stacked one on ink or in square spaces.</li>
                    <li>Use the mark alone below 96 px wide, and as the favicon, app icon and profile photo.</li>
                    <li>Put the mark on a flat, calm ground with strong contrast.</li>
                    <li>Match a partner mark in height, with a thin rule between them.</li>
                  </ul>
                </div>
                <div className={card}>
                  <p className={`${micro} text-bad`}>Do not</p>
                  <ul className="mt-4 space-y-2.5 text-[14.5px] leading-[1.6] text-mute dark:text-dark-mute">
                    <li>Stretch, squash, skew, rotate or mirror it.</li>
                    <li>Recolour it outside ink, white and emerald, or use two colours at once.</li>
                    <li>Use a gradient, a texture or a pattern inside the strokes.</li>
                    <li>Fill the rings, move them, join them to the line or change the stroke weight.</li>
                    <li>Add shadows, glows, outlines, bevels or 3D.</li>
                    <li>Place it on a busy photo, a pattern or a low-contrast ground.</li>
                    <li>Set “Bridle” in another font, in lowercase, or rearrange the lockup.</li>
                    <li>Add a horse, reins, sparkles or any other shape, or put it inside a badge.</li>
                    <li>Animate it in ways that change its shape. A simple fade is fine.</li>
                  </ul>
                </div>
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                {[
                  ["/bridle-mark.svg", "Mark (SVG)"],
                  ["/logo.png", "Logo (PNG)"],
                  ["/bridle-og-v2.png", "Social image (PNG)"],
                ].map(([href, label]) => (
                  <a key={href} href={href} download className="inline-flex min-h-[44px] items-center rounded-full border border-rule px-5 text-[14px] font-semibold transition-colors hover:bg-white dark:border-dark-border dark:hover:bg-dark-card">
                    {label} <span aria-hidden className="ml-2">↓</span>
                  </a>
                ))}
              </div>
            </section>

            {/* 06 Colour */}
            <section id="colour" className="scroll-mt-8">
              <Heading n="06" eyebrow="Colour" title="One accent. Alerts only when needed." copy="Mostly ink, paper and grey. Click any swatch to copy its value." />
              <div className="space-y-10">
                {palette.map((g) => (
                  <div key={g.title}>
                    <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
                      <h3 className="text-[18px] font-semibold">{g.title}</h3>
                      <p className="max-w-md text-[13px] leading-[1.5] text-mute dark:text-dark-mute">{g.note}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 xl:grid-cols-4">
                      {g.swatches.map((s) => (
                        <BrandSwatch key={s.name} name={s.name} hex={s.hex} use={s.use} dark={s.dark} />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-6 max-w-[680px] text-[14px] leading-[1.7] text-mute dark:text-dark-mute">
                One meaning each: emerald is active or approved, amber is waiting for a person, red is blocked or stopped, grey is over. Ink and paper carry about 85% of any screen and the accent 5% or less. Never use blue, purple, yellow or gradients.
              </p>

              <h3 className={`mt-16 ${sub}`}>Contrast</h3>
              <p className="mt-3 max-w-[640px] text-[15px] leading-[1.65] text-mute dark:text-dark-mute">Measured against WCAG 2.1. Re-check whenever a token changes.</p>
              <div className="mt-5 overflow-hidden rounded-[20px] border border-line bg-white dark:border-dark-border dark:bg-dark-card">
                {contrast.map(([pair, ratio, use]) => (
                  <div key={pair} className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-b border-line px-6 py-3 last:border-b-0 dark:border-dark-border sm:grid-cols-[1fr_90px_200px]">
                    <p className="text-[14.5px]">{pair}</p>
                    <p className="text-right font-mono text-[14px] sm:text-left">{ratio}</p>
                    <p className={`col-span-2 text-[13.5px] sm:col-span-1 ${use.startsWith("Fails") ? "font-semibold text-bad" : "text-mute dark:text-dark-mute"}`}>{use}</p>
                  </div>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>Progress bars</h3>
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-mute dark:text-dark-mute">Available today</span>
                    <span className="font-mono font-semibold">50.00 USDC</span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full border border-line bg-white dark:border-dark-border dark:bg-dark-card"><div className="h-full w-full rounded-full bg-accent dark:bg-accent-dark" /></div>
                  <p className="mt-4 text-[14px] leading-[1.6] text-mute dark:text-dark-mute">A bar shows what its label says. “Available today” fills with what is left.</p>
                </div>
                <div className={card}>
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-mute dark:text-dark-mute">Available today</span>
                    <span className="font-mono font-semibold text-mute dark:text-dark-mute">0 NEAR · expired</span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full border border-line dark:border-dark-border"><div className="h-full w-full rounded-full bg-mute/35 dark:bg-dark-mute/40" /></div>
                  <p className="mt-4 text-[14px] leading-[1.6] text-mute dark:text-dark-mute">A rule that is over gets a full grey bar, never an empty one.</p>
                </div>
              </div>
            </section>

            {/* 07 Type */}
            <section id="type" className="scroll-mt-8">
              <Heading n="07" eyebrow="Type" title="Instrument Sans for words. JetBrains Mono for values." />
              <div className="grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>Instrument Sans · 400 500 600 700</p>
                  <p className="mt-5 text-[44px] font-semibold leading-[1.02] tracking-display">Aa</p>
                  <p className="mt-3 text-[26px] font-semibold leading-[1.1] tracking-heading">Steer your agents.</p>
                  <p className="mt-3 text-[16px] leading-[1.65] text-mute dark:text-dark-mute">Headings are semibold with tight tracking. Body text is regular at a generous line height.</p>
                </div>
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>JetBrains Mono · 400 500</p>
                  <p className="mt-5 font-mono text-[44px] leading-[1.02]">Aa</p>
                  <p className="mt-3 font-mono text-[20px]">$18.00 → 0x71C…b87</p>
                  <p className="mt-3 text-[16px] leading-[1.65] text-mute dark:text-dark-mute">For amounts, addresses, hashes, rules and small uppercase labels.</p>
                </div>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {typeScale.map(([a, b, c]) => (
                  <div key={a} className="rounded-[16px] border border-line p-4 dark:border-dark-border">
                    <p className="text-[12px] text-mute dark:text-dark-mute">{a}</p>
                    <p className="mt-2 font-mono text-[13px] leading-[1.5]">{b}</p>
                    <p className="mt-1 text-[12px] text-mute dark:text-dark-mute">{c}</p>
                  </div>
                ))}
              </div>
              <ul className="mt-6 max-w-[680px] list-disc space-y-2 pl-5 text-[14.5px] leading-[1.65] text-mute dark:text-dark-mute">
                <li>Sentence case. Uppercase only for small mono labels.</li>
                <li>Monospace for values and labels only, never for body text, headings or buttons.</li>
                <li>Tabular figures wherever numbers line up. Body lines of 50 to 80 characters.</li>
                <li>Emphasis from size and space before weight. No italics in the interface.</li>
                <li>Both families are open source under the SIL Open Font License.</li>
              </ul>
            </section>

            {/* 08 Interface */}
            <section id="interface" className="scroll-mt-8">
              <Heading n="08" eyebrow="Interface" title="The interface should feel governed." copy="Clear surfaces, deliberate spacing and explicit states. Each component says what is happening and what happens next." />
              <div className={`${card} sm:p-7`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[14px] font-semibold">Spending rule</p>
                    <p className="mt-1 text-[12px] text-mute dark:text-dark-mute">Example only, with made-up numbers</p>
                  </div>
                  <span className="rounded-full bg-accent-tint px-3 py-1.5 text-[12px] font-medium text-accent dark:bg-accent-tint/15 dark:text-accent-dark">Active</span>
                </div>
                <div className="mt-7 grid gap-6 sm:grid-cols-3">
                  <div><p className="text-[12px] text-mute dark:text-dark-mute">Daily limit</p><p className="mt-2 font-mono text-[24px]">$250.00</p><p className="mt-1 text-[12px] text-mute dark:text-dark-mute">$84.00 left today</p></div>
                  <div><p className="text-[12px] text-mute dark:text-dark-mute">Per-payment cap</p><p className="mt-2 font-mono text-[24px]">$50.00</p><p className="mt-1 text-[12px] text-mute dark:text-dark-mute">Most one payment can be</p></div>
                  <div><p className="text-[12px] text-mute dark:text-dark-mute">Review threshold</p><p className="mt-2 font-mono text-[24px]">$20.00</p><p className="mt-1 text-[12px] text-mute dark:text-dark-mute">Above this, you can veto</p></div>
                </div>
                <div className="mt-7 h-2 overflow-hidden rounded-full bg-line dark:bg-dark-border"><div className="h-full w-2/3 rounded-full bg-accent dark:bg-accent-dark" /></div>
                <div className="mt-6 flex flex-wrap gap-2 border-t border-line pt-5 dark:border-dark-border">
                  <span className="rounded-full border border-line px-3 py-1.5 text-[12px] dark:border-dark-border">3 approved recipients</span>
                  <span className="rounded-full border border-line px-3 py-1.5 text-[12px] dark:border-dark-border">NEAR testnet</span>
                </div>
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div className={card}>
                  <p className="text-[14px] font-semibold">Layout</p>
                  <ul className="mt-3 space-y-2 text-[14px] leading-[1.6] text-mute dark:text-dark-mute">
                    <li>Align content to a consistent grid.</li>
                    <li>Use whitespace to set hierarchy.</li>
                    <li>Keep cards and borders quiet.</li>
                    <li>Use rounded corners consistently, not decoratively.</li>
                  </ul>
                </div>
                <div className={card}>
                  <p className="text-[14px] font-semibold">States</p>
                  <ul className="mt-3 space-y-2 text-[14px] leading-[1.6] text-mute dark:text-dark-mute">
                    <li>Show status as a word, not colour alone.</li>
                    <li>Explain why a payment is blocked.</li>
                    <li>Keep proposed, waiting and executed distinct.</li>
                    <li>Keep errors calm and actionable.</li>
                  </ul>
                </div>
              </div>

              <h3 className={`mt-16 ${sub}`}>Status words</h3>
              <p className="mt-3 max-w-[640px] text-[15px] leading-[1.65] text-mute dark:text-dark-mute">The same words and colours in the app, the bot and the docs. A status is always a word, never colour alone.</p>
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {[["Rules", ruleStates], ["Payments", paymentStates]].map(([title, rows]) => (
                  <div key={title as string} className={card}>
                    <p className={`${micro} text-mute dark:text-dark-mute`}>{title as string}</p>
                    <div className="mt-4 space-y-3">
                      {(rows as [string, Tone, string][]).map(([label, tone, line]) => (
                        <div key={label} className="flex items-start gap-3">
                          <span className={`inline-flex h-[26px] min-w-[104px] flex-none items-center justify-center rounded-full px-3 text-[12.5px] font-semibold ${toneCls[tone]}`}>{label}</span>
                          <span className="pt-0.5 text-[14px] leading-[1.5] text-mute dark:text-dark-mute">{line}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>Plain words in the product</h3>
              <p className="mt-3 max-w-[640px] text-[15px] leading-[1.65] text-mute dark:text-dark-mute">Screens, posts and onboarding use the plain term. Docs and the SDK keep the technical term and explain it once.</p>
              <div className="mt-5 overflow-hidden rounded-[20px] border border-line bg-white dark:border-dark-border dark:bg-dark-card">
                <div className={`grid grid-cols-2 border-b border-line px-6 py-3 ${micro} text-mute dark:border-dark-border dark:text-dark-mute`}>
                  <span>Technical</span>
                  <span>Users see</span>
                </div>
                {glossary.map(([tech, plain]) => (
                  <div key={tech} className="grid grid-cols-2 border-b border-line px-6 py-3 last:border-b-0 dark:border-dark-border">
                    <p className="font-mono text-[13.5px] text-mute dark:text-dark-mute">{tech}</p>
                    <p className="text-[14.5px] font-medium">{plain}</p>
                  </div>
                ))}
              </div>

              <h3 className={`mt-16 ${sub}`}>Buttons and motion</h3>
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <div className="flex flex-wrap gap-2">
                    <span className="inline-flex min-h-[44px] items-center rounded-xl bg-ink px-5 text-[15px] font-semibold text-white dark:bg-white dark:text-ink">Create rule</span>
                    <span className="inline-flex min-h-[44px] items-center rounded-xl border border-rule bg-white px-5 text-[15px] font-semibold dark:border-dark-border dark:bg-dark-card">Cancel</span>
                    <span className="inline-flex min-h-[44px] items-center rounded-xl border border-bad/30 bg-bad-tint/60 px-5 text-[15px] font-semibold text-bad dark:bg-bad-tint/15">Stop rule</span>
                  </div>
                  <p className="mt-4 text-[14px] leading-[1.6] text-mute dark:text-dark-mute">One ink button per screen. Outline for everything else. Stopping and blocking are red until confirmed. Heights 36, 44 and 50 px.</p>
                </div>
                <div className={card}>
                  <ul className="space-y-2.5 text-[14.5px] leading-[1.6] text-mute dark:text-dark-mute">
                    <li>Motion lasts 150 to 250 ms and shows a change of state, never decoration.</li>
                    <li>Respect reduced motion: no movement, instant changes.</li>
                    <li>Cards: 20 to 24 px corners, a hairline border, no heavy shadow. Spacing on a 4 px base.</li>
                    <li>Line icons on a 24 px grid, 1.8 px stroke, in the text colour.</li>
                  </ul>
                </div>
              </div>
            </section>

            {/* 09 Accessibility */}
            <section id="access" className="scroll-mt-8">
              <Heading n="09" eyebrow="Accessibility" title="Readable by everyone, on every screen." copy="Accessibility is part of being exact. If someone cannot read the limit, the limit is not clear." />
              <div className="grid gap-4 md:grid-cols-2">
                {[
                  ["Contrast", "Body text at 4.5:1 or more, large text at 3:1. Use the contrast table above."],
                  ["Never colour alone", "Every status has a word, and an icon where there is room."],
                  ["Keyboard and focus", "Every control works with the keyboard and shows a visible focus state."],
                  ["Touch", "Targets are at least 44 by 44 px on mobile."],
                  ["Meaningful labels", "Progress bars say what they measure. Images say what they show. Decorative shapes stay hidden."],
                  ["Plain language", "Short sentences and common words, at a reading age of about 12."],
                ].map(([k, v]) => (
                  <div key={k} className={card}>
                    <p className="text-[15px] font-semibold">{k}</p>
                    <p className="mt-2 text-[14.5px] leading-[1.6] text-mute dark:text-dark-mute">{v}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* 10 In use */}
            <section id="in-use" className="scroll-mt-8">
              <Heading n="10" eyebrow="In use" title="Say what it does not do." copy="One character across product, docs and posts. Adapt the format, not the voice." />
              <div className="grid gap-4 md:grid-cols-2">
                <div className="rounded-[20px] bg-ink p-6 text-white sm:p-8">
                  <p className={`${micro} text-white/45`}>Website</p>
                  <p className="mt-10 text-[30px] font-semibold leading-[1.1] tracking-heading">Steer your agents,<br />don’t trust them.</p>
                  <p className="mt-4 max-w-xs text-[14px] leading-[1.6] text-white/60">You set the limits once. The contract enforces them.</p>
                </div>
                <div className={`${card} sm:p-8`}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>Social and developer posts</p>
                  <p className="mt-10 text-[24px] font-semibold leading-[1.2] tracking-heading">Your AI agent doesn’t need your private key. It needs a bridle.</p>
                  <p className="mt-4 text-[14px] leading-[1.6] text-mute dark:text-dark-mute">One idea per post. Be specific about what is live, what runs on a testnet and what is still planned.</p>
                </div>
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>Sizes</p>
                  <div className="mt-4 divide-y divide-line dark:divide-dark-border">
                    {socialSizes.map(([k, size, note]) => (
                      <div key={k} className="grid grid-cols-[1fr_auto] gap-x-4 py-2.5">
                        <span className="text-[14.5px]">{k}</span>
                        <span className="font-mono text-[13.5px]">{size}</span>
                        <span className="col-span-2 text-[12.5px] text-mute dark:text-dark-mute">{note}</span>
                      </div>
                    ))}
                  </div>
                  <p className="mt-4 text-[13.5px] leading-[1.6] text-mute dark:text-dark-mute">Real screens only, no device mockups. No emoji, no exclamation marks, no price talk. Numbers go in the post text, not the image.</p>
                </div>
                <div className={card}>
                  <p className={`${micro} text-mute dark:text-dark-mute`}>Telegram: Bit</p>
                  <div className="mt-4 rounded-2xl bg-paper p-4 dark:bg-dark-bg">
                    <p className="text-[12px] font-semibold">Bit | Bridle</p>
                    <p className="mt-1.5 text-[14.5px] leading-[1.55]">Rule #4 paid <span className="font-mono">5 XLM</span> to <span className="font-mono">GDWU…DIAG</span>.</p>
                    <p className="mt-1 text-[13px] text-accent dark:text-accent-dark">View payment</p>
                  </div>
                  <ul className="mt-4 space-y-2 text-[14px] leading-[1.6] text-mute dark:text-dark-mute">
                    <li>What happened, which rule, how much, to whom, and a link.</li>
                    <li>Alerts arrive in a private chat, never in a group.</li>
                    <li>Bit never asks for a key, seed phrase or signature in chat. Moderators never DM first.</li>
                  </ul>
                </div>
              </div>

              <div className={`mt-4 ${card} sm:p-7`}>
                <p className="text-[14px] font-semibold">The honest-edges rule</p>
                <p className="mt-2 max-w-2xl text-[14.5px] leading-[1.65] text-mute dark:text-dark-mute">
                  Never claim more than the product does. Say when something runs on a testnet, when a feature is planned and not built, and which trust assumptions remain. Anything that shows a simulated interface carries a label saying so.
                </p>
              </div>
            </section>

            {/* 11 Assets and permissions */}
            <section id="assets" className="scroll-mt-8">
              <Heading n="11" eyebrow="Assets" title="Use the files. Ask before you improvise." copy="Everything you need to show Bridle correctly, and what you may do with it." />
              <div className="grid gap-4 md:grid-cols-2">
                {assets.map(([href, label, note]) => (
                  <a key={href} href={href} download className={`${card} flex items-center justify-between gap-4 transition-colors hover:border-rule dark:hover:border-dark-mute`}>
                    <span>
                      <span className="block text-[15px] font-semibold">{label}</span>
                      <span className="mt-1 block text-[13.5px] leading-[1.5] text-mute dark:text-dark-mute">{note}</span>
                    </span>
                    <span aria-hidden className="text-[18px]">↓</span>
                  </a>
                ))}
              </div>
              <div className="mt-4 grid gap-4 md:grid-cols-2">
                <div className={card}>
                  <p className={`${micro} text-accent dark:text-accent-dark`}>You may</p>
                  <ul className="mt-4 space-y-2.5 text-[14.5px] leading-[1.6]">
                    <li>Use the unmodified mark to say “works with Bridle” or “powered by Bridle”.</li>
                    <li>Make community art, labelled as community work, outside official channels.</li>
                    <li>Show chain logos next to ours, matched in height, from their official files.</li>
                  </ul>
                </div>
                <div className={card}>
                  <p className={`${micro} text-bad`}>You may not</p>
                  <ul className="mt-4 space-y-2.5 text-[14.5px] leading-[1.6] text-mute dark:text-dark-mute">
                    <li>Imply Bridle endorses a product, token or payment it did not review.</li>
                    <li>Use the name or mark for any token, airdrop or fundraising. There is no Bridle token.</li>
                    <li>Say “partnered with” a chain or wallet without a public announcement.</li>
                  </ul>
                </div>
              </div>
              <div className={`mt-4 ${card} sm:p-7`}>
                <p className="text-[14px] font-semibold">Before anything goes out</p>
                <ul className="mt-3 grid gap-x-8 gap-y-2 text-[14px] leading-[1.6] text-mute dark:text-dark-mute sm:grid-cols-2">
                  <li>The mark from the files, with clear space</li>
                  <li>One accent, one meaning, every status a word</li>
                  <li>Sentence case, no em dashes, no exclamation marks</li>
                  <li>Real numbers, with the asset and network named</li>
                  <li>Testnet and limits stated plainly</li>
                  <li>Light and dark checked, on mobile too</li>
                </ul>
              </div>
            </section>

            <div className="rounded-[24px] bg-ink p-7 text-white sm:p-10">
              <div className="flex items-center gap-3">
                <LogoMark size={34} strokeWidth={4.5} />
                <Wordmark className="text-[20px]" />
              </div>
              <p className="mt-8 max-w-2xl text-[clamp(28px,4vw,40px)] font-semibold leading-[1.1] tracking-heading">
                Steer your agents,
                <br />
                don’t trust them.
              </p>
              <div className="mt-8 flex flex-wrap items-center justify-between gap-4 border-t border-white/15 pt-5">
                <p className="text-[12px] text-white/50">Bridle brand guidelines · Last updated December 2026</p>
                <Link href="/" className="text-[14px] font-medium text-white transition-colors hover:text-accent-dark">
                  Back to Bridle <span aria-hidden>↗</span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </Container>
      <Footer />
    </main>
  );
}
