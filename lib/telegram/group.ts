/**
 * Group behaviour for the Bridle bot. Separate from the private-chat handler on purpose:
 * nothing about an account or a payment is ever said here. The bot answers clear Bridle
 * questions without needing a mention, routes collab/support to the owner, warns on scam
 * patterns, and is otherwise silent. Answers come only from ./faq.ts; it never invents.
 */
import { FAQ_INDEX, LINKS, matchFaq } from "./faq.ts";

export type GroupMessage = {
  message_id?: number;
  text?: string;
  chat: { id: number; type: string };
  from?: { id: number; username?: string; first_name?: string; is_bot?: boolean };
  reply_to_message?: { from?: { id: number; username?: string; is_bot?: boolean } };
  new_chat_members?: { id: number; username?: string; first_name?: string; is_bot?: boolean }[];
};

export type GroupState = { lastReply: Map<string, number>; lastWelcome: Map<number, number> };
export const createGroupState = (): GroupState => ({ lastReply: new Map(), lastWelcome: new Map() });

export type GroupDeps = {
  botUsername: string;
  reply: (chatId: number, text: string) => Promise<void>;
  /** Owner's private chat with the bot, for collab/support summaries. Null disables forwarding. */
  ownerChatId?: number | null;
  now?: () => number;
  state?: GroupState;
};

const MAX_TEXT = 2000;
const USER_COOLDOWN_MS = 30_000;
const CHAT_COOLDOWN_MS = 5_000;
const SCAM_COOLDOWN_MS = 60_000;
const WELCOME_COOLDOWN_MS = 10 * 60_000;

const GROUP_HELP =
  "I answer Bridle questions in this group. Ask about mandates, caps, the veto, MCP, or testnet status, no mention needed.\n\n" +
  "Commands:\n/help  what I can do\n/faq  topics I can answer\n/links  Bridle links\n/mcp  connect an agent\n/collab  propose a collaboration\n\n" +
  "Account linking and alerts work in a private chat only.\n\n" +
  LINKS +
  "\nOn testnet for now.";

const SCAM_WARNING =
  "Careful. Bridle never asks for your private key, seed phrase, or agent link, and support never starts with a DM. " +
  "Do not send keys or funds to anyone here. Real links:\n" + LINKS;

const COLLAB_ASK =
  "Happy to pass that on. Send one message with: who you are, what you are proposing, and a link. " +
  "I will forward it. No promises on fit or timing.";

const COLLAB_DONE = "Passed on. If it fits, you will hear back here or by DM from the team. No promises on timing.";
const COLLAB_NOTED = "Noted here in the group. The team reads this chat. No promises on fit or timing.";

const UNKNOWN =
  "I don't know that yet, and I won't guess. I have passed the question on. Meanwhile: https://usebridle.xyz\nOn testnet for now.";

const WELCOME =
  "Welcome. This group is for Bridle: spending mandates for AI agents. Ask me about mandates, caps, the veto, or MCP, no mention needed.\n\n" +
  "Two rules: no spam, and never share a private key, seed phrase, or agent link. Bridle will never ask for them.\n\n" +
  LINKS +
  "\nOn testnet for now.";

const SCAM_PATTERNS = [
  /\b(send|share|give|paste|enter|verify with)\b[^.]{0,40}\b(seed phrase|private key|recovery phrase|mnemonic)\b/i,
  /\bdm (me|us)\b[^.]{0,40}\b(support|help|admin|fix|recover)\b/i,
  /\b(claim|mint)\b[^.]{0,30}\b(airdrop|reward|bonus)\b[^.]{0,60}https?:\/\//i,
  /\b(support|admin) (here|team)\b[^.]{0,40}\bdm\b/i,
];

const COLLAB_PATTERN =
  /\b(collab|collaboration|collaborate|partnership|partner with|partner up|integration proposal|business proposal|listing proposal|marketing proposal|sponsor|ambassador)\b/i;

const SUPPORT_PATTERN = /\b(not working|doesn't work|doesnt work|broken|error|bug|stuck|help me|support)\b/i;

const QUESTION_START =
  /^(how|what|where|when|why|which|who|can|could|does|do|is|are|will|should)\b/i;

function cooledDown(state: GroupState, key: string, ms: number, now: number): boolean {
  const last = state.lastReply.get(key) ?? 0;
  if (now - last < ms) return true;
  state.lastReply.set(key, now);
  if (state.lastReply.size > 5000) {
    for (const [k, v] of state.lastReply) if (now - v > WELCOME_COOLDOWN_MS) state.lastReply.delete(k);
  }
  return false;
}

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

async function forwardToOwner(d: GroupDeps, kind: string, msg: GroupMessage, text: string): Promise<boolean> {
  if (!d.ownerChatId) return false;
  const who = msg.from?.username ? `@${msg.from.username}` : `user ${msg.from?.id ?? "unknown"}`;
  await d.reply(
    d.ownerChatId,
    `${kind} from ${who} in group ${msg.chat.id}:\n\n${truncate(text, 600)}`,
  );
  return true;
}

async function collab(msg: GroupMessage, text: string, d: GroupDeps, state: GroupState, now: number): Promise<void> {
  const hasLink = /https?:\/\/|t\.me\/|@[a-zA-Z0-9_]{3,}/.test(text);
  const detailed = text.length >= 40 && hasLink;
  if (!detailed) {
    if (!cooledDown(state, `collab-ask:${msg.chat.id}:${msg.from?.id}`, USER_COOLDOWN_MS, now)) {
      await d.reply(msg.chat.id, COLLAB_ASK);
    }
    return;
  }
  const forwarded = await forwardToOwner(d, "Collab enquiry", msg, text);
  await d.reply(msg.chat.id, forwarded ? COLLAB_DONE : COLLAB_NOTED);
}

/** Handles one group/supergroup message. Returns true if it replied. */
export async function handleGroupMessage(msg: GroupMessage, d: GroupDeps): Promise<boolean> {
  const state = d.state ?? createGroupState();
  const now = (d.now ?? Date.now)();
  const chatId = msg.chat.id;

  // Welcome new members, once per cooldown window, never for bots joining.
  if (msg.new_chat_members?.length) {
    const humans = msg.new_chat_members.filter((m) => !m.is_bot);
    if (!humans.length) return false;
    if (now - (state.lastWelcome.get(chatId) ?? 0) < WELCOME_COOLDOWN_MS) return false;
    state.lastWelcome.set(chatId, now);
    await d.reply(chatId, WELCOME);
    return true;
  }

  const text = msg.text?.trim();
  if (!text || msg.from?.is_bot || text.length > MAX_TEXT) return false;
  const userKey = `${chatId}:${msg.from?.id ?? "anon"}`;

  // Commands.
  const cmdMatch = /^\/([a-zA-Z_]+)(?:@(\w+))?(?:\s+([\s\S]+))?$/.exec(text);
  if (cmdMatch) {
    const [, rawCmd, target, arg] = cmdMatch;
    if (target && target.toLowerCase() !== d.botUsername.toLowerCase()) return false; // another bot's command
    const cmd = rawCmd.toLowerCase();
    if (["start", "status", "stop"].includes(cmd)) {
      await d.reply(chatId, `Account linking and alerts only work in a private chat. Message me directly: https://t.me/${d.botUsername}`);
      return true;
    }
    switch (cmd) {
      case "help":
        await d.reply(chatId, GROUP_HELP);
        return true;
      case "faq":
        await d.reply(chatId, FAQ_INDEX);
        return true;
      case "links":
        await d.reply(chatId, LINKS + "\nOn testnet for now.");
        return true;
      case "mcp":
        await d.reply(chatId, matchFaq("mcp")!.answer);
        return true;
      case "collab":
        await collab(msg, arg?.trim() ? `${arg.trim()}` : text, d, state, now);
        return true;
      default:
        return false; // unknown command: silence
    }
  }

  // Scam solicitation: warn even unprompted. A genuine question about keys is answered by FAQ instead.
  const asksAboutKeys = /\b(does|will|would|should)\b[^?]{0,40}\b(ask|need|hold)\b/i.test(text) && text.includes("?");
  if (!asksAboutKeys && SCAM_PATTERNS.some((p) => p.test(text))) {
    if (cooledDown(state, `scam:${chatId}`, SCAM_COOLDOWN_MS, now)) return false;
    await d.reply(chatId, SCAM_WARNING);
    return true;
  }

  // Collab enquiries get an answer with no mention needed.
  if (COLLAB_PATTERN.test(text)) {
    await collab(msg, text, d, state, now);
    return true;
  }

  const mentioned =
    new RegExp(`@${d.botUsername}\\b`, "i").test(text) ||
    msg.reply_to_message?.from?.username?.toLowerCase() === d.botUsername.toLowerCase();
  const faq = matchFaq(text);
  const clearQuestion = text.includes("?") || QUESTION_START.test(text);

  if (mentioned) {
    if (cooledDown(state, `user:${userKey}`, USER_COOLDOWN_MS, now)) return false;
    if (faq) {
      await d.reply(chatId, faq.answer);
    } else if (clearQuestion || SUPPORT_PATTERN.test(text)) {
      await forwardToOwner(d, "Unanswered group question", msg, text);
      await d.reply(chatId, UNKNOWN);
    } else {
      await d.reply(chatId, GROUP_HELP);
    }
    return true;
  }

  // Unprompted: only a clear Bridle question the FAQ can answer, or a support cry with a known topic.
  if (faq && (clearQuestion || SUPPORT_PATTERN.test(text))) {
    if (cooledDown(state, `user:${userKey}`, USER_COOLDOWN_MS, now)) return false;
    if (cooledDown(state, `chat:${chatId}`, CHAT_COOLDOWN_MS, now)) return false;
    await d.reply(chatId, faq.answer);
    return true;
  }

  return false; // general chat: silence
}
