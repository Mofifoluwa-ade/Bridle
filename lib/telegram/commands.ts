/**
 * Command menus shown by Telegram clients, scoped by chat type.
 *
 * Private chats get the account/alert commands; groups get only the help
 * commands, so nobody in a group sees /status or /stop and wonders what they
 * reveal. BotFather's /setcommands can only set one default list for every
 * chat, so these scoped lists are registered through the Bot API instead
 * (see lib/telegram/setup.ts, which also clears any stale BotFather default
 * list once both scoped lists are set, so no chat type falls back to an old
 * combined menu).
 */
export type BotCommand = { command: string; description: string };
export type CommandScope = { type: "all_private_chats" } | { type: "all_group_chats" };
export type ScopedCommandMenu = { scope: CommandScope; commands: BotCommand[] };

export const PRIVATE_COMMANDS: BotCommand[] = [
  { command: "start", description: "connect alerts" },
  { command: "status", description: "see what is connected" },
  { command: "stop", description: "stop alerts" },
  { command: "help", description: "what I can do" },
];

export const GROUP_COMMANDS: BotCommand[] = [
  { command: "help", description: "what I can do" },
  { command: "faq", description: "topics I can answer" },
  { command: "links", description: "Bridle links" },
  { command: "mcp", description: "connect an agent" },
  { command: "collab", description: "propose a collaboration" },
];

export const SCOPED_COMMAND_MENUS: ScopedCommandMenu[] = [
  { scope: { type: "all_private_chats" }, commands: PRIVATE_COMMANDS },
  { scope: { type: "all_group_chats" }, commands: GROUP_COMMANDS },
];
