# Bridle Brand Guidelines

Oct 23, 2026 · @Mofifoluwa Adelowo

## Brand essence

Bridle is the brand of steering: it makes agent autonomy safe by putting a clear, checkable limit around what an agent can do.

**The line:** Steer your agents, don't trust them.

**What it is:** a NEAR contract that lets an AI agent spend across chains without holding a key, inside a mandate the owner signs once.

**Who it is for:** developers and teams who want agents to move money and need to cap the downside, and anyone who must grasp the idea in one glance, such as a hackathon judge.

**The promise:** you set the limits once, the contract enforces them, and you keep the veto.

**Why "Bridle":** a leash only restrains, but a bridle steers. That matches the thesis that humans are the steering wheel and the agent is the engine. It was also chosen over "Leash" because an established LEASH token already exists.

**Personality**

| Trait | What it means | How it shows |
| --- | --- | --- |
| Calm | Reads as something under control, never alarmed | Generous space, one accent color, alert colors only when something needs attention |
| Exact | Names the number, the rule and the limit | Stablecoin amounts, plain-language rules, monospace type for values |
| Candid | States its limits openly | An "honest edges" section, no overclaiming, the simulated-interface label on concept material |

**What the brand is not:** hype, fear, or cute. It avoids drain-and-rug language, horse clipart and anything that sounds like a promise of safety it cannot keep.

## Voice and tone

Bridle sounds like a precise, unhurried colleague: it states the rule, names the limit and never raises its voice.

**Four principles**

1. **Say the rule, not the feeling.** "Up to $50 a day" beats "stay safe".
2. **Plain over clever.** Short sentences, under about 20 words. Favor the verbs that match the product: set, sign, propose, veto, revoke.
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

**Words**

| Use | Avoid |
| --- | --- |
| mandate, propose, veto, revoke, limit, bond, approved recipient, steer | trustless, unhackable, guaranteed, 100% safe |
| agent, contract, payment, transfer | revolutionary, AI-powered, next-gen, seamless |
| blocked, waiting, frozen | drained, rugged, exploited, nuked |

Bridle does not remove trust in the signing network, so any claim of "trustless" would contradict the product's own honest-edges page.

**Tone by context**

| Where | Tone | Example |
| --- | --- | --- |
| Landing page | Confident and spare | Steer your agents, don't trust them. |
| Product interface | Neutral and exact | Waiting for your veto. Above the $20 threshold. |
| Blocked or frozen states | Calm and specific | Agent frozen. Every pending payment is cancelled. |
| Social posts | Plain, one idea per post | Your AI agent doesn't need your private key. It needs a bridle. |
| Docs and README | Candid | v1 limits: transfers only, stablecoin caps, one trust assumption. |

**Mechanics:** sentence case everywhere, including buttons and headings. "Bridle" is always capitalized. Rules use whole dollars ("$50 a day"), and feed amounts show two decimals ($18.00).

## Logo

**The mark:** a stem and two stacked bowls that read as a B. It is also the shape of a bit and its rein: one line holding two loops. Drawn on a 64-unit grid with a 4.5-unit round stroke, in a single colour (`bridle-mark.svg`, `currentColor`).

**The lockup:** the mark followed by "Bridle" in Instrument Sans, semibold, letter-spacing -0.03em, set to the height of the mark's top bowl and stem. The wordmark is always one word with a capital B. Never redraw either part. Use the files.

**Clear space:** keep the radius of the smaller bowl (11 units, about 17% of the mark's height) free on every side.

**Minimum size:** the mark alone from 16 px. The lockup from 96 px wide. Below that, use the mark alone.

**Colour:** ink on light grounds, paper on dark grounds, or emerald on ink (`#46D9A4`) for dark product surfaces. One colour at a time, never a gradient.

**Never**
- Recolour it outside the three pairings above.
- Stretch, skew, rotate or outline it.
- Add glows, shadows, 3D or a bevel.
- Fill the bowls or change the stroke weight.
- Put it on a busy image or a low-contrast ground.
- Place it inside another shape other than the app icon tile.

**Partner lockups:** Bridle and the partner mark side by side, matched to the same optical height, separated by a thin vertical rule with one mark-width of space either side. The Bridle mark is never altered to fit the partner.

**Using and remixing the mark**
- Free to use unmodified to say "works with Bridle", "protected by Bridle" or "powered by Bridle", in line with the rules above.
- Community art, stickers and fan variants are welcome in the community, labelled as community work and kept out of official channels, docs and partner material.
- Official material and partner lockups always use the supplied files.
- Never use the mark to imply Bridle endorses a product, a token or a payment it did not review.

## Colour

Colour is quiet. Ink and paper carry most of the screen, and one accent carries meaning.

| Role | Token | Hex | Use |
| --- | --- | --- | --- |
| Ink | `ink` | `#0E1116` | Text, mark, primary buttons on light |
| Paper | `paper` | `#F6F7F9` | Page ground, light mode |
| White | `white` | `#FFFFFF` | Cards on paper |
| Line | `line` / `rule` | `#E3E6EB` / `#C9CFD8` | Hairlines and borders |
| Mute | `mute` | `#5B6470` | Secondary text |
| Haze | `haze` | `#7A8494` | Placeholders and tertiary text |
| Emerald | `accent` | `#0A7C59` | Approved, within limits, primary signal on light |
| Emerald on dark | `accent-dark` | `#46D9A4` | The same signal on ink |
| Emerald tint | `accent-tint` | `#E7F2EE` | Quiet badge backgrounds |
| Caution | `warn` | `#B54708` (tint `#FEF3E2`) | Waiting for your decision |
| Alert | `bad` | `#B42318` (tint `#FDECEA`) | Blocked, frozen, failed |
| Dark ground | `dark-bg` | `#0B0E14` | App background in dark mode |
| Dark card | `dark-card` | `#12161F` | Cards in dark mode |
| Dark text | `dark-text` | `#F6F7F9` | Primary text in dark mode |

**Proportions:** ink and paper about 85%, supporting neutrals about 10%, accent and status colour 5% or less of any screen. Emerald is a dot, a badge, a ring or a thin rule. It is never a page fill or a headline colour.

**One meaning each:** emerald means approved or inside the limits. Amber means waiting for a person. Red means blocked or frozen. No other colour carries meaning.

**Do**
- Keep one ink button as the loudest element on a screen.
- Design light and dark as equals. Check both before shipping.
- Pair every status colour with a word. Colour is never the only signal.

**Don't**
- Make buttons, backgrounds or headlines emerald.
- Add blue, purple, yellow or gradients.
- Use pure grey. Our greys lean cool.
- Use red for anything that is not blocked or failed.

## Typography

| Role | Face | Notes |
| --- | --- | --- |
| Interface and headings | Instrument Sans | Regular, medium, semibold |
| Values | JetBrains Mono | Addresses, hashes, rule IDs, amounts in tables and code |

**Rules**
- Sentence case for headlines, buttons and labels. No Title Case.
- Headlines are tight (tracking -0.03em to -0.045em). Small caps labels are loose (+0.12em), 10 to 11 px, uppercase.
- Monospace is for values only: account names, addresses, hashes, amounts in lists and code. Never for body text, headings or buttons.
- Show the full account name when space allows. Shorten the middle of long addresses with an ellipsis and keep the first and last characters.
- Use tabular figures wherever numbers line up in a column.
- Emphasis comes from size and spacing before weight. Do not bold whole paragraphs.

## Interface

- **One primary action per screen.** A single ink button. Everything else is a ghost button or a quiet link.
- **One status vocabulary.** Approved, waiting, blocked, frozen. Each is a colour plus a word, in that order of priority: frozen, blocked, waiting, approved.
- **Amounts.** Whole dollars in rules ("$50 a day"). Two decimals in feeds and balances ($18.00). Approximations get a leading "≈" and name what they are approximating.
- **Say what happened and why.** "Blocked. Recipient not on the list." Never "Error".
- **Empty states** state what is being waited for and what ends the wait: "Waiting for the agent."
- **Real rules, real numbers.** Show the actual limit in the card, not a summary of it.
- **Confirm the irreversible.** Freeze, revoke and anything that moves funds name the effect before the click.
- **Cards** are white on paper by day and `dark-card` on `dark-bg` by night, with a hairline border and no shadow.
- **Motion** is short and purposeful, 150 to 250 ms, and always respects reduced motion.

## Plain-language glossary

Product screens, social posts and onboarding use the plain term. Docs and the SDK keep the technical term and explain it once.

| Technical | Plain |
| --- | --- |
| Mandate | Spending rule |
| Propose a payment | Payment request |
| Veto | Block |
| Revoke | Switch off |
| Freeze | Pause everything |
| Bond / security deposit | Safety deposit |
| Chain Signatures | Cross-chain signing |
| MCP server | Connect an agent |
| Allowlist | Approved recipients |
| Threshold | Approval limit |
| Testnet | On testnet for now (never "Testnet only") |

## Social

**One idea per post.** The mark, a short label and a headline of two lines at most. Put numbers in the post text, not in the image, so they can be read, copied and corrected.

| Surface | Size | Notes |
| --- | --- | --- |
| Profile photo (X, Telegram, LinkedIn) | 400 x 400 | The mark alone, centred, with clear space. Crop is a circle |
| X header | 1500 x 500 | Keep the key content in the middle third. Edges are trimmed on some screens |
| Wide post | 1200 x 675 | 16:9, the default |
| Tall post | 1080 x 1350 | Only when a screenshot needs the height |
| Link card | 1200 x 630 | Every bridle link unfurls with its own card. Keep text clear of the top and bottom 15 px |
| LinkedIn banner | 1584 x 396 | Keep words right of centre |
| Film | 1920 x 1080 | Wide only, with a poster frame. No vertical cuts of the product |

Every format ships in light and dark.

**Content rules**
- Show the real product. Use real screens, not redrawn interfaces and not device mockups.
- A real example beats a claim. Show the rule, the blocked payment and the reason.
- No emoji, no exclamation marks, no countdowns, no price talk.
- Never imply safety Bridle cannot give. Say what the limit is and that the owner keeps the veto.
- Name the network when it matters, and say "On testnet for now." while on testnet.

**Community (Telegram and beyond)**
- The bot is Bit | Bridle (`@bitforbridlebot`). It speaks in the product voice: short, exact, calm.
- Alerts say what needs a decision, how much, to whom, and why it was held. They never ask for a key, a seed phrase or a signature in chat.
- Moderators never DM first. Anyone asking for a key or seed is blocked and reported, and the community is told that Bridle never asks.
- Announcements use one post per idea, in the product voice. Replies stay calm under attack.

## Slides and press

- **Decks:** 1920 x 1080 in light and dark. One idea per slide, set large with generous space. Real product screens only.
- **Press screenshots:** captured from the live app at 2x, framed on plain paper or `dark-bg`. No device mockups, no edited numbers. Label testnet captures as testnet.
- **Boilerplate:** "Bridle lets an AI agent spend within a limit you set. The contract enforces the limit and you keep the veto." Add the honest edges line when space allows: "v1 limits: transfers only, stablecoin caps, one trust assumption."

## Assets and requests

Maintain one kit with a folder per area (logo, social, presentation, press) and SVG for vectors, PNG for the rest. Publish it as a single download plus individual files. For anything missing, ask in the community or open an issue.

**Checklist before anything goes out:** correct mark and clear space, one accent used for one meaning, sentence case, plain words, no emoji or exclamation marks, no em dashes, real numbers, light and dark both checked.

**Writing mechanics (added):** no em dashes. Use a comma, a colon or a full stop.
