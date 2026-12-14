/**
 * Curated answers for the group bot. Deterministic on purpose: the bot only ever says
 * what is written here, in brand voice. Add a topic by adding an entry; keep answers
 * short, candid, and free of claims Bridle cannot back today.
 */
export type FaqEntry = {
  id: string;
  /** Lowercase phrases; a match needs one phrase present as whole words. */
  phrases: string[];
  answer: string;
};

export const LINKS =
  "Bridle: https://usebridle.xyz\nMCP: https://usebridle.xyz/mcp\nX: https://x.com/UseBridle";

export const FAQ: FaqEntry[] = [
  {
    id: "what-is-bridle",
    phrases: ["what is bridle", "what does bridle do", "how does bridle work", "bridle do"],
    answer:
      "Bridle gives an AI agent spending power, with boundaries. You sign a spending rule once. The agent proposes payments, a contract enforces the limit, and you keep the veto.\n\nhttps://usebridle.xyz\nOn testnet for now.",
  },
  {
    id: "mandate",
    phrases: ["mandate", "spending rule", "spending mandate"],
    answer:
      "A mandate is the rule you sign once: caps, approved recipients, and a review threshold. The agent proposes payments against it. The contract decides. You can revoke it.\n\nhttps://usebridle.xyz",
  },
  {
    id: "caps",
    phrases: ["cap", "caps", "limit", "limits", "daily limit", "spending limit", "how much can"],
    answer:
      "Caps live in the mandate: a daily limit and a per-payment cap, in stablecoin amounts (NEAR amounts on a NEAR rule). A payment over the cap is blocked by the contract, not by a prompt.\n\nhttps://usebridle.xyz",
  },
  {
    id: "recipients",
    phrases: ["approved recipient", "approved recipients", "allowlist", "whitelist", "who can it pay", "pay anyone"],
    answer:
      "Only approved recipients. The mandate names who the agent may pay, and the contract blocks everyone else.\n\nhttps://usebridle.xyz",
  },
  {
    id: "veto",
    phrases: ["veto", "review threshold", "approve payment", "approval", "review above"],
    answer:
      "Payments above your review threshold wait for you. You approve or veto before anything moves. Below the threshold, the rule decides on its own.\n\nhttps://usebridle.xyz",
  },
  {
    id: "mcp",
    phrases: ["mcp", "model context protocol", "connect my agent", "agent connect", "claude", "cursor"],
    answer:
      "Bridle has an MCP server, so an agent can check a payment against the mandate before proposing it: allowed, held for review, or blocked, and which rule decides.\n\nhttps://usebridle.xyz/mcp",
  },
  {
    id: "testnet",
    phrases: ["testnet", "mainnet", "live yet", "is it live", "when mainnet", "real money"],
    answer:
      "On testnet for now. The rule, the contract, and the veto all work there. Mainnet comes after the testnet work holds up.\n\nhttps://usebridle.xyz",
  },
  {
    id: "try-it",
    phrases: ["try it", "try bridle", "get started", "how do i start", "sign up", "use bridle", "start using"],
    answer:
      "Start at https://usebridle.xyz, sign a mandate, and connect your agent. On testnet for now, so feedback is welcome and nothing real is at stake.",
  },
  {
    id: "telegram-alerts",
    phrases: ["telegram alert", "connect telegram", "alerts", "notify", "notification", "decision message"],
    answer:
      "For alerts: open Bridle, go to Settings, and tap Connect Telegram. It works with a NEAR wallet, an EVM wallet or Freighter on Stellar: your wallet signs a short message, no funds move. Linking and alerts happen in a private chat with me, never in the group.\n\nhttps://usebridle.xyz",
  },
  {
    id: "chains",
    phrases: ["base", "robinhood", "solana", "near", "which chain", "what chain", "chains", "chain support"],
    answer:
      "The mandate lives on NEAR. Base signing through NEAR Chain Signatures is verified on testnet, and Robinhood Chain testnet USDG works too. Solana is planned, not built.\n\nhttps://usebridle.xyz\nOn testnet for now.",
  },
  {
    id: "scoped-keys",
    phrases: ["agent key", "agent link", "scoped key", "rotate", "revoke key", "api key"],
    answer:
      "An agent link should not be a master key. Bridle's scoped agent keys can only propose payments. They can be rotated, and rotation kills every old copy.\n\nPropose only. Nothing else.",
  },
  {
    id: "scope",
    phrases: ["contract call", "arbitrary", "swap", "trade", "transfers only", "what can it do"],
    answer:
      "Bridle does one thing: payments. Transfers, with caps in stablecoin amounts. No arbitrary contract calls for an agent to wander into.\n\nA narrow scope is a feature. The rule only has to hold one door.",
  },
  {
    id: "safety-keys",
    phrases: ["private key", "seed phrase", "seed", "hold my key", "give my key", "wallet key"],
    answer:
      "Your agent never holds your private key, and Bridle never asks for your key, seed phrase, or agent link. Anyone asking for those is not Bridle. The agent proposes; the contract enforces your rule.",
  },
  {
    id: "claim-links",
    phrases: ["claim link", "claim links", "send a link", "payment link"],
    answer:
      "A claim link sends NEAR to anyone, even without an account. The Bridle contract holds it, anyone with the link can claim it, and it expires after 2 days. Unclaimed money refunds to the sender.\n\nhttps://usebridle.xyz\nOn testnet for now.",
  },
  {
    id: "price",
    phrases: ["price", "cost", "fee", "fees", "how much does it cost", "pricing"],
    answer:
      "No pricing to quote yet. On testnet for now. When that changes, it will be stated plainly at https://usebridle.xyz.",
  },
];

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Best FAQ entry for a message, or null. Longer phrase matches win, so specific beats generic. */
export function matchFaq(text: string): FaqEntry | null {
  const lower = ` ${text.toLowerCase()} `;
  let best: FaqEntry | null = null;
  let bestLen = 0;
  for (const entry of FAQ) {
    for (const phrase of entry.phrases) {
      if (phrase.length <= bestLen) continue;
      if (new RegExp(`(^|[^a-z0-9])${escapeRe(phrase)}([^a-z0-9]|$)`).test(lower)) {
        best = entry;
        bestLen = phrase.length;
      }
    }
  }
  return best;
}

export const FAQ_INDEX =
  "Things I can answer here: what Bridle is, mandates, caps, approved recipients, the veto, MCP, testnet status, chains, scoped agent keys, claim links, and how to try it.\n\n" +
  LINKS;
