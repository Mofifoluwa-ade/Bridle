import assert from "node:assert/strict";
import { handleUpdate, type BotDeps } from "../lib/telegram/bot.ts";
import { createGroupState } from "../lib/telegram/group.ts";
import { GROUP_COMMANDS, PRIVATE_COMMANDS, SCOPED_COMMAND_MENUS } from "../lib/telegram/commands.ts";
import { registerTelegramSetup } from "../lib/telegram/setup.ts";

function setup(opts: { ownerChatId?: number | null } = {}) {
  const sent: { chatId: number; text: string }[] = [];
  let clock = 1_000_000;
  const deps: BotDeps = {
    botUsername: "Bridlecontrolbot",
    ownerChatId: opts.ownerChatId === undefined ? 777 : opts.ownerChatId,
    groupState: createGroupState(),
    now: () => clock,
    claimCode: async () => null,
    accountsForChat: async () => [],
    unlinkChat: async () => {},
    reply: async (chatId, text) => { sent.push({ chatId, text }); },
  };
  const say = (text: string, extra: Record<string, unknown> = {}) =>
    handleUpdate(
      { message: { text, chat: { id: -100, type: "supergroup" }, from: { id: 1, username: "ada" }, ...extra } },
      deps,
    );
  return { sent, say, state: deps.groupState, advance: (ms: number) => { clock += ms; } };
}

// Silence on general chat and price talk.
{
  const t = setup();
  await t.say("gm everyone");
  await t.say("near price looking good today");
  await t.say("I love caps"); // topic word, but not a question
  assert.equal(t.sent.length, 0);
}
// Unprompted clear question gets an answer, no mention needed.
{
  const t = setup();
  await t.say("how do caps work in bridle?");
  assert.equal(t.sent.length, 1);
  assert.match(t.sent[0].text, /daily limit/);
  await t.advance(60_000);
  await t.say("is bridle on mainnet yet?");
  assert.match(t.sent[1].text, /On testnet for now\./);
  assert.ok(!t.sent[1].text.includes("Testnet only"));
}
// Unprompted collab: thin enquiry is asked for details; detailed one is forwarded to the owner.
{
  const t = setup();
  await t.say("we want to collab");
  assert.equal(t.sent.length, 1);
  assert.match(t.sent[0].text, /who you are/);
  await t.advance(60_000);
  await t.say("Hi, we run AgentTools and want a partnership to integrate mandates. Details: https://example.com/deck");
  assert.equal(t.sent.length, 3);
  assert.equal(t.sent[1].chatId, 777, "summary goes to owner chat");
  assert.match(t.sent[1].text, /Collab enquiry from @ada/);
  assert.match(t.sent[2].text, /Passed on/);
}
// /collab with details forwards too.
{
  const t = setup();
  await t.say("/collab We are WalletCo, proposing an integration for agent payments. https://example.com");
  assert.equal(t.sent[0].chatId, 777);
  assert.match(t.sent[1].text, /Passed on/);
}
// Mention with a known topic answers; mention with an unknown question escalates, never invents.
{
  const t = setup();
  await t.say("@Bridlecontrolbot what is a mandate?");
  assert.match(t.sent[0].text, /rule you sign once/);
  await t.advance(60_000);
  await t.say("@Bridlecontrolbot will you support Aptos next month?");
  assert.match(t.sent[1].text, /Unanswered group question/);
  assert.equal(t.sent[1].chatId, 777);
  assert.match(t.sent[2].text, /don't know/);
}
// Reply to the bot counts as a mention.
{
  const t = setup();
  await t.say("and the veto?", { reply_to_message: { from: { id: 9, username: "Bridlecontrolbot", is_bot: true } } });
  assert.match(t.sent[0].text, /review threshold/);
}
// Group commands; account commands redirect to private chat; other bots' commands ignored.
{
  const t = setup();
  await t.say("/help");
  assert.match(t.sent[0].text, /answer Bridle questions in this group/);
  assert.match(t.sent[0].text, /private chat only/);
  assert.match(t.sent[0].text, /usebridle\.xyz\/mcp/);
  assert.match(t.sent[0].text, /On testnet for now\./);
  t.sent.length = 0;
  await t.say("/faq");
  assert.match(t.sent[0].text, /mandates/);
  await t.say("/links");
  assert.match(t.sent[1].text, /usebridle\.xyz\/mcp/);
  await t.say("/mcp");
  assert.match(t.sent[2].text, /MCP server/);
  await t.say("/status");
  assert.match(t.sent[3].text, /private chat/);
  await t.say("/faq@otherbot");
  await t.say("/randomcommand");
  assert.equal(t.sent.length, 4);
}
// Scam solicitation gets a warning; a genuine question about keys gets the FAQ answer.
{
  const t = setup();
  await t.say("DM me for support, I will fix your wallet");
  assert.match(t.sent[0].text, /never asks for your private key/);
  await t.advance(120_000);
  await t.say("does bridle ask for my seed phrase?");
  assert.match(t.sent[1].text, /never holds your private key/);
}
// Welcome on join, once per cooldown; bots joining are not welcomed.
{
  const t = setup();
  const join = (members: unknown[]) =>
    handleUpdate({ message: { chat: { id: -100, type: "supergroup" }, new_chat_members: members } } as never, {
      botUsername: "Bridlecontrolbot",
      groupState: t.state,
      claimCode: async () => null,
      accountsForChat: async () => [],
      unlinkChat: async () => {},
      reply: async (chatId, text) => { t.sent.push({ chatId, text }); },
    });
  await join([{ id: 2, first_name: "Bee" }]);
  assert.match(t.sent[0].text, /Welcome/);
  assert.match(t.sent[0].text, /never share a private key/);
  await join([{ id: 3, is_bot: true }]);
  await join([{ id: 4, first_name: "Cee" }]); // inside welcome cooldown
  assert.equal(t.sent.length, 1);
}
// Cooldown: same user spamming questions gets one answer.
{
  const t = setup();
  await t.say("how do caps work?");
  await t.say("what is a mandate?");
  await t.say("what is bridle?");
  assert.equal(t.sent.length, 1);
  await t.advance(31_000);
  await t.say("what is a mandate?");
  assert.equal(t.sent.length, 2);
}
// No owner chat configured: collab is noted in group, not claimed as forwarded.
{
  const t = setup({ ownerChatId: null });
  await t.say("We are WalletCo and want a collaboration on agent payments. https://example.com");
  assert.equal(t.sent.length, 1);
  assert.match(t.sent[0].text, /Noted here/);
}
// Other bots are ignored entirely.
{
  const t = setup();
  await t.say("how do caps work?", { from: { id: 5, is_bot: true } });
  assert.equal(t.sent.length, 0);
}

// Scoped command menus: account commands only in private chats, help only in groups.
{
  assert.deepEqual(PRIVATE_COMMANDS.map((c) => c.command), ["start", "status", "stop", "help"]);
  assert.deepEqual(GROUP_COMMANDS.map((c) => c.command), ["help", "faq", "links", "mcp", "collab"]);
  assert.ok(!GROUP_COMMANDS.some((c) => ["start", "status", "stop"].includes(c.command)));
  assert.deepEqual(SCOPED_COMMAND_MENUS.map((m) => m.scope.type), ["all_private_chats", "all_group_chats"]);
  for (const menu of SCOPED_COMMAND_MENUS) {
    for (const c of menu.commands) {
      assert.match(c.command, /^[a-z0-9_]{1,32}$/);
      assert.ok(c.description.length >= 3 && c.description.length <= 256);
    }
  }
}
// Setup registration: webhook + both scoped menus, each reported; partial failure stays visible.
{
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const okFetch = async (url: string, init: { body: string }) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { json: async () => ({ ok: true, description: "done" }) };
  };
  const result = await registerTelegramSetup({ token: "T", webhookSecret: "S", appUrl: "https://usebridle.xyz", fetchFn: okFetch as never });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 4);
  assert.match(calls[0].url, /\/setWebhook$/);
  assert.equal(calls[0].body.url, "https://usebridle.xyz/api/telegram/webhook");
  assert.match(calls[1].url, /\/setMyCommands$/);
  assert.deepEqual(calls[1].body.scope, { type: "all_private_chats" });
  assert.deepEqual((calls[1].body.commands as { command: string }[]).map((c) => c.command), ["start", "status", "stop", "help"]);
  assert.deepEqual(calls[2].body.scope, { type: "all_group_chats" });
  assert.deepEqual((calls[2].body.commands as { command: string }[]).map((c) => c.command), ["help", "faq", "links", "mcp", "collab"]);
  // Stale BotFather default menu is cleared last, only after both scoped menus succeed.
  assert.match(calls[3].url, /\/deleteMyCommands$/);
  assert.deepEqual(calls[3].body.scope, { type: "default" });
  assert.equal(result.defaultCommands.ok, true);

  let n = 0;
  const flakyFetch = async () => {
    n += 1;
    // Webhook fails; menus still attempted and reported separately.
    return { json: async () => (n === 1 ? { ok: false, description: "bad webhook" } : { ok: true }) };
  };
  const partial = await registerTelegramSetup({ token: "T", webhookSecret: "S", appUrl: "https://usebridle.xyz", fetchFn: flakyFetch as never });
  assert.equal(partial.ok, false);
  assert.deepEqual(partial.webhook, { ok: false, description: "bad webhook" });
  assert.equal(partial.commands.all_private_chats.ok, true);
  assert.equal(partial.commands.all_group_chats.ok, true);
  assert.equal(partial.defaultCommands.ok, true, "default cleared once scoped menus are set, even if webhook failed");
  assert.equal(n, 4);

  let m = 0;
  const scopedFailFetch = async () => {
    m += 1;
    // Group menu fails: default must NOT be deleted.
    return { json: async () => (m === 3 ? { ok: false, description: "bad scope" } : { ok: true }) };
  };
  const kept = await registerTelegramSetup({ token: "T", webhookSecret: "S", appUrl: "https://usebridle.xyz", fetchFn: scopedFailFetch as never });
  assert.equal(kept.ok, false);
  assert.equal(kept.commands.all_group_chats.ok, false);
  assert.equal(kept.defaultCommands.skipped, true);
  assert.equal(m, 3, "deleteMyCommands not called when a scoped menu failed");
}
console.log("group bot tests passed");
