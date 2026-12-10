"use client";

/**
 * Browser side of visitor insight. Everything here is opt-in: nothing is sent and no cookie is set
 * until the visitor taps "Allow", and never when the browser sends Do Not Track or Global Privacy Control.
 * Where a visit came from is held in sessionStorage (this tab only, never sent) until they allow it.
 */
import { parseAttribution, type Attribution } from "./shared";

const CONSENT_KEY = "bridle_insight";
const COOKIE = "bridle_vid";
const ATTR_KEY = "bridle_attr";
const EVENT = "bridle:insight";
const MAX_AGE = 60 * 60 * 24 * 395; // the longest a browser will keep a cookie

export type Consent = "yes" | "no" | null;

const OVERRIDE_KEY = "bridle_insight_override";

/** True when the browser sends Do Not Track or Global Privacy Control. */
export function privacySignal(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.doNotTrack === "1" || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
}

/** The visitor tapped "Allow anyway" on the notice: their own choice, made despite the signal. */
export function signalOverridden(): boolean {
  try {
    return localStorage.getItem(OVERRIDE_KEY) === "1";
  } catch {
    return false;
  }
}

/** The browser already said no to tracking and the visitor has not overruled it, so we do not ask. */
export function insightBlocked(): boolean {
  return privacySignal() && !signalOverridden();
}

/** Opt in despite the browser's signal. Only ever called from an explicit tap. */
export function allowDespiteSignal() {
  try {
    localStorage.setItem(OVERRIDE_KEY, "1");
  } catch {}
  setConsent("yes");
}

export function getConsent(): Consent {
  if (insightBlocked()) return "no";
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    return v === "yes" || v === "no" ? v : null;
  } catch {
    return "no";
  }
}

function readCookie(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([a-f0-9]{32})`));
  return m ? m[1] : null;
}

function writeCookie(vid: string, maxAge: number) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${COOKIE}=${vid}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

function newVid(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** The visitor id, created on first use. Only ever called after consent. */
function ensureVid(): string {
  const have = readCookie();
  if (have) return have;
  const vid = newVid();
  writeCookie(vid, MAX_AGE);
  return vid;
}

/** Remembers, for this tab only, where the visitor came from. First page of the session wins. */
export function captureAttribution() {
  if (typeof window === "undefined") return;
  try {
    if (sessionStorage.getItem(ATTR_KEY)) return;
    const a = parseAttribution(location.search, document.referrer, location.hostname, location.pathname);
    sessionStorage.setItem(ATTR_KEY, JSON.stringify(a));
  } catch {}
}

function savedAttribution(): Attribution {
  try {
    const raw = sessionStorage.getItem(ATTR_KEY);
    if (raw) return JSON.parse(raw) as Attribution;
  } catch {}
  return { source: null, medium: null, campaign: null, referrerHost: null, landing: null };
}

function once(key: string): boolean {
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, "1");
  } catch {}
  return true;
}

function post(body: Record<string, unknown>) {
  const payload = signalOverridden() ? { ...body, override: true } : body;
  fetch("/api/insight", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), keepalive: true }).catch(() => {});
}

/** One visit per tab session, for visitors who allowed it. */
export function insightVisit() {
  if (getConsent() !== "yes" || !once("bridle_visit_sent")) return;
  post({ kind: "visit", vid: ensureVid(), attr: savedAttribution() });
}

/** A wallet account on the site. `signedIn` is true for a fresh connect, false for a restored session. */
export function insightAccount(account: string, signedIn: boolean) {
  if (getConsent() !== "yes") return;
  if (signedIn) {
    if (!once(`bridle_acct_c:${account}`)) return;
  } else {
    try {
      if (sessionStorage.getItem(`bridle_acct_c:${account}`)) return;
    } catch {}
    if (!once(`bridle_acct_s:${account}`)) return;
  }
  post({ kind: signedIn ? "connect" : "seen", account, vid: ensureVid() });
}

/** Deletes this browser's record on the server, then the cookie. */
export async function insightForget() {
  const vid = readCookie();
  if (vid) {
    try {
      await fetch("/api/insight", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ vid }), keepalive: true });
    } catch {}
  }
  writeCookie("", 0);
}

export function setConsent(value: "yes" | "no") {
  try {
    localStorage.setItem(CONSENT_KEY, value);
  } catch {}
  if (value === "no") {
    try {
      localStorage.removeItem(OVERRIDE_KEY);
    } catch {}
    void insightForget();
  }
  window.dispatchEvent(new Event(EVENT));
  if (value === "yes") insightVisit();
}

/** Lets components follow consent changes made anywhere on the page. Returns an unsubscribe function. */
export function onConsentChange(fn: () => void): () => void {
  window.addEventListener(EVENT, fn);
  return () => window.removeEventListener(EVENT, fn);
}
