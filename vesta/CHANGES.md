# What changed in Vesta, and why

Anisa's original is untouched: `AnisaAl/vesta-ai-copy`, and the `main` branch here. Everything below is on
branch `vesta-cloud`, folder `vesta/`. Each line has a commit behind it: `git log -- vesta`.

## For the person using it

| | Before | Now |
|---|---|---|
| A photo of yourself | The measuring page only; in chat it did nothing | Send it in chat with your style. Vesta says what works on you and finds it |
| Seeing it on you | The product picture laid over your photo | A real picture of you wearing one piece, or the whole look, in about 15 seconds |
| The clothes | 31 demo items, or a search with your exact words | Live items from real stores, with price, sizes and a link to buy |
| "Heavy metal" | The same four casual items for everything | What people there really wear, piece by piece |
| "More", "in black", "too expensive" | Forgotten | Remembered, and nothing is shown twice |
| Budget | Ignored | Kept, also when the store sends something dearer |
| Languages | English | Answers in the language you write |
| Men's fit advice | Dresses and peplums | Men's cuts |
| Where it runs | One laptop | Online, always, on Cloudflare |

## Decisions

| Date | Decision | Why | What would change it |
|---|---|---|---|
| 12-24 | Rewritten as one Cloudflare Worker with D1 and R2 | No laptop, no server to look after, free when idle | Nothing planned |
| 12-24 | AI is Cloudflare only, no Claude key | One bill, one daily limit | |
| 12-24 | DeepSeek V4.1 Flash is the stylist | Won the contest below, and is the fastest | Run `npm run shoppers` with another model in `AI_MODELS` |
| 12-24 | clef-2 looks at every product photo before the pick | Titles lie: it found brown boots called "The Lynn" and dropped black ones. 0.3 s | |
| 12-24 | Try-on is Pruna on Cloudflare (found by Duet). FASHN as a spare was left out | Works on the account as it is, 1.5 cents a picture plus 0.8 per garment. A spare nobody pays for is dead code | Pruna fails often: Duet's FASHN code is on branch `duet/try-on` |
| 12-24 | $5 a day for all AI together | Arkadiy's limit | `AI_DOLLARS_PER_DAY` |

The contest: the same 57 shoppers (70 messages) for each model, before the eyes were added.

| Model | Messages fully right | Checks passed | Typical wait |
|---|---|---|---|
| **DeepSeek V4.1 Flash** | **86%** | **95%** | **2.4 s** |
| GLM 5.3 | 83% | 94% | 3.9 s |
| Inkling 2 Small | 79% | 92% | 4.8 s |
| Gemma 4 26B | 46% | 53% | 3.9 s |
| Qwen 3.8 27B | not finished: too slow | | |

DeepSeek and GLM are close enough that another run could swap them; DeepSeek is also far cheaper.

## How well it works: 200 shoppers, 264 messages, live site

| Run | Messages fully right | Checks passed | Empty answers |
|---|---|---|---|
| First, 12-24 01:40 | 82% | 91% | 8 |
| After the fixes, 12-24 01:50 | **92%** | **97%** | **0** |

Of the 20 messages still marked wrong, about half are the test's: it reads titles, so "President | Black" is
not a boot to it and "Asics Superblast" is not a running shoe.

## What went wrong on the way

**Empty answers to clear questions (12-24).** 8 of 264 answers were "Tell me what you want to wear".
*Why:* Cloudflare limits DeepSeek to a number of requests a minute, and the backup model, Gemma, took over.
Gemma left its answer empty 31 times out of 70; DeepSeek 0 out of 152.
*Fixed:* better backups, an empty answer now counts as a failure, and a too-long field is cut instead of
throwing the whole plan away. Tests: "found by the 200 shoppers" in `test/server.test.ts`.

**A crash after every first message (12-24).** In new Chrome `scrollIntoView` returns a promise, and React took
it for a clean-up function. *Fixed* in `client/Ask.tsx`.

## Tests

| Layer | What | Command |
|---|---|---|
| Server, 47 | The real server on a real local database: who gets in, walls between visitors, money, budget, photos, try-on guard, the connector | `npm test` |
| Shoppers, 200 | Written by Duet, played against the live site | `npm run shoppers` |
| Screens, 30 steps | Every page at phone and computer size, by hand-run script | not in the repo |

## Open

| What | Matters when |
|---|---|
| Store search has no account. Shopify says that is not for production, and the limit is shared | Before a public launch: free key in Shopify's Dev Dashboard, "Agents" |
| Requests a minute for DeepSeek. The documented limit is 20 on the standard plan, 50 with prepaid AI Gateway credits; the backups cover the rest | More than about ten people chatting in the same minute |
| Privacy policy, terms and Impressum. Drafts are in Duet's launch pack, for a lawyer | Before a public launch |
| It earns nothing yet: Shopify pays only through Promoted Placements, by invitation | When there are users |
