import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: ["/api/", "/app/", "/claim"] }],
    sitemap: "https://bridle-agent.vercel.app/sitemap.xml",
  };
}
