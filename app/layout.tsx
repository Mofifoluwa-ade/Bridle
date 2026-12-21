import type { Metadata } from "next";
import { Instrument_Sans, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Track } from "@/components/Track";
import { InsightBanner } from "@/components/InsightBanner";
import { Analytics } from "@vercel/analytics/next";

const sans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-sans",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-mono",
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL("https://usebridle.xyz"),
  title: { default: "Bridle | Spending rules for AI agent payments", template: "%s | Bridle" },
  description: "Bridle lets an AI agent make payments inside limits you sign once, on NEAR or Stellar testnet. The agent never holds a key to your funds, and you keep the veto.",
  applicationName: "Bridle",
  keywords: ["AI agent payments", "agent spending limits", "spending rules", "MCP payments", "NEAR", "Stellar", "Soroban", "Chain Signatures", "agentic payments"],
  openGraph: {
    title: "Bridle: steer your agents, don't trust them",
    description: "Bridle lets an AI agent make payments inside limits you sign once, on NEAR or Stellar testnet. The agent never holds a key to your funds, and you keep the veto.",
    url: "https://usebridle.xyz/",
    siteName: "Bridle",
    type: "website",
    images: [
      {
        url: "/bridle-og-v2.png",
        width: 1200,
        height: 630,
        alt: "Bridle: steer your agents, don't trust them",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Bridle: steer your agents, don't trust them",
    description: "Bridle lets an AI agent make payments inside limits you sign once, on NEAR or Stellar testnet. The agent never holds a key to your funds, and you keep the veto.",
    images: ["/bridle-og-v2.png"],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning className={`${sans.variable} ${mono.variable}`}>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function() {
              try {
                var theme = localStorage.getItem("bridle_theme");
                if (theme === "dark") {
                  document.documentElement.classList.add("dark");
                } else if (theme === "light") {
                  document.documentElement.classList.remove("dark");
                } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
                  document.documentElement.classList.add("dark");
                }
              } catch (e) {}
            })();`,
          }}
        />
      </head>
      <body>
        {children}
        <Track />
        <InsightBanner />
        <Analytics />
      </body>
    </html>
  );
}
