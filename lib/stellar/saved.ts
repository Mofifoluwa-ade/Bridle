/**
 * Stellar mandate ids this browser tracks (created here or added by id).
 * The contract has no "mandates by owner" index, so the dashboard reads
 * these plus whatever it finds for the connected wallet.
 */
const KEY = "bridle.stellar.mandates";
export const SAVED_EVENT = "bridle:stellar-mandates";

export function savedMandateIds(): number[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((n) => Number.isInteger(n) && n >= 0) : [];
  } catch {
    return [];
  }
}

function write(ids: number[]) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...new Set(ids)].sort((a, b) => a - b)));
    window.dispatchEvent(new Event(SAVED_EVENT));
  } catch {
    // storage blocked: tracking just does not persist
  }
}

export function saveMandateId(id: number) {
  if (!Number.isInteger(id) || id < 0) return;
  write([...savedMandateIds(), id]);
}

export function forgetMandateId(id: number) {
  write(savedMandateIds().filter((x) => x !== id));
}
