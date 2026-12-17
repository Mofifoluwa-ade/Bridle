// Kept apart from lib/linkdrop.ts so it loads without the wallet and crypto imports.

/**
 * The link to share. With NEXT_PUBLIC_CLAIM_ORIGIN set (https://claim.usebridle.xyz), links use that
 * address, whose root is the claim page; otherwise `${origin}/claim`. Both open the same page. The
 * link's key is in the # part, which browsers never send to a server.
 */
export function claimLink(origin: string, secret: string, memo: string, claimOrigin = process.env.NEXT_PUBLIC_CLAIM_ORIGIN ?? ""): string {
  return build(origin, secret, memo, claimOrigin, null);
}

/** A Stellar claim link: the same page, told which network the key is for. */
export function stellarClaimLink(origin: string, secret: string, memo: string, claimOrigin = process.env.NEXT_PUBLIC_CLAIM_ORIGIN ?? ""): string {
  return build(origin, secret, memo, claimOrigin, "stellar");
}

function build(origin: string, secret: string, memo: string, claimOrigin: string, chain: string | null): string {
  const parts = [chain ? `chain=${chain}` : "", memo ? `m=${encodeURIComponent(memo)}` : ""].filter(Boolean);
  const q = parts.length ? `?${parts.join("&")}` : "";
  const base = claimOrigin.trim().replace(/\/+$/, "");
  return base ? `${base}/${q}#${secret}` : `${origin}/claim${q}#${secret}`;
}

/**
 * A link to the main site from a claim page. On the claim. subdomain "/" is the claim page itself,
 * so the link goes to the same domain without it; anywhere else the path is kept as it is.
 */
export function mainSiteHref(path: string, host = typeof location !== "undefined" ? location.host : "", protocol = typeof location !== "undefined" ? location.protocol : "https:"): string {
  return host.startsWith("claim.") ? `${protocol}//${host.slice("claim.".length)}${path}` : path;
}
