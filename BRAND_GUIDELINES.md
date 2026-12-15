# Bridle Brand Guidelines

Last updated 15 Dec 2026 · @Mofifoluwa Adelowo

This is the source of truth for how Bridle looks, sounds and behaves. The public version lives at [usebridle.xyz/brand](https://usebridle.xyz/brand) and must say the same thing as this file. When the product changes, change both.

**Contents**

1. Brand essence
2. Naming and brand architecture
3. Messaging
4. Voice and tone
5. Writing mechanics
6. Product vocabulary
7. Logo
8. Colour
9. Typography
10. Layout, components and motion
11. Icons and imagery
12. Accessibility
13. Chains, partners and co-branding
14. Telegram and community
15. Social, video, slides and press
16. Assets
17. Using the brand: permissions
18. Checklist and governance

---

## 1. Brand essence

Bridle is the brand of steering: it makes agent autonomy safe by putting a clear, checkable limit around what an agent can do.

**The line:** Steer your agents, don't trust them.

**What it is:** policy-bound payments for AI agents. An owner signs a spending rule once. The agent pays inside that rule without ever holding the owner's key, and a contract checks every payment on-chain.

- **On NEAR:** the Bridle contract holds the rules and signs payments on NEAR, Base and Robinhood Chain through NEAR Chain Signatures.
- **On Stellar:** a Soroban contract holds each rule with its own escrow, on Stellar testnet.

**Who it is for:** developers and teams who want agents to move money and need to cap the downside, and anyone who must grasp the idea in one glance, such as a hackathon judge.

**The promise:** you set the limits once, the contract enforces them, and you keep the veto.

**Why "Bridle":** a leash only restrains, but a bridle steers. A bridle does not stop a horse; it lets the rider set the direction while the horse does the work. Here the agent does the work and your rules set where it can go. The name was also chosen over "Leash" because an established LEASH token already exists.

**Personality**

| Trait | What it means | How it shows |
| --- | --- | --- |
| Calm | Reads as something under control, never alarmed | Generous space, one accent colour, alert colours only when something needs attention |
| Exact | Names the number, the rule and the limit | Real amounts, plain-language rules, monospace type for values |
| Candid | States its limits openly | Honest edges in every surface, no overclaiming, a label on anything simulated |

**What the brand is not:** hype, fear or cute. It avoids drain-and-rug language, horse clipart, price talk and anything that sounds like a promise of safety it cannot keep.

**Brand values in practice**

| Value | We do | We don't |
| --- | --- | --- |
| Control stays with people | Put the owner's decision first: approve, block, stop | Describe the agent as the one in charge |
| Show, don't claim | Show the rule, the payment and the reason | Use superlatives or security badges |
| Small, honest steps | Say what runs on testnet and what is planned | Present a roadmap item as shipped |

---

## 2. Naming and brand architecture

| Name | What it is | How to write it |
| --- | --- | --- |
| Bridle | The product and the company | Always one word, capital B. Never "BRIDLE", "bridle" or "Bridle Protocol" in running text |
| Bit | The Bridle Telegram bot, `@bitforbridlebot` | "Bit" in copy. Shown as "Bit \| Bridle" where the platform shows a display name |
| bridle-mcp | The MCP server on npm that connects an agent | Lowercase, in monospace, because it is a package name |
| Spending rule | What an owner creates | Plain term in the product. "Mandate" only in docs, the SDK and contract references |
| Bridle app | The signed-in product at `/app` | "the app" once the context is clear |
| Bridle docs | `/docs` | "the docs" |

**Domains and handles:** the site is `usebridle.xyz`. Write it in lowercase, without `https://` or `www`, in running text.

**Product surfaces:** home, the app, docs, brand guidelines, status, privacy, terms and support. Name them the way the site navigation does.

**Do not invent sub-brands.** New features are described by what they do ("payment requests", "claim links"), not given product names. If a feature truly needs a name, it is added here first.

**There is no Bridle token.** Never imply one, never name a ticker, and treat anything claiming to be a Bridle token as a scam.

---

## 3. Messaging

**Tagline:** Steer your agents, don't trust them.

**One line (about 10 words):** Your AI agent can pay, inside limits you set once.

**Short pitch (about 25 words):** Bridle lets an AI agent spend without holding your key. You sign a spending rule once, a contract checks every payment, and you keep the veto.

**Long pitch (about 60 words):** AI agents are starting to move money, and handing one a private key is the wrong answer. With Bridle the owner signs a spending rule: who the agent can pay, how much per payment and per day or in total, until when, and what needs a human. A contract enforces the rule on-chain. The agent proposes, the contract checks, and the owner can block or stop at any time.

**Boilerplate:** "Bridle lets an AI agent spend within a limit you set. The contract enforces the limit and you keep the veto." Add the honest-edges line when space allows: "On testnet for now. Transfers only, capped per rule, with one trust assumption in the signing network."

**Key messages**

1. **No key to steal.** The agent never holds the owner's private key.
2. **Rules, not trust.** Limits are checked by a contract on every payment, not by the agent's good behaviour.
3. **You keep the veto.** Payments above your threshold pause for review, and you can stop a rule at any time.
4. **Works across chains.** One rule model for NEAR, Base, Robinhood Chain and Stellar.

**Proof points to use, with their honest edges**

| Say | And always add |
| --- | --- |
| Caps per payment, per day (NEAR) or in total (Stellar) | Caps are in the rule's own asset |
| Approved recipients only | A rule with no recipients cannot pay anyone |
| Payments above the threshold pause for review | The review window is set per rule |
| Any Stellar wallet can sign | Some wallets cannot sign messages, so cannot link Telegram |
| Live on testnet | Test tokens only, not audited |

---

## 4. Voice and tone

Bridle sounds like a precise, unhurried colleague: it states the rule, names the limit and never raises its voice.

**Four principles**

1. **Say the rule, not the feeling.** "Up to $50 a day" beats "stay safe".
2. **Plain over clever.** Short sentences, under about 20 words. Favour the verbs that match the product: set, sign, propose, approve, block, stop.
3. **Be candid about limits.** If version one does not do something, say so. "Transfers only" is a feature of honesty.
4. **Stay calm under attack.** When something is blocked, say what and why. No exclamation marks and no alarm words.

**Before and after**

| Instead of | Write |
| --- | --- |
| Military-grade AI guard keeps your funds 100% safe | Up to $50 a day, to three approved recipients. |
| Transaction rejected! | Blocked. Recipient not on the list. |
| Trustless agent wallet | An agent wallet with no key to steal. |
| No data yet | Waiting for the agent. |
| Your agent was hacked | The agent tried to overspend. Blocked. |
| Error: InsufficientEscrow | This rule has no deposit left. Deposit more to keep paying. |
| Set NEXT_PUBLIC_STELLAR_ENABLED in your .env | (Nothing. Setup steps belong in the developer docs, never on a user page.) |
| Oops! Something went wrong | Could not reach Stellar testnet. Try again in a moment. |

**Words**

| Use | Avoid |
| --- | --- |
| spending rule, propose, approve, block, stop, limit, deposit, approved recipient, steer | trustless, unhackable, guaranteed, 100% safe, bulletproof |
| agent, contract, payment, transfer, owner | revolutionary, AI-powered, next-gen, seamless, effortless |
| blocked, waiting, paused, stopped | drained, rugged, exploited, nuked, hacked |
| testnet, test tokens | mainnet-ready, production-grade (until they are true) |

Bridle does not remove trust in the signing network, so any claim of "trustless" would contradict the product's own honest edges.

**Tone by context**

| Where | Tone | Example |
| --- | --- | --- |
| Landing page | Confident and spare | Steer your agents, don't trust them. |
| Product interface | Neutral and exact | Paused for review. Above the $20 threshold. |
| Blocked or stopped states | Calm and specific | Rule stopped. Pending payments are cancelled. |
| Errors | Plain, with the next step | Wallet is on another network. Switch it to Testnet to sign. |
| Telegram alerts | Short and factual | Rule #4 paid 5 XLM to GDWU…DIAG. |
| Social posts | Plain, one idea per post | Your AI agent doesn't need your private key. It needs a bridle. |
| Docs and README | Candid and complete | v1 limits: transfers only, capped per rule, one trust assumption. |

**Writing for each moment**

- **Errors** say what happened, why, and what to do next, in that order. Never show raw error codes, method names or stack text to users. Translate them.
- **Empty states** say what is being waited for and what ends the wait: "No rules yet. Create one to cap what your agent can spend."
- **Confirmations** for anything irreversible name the effect before the click: "Stop this rule? The agent can no longer pay from it."
- **Success** is quiet: "Sent." "Rule created." No celebration.
- **Loading** says what is being checked: "Checking with Stellar…", never "Loading…" alone when we know more.
- **User pages carry no developer instructions:** no env vars, `.env`, CLI commands, JSON or raw contract method names. Those live on the developer side: docs, the SDK, bridle-mcp and the README.

---

## 5. Writing mechanics

- **Case:** sentence case everywhere, including buttons, headings, labels and tabs. "Bridle" is always capitalised.
- **Punctuation:** no em dashes. Use a comma, a colon or a full stop. No exclamation marks. Ellipsis (…) only for work in progress ("Sending…").
- **Spelling:** British spelling in brand and marketing copy (colour, capitalise). Code, tokens and APIs keep their own spelling.
- **Numbers:** numerals for every amount, limit, count and duration ("3 approved recipients", "10 min").
- **Money:** whole units in rules ("$50 a day", "100 XLM in total"). Two decimals in feeds and balances for dollar stablecoins ($18.00). Up to seven decimals for XLM, with trailing zeros removed (1.2345678 XLM). Approximations get a leading "≈" and say what they approximate ("≈ $77.02").
- **Assets:** write the ticker after the amount with a space: "5 XLM", "20.00 USDC", "2 NEAR". Name the chain when it is not obvious: "USDC on Base".
- **Addresses:** monospace. Show the full NEAR account name when space allows. Shorten long addresses in the middle and keep both ends ("GDWU…DIAG", "0x71C…b87").
- **Rules:** refer to a rule by its number ("Rule #4") and the nickname the owner gave it, if any.
- **Dates and times:** "15 Dec 2026", "in 3 days", "10 min". Durations use "min", "h" and "days".
- **Lists:** no full stop after list items that are fragments. Full stops when items are sentences.
- **Links:** describe the destination ("Open the Stellar docs"), never "click here".

---

## 6. Product vocabulary

Product screens, social posts and onboarding use the plain term. Docs and the SDK keep the technical term and explain it once.

| Technical | Plain (what users see) |
| --- | --- |
| Mandate | Spending rule (or "rule") |
| Propose a payment | Payment request |
| Veto | Block (or "cancel" for a held payment) |
| Revoke | Stop (the state is "Stopped") |
| Freeze | Stop and freeze |
| Bond | Deposit |
| Cooling threshold | Pause above |
| Challenge window | Review window |
| Allowlist | Approved recipients |
| Escrow (Stellar) | Escrow, explained once as "the rule's own balance" |
| Chain Signatures | Cross-chain signing |
| MCP server | Connect an agent |
| Testnet | On testnet for now (banner: "Test tokens only") |

**Rule states**

| State | Colour | Means |
| --- | --- | --- |
| Active | Emerald | The agent can pay inside the rule |
| Needs deposit | Amber | The rule exists but cannot pay until it is funded |
| Expired | Neutral grey | The end date has passed. Nothing more can be spent |
| Stopped | Red | The owner stopped it. Nothing more can be spent |

**Payment states**

| State | Colour | Sentence |
| --- | --- | --- |
| Blocked | Red | Blocked by your spending rules. |
| Paused | Amber | Paused for review. The owner can approve or cancel it. |
| Flagged | Amber | Reported as suspicious. Paused until you review it. |
| Approved | Emerald | Passed all rules. Ready to send. |
| Sending | Emerald | Approved. Sending on the blockchain. |
| Sent | Emerald | Payment sent. |
| Cancelled | Grey or red | You cancelled this payment. No money was sent. |
| Expired | Grey | Timed out without approval. No money was sent. |

Priority when several apply: stopped, blocked, paused, approved. A state is always a colour plus a word, never colour alone.

---

## 7. Logo

**The mark:** one vertical line holding two rings, a bridle seen side on. The line is the owner's rule; the rings are what the agent may do inside it. It is a single-weight stroke with round caps and no fill, and it takes the colour of the text around it (`currentColor`).

**Construction:** drawn on a 64-unit grid. Line from (24, 10) to (24, 58). Upper ring centred at (35, 21), radius 11. Lower ring centred at (37, 45), radius 13. Stroke 4.5 units at normal sizes. The rings do not touch the line. Never redraw it; use the files.

**The wordmark:** "Bridle" in Instrument Sans Semibold, letter-spacing -0.03em. Always one word with a capital B.

**Lockups**

| Lockup | Use | Spacing |
| --- | --- | --- |
| Horizontal | Default: site header, docs, light and emerald grounds | Mark height about 1.35x the wordmark's font size, gap of 0.4x the mark height |
| Stacked | Square spaces and ink grounds: title cards, avatars with a name | Mark centred above the wordmark, gap of 0.3x the mark height |
| Mark alone | Favicon, app icon, profile photos, small spaces | No wordmark |

**Clear space:** keep a margin equal to the upper ring's diameter (22 units, about a third of the mark's height) free on every side.

**Minimum size:** the mark alone from 16 px. The horizontal lockup from 96 px wide. Below that, use the mark alone.

**Stroke by size:** thicken the stroke as the mark shrinks so the rings stay open.

| Rendered size | Stroke (64-unit grid) |
| --- | --- |
| 40 px and up, and every lockup | 4.5 |
| 28 to 39 px | 5 |
| 20 to 27 px | 6 |
| 16 to 19 px (favicon) | 6.5 |

**Colour pairings:** ink on paper or white, white on ink or the dark background, or white on emerald. One colour at a time, never a gradient. The favicon switches between ink and paper with the system's light or dark setting.

**Allowed** (see the visual guide on usebridle.xyz/brand#logo)

| Use | Where |
| --- | --- |
| Ink mark on white | The default on light grounds |
| Ink mark on paper | Page grounds in light mode |
| White mark on ink or the dark background | Dark sections, title cards, dark mode |
| White mark on emerald | Rare accent moments only |
| Horizontal lockup | Headers, docs, partner pages. The default lockup |
| Stacked lockup | Square spaces, ink title cards |
| Mark alone | Below 96 px wide, favicon, app icon, profile photos |
| Heavier stroke at small sizes | Follow the stroke table above |

**Do**
- Use the supplied files, or `LogoMark` in code. Never redraw it.
- Use one colour from the pairings above.
- Keep clear space of one upper-ring width on every side.
- Use the horizontal lockup by default and the stacked one on ink or in square spaces.
- Put it on a flat, calm ground with strong contrast.
- Match a partner mark in height, with a thin rule between them.

**Do not**

| Misuse | Why it breaks |
| --- | --- |
| Stretched, squashed or skewed | Changes the proportions of the rings |
| Rotated or mirrored | The line is always upright, rings to the right |
| Recoloured outside ink, white and emerald, or two colours at once | Off the palette |
| Gradient, texture or pattern in the strokes | One flat colour at a time |
| Filled rings | The rings stay open |
| Stroke too thin or too heavy for the size | Follow the stroke table |
| Shadows, glows, outlines, bevels or 3D | No effects of any kind |
| Low contrast, such as mute on ink (3.15:1) | The mark must read at a glance |
| Busy photo or pattern behind it | Flat, calm grounds only |
| "Bridle" in another font, in lowercase or in italics | The wordmark is Instrument Sans semibold |
| Lockup rearranged: wordmark first, or the wrong gap | Mark first, at the set gap |
| Inside a badge or another shape (other than the app icon tile), or with sparkles, a horse, a leash or reins added | Nothing is added to the mark |
| Animated so its shape changes | A simple fade is fine |

**App icon:** the mark centred in white on an ink tile with rounded corners, with the clear space above inside the tile.

---

## 8. Colour

Colour is quiet. Ink and paper carry most of the screen, and one accent carries meaning.

**Core and neutrals**

| Role | Token | Hex | Use |
| --- | --- | --- | --- |
| Ink | `ink` | `#0E1116` | Text, the mark, primary buttons on light |
| Paper | `paper` | `#F6F7F9` | Page ground, light mode |
| White | `white` | `#FFFFFF` | Cards on paper |
| Mute | `mute` | `#5B6470` | Secondary text |
| Faint | `faint` | `#687180` | Quiet text that still needs to be read |
| Haze | `haze` | `#7A8494` | Large display text and placeholders only |
| Dim | `dim` | `#A3ABB8` | Disabled text, separators in text |
| Rule | `rule` | `#C9CFD8` | Dividers and outlines |
| Line | `line` | `#E3E6EB` | Hairlines on cards |
| Night | `night` | `#2A313C` | Raised surfaces on ink |

**Accent and status**

| Role | Token | Hex | Use |
| --- | --- | --- | --- |
| Emerald | `accent` | `#0A7C59` | Active, approved, within limits, links on light |
| Emerald on dark | `accent-dark` | `#46D9A4` | The same signal on dark grounds |
| Emerald tint | `accent-tint` | `#E7F2EE` | Background of active and approved labels |
| Caution | `warn` | `#B54708` | Waiting for a person, needs deposit |
| Caution tint | `warn-tint` | `#FEF3E2` | Background of waiting labels |
| Alert | `bad` | `#B42318` | Blocked, stopped, failed |
| Alert tint | `bad-tint` | `#FDECEA` | Background of blocked labels |

**Dark theme**

| Role | Token | Hex |
| --- | --- | --- |
| Background | `dark-bg` | `#0B0E14` |
| Card | `dark-card` | `#12161F` |
| Card hover | `dark-card-hover` | `#171D28` |
| Nested surface | `dark-subtle` | `#181F2C` |
| Border | `dark-border` | `#1E2532` |
| Primary text | `dark-text` | `#F6F7F9` |
| Secondary text | `dark-mute` | `#828D9F` |
| Accent | `dark-accent` | `#46D9A4` |

**Proportions:** ink and paper about 85%, supporting neutrals about 10%, accent and status colour 5% or less of any screen. Emerald is a dot, a badge, a ring, a progress bar or a thin rule. It is never a page fill or a headline colour.

**One meaning each:** emerald means active, approved or inside the limits. Amber means waiting for a person. Red means blocked, stopped or failed. Grey means over: expired, cancelled or disabled. No other colour carries meaning.

**Contrast (WCAG 2.1)**

| Pair | Ratio | Allowed for |
| --- | --- | --- |
| Ink on paper | 17.64 | All text |
| Ink on white | 18.91 | All text |
| Mute on white | 6.00 | All text |
| Mute on paper | 5.59 | All text |
| Faint on paper | 4.60 | All text |
| Emerald on white | 5.20 | All text |
| Emerald on paper | 4.85 | All text |
| Emerald on emerald tint | 4.54 | Label text |
| White on emerald | 5.20 | Button and logo |
| Alert on white | 6.57 | All text |
| Alert on alert tint | 5.75 | Label text |
| Caution on white | 5.43 | All text |
| Caution on caution tint | 4.94 | Label text |
| Dark text on dark card | 16.88 | All text |
| Dark mute on dark card | 5.40 | All text |
| Emerald on dark, on dark card | 10.10 | All text |
| Haze on paper | 3.53 | Large text (24 px and up) only |
| Mute on ink or dark card | 3.15 / 3.02 | **Fails. Never use.** |

Re-check this table whenever a token changes.

**Data and progress**
- A progress bar shows what it is labelled. "Available today" fills with what is left; "spent of" fills with what was spent.
- An active bar is emerald on a quiet track. A rule that is over (expired or stopped) shows a full-width grey bar, never an empty one.
- Charts use one emerald series against neutrals. A second series is ink or mute, never a new hue.

**Do**
- Keep one ink button as the loudest element on a screen.
- Design light and dark as equals. Check both before shipping.
- Pair every status colour with a word.

**Don't**
- Make buttons, backgrounds or headlines emerald (the one exception is the emerald logo ground).
- Add blue, purple, yellow or gradients.
- Use pure grey. Our greys lean cool.
- Use red for anything that is not blocked, stopped or failed.

---

## 9. Typography

Two families, both open source under the SIL Open Font License. Instrument Sans carries every sentence. JetBrains Mono carries every number, address and label, so data always looks like data.

| Role | Face and spec | Use |
| --- | --- | --- |
| Display | Instrument Sans 600, 48 to 76 px, line height 1.0 to 1.05, -0.04em | Hero and page titles |
| Heading | 600, 28 to 46 px, 1.08, -0.03em | Section titles |
| Subhead | 600, 18 to 24 px, -0.02em | Card titles |
| Lead | 400, 17 to 19 px, 1.6 to 1.7 | Intro paragraphs |
| Body | 400, 14 to 16 px, 1.6 to 1.65 | Interface and docs |
| Caption | 400, 12 to 13 px | Notes and helper text |
| Label | JetBrains Mono 400 to 500, 10 to 12 px, uppercase, +0.12em | Eyebrows, card labels |
| Value | JetBrains Mono 500, 13 to 26 px | Amounts, addresses, hashes, rule numbers |

**Rules**
- Sentence case for headlines, buttons and labels. No Title Case. Uppercase only for mono labels.
- Monospace is for values and labels only: account names, addresses, hashes, amounts in lists, code. Never for body text, headings or buttons.
- Use tabular figures wherever numbers line up in a column.
- Keep body lines between 50 and 80 characters (about 640 to 680 px at 16 px).
- Emphasis comes from size and spacing before weight. Do not bold whole paragraphs. Never use italics for emphasis in the interface.
- Fallbacks: `system-ui, sans-serif` and `ui-monospace, monospace`. The web app loads both families through `next/font`.

---

## 10. Layout, components and motion

**Layout**
- Content width up to 1120 px, centred. Body copy columns up to about 680 px.
- Spacing on a 4 px base: 4, 8, 12, 16, 20, 24, 32, 48, 64, 96. Sections on marketing pages are 96 to 112 px apart.
- Corners: buttons 12 px, cards 20 to 24 px, labels and chips fully rounded. Use the same radius for the same kind of thing everywhere.
- Cards are white on paper by day and dark card on dark background by night, with a hairline border. No heavy shadows; at most a 1 to 2 px shadow on buttons and chips.

**Buttons**

| Variant | Look | Use |
| --- | --- | --- |
| Primary | Ink fill, white text (white fill, ink text in dark mode) | The one main action on a screen |
| Outline | White fill, rule border | Secondary actions |
| Danger | Alert tint fill, alert text, solid red on hover | Stop, block, remove, until confirmed |
| Accent | Emerald fill, white text | Rare: confirming an approval |

Sizes: 36 px (small), 44 px (default), 50 px (large). Touch targets are never under 44 px on mobile. Loading buttons keep their label and show a spinner.

**Labels (pills):** 28 px tall, fully rounded, 13 px semibold, tint background with the status colour as text.

**Notices:** a tinted panel with a title and one or two sentences: emerald for good news, amber for "before you continue", red for "do not do this". Titles are statements ("Don't deposit on Stellar yet"), never "Warning".

**Forms:** a label above every field, helper text under it, and errors in alert colour saying how to fix the value. Validate on blur, not on every keystroke.

**Navigation:** the sidebar holds the chain switcher (NEAR | Stellar) at the top. Switching chain changes every page, header and guide to that chain. Pages a chain does not have say so and offer the switch.

**Motion:** short and functional, 150 to 250 ms, easing `cubic-bezier(0.16, 1, 0.3, 1)`. Use it to show a state change (a modal opening, a row arriving), never to decorate. Respect reduced motion: no movement, instant state changes.

---

## 11. Icons and imagery

- **Icons:** line icons on a 24 px grid, 1.8 px stroke, round caps and joins, in the text colour. One icon per idea. Never filled, never multicolour.
- **Chain and wallet logos** are the only full-colour images in the interface. Use them at the same size as the text beside them, from their official files.
- **Imagery:** real product screens. No stock photos, no device mockups, no AI-generated people, no horses, saddles or reins.
- **Illustration:** only the geometry of the mark (lines and open circles) as quiet background shapes, in hairline strokes at low opacity on ink.
- **Screenshots:** captured from the live app at 2x, light and dark. Label testnet captures as testnet. Never edit numbers.

---

## 12. Accessibility

- Text meets WCAG 2.1 AA: 4.5:1 for body text, 3:1 for text 24 px and up. Use the contrast table.
- Status is never colour alone: always a word, and an icon where there is room.
- Every interactive element has a visible focus state and works with the keyboard.
- Touch targets are at least 44 by 44 px.
- Progress bars carry `role="progressbar"`, a value and a label that says what they measure.
- Images have alt text that says what they show; decorative shapes are hidden from screen readers.
- Respect reduced motion and the system light or dark setting.
- Write at a reading age of about 12: short sentences, common words, one idea at a time.

---

## 13. Chains, partners and co-branding

**Chains we name:** NEAR, Base, Robinhood Chain and Stellar. Write them as their owners do. Tokens: NEAR, XLM, USDC, USDG.

- Say which network something runs on: "NEAR testnet", "Stellar testnet", "USDC on Base Sepolia".
- Chain logos keep their own colours and proportions. Never recolour them to our palette.
- A chain logo is a label, not a partnership claim. Do not say "partnered with" or "backed by" unless there is a public announcement.

**Partner lockups:** Bridle and the partner mark side by side, matched to the same optical height, separated by a thin vertical rule with one mark-width of space either side. The Bridle mark is never altered to fit the partner.

**Wallets:** in copy, say "your wallet" or "any Stellar wallet". Name specific wallets only as examples, using the names the wallet picker shows (for example "Varial (formerly Freighter)"), and never imply an endorsement.

---

## 14. Telegram and community

- The bot is **Bit** (`@bitforbridlebot`). It speaks in the product voice: short, exact, calm. It links accounts and sends alerts only in a private chat, never in a group.
- **Alert anatomy:** what happened, which rule, how much, to whom, and a link. "Rule #4 paid 5 XLM to GDWU…DIAG. View payment." Held payments add why they were held and the Approve and Block buttons.
- Bit never asks for a key, a seed phrase, a password or a signature in chat. Linking happens on the website, where the owner's wallet signs a short message that moves no funds.
- Moderators never DM first. Anyone asking for a key or seed is removed and reported, and the community is told that Bridle never asks.
- Announcements: one post per idea, in the product voice. Replies stay calm under pressure.

---

## 15. Social, video, slides and press

**One idea per post.** The mark, a short label and a headline of two lines at most. Put numbers in the post text, not in the image, so they can be read, copied and corrected.

| Surface | Size | Notes |
| --- | --- | --- |
| Profile photo (X, Telegram, LinkedIn) | 400 x 400 | The mark alone, centred, with clear space. Crop is a circle |
| X header | 1500 x 500 | Keep the key content in the middle third |
| Wide post | 1200 x 675 | 16:9, the default |
| Tall post | 1080 x 1350 | Only when a screenshot needs the height |
| Link card | 1200 x 630 | Every page unfurls with its own card. Keep text clear of the top and bottom 15 px |
| LinkedIn banner | 1584 x 396 | Keep words right of centre |
| Film | 1920 x 1080 | Wide only, with a poster frame |

Every format ships in light and dark.

**Content rules**
- Show the real product. Real screens, not redrawn interfaces and not device mockups.
- A real example beats a claim: show the rule, the blocked payment and the reason.
- No emoji, no exclamation marks, no countdowns, no price talk.
- Never imply safety Bridle cannot give. Say what the limit is and that the owner keeps the veto.
- Say "On testnet for now." while on testnet.

**Video:** ink title and end cards with the stacked lockup, paper working screens, captions burned in, and a visible "Simulated" label whenever data is not live. Music is optional and never louder than the voice.

**Slides:** 1920 x 1080 in light and dark. One idea per slide, set large with generous space. Real product screens only. The last slide is the tagline and `usebridle.xyz`.

**Press:** use the boilerplate from section 3, screenshots from section 11, and the logo files from section 16.

---

## 16. Assets

| File | Path | Use |
| --- | --- | --- |
| Mark (SVG) | `/bridle-mark.svg` | Every use of the mark. Inherits text colour |
| Favicon (SVG) | `/icon.svg` | Browser tab. Ink or paper by system theme, stroke 6.5 |
| Logo (PNG) | `/logo.png` | 2400 x 1520, for tools that cannot take SVG |
| Social image | `/bridle-og-v2.png` | 1200 x 630 default link card |
| Chain logos | `/chains/*.svg` | NEAR, Base, Robinhood Chain, Stellar, USDC |
| In code | `components/Logo.tsx` | `LogoMark`, `Wordmark`, `Logo` |
| Colour tokens | `tailwind.config.ts` | The only place hex values are defined |

Fonts: Instrument Sans and JetBrains Mono from Google Fonts, SIL OFL. Keep the licences with the repo.

For anything missing, ask in the community or open an issue.

---

## 17. Using the brand: permissions

- Free to use the unmodified mark to say "works with Bridle", "protected by Bridle" or "powered by Bridle", following the logo rules.
- Community art, stickers and fan variants are welcome in the community, labelled as community work and kept out of official channels, docs and partner material.
- Official material and partner lockups always use the supplied files.
- Never use the mark or name to imply Bridle endorses a product, a token or a payment it did not review, or for any token, airdrop or fundraising.

---

## 18. Checklist and governance

**Before anything goes out**
- [ ] Correct mark from the files, with clear space and the right stroke for its size
- [ ] One accent, used for one meaning; every status has a word
- [ ] Sentence case, plain words, no em dashes, no exclamation marks, no emoji
- [ ] Real numbers, with the asset and the network named
- [ ] Honest edges stated: testnet, limits, what is planned
- [ ] No developer instructions on user-facing pages
- [ ] Light and dark both checked; contrast passes; works on mobile
- [ ] The change is carried through every page, guide, tour, doc and mobile view it touches

**Governance:** this file and `/brand` change together, in the same pull request. Colour values change only in `tailwind.config.ts`, then here. Product vocabulary changes in the app first, then here, so the guide always describes what users actually see.

**Changelog**
- 15 Dec 2026: expanded to naming, messaging, writing mechanics, product vocabulary and states, logo construction, stroke sizes and a visual list of allowed and not allowed uses, full palette and contrast, layout and components, icons and imagery, accessibility, chains and wallets, Telegram alerts, video, assets and governance. Corrected the logo description, the glossary and the product description to match the app.
- 13 Dec 2026: Telegram bot named Bit (`@bitforbridlebot`).
- 23 Oct 2026: first version.
