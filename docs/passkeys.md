# Passkey backup and sign-in

Someone who claims a link into a new NEAR account can back the account key up with a passkey
(Face ID, Touch ID, Windows Hello, a phone's screen lock), restore it on any device the passkey
syncs to, and sign in to Bridle with no wallet extension. Testnet only.

A passkey cannot be a NEAR key (different curve), so it protects the key instead. The passkey's
PRF extension gives a stable 32-byte secret. The browser uses it to encrypt the account's ed25519
key (AES-256-GCM, key from HKDF-SHA256, the account id as additional data). That locked copy is kept
in the browser and on Bridle's server. Only the passkey can open it.

## What Bridle cannot do

- Read the key. The server only ever holds the passkey-locked copy, sealed again at rest.
- Recover an account whose passkey and recovery key are both lost. The claim page says so and
  still asks people to save the recovery key.
- Back up on a device or browser whose passkeys do not support PRF. The page then offers the
  recovery key file alone and never says the account is backed up with a passkey.

## Server protections

1. Registering a passkey needs a NEP-413 signature from the account key being backed up, checked
   against NEAR as a full-access key of the account (recipient `bridle-passkey`). Nobody can plant
   a passkey on someone else's account. The same proof lets the owner of the recovery key register
   a new passkey even when the account already has some (at most 10 per account).
2. Fetching the copy needs a fresh WebAuthn assertion, verified on the server against the stored
   public key and counter. No assertion, no copy.
3. The copy is double-wrapped: locked by the passkey in the browser, then sealed at rest with
   `PASSKEY_AT_REST_KEY` (AES-256-GCM).
4. The tables have row level security on and service-role-only grants. Fetches are rate limited
   (10 per passkey and 30 per IP per hour, counted in Supabase so every server instance shares
   them) and each one records `last_used_at`.
5. Challenges are single use, HMAC-signed with `PASSKEY_CHALLENGE_SECRET`, expire in 2 minutes and
   are bound to the account and purpose (`register`, `fetch`, `add`, `remove`).
6. A passkey can be added or removed only with an assertion from an existing passkey on that
   account, and the last one cannot be removed.

Refusals say only "Could not verify", never which check failed. Blobs, assertions and keys are
never logged. The PRF output is stripped from every WebAuthn response before it is sent.

## In the app

- Claim page: after claiming into a new account, "Back up with a passkey" sits above the recovery
  key. Done needs one of the two plus the "I understand nobody can recover this account" box.
- Connect wallet window: a Passkey tab (shown when `NEXT_PUBLIC_PASSKEY_RP_ID` is set). The
  restored key is held in memory only and dropped on sign-out, reload or closing the page. Signing
  in checks the key is still a full-access key; a backup whose key was removed reads as out of date.
- Signing: every NEAR call, batch, transfer and NEP-413 message signs locally. Transfers, deposits,
  new rules, approvals, withdrawals, limit and watcher changes, and unfreezing ask for the passkey
  again first (`lib/passkey/stepUp.ts`).
- Settings: the account's passkeys with when each was added and last used, Add another passkey,
  and Remove.

## Code

| File | What it does |
| --- | --- |
| `lib/passkey/wrap.ts` | Lock and unlock the key with the PRF secret |
| `lib/passkey/client.ts` | Back up, restore, add, remove, step-up (browser) |
| `lib/passkey/signer.ts` | Sign and send NEAR transactions and messages with a key in memory |
| `lib/passkey/session.ts` | In-memory key holder, last account name |
| `lib/passkey/server.ts` | Endpoint logic with injected dependencies |
| `lib/passkey/deps.ts` | The real dependencies: Supabase, SimpleWebAuthn, NEAR |
| `lib/passkey/challenge.ts`, `atRest.ts`, `proof.ts` | Challenges, at-rest sealing, the signed proof text |
| `lib/passkeyStore.ts` | Supabase REST |
| `app/api/passkey/*` | `options`, `register`, `fetch`, `add`, `remove` (POST), `list` (GET) |
| `supabase/passkeys.sql` | Tables, rate limiter and nonce functions |

Tests: `npm run test:passkey`.

## Environment

| Variable | Value |
| --- | --- |
| `PASSKEY_AT_REST_KEY` | 32 random bytes, base64 (`openssl rand -base64 32`). Rotating it makes every server copy unreadable; copies in browsers still work. |
| `PASSKEY_CHALLENGE_SECRET` | 32 random bytes, base64. |
| `NEXT_PUBLIC_PASSKEY_RP_ID` | `usebridle.xyz` in production, `localhost` in development. Passkeys made for one RP ID do not work on another. |

`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` must also be set. Without all of them
the endpoints answer 503 and the claim page shows the recovery key only.

Vercel preview URLs are not under `usebridle.xyz`, so passkeys cannot run on them with the
production RP ID. Test on the production domain, or on a preview with its own RP ID set for the
Preview environment.

## PRF support (re-check on release day)

| Platform | PRF |
| --- | --- |
| Chrome / Edge on desktop with Google Password Manager or Windows Hello | Yes (recent versions) |
| Chrome on Android | Yes |
| Safari on iOS and macOS (iCloud Keychain) | Yes from 18 |
| Firefox | Partial; check the current release |
| Third-party password managers | Varies |

Where PRF is missing the passkey is still made but cannot hold the backup; the page says so and
falls back to the recovery key.

## Rollout checklist

1. Set `PASSKEY_AT_REST_KEY`, `PASSKEY_CHALLENGE_SECRET` and `NEXT_PUBLIC_PASSKEY_RP_ID` in Vercel.
2. Apply `supabase/passkeys.sql` in the Supabase SQL editor.
3. On testnet with a fresh link: claim into a new account, back up with a passkey, clear site data,
   sign in with the passkey, create a rule, rename it, link Telegram.
4. Cancel a step-up prompt and check the action stops with "Cancelled. Nothing was sent."
5. Add a second passkey from Settings, remove the first, sign in with the second.
6. Repeat the claim and sign-in on a phone, and once in Firefox to see the fallback.
