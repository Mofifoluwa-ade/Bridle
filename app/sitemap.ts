import type { MetadataRoute } from "next";

const BASE = "https://bridle-agent.vercel.app";
const PATHS = ["/", "/how-it-works", "/mcp", "/docs", "/break", "/brand", "/support", "/privacy", "/terms"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PATHS.map((p) => ({ url: BASE + p, changeFrequency: "weekly", priority: p === "/" ? 1 : 0.6 }));
}
