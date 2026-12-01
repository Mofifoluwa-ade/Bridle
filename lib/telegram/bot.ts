/**
 * What the bot does with a Telegram update. Kept free of network code so it can be tested:
 * the caller passes in the few things it needs (storage and a way to reply).
 *
 * Rule: nothing about an account or a payment is ever said in a group. Linking and alerts
 * happen in private chats only. Group features, when they come, get their own handlers.
 */
export type TgUpdate = {
  message?: {
    text?: string;
    chat: { id: number; type: string };
    from?: { id: number; username?: string; is_bot?: boolean };
  };
};

export type BotDeps = {
  botUsername: string;
  /** Turns a one-time code into a link and returns the account, or null if it is unknown or expired. */
  claimCode: (code: string, chatId: number, username: string | null) => Promise<string | null>;
  accountsForChat: (chatId: number) => Promise<string[]>;
  unlinkChat: (chatId: number) => Promise<void>;
  reply: (chatId: number, text: string) => Promise<void>;
};

const HELP =
  "I send you a message when your Bridle agent needs a decision.\n\n" +
  "To connect: open Bridle, go to Settings, and tap Connect Telegram.\n\n" +
  "Commands:\n/status  see what is connected\n/stop  stop alerts in this chat";

export async function handleUpdate(u: TgUpdate, d: BotDeps): Promise<void> {
  const msg = u.message;
  const text = msg?.text?.trim();
  if (!msg || !text || msg.from?.is_bot) return;

  const chatId = msg.chat.id;
  // "/start@bridlecontrolbot code" -> command "start", arg "code"
  const m = /^\/([a-zA-Z_]+)(?:@(\w+))?(?:\s+(\S+))?/.exec(text);
  if (!m) return;
  const [, cmd, target, arg] = m;
  if (target && target.toLowerCase() !== d.botUsername.toLowerCase()) return; // meant for another bot

  if (msg.chat.type !== "private") {
    if (["start", "status", "stop"].includes(cmd.toLowerCase())) {
      await d.reply(chatId, `Account linking and alerts only work in a private chat. Message me directly: https://t.me/${d.botUsername}`);
    }
    return;
  }

  switch (cmd.toLowerCase()) {
    case "start": {
      if (!arg) return d.reply(chatId, `Hi. ${HELP}`);
      const account = await d.claimCode(arg, chatId, msg.from?.username ?? null);
      if (!account) return d.reply(chatId, "That link has expired or was already used. Go back to Bridle Settings and tap Connect Telegram again.");
      return d.reply(chatId, `Connected. I will message you here when ${account} has a payment that needs a decision.`);
    }
    case "status": {
      const accounts = await d.accountsForChat(chatId);
      return d.reply(chatId, accounts.length ? `Alerts for: ${accounts.join(", ")}` : "Nothing is connected to this chat.");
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
