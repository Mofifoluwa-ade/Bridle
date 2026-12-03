"use client";

/** The owner passphrase, shared by every admin card so it is typed once. Kept only in this browser. */
const KEY = "bridle_admin_pass";
const EVENT = "bridle:adminpass";

export function getPass(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function setPass(t: string) {
  try {
    if (t) localStorage.setItem(KEY, t);
    else localStorage.removeItem(KEY);
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}

/** Runs the callback with the current passphrase now and whenever it changes. Returns an unsubscribe. */
export function watchPass(cb: (t: string) => void): () => void {
  const run = () => cb(getPass());
  run();
  window.addEventListener(EVENT, run);
  return () => window.removeEventListener(EVENT, run);
}
