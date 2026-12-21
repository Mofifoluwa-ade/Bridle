import type { MetadataRoute } from "next";

const BASE = "https://usebridle.xyz";
// How much each public page matters, for search engines. The app itself is not indexed.
const PAGES: [string, number, "weekly" | "monthly"][] = [
  ["/", 1, "weekly"],
  ["/how-it-works", 0.9, "monthly"],
  ["/mcp", 0.9, "weekly"],
  ["/sdk", 0.9, "weekly"],
  ["/docs", 0.8, "weekly"],
  ["/break", 0.7, "monthly"],
  ["/support", 0.4, "monthly"],
  ["/brand", 0.3, "monthly"],
  ["/privacy", 0.2, "monthly"],
  ["/terms", 0.2, "monthly"],
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();
  return PAGES.map(([p, priority, changeFrequency]) => ({ url: BASE + p, lastModified, changeFrequency, priority }));
}
