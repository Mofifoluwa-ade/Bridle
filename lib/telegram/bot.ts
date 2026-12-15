/**
 * What the bot does with a Telegram update. Kept free of network code so it can be tested:
 * the caller passes in the few things it needs (storage and a way to reply).
 *
 * Rule: nothing about an account or a payment is ever said in a group. Linking and alerts
 * happen in private chats only. Group help lives in ./group.ts with its own handler.
 */
import { createGroupState, handleGroupMessage, type GroupState } from "./group.ts";
import { describeLinkKey, parseLinkKey } from "./identity.ts";
export type TgUpdate = {
  message?: {
    message_id?: number;
    text?: string;
    chat: { id: number; type: string };
    from?: { id: number; username?: string; first_name?: string; is_bot?: boolean };
    reply_to_message?: { from?: { id: number; username?: string; is_bot?: boolean } };
    new_chat_members?: { id: number; username?: string; first_name?: string; is_bot?: boolean }[];
  };
};

export type BotDeps = {
  botUsername: string;
  /** Turns a one-time code into a link and returns the account, or null if it is unknown or expired. */
  claimCode: (code: string, chatId: number, username: string | null) => Promise<string | null>;
  accountsForChat: (chatId: number) => Promise<string[]>;
  unlinkChat: (chatId: number) => Promise<void>;
  reply: (chatId: number, text: string) => Promise<void>;
  /** Owner's private chat with the bot, for group collab/support summaries. */
  ownerChatId?: number | null;
  /** Injectable for tests; defaults to per-instance state (serverless instances each keep their own). */
  groupState?: GroupState;
  now?: () => number;
};

// Cooldowns are per server instance, like limit.ts: enough to blunt flooding, not a hard guarantee.
const defaultGroupState = createGroupState();

const HELP =
  "I message you here when your Bridle agent needs a decision, or pays from one of your Stellar rules. In the Bridle group, I answer questions about mandates, caps, the veto, and MCP, no mention needed.\n\n" +
  "To connect alerts: open Bridle, go to Settings, and tap Connect Telegram. Linking and alerts happen in this private chat only.\n\n" +
  "Commands:\n/start  connect alerts\n/status  see what is connected\n/stop  stop alerts in this chat\n/help  what I can do\n\n" +
  "Bridle: https://usebridle.xyz\nMCP: https://usebridle.xyz/mcp\nOn testnet for now.";

export async function handleUpdate(u: TgUpdate, d: BotDeps): Promise<void> {
  const msg = u.message;
  if (!msg || msg.from?.is_bot) return;

  if (msg.chat.type !== "private") {
    await handleGroupMessage(msg, {
      botUsername: d.botUsername,
      reply: d.reply,
      ownerChatId: d.ownerChatId ?? null,
      state: d.groupState ?? defaultGroupState,
      now: d.now,
    });
    return;
  }

  const text = msg.text?.trim();
  if (!text) return;
  const chatId = msg.chat.id;
  // "/start@bitforbridlebot code" -> command "start", arg "code"
  const m = /^\/([a-zA-Z_]+)(?:@(\w+))?(?:\s+(\S+))?/.exec(text);
  if (!m) return;
  const [, cmd, target, arg] = m;
  if (target && target.toLowerCase() !== d.botUsername.toLowerCase()) return; // meant for another bot

  switch (cmd.toLowerCase()) {
    case "start": {
      if (!arg) return d.reply(chatId, `Hi. ${HELP}`);
      const account = await d.claimCode(arg, chatId, msg.from?.username ?? null);
      if (!account) return d.reply(chatId, "That link has expired or was already used. Go back to Bridle Settings and tap Connect Telegram again.");
      const who = describeLinkKey(account);
      return d.reply(
        chatId,
        parseLinkKey(account).chain === "stellar"
          ? `Connected. I will message you here each time an agent pays from a Stellar spending rule owned by ${who}.`
          : `Connected. I will message you here when ${who} has a payment that needs a decision.`,
      );
    }
    case "status": {
      const accounts = await d.accountsForChat(chatId);
      return d.reply(chatId, accounts.length ? `Alerts for: ${accounts.map(describeLinkKey).join(", ")}` : "Nothing is connected to this chat.");
    }
    case "stop": {
      const accounts = await d.accountsForChat(chatId);
      if (!accounts.length) return d.reply(chatId, "Nothing is connected to this chat.");
      await d.unlinkChat(chatId);
      return d.reply(chatId, "Stopped. You will not get alerts here any more.");
    }
    case "help":
      return d.reply(chatId, HELP);
    default:
      return;
  }
}
