"use client";

import { useEffect, useState } from "react";

/**
 * Logos bundled with Bridle for wallets whose published icon often fails to
 * load (a slow or blocked host, or a raw GitHub file the browser will not
 * show as an image). Keyed by the wallet id its connector uses.
 */
const LOCAL: Record<string, string> = {
  "meteor-wallet": "/wallets/meteor.svg",
  "ethereum-wallets": "/wallets/ethereum.svg",
};

/** raw.githubusercontent.com files are served through jsDelivr, which sends a proper image type. */
function viaCdn(src: string): string {
  const m = src.match(/^https:\/\/raw\.githubusercontent\.com\/([^/]+)\/([^/]+)\/(?:refs\/heads\/)?([^/]+)\/(.+)$/);
  return m ? `https://cdn.jsdelivr.net/gh/${m[1]}/${m[2]}@${m[3]}/${m[4]}` : src;
}

/**
 * A wallet's logo in the Connect wallet window. Tries the bundled logo, then
 * the wallet's own icon, and falls back to a lettered tile, so a row is never
 * left without a mark.
 */
export function WalletIcon({ id, src, name }: { id?: string; src?: string | null; name: string }) {
  const candidates = [id ? LOCAL[id] : undefined, src ? viaCdn(src) : undefined, src ?? undefined].filter(
    (v, i, all): v is string => Boolean(v) && all.indexOf(v) === i,
  );
  const key = candidates.join("|");
  const [index, setIndex] = useState(0);
  useEffect(() => setIndex(0), [key]);

  const current = candidates[index];
  if (!current) {
    return (
      <span
        aria-hidden="true"
        className="flex h-6 w-6 flex-none items-center justify-center rounded-md bg-ink/10 font-mono text-[11px] font-semibold uppercase text-ink dark:bg-white/15 dark:text-white"
      >
        {name.trim().charAt(0) || "?"}
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={current}
      alt=""
      className="h-6 w-6 flex-none rounded-md object-contain"
      referrerPolicy="no-referrer"
      onError={() => setIndex((i) => i + 1)}
      onLoad={(e) => {
        // A broken image can "load" with no size; treat it as a failure.
        if (!e.currentTarget.naturalWidth) setIndex((i) => i + 1);
      }}
    />
  );
}
