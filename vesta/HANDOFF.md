# Vesta AI: status and handoff

Reader: Claude Duet, or any new Claude chat taking this over. Written 2026-12-25 14:10 New York by the Claude chat that built it; updated 15:00 after the phone test described in `CHANGES.md` ("Used like a phone").
Owner: Arkadiy Ayrapetov. No coding background. He directs, Claude does the work. Plain words, short answers, one step at a time.
Usage rule for Duet, his words 2026-12-15: "every single job, period, inside Duet": go lighter on usage, only what is important and required, no extra reviews, rounds or fan-out unless he asks.

## Record

| What | Where |
|---|---|
| Code, the one source | `github.com/a-ayrapetov/vesta-ai-copy`, branch `vesta-cloud`, folder `vesta/` |
| Commit running live | The newest one that changes more than documents; `/api/health` shows when it was built |
| Android app | `vesta/android/`, package `client/public/vesta.apk`, test `.github/workflows/android.yml` |
| GitHub test job | `.github/workflows/ci.yml`: types, 155 tests and the build of `vesta/` on every push to `vesta-cloud`. Before 2026-12-25 it tested the old app in the top folder and failed on every push; those emails mean nothing |
| Every change, decision, test result, incident, open item | `vesta/CHANGES.md` |
| How it works and how to deploy | `vesta/README.md` |
| This file | `vesta/HANDOFF.md` |
| Short pointer in his Claude project "Research everyday Things" | project doc `claude/Vesta_AI_Status.md` |

First action of any session: read `CHANGES.md` and `README.md` at the head of `vesta-cloud`. Write every change back to `CHANGES.md` in the same session. If the head commit is not the one named in the prompt that started the session, another session wrote in between: read its commits first.

## Where he is

His words, 2026-12-25: "I have not tested what you created. I have not read the status. I have not downloaded anything you created for me yet, so it must be taken up from there."

| Step | State |
|---|---|
| App built, deployed, reviewed | Done. Used end to end in a phone-sized browser on 2026-12-25; eight faults found and fixed |
| Arkadiy opens the link on his phone and tests | Not done. This is the next step |
| Arkadiy sends Anisa the link and the code | Not done. After his own test |
| Permanent deploys without the laptop | Not done. Job for Duet, below |

## What it is

Anisa's fashion app, rebuilt at her request. Her original (`AnisaAl/vesta-ai-copy`, branch `main`) is untouched and stays untouched.
A shopper opens a link on a phone, adds a photo of themselves, says what they want. Vesta finds real clothes in real online stores and shows a picture of the shopper wearing them.

| Page | Does |
|---|---|
| Ask | Chat with the stylist. Photo optional. Rails of real items with prices. "See this look on me" |
| Closet | Photos of the shopper's own clothes, "What goes with it?" |
| Saved | Items kept for later |
| My fit | Height and measures, read from a photo in the browser (nothing uploaded) or typed |

## How it works

| Part | What | Where in code |
|---|---|---|
| Host | One Cloudflare Worker named `vesta`, on Arkadiy's Cloudflare account | `worker/index.ts`, `wrangler.jsonc` |
| Address | `https://vesta.aglitch.workers.dev` | |
| Lock | A password in the link. Without it every page answers 401. Only `/api/health` is open | `worker/visitor.ts` |
| Data | D1 database `vesta` (id `a5e7aab7-50de-4453-8341-e4b9ac4666bc`): chats, saved, closet list, fit, counters | `worker/data.ts`, `migrations/` |
| Photos | R2 bucket `vesta-photos`: closet photos only. Photos of the shopper are never stored or logged | |
| Stores | Shopify's public catalog search (`mcp.shop.com`), no key | `worker/shop.ts` |
| Stylist | Workers AI, DeepSeek V4.1 Flash. Plans the searches, then picks the items | `worker/stylist.ts`, `worker/ai.ts` |
| Eyes | Workers AI, clef-2. Yes or no questions with a score: does each product photo show what was asked, is there a person in the shopper's photo, are they grown up, is the finished picture still them | `worker/eyes.ts` |
| Picture | Workers AI, FLUX.2 klein 9B. About 6 seconds, about 2 cents | `worker/tryon.ts` |
| Without AI | When the day's money is used up, chat goes on by plain rules, English only | `worker/rules.ts` |
| Connector | MCP server at `/mcp`, 3 read-only tools, same password as Bearer | `worker/mcp.ts` |
| Screens | React, plain CSS | `client/` |
| Tests | 155, real local database, AI and stores scripted from recorded replies | `test/` |

One chat message: plan (DeepSeek) and photo check (clef-2) side by side, store searches, clef-2 looks at up to 32 product photos, DeepSeek picks. About 5 seconds, about 0.2 cents.
One picture: photo checked (one adult, head visible), FLUX makes it, clef-2 compares it with the original (same person, same hair, not slimmer, clothes changed, not undressed). Wrong: made once more. Wrong twice: not shown, the look is laid out instead.

## Money and keys: the facts

His words, 2026-12-25: "the Anthropic key we created only last a week. Like, that's bullshit. That's not how this works. I need a system where it is a permanent connection and builds to my Cloudflare AI, a couple of bucks here and there to make this work".

| Question | Fact | Proof |
|---|---|---|
| Does the app use an Anthropic or Claude key | No. None | `grep -rniE "anthropic\|sk-ant\|claude-" vesta/worker vesta/client vesta/wrangler.jsonc` finds nothing. The only settings are in `worker/env.ts` |
| How does the app reach AI | The Worker's own `AI` binding. No key, no login, nothing that expires | `wrangler.jsonc` line `"ai": { "binding": "AI" }` |
| Who pays | Arkadiy's Cloudflare account, on the normal Cloudflare bill | |
| How much at most | $5 a day for all visitors together, set by `AI_DOLLARS_PER_DAY` in `wrangler.jsonc`. Pictures stop at 80% of it, 40 pictures a day per internet address. Then chat goes on free, without AI. The day starts at midnight UTC, 19:00 New York | Counter in D1 table `counters`, name `ai_microdollars` |
| What it really costs | Two friendly testers: cents a day. 2026-12-24, heavy testing by Claude: $4.24. 2026-12-25 until 14:00: $0.07 | |
| Cloudflare's price | 10,000 neurons a day free; above that $0.011 per 1,000 neurons, which needs the Workers Paid plan | developers.cloudflare.com/workers-ai/platform/pricing, read 2026-12-25 |
| What does expire | Both cookies after 400 days without a visit; every visit starts them again | `worker/visitor.ts` |
| What the "week" was | Not known. Claude cannot see his Anthropic Console or Cloudflare dashboard. Whatever it was, the live app does not depend on it | Unverified |
| The Claude key he pasted into a chat earlier in this work | Used only by the old laptop version, which is switched off. He should delete it in the Anthropic Console | Open item |

The one thing that is not permanent today: a new version can only be put live from his laptop KAUFWAGON. It holds the Cloudflare sign-in (`wrangler login`, OAuth, still signed in on 2026-12-25) and the file `.site-key` with the password. The running app does not need the laptop. Updating it does.

## Job for Duet: deploys without the laptop

Goal: a push to branch `vesta-cloud` puts the new version live. No laptop, no key to renew.

Three ways, by what they cost him:

| Way | Good | Bad |
|---|---|---|
| A. Cloudflare Workers Builds: Cloudflare watches the GitHub repo and deploys on push. Recommended | Nothing to renew. Set up once in the Cloudflare dashboard | Needs him to click through one connect screen. One part unverified, below |
| B. GitHub Actions with a Cloudflare API token as a repo secret | Fully scripted | A token to make and keep. Tokens can be made without an end date, but it is one more secret |
| C. Stay on the laptop | Works today | Dead when the laptop is off or its sign-in runs out |

Steps for A, from Cloudflare's own page `developers.cloudflare.com/workers/ci-cd/builds/`, read 2026-12-25:
1. Cloudflare dashboard, Workers & Pages, select the Worker `vesta`.
2. Settings, Builds, Connect. Authorize GitHub when asked. Pick repo `a-ayrapetov/vesta-ai-copy`.
3. Branch `vesta-cloud`. Root directory `/vesta`. The Worker name in the dashboard must match `"name"` in `vesta/wrangler.jsonc`, which is `vesta`, or the build fails.
4. Build command: empty. Deploy command: `npm run deploy`.
5. Push any commit to `vesta-cloud`. Watch the build log for the line `VERIFY:`.
6. Check: `curl https://vesta.aglitch.workers.dev/api/health` shows a new `build` time. `curl -o /dev/null -w "%{http_code}" https://vesta.aglitch.workers.dev/` is `401`. The link in `Link.txt` still opens the site.

What `npm run deploy` (`scripts/deploy.mjs`) does: builds the screens, applies database changes, deploys, and waits until the new version answers. It was made safe for this job on 2026-12-25: when the file `.site-key` is not there (any place but the laptop) it leaves the password alone, so links already sent keep working.

Unverified, check on the first build before trusting it:
- Whether the build service's own sign-in may run `wrangler d1 migrations apply` and `wrangler secret list`. If the log shows a permission error there, set the deploy command to `npm run build && npx wrangler deploy` instead. That skips database changes; there has been one migration so far and none is planned.
- Whether the build service sets `CLOUDFLARE_API_TOKEN`. The script skips its "are you signed in" check when that is set.
- Lesson on file in his knowledge base: "Deploy a Cloudflare Worker with D1 safely", path `09_Cloud_SaaS/Deploy_A_Cloudflare_Worker_With_D1_Without_Breaking_Production.md` in the Shared IT Knowledge container. Read it first.

Never, in any way: rotate `SITE_KEY` or `SESSION_SECRET` (the first kills every link, the second empties every visitor's closet and chats), delete the D1 database or the R2 bucket, touch his other Workers (for example `sharedkb`) or their tokens, touch `AnisaAl/vesta-ai-copy` or branch `main`, raise `AI_DOLLARS_PER_DAY` without his word, make purchases or sign-ups for him.

## The Android app

A new package is needed only when something in `vesta/android/` changes. Then: raise `versionCode`, build, copy, push, deploy.
```
cd vesta/android
VESTA_KEYSTORE=<vesta.p12> VESTA_KEYSTORE_PASSWORD=<its password> gradle assembleRelease     # needs JDK 21, Gradle 8.14, ANDROID_HOME with platform 36
cp build/outputs/apk/release/vesta-release.apk ../client/public/vesta.apk
```
The signing key is on KAUFWAGON, `C:\Users\arkad\Workbench\Projects\Code\Vesta Android`. Never in the repository, it is public. With another key the app on a phone can't be updated, only removed and installed anew, and the fingerprint in `client/public/.well-known/assetlinks.json` has to change with it.

## How he tests it

He has not done this yet. Give it to him one step at a time.
1. On his phone, open the link in `Link.txt` (laptop: `C:\Users\arkad\Workbench\Projects\Code\Vesta\Link.txt`).
2. Add a photo of himself, head to feet. Dressed, or in boxers. A selfie works too, but shows only the top half.
3. Type what he wants, for example "this is my body, what fits me?"
4. Press "See this look on me". About 6 seconds.
5. Say "cheaper" or "in black".
6. If he likes it: send Anisa `Message for Anisa.txt` and `Vesta-code.zip`, both in `C:\Users\arkad\Workbench\Projects\Code\Vesta for Anisa`.

Tell him before he sends it: each phone and each browser is its own closet. The same link opened inside Instagram or WhatsApp is a new empty one. Use Chrome or Safari.

## Verified on 2026-12-25

The newest checks, on commit `c5ce478`, are in `CHANGES.md` under "Used like a phone". The list below is from `6f53ec0`, earlier the same day.

- 128 of 128 tests pass, also from a clean unzip of the code. `tsc` clean.
- Live site, commit `6f53ec0`: with the link 200, without it 401, `/api/health` open.
- Three real pictures on this version: a woman in a full birthday look, a man in a full outfit, shoes only. Same face, hair, pose and body. Scores from the log: same 0.86 to 0.93, undressed 0.006 to 0.008 (bar 0.5).
- A photo of just a jacket: sent to the stores' picture search, 4 matches. A photo of a man wearing a jacket: not sent, found by words instead.
- Chat with a photo, without one, a follow-up, and Russian: all answered in 3 to 6 seconds.
- Three code reviews by reviewers who saw none of the work (2026-12-24 one, 2026-12-25 two). 11 + 9 + 15 findings, none critical. Everything marked "fix before the testers" is fixed, each with a test that failed first. The rest is under Known limits and in `CHANGES.md` under Open.

## Not verified

- Arkadiy himself, a real phone, a real phone photo. Every test photo came from a store listing or a stock photo site.
- iPhone: HEIC photos, the site added to the home screen.
- The 200 scripted shoppers were last run in full on 2026-12-24 (92% of answers fully right, 0 empty); a sample of 38 after the photo changes gave 91%. After the 12-25 fixes a sample of 40 gave 92%. `npm run shoppers` costs about $1 of the day's AI money.
- Workers Builds, see the job above.

## Known limits

| Limit | When it matters |
|---|---|
| Bigger people can come out a little slimmer in the picture | Always. Try every better picture model Cloudflare adds |
| Pictures are for adults. A covered face, no head, or not clearly 18 or over: the look is laid out instead. Under-18s get everything else | By design, his agreement 2026-12-24 |
| The age check is a guess from a photo, set strict, so a grown person is now and then refused | Always |
| A visitor is one browser; no way yet to move a closet to a second phone | Before a public launch |
| The password is in the link, so it is in the Cloudflare log and in browser history | Before a public launch |
| Words of a garment's name still reach the picture model; a made-up request could try to give it orders. The finished picture is checked | Before a public launch |
| Without AI the chat reads English only | Only after the day's $5 |
| Store search is keyless; Shopify may limit it | Before a public launch: a Shopify key |
| Privacy policy, terms: drafts only | Before a public launch: a lawyer |
| DeepSeek on Cloudflare has a per-minute limit; a second model takes over | Many shoppers at once |

## Open, each with its default

| Item | Default until he says otherwise |
|---|---|
| He tests on his phone | Waiting on him |
| He sends Anisa the link and the code | After his test |
| Deploys without the laptop | Way A, Duet does it with him |
| Delete the Claude key he pasted into a chat | He deletes it in the Anthropic Console |
| Daily limit | Stays $5 |
| Old versions: laptop folder `VestaAI` (sharing off), PanzerV | Stay off; delete whenever |

## First three actions for whoever picks this up

1. Read `vesta/CHANGES.md` and `vesta/README.md` at the head of `vesta-cloud`. Check the head against the commit named above.
2. Check the live site: `/api/health` answers, the bare address answers 401.
3. Ask him one thing only: "Did you open the link on your phone yet?" If no, walk him through "How he tests it", one step per message. If yes, take his complaints as the work list.
