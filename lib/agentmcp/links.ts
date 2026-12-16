// Generated from mcp/src/links.ts by scripts/sync-mcp.mjs. Do not edit here.
// Read-only claim-link tools, shared by the MCP server and the SDK (the two copies must stay identical).
// Deliberately absent: creating or cancelling links. A link pays whoever opens it, outside any rule's
// recipient list and caps, so an agent must not be able to make one.

export const LINKS_CONTRACT = "links.bridle.testnet";

export type LinksDeps = {
  /** Read-only call on any NEAR account. */
  viewOn: <T>(account: string, method: string, args?: Record<string, unknown>) => Promise<T>;
  /** The claim-links contract. */
  linksContract: string;
  /** The rules contract, which held links made before the links contract (optional). */
  rulesContract?: string;
};

export class LinkToolError extends Error {}

type LinkRecord = {
  key: string;
  sender: string;
  amount: string;
  fee: string;
  state: "Pending" | "Open" | "Claiming" | "Cancelling" | "Claimed" | "Cancelled" | "Failed";
  created_at: string;
  expires_at: string;
  closed_at: string | null;
  claimed_by: string | null;
  source: string | null;
};

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) throw new LinkToolError("That is not a claim link or a public key.");
    n = n * 58n + BigInt(i);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of s) {
    if (c !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

function b58encode(b: Uint8Array): string {
  let n = 0n;
  for (const x of b) n = n * 256n + BigInt(x);
  let out = "";
  while (n > 0n) {
    out = B58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const x of b) {
    if (x !== 0) break;
    out = "1" + out;
  }
  return out;
}

/**
 * The link's public key, from a claim link (…/claim#ed25519:…), a bare secret key, or a public key.
 * An ed25519 secret key is the 32-byte seed followed by the 32-byte public key, so the public key is
 * read off it; the secret itself is never sent anywhere.
 */
export function linkPublicKey(input: string): string {
  const raw = input.trim();
  const fromLink = raw.includes("#") ? raw.slice(raw.indexOf("#") + 1) : raw;
  const value = decodeURIComponent(fromLink).replace(/^ed25519:/, "");
  const bytes = b58decode(value);
  if (bytes.length === 32) return `ed25519:${value}`;
  if (bytes.length === 64) return `ed25519:${b58encode(bytes.slice(32))}`;
  throw new LinkToolError("That is not a claim link or a public key.");
}

/** Yocto-NEAR as a NEAR decimal, for example 1.5. */
export function formatNear(yocto: string | bigint): string {
  const v = BigInt(yocto);
  const whole = v / 10n ** 24n;
  const frac = (v % 10n ** 24n).toString().padStart(24, "0").replace(/0+$/, "").slice(0, 6);
  return frac ? `${whole}.${frac}` : `${whole}`;
}

const iso = (ns: string | null) => (ns ? new Date(Number(BigInt(ns) / 1_000_000n)).toISOString() : null);

const STATE: Record<LinkRecord["state"], string> = {
  Pending: "being created",
  Open: "waiting to be claimed",
  Claiming: "a claim is in progress",
  Cancelling: "being taken back",
  Claimed: "claimed",
  Cancelled: "taken back by the sender",
  Failed: "not made; everything was refunded to the sender",
};

function describe(l: LinkRecord, nowMs: number) {
  const expires = Number(BigInt(l.expires_at) / 1_000_000n);
  const open = l.state === "Open" || l.state === "Pending";
  return {
    public_key: l.key,
    status: open && expires <= nowMs ? "expired; only the sender can take it back" : STATE[l.state],
    state: l.state,
    amount_near: formatNear(l.amount),
    sender: l.sender,
    claimed_by: l.claimed_by,
    created_at: iso(l.created_at),
    expires_at: iso(l.expires_at),
    closed_at: iso(l.closed_at),
    ...(l.source ? { note: `Made on ${l.source} before claim links moved; kept here as history.` } : {}),
  };
}

const NOT_DEPLOYED = /does not exist|UNKNOWN_ACCOUNT|CodeDoesNotExist|no contract code|NO_CONTRACT_CODE/i;

/** One link: what happened to it, from its link, secret or public key. */
export async function getClaimLink(d: LinksDeps, a: { link: string }, nowMs = Date.now()) {
  const key = linkPublicKey(a.link);
  try {
    const rec = await d.viewOn<LinkRecord | null>(d.linksContract, "get_link", { key });
    if (rec) return describe(rec, nowMs);
  } catch (e) {
    if (!NOT_DEPLOYED.test(e instanceof Error ? e.message : String(e))) throw e;
  }
  // Links made before the links contract live on the rules contract while they are open.
  if (d.rulesContract) {
    const open = await d.viewOn<{ sender: string; amount: string; expires_at: string } | null>(d.rulesContract, "get_claim", { key }).catch(() => null);
    if (open)
      return {
        public_key: key,
        status: Number(BigInt(open.expires_at) / 1_000_000n) <= nowMs ? "expired; only the sender can take it back" : STATE.Open,
        state: "Open",
        amount_near: formatNear(open.amount),
        sender: open.sender,
        expires_at: iso(open.expires_at),
        note: `Held by ${d.rulesContract}, where links were made before the links contract.`,
      };
  }
  return {
    public_key: key,
    status: "not found",
    note: "No Bridle contract holds or remembers this link. It is not a Bridle link, or it was made on the old linkdrop service.",
  };
}

/** The links an account has made, newest first, with what happened to each. */
export async function listClaimLinks(d: LinksDeps, a: { sender: string; limit?: number }, nowMs = Date.now()) {
  const limit = Math.min(Math.max(a.limit ?? 20, 1), 100);
  let rows: LinkRecord[];
  try {
    rows = await d.viewOn<LinkRecord[]>(d.linksContract, "list_links_by", { sender: a.sender, from: 0, limit });
  } catch (e) {
    if (NOT_DEPLOYED.test(e instanceof Error ? e.message : String(e)))
      throw new LinkToolError(`The links contract ${d.linksContract} is not deployed yet.`);
    throw e;
  }
  return { sender: a.sender, count: rows.length, links: rows.map((l) => describe(l, nowMs)) };
}
