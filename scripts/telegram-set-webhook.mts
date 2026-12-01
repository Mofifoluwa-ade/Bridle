#!/usr/bin/env node
/**
 * Point the Telegram bot at this app. Run once, from your own machine, after the Vercel env vars are set:
 *
 *   TELEGRAM_BOT_TOKEN=... TELEGRAM_WEBHOOK_SECRET=... BRIDLE_APP_URL=https://bridle-agent.vercel.app \
 *     node --experimental-strip-types scripts/telegram-set-webhook.mts
 *
 * The token stays in your terminal. Nothing is printed except Telegram's answer.
 */
const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const app = (process.env.BRIDLE_APP_URL ?? "").replace(/\/+$/, "");
if (!token || !secret || !app) {
  console.error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and BRIDLE_APP_URL.");
  process.exit(1);
}
const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ url: `${app}/api/telegram/webhook`, secret_token: secret, allowed_updates: ["message"], drop_pending_updates: true }),
});
console.log(await res.text());
