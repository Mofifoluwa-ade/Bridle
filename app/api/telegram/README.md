# Telegram alerts

One bot, Bit (`@bitforbridlebot`), with two jobs: it links an owner's wallet to a private chat and messages them when a payment needs a decision, and it helps in the Bridle Telegram group (`lib/telegram/group.ts` + curated answers in `lib/telegram/faq.ts`).

**Setup, once**
1. Run `supabase/telegram.sql` in the Bridle Supabase project.
2. In Vercel set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (any long random string), `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` (another random string) and optionally `TELEGRAM_BOT_USERNAME`, `BRIDLE_APP_URL`, and `TELEGRAM_OWNER_CHAT_ID` (the owner's private chat id with the bot, where group collab/support summaries are forwarded; without it the bot only notes them in the group). Redeploy.
3. POST `/api/telegram/setup` with `Authorization: Bearer $CRON_SECRET`. That registers the webhook and the scoped command menus (private chats: start/status/stop/help; groups: help/faq/links/mcp/collab — see `lib/telegram/commands.ts`), then clears any stale BotFather default menu, and reports each Telegram call separately. Re-running it is safe. (`scripts/telegram-set-webhook.mts` still works for the webhook alone, but does not set the menus.)
4. Schedule the alert check: add repository secrets `BRIDLE_APP_URL` and `CRON_SECRET` for `.github/workflows/telegram-alerts.yml`, or call `GET /api/telegram/alerts` with `Authorization: Bearer $CRON_SECRET` every few minutes some other way.

**Flow:** Settings → Connect Telegram → the wallet connected on the current chain signs a short message → the server checks it (`lib/telegram/proof.ts`) → a one-time link opens the bot → Start links the chat. No funds move.

| Wallet | Signature | Stored as |
|---|---|---|
| NEAR account | NEP-413, key must be a full-access key of the account | `alice.testnet` |
| EVM wallet (NEAR rules owned from Base / Robinhood) | EIP-191 `personal_sign`, recovered to the address | `evm:0x…` |
| Stellar account (any wallet via Stellar Wallets Kit) | SEP-53 signed message by the account key | `stellar:G…` |

**Alerts** (`/api/telegram/alerts`, one scheduled call): NEAR payments that need a decision go to the rule's NEAR owner or its EVM owner; on Stellar, each payment an agent makes goes to the rule's Stellar owner (`lib/telegram/stellarAlerts.ts`; a payment that breaks a Stellar rule reverts, so there is no pending decision to report). No schema change: keys share `bridle_tg_links.account`.

**Rules:** linking and alerts work in private chats only. In a group the bot never links an account or posts payment details.

**Group help:** in a group the bot answers clear Bridle questions with no mention needed (mandates, caps, veto, MCP, testnet status), takes collab enquiries and forwards them to `TELEGRAM_OWNER_CHAT_ID`, warns on scam patterns, and welcomes new members. It is silent on general chat and never discusses accounts or payments in a group.

**BotFather, for group help:**
1. `/setprivacy` → Disable, so the bot can read group questions. Do this before adding the bot to the group and it takes effect on join; if the bot is already in the group, remove and re-add it (Telegram requires this for the change to take effect). It does not need admin rights.
2. `/setdescription`: `I message you when your Bridle agent needs a decision, and I answer Bridle questions in the group.`
3. No `/setcommands` step: BotFather can only set one default list for every chat, so the setup POST above registers scoped menus instead (private vs group). Nothing needs removing manually in BotFather: once both scoped menus are set, the setup POST deletes the default list itself, so no chat type falls back to an old combined menu. If a scoped call fails, the default is left in place rather than risking a chat with no menu, and the setup response says so.
