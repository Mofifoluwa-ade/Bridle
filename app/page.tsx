import type { Metadata } from "next";
import { Compare } from "@/components/Compare";
import { Cta } from "@/components/Cta";
import { Faq } from "@/components/Faq";
import { Footer } from "@/components/Footer";
import { Hero } from "@/components/Hero";
import { Roadmap } from "@/components/Roadmap";
import { HowSticky } from "@/components/HowSticky";
import { McpQuickStart } from "@/components/McpQuickStart";
import { Nav } from "@/components/Nav";
import { Principles } from "@/components/Principles";
import { ScrollProgress } from "@/components/ScrollProgress";
import { ScrollReveal } from "@/components/ScrollReveal";

export const metadata: Metadata = { alternates: { canonical: "/" } };

const SITE = "https://usebridle.xyz";

// Structured data for search engines: who makes Bridle, the site, and what the app does.
const jsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE}/#org`,
      name: "Bridle",
      url: SITE,
      logo: `${SITE}/logo.png`,
      sameAs: ["https://github.com/Mofifoluwa-ade/Bridle"],
    },
    { "@type": "WebSite", "@id": `${SITE}/#site`, url: SITE, name: "Bridle", publisher: { "@id": `${SITE}/#org` } },
    {
      "@type": "SoftwareApplication",
      name: "Bridle",
      url: `${SITE}/app`,
      applicationCategory: "FinanceApplication",
      operatingSystem: "Web",
      description:
        "Spending rules for AI agent payments. The owner signs the limits once on NEAR or Stellar testnet, the agent can only propose payments, and the contract clears, holds or blocks each one.",
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      publisher: { "@id": `${SITE}/#org` },
    },
  ],
};

export default function Home() {
  return (
    <main>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />
      <ScrollProgress />
      <Nav />
      <Hero />
      <ScrollReveal><Compare /></ScrollReveal>
      <HowSticky />
      <ScrollReveal stagger><Principles /></ScrollReveal>
      <ScrollReveal stagger><Roadmap /></ScrollReveal>
      <ScrollReveal delay={60}><McpQuickStart /></ScrollReveal>
      <ScrollReveal><Faq /></ScrollReveal>
      <ScrollReveal delay={40}><Cta /></ScrollReveal>
      <Footer />
    </main>
  );
}
