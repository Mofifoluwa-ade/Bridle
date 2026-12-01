/** A tiny per-IP limiter for the public endpoints. Per server instance, which is enough to blunt casual abuse. */
const hits = new Map<string, number[]>();

export function tooMany(ip: string, perMinute = 10): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < 60_000)) hits.delete(k);
  return recent.length > perMinute;
}

export const clientIp = (req: Request) => (req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim();
