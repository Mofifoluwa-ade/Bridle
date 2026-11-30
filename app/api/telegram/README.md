# Telegram alerts

One bot (`@Bridlecontrolbot`) that links an owner's wallet to a private chat and messages them when a payment needs a decision.

**Setup, once**
1. Run `supabase/telegram.sql` in the Bridle Supabase project.
2. In Vercel set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (any long random string), `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (another random string) and optionally `TELEGRAM_BOT_USERNAME` and `BRIDLE_APP_URL`. Redeploy.
3. Run `scripts/telegram-set-webhook.mts` from your machine (see the comment at its top).
4. Schedule the alert check: add repository secrets `BRIDLE_APP_URL` and `CRON_SECRET` for `.github/workflows/telegram-alerts.yml`, or call `GET /api/telegram/alerts` with `Authorization: Bearer $CRON_SECRET` every few minutes some other way.

**Flow:** Settings → Connect Telegram → the wallet signs a short message (NEP-413) → the server checks the signature and that the key belongs to the account → a one-time link opens the bot → Start links the chat.

**Rules:** linking and alerts work in private chats only. In a group the bot never links an account or posts payment details.
