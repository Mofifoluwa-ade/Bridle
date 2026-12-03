/** Pure helpers shared by the browser and the server for visitor insight. No DOM, no network. */

export type Attribution = {
  source: string | null;
  medium: string | null;
  campaign: string | null;
  referrerHost: string | null;
  landing: string | null;
};

export type InsightBody =
  | { kind: "visit"; vid: string; attr: Attribution }
  | { kind: "connect" | "seen"; account: string; vid: string | null };

export const VID_RE = /^[a-f0-9]{32}$/;
/** NEAR account ids: 2 to 64 characters, lowercase letters, digits and the separators - _ . */
export const ACCOUNT_RE = /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/;

export const validVid = (v: unknown): v is string => typeof v === "string" && VID_RE.test(v);
export const validAccount = (a: unknown): a is string => typeof a === "string" && a.length >= 2 && a.length <= 64 && ACCOUNT_RE.test(a);

/** A short, lowercase label safe to store and group by. Null when nothing usable is left. */
export function cleanLabel(v: unknown, max = 40): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max);
  return s || null;
}

const cleanHost = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/^www\./, "");
  return /^[a-z0-9.-]{1,80}$/.test(s) && s.includes(".") ? s : null;
};

const cleanLanding = (v: unknown): string | null =>
  typeof v === "string" && /^\/[A-Za-z0-9/_.-]{0,79}$/.test(v) ? v : null;

/** Reads where a visit came from. Query strings and full referrer URLs are never kept: only labels, a host and a path. */
export function parseAttribution(search: string, referrer: string, ownHost: string, pathname: string): Attribution {
  const q = new URLSearchParams(search);
  let host: string | null = null;
  try {
    host = referrer ? cleanHost(new URL(referrer).hostname) : null;
  } catch {}
  if (host && (host === ownHost.replace(/^www\./, "") || host.endsWith(`.${ownHost.replace(/^www\./, "")}`))) host = null;
  return {
    source: cleanLabel(q.get("ref") ?? q.get("utm_source")),
    medium: cleanLabel(q.get("utm_medium")),
    campaign: cleanLabel(q.get("utm_campaign")),
    referrerHost: host,
    landing: cleanLanding(pathname),
  };
}

/** Re-cleans an attribution received from a browser. The server never trusts what it is sent. */
export function cleanAttribution(v: unknown): Attribution {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return {
    source: cleanLabel(o.source),
    medium: cleanLabel(o.medium),
    campaign: cleanLabel(o.campaign),
    referrerHost: cleanHost(o.referrerHost),
    landing: cleanLanding(o.landing),
  };
}

/** Validates a request body. Returns null for anything that is not exactly one of the two shapes. */
export function parseInsightBody(raw: unknown): InsightBody | null {
  if (!raw || typeof raw !== "object") return null;
  const b = raw as Record<string, unknown>;
  if (b.kind === "visit") {
    if (!validVid(b.vid)) return null;
    return { kind: "visit", vid: b.vid, attr: cleanAttribution(b.attr) };
  }
  if (b.kind === "connect" || b.kind === "seen") {
    if (!validAccount(b.account)) return null;
    return { kind: b.kind, account: b.account, vid: validVid(b.vid) ? b.vid : null };
  }
  return null;
}

export type Summary = {
  visitors: number;
  visitors_new: number;
  people: number;
  people_new: number;
  returning: number;
  daily: { day: string; visitors: number; people: number }[];
  sources: { source: string; visitors: number; people: number }[];
  recent: { account: string; source: string; first_seen: string; last_seen: string; connects: number }[];
};
