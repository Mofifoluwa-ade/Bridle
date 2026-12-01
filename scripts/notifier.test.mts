import assert from "node:assert/strict";
import { discordActionLine, escapeHtml, telegramKeyboard, telegramText, wasDelivered, type WatcherAlert } from "../lib/alerts/notifier.ts";

assert.equal(escapeHtml("<b>&</b>"), "&lt;b&gt;&amp;&lt;/b&gt;");
const alert: WatcherAlert = {
  kind: "flagged_proposal",
  title: "Flagged <x>",
  summary: "s",
  mandateId: 1,
  details: { Reason: "<a href=evil>click</a> _*[`" },
  url: "https://example.com/a?b=1&c=\"2\"",
  timestamp: 0,
};
const t = telegramText(alert);
assert.ok(!t.includes("<a href=evil>"), "untrusted HTML must be escaped");
assert.ok(t.includes("&lt;a href=evil&gt;"));
assert.ok(t.includes('href="https://example.com/a?b=1&amp;c=&quot;2&quot;"'));
assert.equal(wasDelivered({}), true);
assert.equal(wasDelivered({ telegram: false }), false);
assert.equal(wasDelivered({ telegram: false, discord: true }), true);
const withActions: WatcherAlert = {
  ...alert,
  actions: [
    { label: "Approve", url: "https://app.example/p/1?do=approve" },
    { label: "Block", url: "https://app.example/p/1?do=block" },
    { label: "Bad", url: "javascript:alert(1)" },
  ],
};
const kb = telegramKeyboard(withActions);
assert.equal(kb?.inline_keyboard[0].length, 2, "only https links become buttons");
assert.equal(telegramKeyboard(alert), undefined);
assert.equal(discordActionLine(withActions), "[Approve](https://app.example/p/1?do=approve)  ·  [Block](https://app.example/p/1?do=block)");
console.log("notifier tests passed");
