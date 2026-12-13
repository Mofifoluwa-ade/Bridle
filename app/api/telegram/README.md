# Telegram alerts

One bot (`@Bridlecontrolbot`) with two jobs: it links an owner's wallet to a private chat and messages them when a payment needs a decision, and it helps in the Bridle Telegram group (`lib/telegram/group.ts` + curated answers in `lib/telegram/faq.ts`).

**Setup, once**
1. Run `supabase/telegram.sql` in the Bridle Supabase project.
2. In Vercel set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (any long random string), `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (another random string) and optionally `TELEGRAM_BOT_USERNAME`, `BRIDLE_APP_URL`, and `TELEGRAM_OWNER_CHAT_ID` (the owner's private chat id with the bot, where group collab/support summaries are forwarded; without it the bot only notes them in the group). Redeploy.
3. Run `scripts/telegram-set-webhook.mts` from your machine (see the comment at its top).
4. Schedule the alert check: add repository secrets `BRIDLE_APP_URL` and `CRON_SECRET` for `.github/workflows/telegram-alerts.yml`, or call `GET /api/telegram/alerts` with `Authorization: Bearer $CRON_SECRET` every few minutes some other way.

**Flow:** Settings → Connect Telegram → the wallet signs a short message (NEP-413) → the server checks the signature and that the key belongs to the account → a one-time link opens the bot → Start links the chat.

**Rules:** linking and alerts work in private chats only. In a group the bot never links an account or posts payment details.

**Group help:** in a group the bot answers clear Bridle questions with no mention needed (mandates, caps, veto, MCP, testnet status), takes collab enquiries and forwards them to `TELEGRAM_OWNER_CHAT_ID`, warns on scam patterns, and welcomes new members. It is silent on general chat and never discusses accounts or payments in a group.

**BotFather, for group help:**
1. `/setprivacy` → Disable, so the bot can read group questions, then remove and re-add the bot to the group (Telegram requires this for the change to take effect). It does not need admin rights.
2. `/setdescription`: `I message you when your Bridle agent needs a decision, and I answer Bridle questions in the group.`
3. `/setcommands`:
```
start - connect alerts (private chat)
status - see what is connected (private chat)
stop - stop alerts (private chat)
help - what I can do
faq - topics I can answer
links - Bridle links
mcp - connect an agent
collab - propose a collaboration
```
