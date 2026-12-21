import type { Metadata } from "next";
import type { ReactNode } from "react";
import { ogMeta } from "@/lib/og";

export const metadata: Metadata = ogMeta({
  path: "/docs",
  kind: "Docs",
  title: "Documentation",
  sub: "How spending rules, payments, claim links and the contracts work.",
  noindex: false,
});

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
