/**
 * The agent link: one personal agent key per owner, carried in the link itself.
 * The key is created in the browser. The agent account is the key's implicit account (its public key in hex),
 * so there is nothing to register: it exists on NEAR once someone sends it a little NEAR for gas.
 *
 * Two token forms (audit M4):
 * - `bk_<secret>` (legacy): the account's FULL-ACCESS key. Anyone holding it can sign any
 *   NEAR transaction as the agent, not just Bridle proposals. Treat it like a password.
 * - `bk2_<account>.<secret>` (scoped): a function-call access key added to the agent
 *   account, restricted on-chain to `propose_payment` on the Bridle contract. A leaked
 *   scoped link cannot drain the agent's gas, withdraw its bond, or add keys; it can only
 *   propose payments inside the owner's rules, and the owner can delete the key to revoke it.
 *   Provisioning/rotation lives in lib/agentScopedKey.ts and needs the full-access key once.
 */
import { KeyPairEd25519 } from "@near-js/crypto";
import { baseEncode } from "@near-js/utils";
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha256";

const PREFIX = "bk_";
const SCOPED_PREFIX = "bk2_";

export type AgentIdentity = { account: string; secret: string; token: string; scoped: boolean };

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

function fromKey(kp: KeyPairEd25519): AgentIdentity {
  const secret = kp.toString(); // "ed25519:<base58>"
  return { account: hex(kp.getPublicKey().data), secret, token: PREFIX + secret.slice("ed25519:".length), scoped: false };
}

export function newAgent(): AgentIdentity {
  return fromKey(KeyPairEd25519.fromRandom());
}

const SECRET_BODY = /^[1-9A-HJ-NP-Za-km-z]{80,100}$/;

/** Read the identity back out of a link token (legacy full-access or scoped). Null when malformed. */
export function agentFromToken(token: string): AgentIdentity | null {
  if (token.startsWith(SCOPED_PREFIX)) {
    // Scoped key: the account cannot be derived from the key, so the token carries it.
    const rest = token.slice(SCOPED_PREFIX.length);
    const dot = rest.indexOf(".");
    if (dot < 0) return null;
    const account = rest.slice(0, dot);
    const body = rest.slice(dot + 1);
    if (!/^[0-9a-f]{64}$/.test(account) || !SECRET_BODY.test(body)) return null;
    try {
      const kp = new KeyPairEd25519(body);
      return { account, secret: kp.toString(), token, scoped: true };
    } catch {
      return null;
    }
  }
  if (!token.startsWith(PREFIX)) return null;
  const body = token.slice(PREFIX.length);
  if (!SECRET_BODY.test(body)) return null;
  try {
    return fromKey(new KeyPairEd25519(body));
  } catch {
    return null;
  }
}

/** A fresh scoped-key identity for an existing agent account. The key does nothing until
 *  lib/agentScopedKey.ts adds its public key to the account as a function-call access key. */
export function newScopedAgent(account: string): AgentIdentity {
  const kp = KeyPairEd25519.fromRandom();
  const secret = kp.toString();
  return { account, secret, token: `${SCOPED_PREFIX}${account}.${secret.slice("ed25519:".length)}`, scoped: true };
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** Wallet agents: the key is derived from a signature, so the same wallet gets the same agent in any browser. */
export const WALLET_AGENT_RECIPIENT = "bridle-agent";
export const WALLET_AGENT_NONCE = sha256(utf8("bridle-agent-nonce-v1"));

export function walletAgentMessage(owner: string, index = 1): string {
  return `Create my Bridle agent for ${owner}${index > 1 ? ` (agent number ${index})` : ""}.\n\nThis signs no transaction and moves no funds. The same message always makes the same agent, so it follows your wallet to any browser.`;
}

/** Turn a wallet signature of walletAgentMessage into an agent. Same signature, same agent. */
export function agentFromSignature(signature: string): AgentIdentity {
  const seed = sha256(utf8(`bridle-agent-v1:${signature}`));
  const secret = new Uint8Array(64);
  secret.set(seed);
  secret.set(ed25519.getPublicKey(seed), 32);
  return fromKey(new KeyPairEd25519(baseEncode(secret)));
}

export type AgentKind = "wallet" | "browser";

const KEY = (owner: string) => `bridle.agent.${owner}`;
const KIND = (owner: string) => `bridle.agent.kind.${owner}`;

export function loadAgentKind(owner: string): AgentKind {
  try {
    return localStorage.getItem(KIND(owner)) === "wallet" ? "wallet" : "browser";
  } catch {
    return "browser";
  }
}

export function loadAgent(owner: string): AgentIdentity | null {
  try {
    const t = localStorage.getItem(KEY(owner));
    return t ? agentFromToken(t) : null;
  } catch {
    return null;
  }
}

export function saveAgent(owner: string, a: AgentIdentity, kind: AgentKind = "browser"): void {
  try {
    localStorage.setItem(KEY(owner), a.token);
    localStorage.setItem(KIND(owner), kind);
  } catch {
    /* storage can be blocked; the link shown on screen still works */
  }
}

export function agentLink(origin: string, a: AgentIdentity): string {
  return `${origin}/mcp/${a.token}`;
}

// The scoped link for an agent, kept beside the full-access identity. Keyed by agent
// account so switching agents never shows another agent's scoped link.
const SCOPED_KEY = (owner: string, account: string) => `bridle.agent.scoped.${owner}.${account}`;

export function loadScopedAgent(owner: string, account: string): AgentIdentity | null {
  try {
    const t = localStorage.getItem(SCOPED_KEY(owner, account));
    const a = t ? agentFromToken(t) : null;
    return a?.scoped && a.account === account ? a : null;
  } catch {
    return null;
  }
}

export function saveScopedAgent(owner: string, a: AgentIdentity | null): void {
  try {
    if (a) localStorage.setItem(SCOPED_KEY(owner, a.account), a.token);
  } catch {
    /* storage can be blocked; the link shown on screen still works */
  }
}
