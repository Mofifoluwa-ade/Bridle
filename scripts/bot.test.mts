import assert from "node:assert/strict";
import { handleUpdate, type BotDeps } from "../lib/telegram/bot.ts";

function setup(opts: { codes?: Record<string, string>; linked?: Record<number, string[]> } = {}) {
  const sent: { chatId: number; text: string }[] = [];
  const linked = opts.linked ?? {};
  let unlinked: number | null = null;
  const deps: BotDeps = {
    botUsername: "Bridlecontrolbot",
    claimCode: async (code, chatId) => {
      const acct = opts.codes?.[code] ?? null;
      if (acct) {
        delete opts.codes![code];
        (linked[chatId] ??= []).push(acct);
      }
      return acct;
    },
    accountsForChat: async (id) => linked[id] ?? [],
    unlinkChat: async (id) => { unlinked = id; delete linked[id]; },
    reply: async (chatId, text) => { sent.push({ chatId, text }); },
  };
  const say = (text: string, type = "private", chatId = 10) =>
    handleUpdate({ message: { text, chat: { id: chatId, type }, from: { id: 1, username: "sage" } } }, deps);
  return { sent, linked, say, unlinked: () => unlinked };
}

// Linking in a private chat works once.
{
  const t = setup({ codes: { abc123: "sage.testnet" } });
  await t.say("/start abc123");
  assert.match(t.sent[0].text, /^Connected\..*sage\.testnet/);
  await t.say("/start abc123");
  assert.match(t.sent[1].text, /expired or was already used/);
}
// A bare /start and /help describe the whole bot: DM alerts, group answers, links, testnet.
{
  const t = setup();
  await t.say("/start");
  await t.say("/help");
  for (const text of [t.sent[0].text, t.sent[1].text]) {
    assert.match(text, /needs a decision/);
    assert.match(text, /In the Bridle group, I answer questions/);
    assert.match(text, /Settings, and tap Connect Telegram/);
    assert.match(text, /private chat only/);
    for (const cmd of ["/start", "/status", "/stop", "/help"]) assert.ok(text.includes(cmd), cmd);
    assert.match(text, /https:\/\/usebridle\.xyz\nMCP: https:\/\/usebridle\.xyz\/mcp\nOn testnet for now\./);
    assert.ok(!text.includes("Testnet only"));
  }
}
// In a group, nothing about accounts is said or linked; the reply only points to a private chat.
{
  const t = setup({ codes: { abc123: "sage.testnet" } });
  await t.say("/start abc123", "supergroup", -100);
  assert.equal(t.sent.length, 1);
  assert.match(t.sent[0].text, /private chat/);
  assert.ok(!t.sent[0].text.includes("sage.testnet"));
  assert.deepEqual(t.linked, {});
  await t.say("just chatting", "supergroup", -100);
  await t.say("/randomcommand", "supergroup", -100);
  assert.equal(t.sent.length, 1, "group chatter and unknown commands are ignored");
}
// Commands meant for another bot are ignored.
{
  const t = setup();
  await t.say("/start@otherbot");
  assert.equal(t.sent.length, 0);
}
// status and stop.
{
  const t = setup({ linked: { 10: ["sage.testnet"] } });
  await t.say("/status");
  assert.match(t.sent[0].text, /sage\.testnet/);
  await t.say("/stop");
  assert.equal(t.unlinked(), 10);
  await t.say("/status");
  assert.match(t.sent[2].text, /Nothing is connected/);
}
console.log("bot tests passed");
