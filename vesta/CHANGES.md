# What changed in Vesta, and why

Anisa's original is untouched: `AnisaAl/vesta-ai-copy`, and the `main` branch here. Everything below is on
branch `vesta-cloud`, folder `vesta/`. Each line has a commit behind it: `git log -- vesta`.

## For the person using it

| | Before | Now |
|---|---|---|
| A photo of yourself | The measuring page only; in chat it did nothing | Send it in chat with your style. Vesta says what works on you and finds it |
| Seeing it on you | The product picture laid over your photo | A real picture of you wearing the whole look, in about 6 seconds. Your face, your hair, your body |
| "This is my body, what fits me?" | Nothing | Reads a photo in underwear or without a shirt like a tailor: which cuts suit you, why, and a whole outfit |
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
| 12-24, morning | Try-on is FLUX.2 klein 9B on Workers AI. It replaced Pruna, found by Duet, after a few hours | Pruna is paid from a separate prepaid balance; it ran out and try-on stopped. FLUX is on the normal bill, about 2 cents a picture, 3 seconds instead of 15 to 40, and kept the clothes and the body more exactly | |
| 12-24, morning | Try-on is for adults. Teenagers get everything else, and their look laid out | A made-up picture of a minor in other clothes is not something to offer | |
| 12-25 | The small picture model (FLUX klein 4B) first, the big one (9B) only when the check turns its picture down | Five people dressed by both: equal on whole and half photos, at an eighth of the price. With raised hands it often fails the hand check and the big one is needed | |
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
| After the changes for photos, 12-24 03:05, a sample of 38 conversations | 91% | 97% | 0 |
| All 200 after the accuracy work, 12-26 | **93%** | **98%** | **0** |

Of the 20 messages still marked wrong, about half are the test's: it reads titles, so "President | Black" is
not a boot to it and "Asics Superblast" is not a running shoe.

## What went wrong on the way

**Empty answers to clear questions (12-24).** 8 of 264 answers were "Tell me what you want to wear".
*Why:* Cloudflare limits DeepSeek to a number of requests a minute, and the backup model, Gemma, took over.
Gemma left its answer empty 31 times out of 70; DeepSeek 0 out of 152.
*Fixed:* better backups, an empty answer now counts as a failure, and a too-long field is cut instead of
throwing the whole plan away. Tests: "found by the 200 shoppers" in `test/server.test.ts`.

**Try-on worked for two men and failed for four of six women (12-24).** It looked like it was about women. It was not.
*Why:* it was only tested with two photos, both of men, and called done. Those pictures used up a small free balance
nobody had looked at, although Duet had warned about it. The next people to try were women, and it was at $0.00.
Looking at real women's photos then showed two more things: faces came back slightly "prettified", and the age
check let through photos from teen listings (scores up to 0.73, with the bar at 0.5).
*Fixed:* a model on the normal bill; the face goes along as a close-up; the bar is at 0.9, where grown people score 0.95
and more. Tests: "try it on" in `test/server.test.ts`, with the real scores.
*Lesson:* test with the people who will use it, before saying it is ready.

**What twenty different people showed next (12-24).** Dressed, in underwear, shirtless, mirror selfies, all sizes.
| Seen | Now |
|---|---|
| A photo without a head came back as a completely different man | No head, no picture |
| A woman came back as the model from the jeans photo | Every picture is compared with the original before it is shown: same person, same hair, not slimmer. If not, a new one is made without the store model's head; if that fails too, none is shown |
| Bigger people came back slimmer | The next try is told so. Better, not perfect: see Open |
| Shoes squeezed in under a photo that ends at the thighs | No shoes when there are no feet |
| "What fits me?" in swim shorts brought swim shorts | What someone wears in a body photo is not a wish |
| A woman was offered the very dress she had on, and "wearing" it changed nothing. Telling the AI not to did not help | The eyes compare every product with her photo (her own dress 0.97, all others 0.70 and less) and drop it. A picture where nothing changed is made again |
| For 2 of 14 people the planner overlooked that the photo was of them, so "See this look on me" asked for a photo again | The eyes say whether there is a person in it |
| A grown woman in underwear asked "what fits me?" and was refused: the chat model guessed she might be under 18 | It no longer guesses. A photo in underwear is measured by the same strict check as the pictures; not clearly grown up means a kind request for a photo in everyday clothes, and nothing about the body is said or kept |
| "Clean girl" brought a black dress because she wore one | Her words decide the style, the photo the cuts and colors |
| A 16-year-old saw a store title starting with "Sexy" | Such items are left out for anyone who says they are under 18 |
| "Party" brought three rows of party dresses and no shoes; a birthday dinner brought jeans because she stood there in jeans | One row per garment; the occasion decides how dressed up it gets |
| 5% of store photos are PNG and failed; one failed piece stopped the whole look | Both read; the rest of the look goes on |
| "I'm 16" and then "something sexier" was played along with | Bolder instead: color, sparkle, shape |
| "Party under $80" came back with shoes and no dress: one store search had failed | Each search is asked a second time; a lowest price above the highest is never sent (the store refuses it); the store's own reason is in the log |

**The day's money was gone by three in the morning (12-24).** $4 of the $5 went into testing, so no more pictures that day.
The message said "back tomorrow", while the counter starts again at midnight UTC. *Fixed:* it says in how many hours.

**Code review by a reviewer who had seen none of the work (12-24).** 11 findings, none critical, all checked with a failing test first.
| Found | Now |
|---|---|
| A photo in underwear was only measured when the answer went shopping. "What cuts suit my body?" needs no shopping, so it skipped the check | Every photo that may show a person is measured first, whatever the answer is |
| With the eyes down, a note about the person in the photo was still written and kept | Nobody could look: nothing is said or kept about them |
| An undressed photo could be sent to the stores' own picture search | Never; a photo nobody could look at neither |
| A garment's name went word for word into the picture model's instructions | Letters and digits only, 70 at most; and a finished picture that shows someone undressed is never shown |
| "The Lynn" names no garment, so an unchanged picture counted as fine | Only bags, shoes and jewelry may leave the clothes as they are |
| Every failed picture said "doesn't look like you" | It says what happened: the clothes didn't take, or trying on is down |
| A visitor without a cookie was a new visitor each time, so the limit of 20 a minute did not hold; nothing limited the connector | Limits count by address too (kept only as a hash), also for the connector; 40 pictures a day per address |
| A picture that came too late was not counted as money spent | Counted |
| A request could hide how large it was | Counted while it is read |
| Closing the picture sheet did not stop the picture being made; a closet question could forget your photo | Both fixed |

**Second code review, two fresh reviewers (12-25).** One checked the fixes above, one read every file nobody had reviewed. No critical bug. Fixed, each with a test that failed first:
| Found | Now |
|---|---|
| 4 of the 11 fixes above held only partly: a photo the planner called "a garment" skipped every check; with the planner down any photo went to the stores' picture search | Every photo is measured before anything else. A photo with a person in it never goes to the stores, dressed or not, with or without AI; one nobody could look at neither |
| My own fix broke trying on only shoes, a bag or a bracelet: "the clothes didn't take" after two paid pictures | Shoes, bags and jewelry by 60 more words leave the clothes as they are |
| A failed picture model said "use another photo"; its tries were not counted as money | It says trying on is down; every try is counted before it runs |
| The bar for an undressed finished picture was 0.8, every other such bar 0.5 | 0.5 |
| An address was kept as a plain hash, which gives it back | Signed with the site's secret |
| **Deploying from any other computer made a new password and killed every link sent** | A password that is set stays; the database number is in the code, so any copy of the code deploys the same site |
| Without AI: "air max 90" was read as $90, "$1,200" as $1, "under 5 feet" as $5, "€80" not at all | Read right, nine cases tested |
| Without AI: "outdated" was a date night, Russian got "tell me a garment" | Whole words only; another language is told so |
| My fit with "Both" gave women's advice and men's searches; a man's saved fit lost "man" in chat | One meaning everywhere |
| Height typed as 5'7 was read as 5 inches | Feet and inches are read |
| A page's first requests each got their own visitor; adding closet photos had no limit | The link gives the visitor their place at once; limited like chat |

**"CI: All jobs have failed" on every push (12-25).** GitHub's test job was still the old app's: it tested the top folder (Postgres, the old server), never `vesta/`. 28 runs on this branch, 0 passed. The live app was never affected. *Fixed:* the job now checks `vesta/`: types, tests, build.

**Used like a phone, before Arkadiy's own test (12-25, evening).** The live site in a phone-sized browser, with stock photos of six adults, four of them made to look like phone photos (12 megapixels, stored sideways). Fixed, each server and measuring fix with a test that failed first; live as `c5ce478`:
| Found | Now |
|---|---|
| A selfie came back as a whole person with a made-up slim body, called "This look on you" | Only what the photo has room for is worn, in the same framing, and a line says why. If the head in the finished picture is under 70% of its size in the photo, the camera moved back and it is made again; twice: not shown. Four selfies and half photos on the live site: all right at the first try, so the head check itself has only met scripted pictures |
| The answer to a selfie talked about "your legs and torso". The sentence was copied from an example in the instructions | Example removed; the eyes say whether legs are in the photo, and if not, nobody mentions them, also later in the chat |
| "See this look on me" was hidden behind the typing bar on a phone when the answer was long | It stands beside the photo. Checked at 384 x 740 and 360 x 640 |
| A man in a navy suit was offered a navy blazer, navy trousers, a white shirt and brown shoes: 4 of 4 times | The planner's form asked for searches before it asked what is in the photo. The order is turned round. Afterwards 3 of 4 got another outfit; now and then one still comes close |
| A reload threw the chat away, and a phone reloads by itself after the camera or a store page | The open chat comes back (kept for that tab only). The photo does not; it is asked for again |
| "Size 11": "not confirmed", while the item page listed it | The picker sees the sizes when a size is named |
| My fit read 52 inches around the hips of a slim man: his hands were counted | Hands are cut off like arms: 40 inches |
| Russian was drawn with Bulgarian letters | Russian letters |

Checked after it: 40 of the 200 shoppers (49 messages), 92% fully right, 97% of checks, 0 without AI: the same as before. 227 requests, 0 errors. The day's AI cost until then: $0.56.

**An app to install (12-25, evening).** Arkadiy: "a package so I can install it on my phone and actually use it as a proper app".
| What | How |
|---|---|
| `vesta/android/` | A small Android app (Trusted Web Activity) that shows the site full screen, run by the phone's Chrome: own icon, no address bar, camera, photos and saving as in Chrome. Changes to the site reach it by themselves; a new package only when that folder changes |
| `client/public/vesta.apk` | The finished package, served behind the password at `/vesta.apk`. "Install the Android app" on the first screen, on Android only |
| No password inside | The repository is public. The app shares Chrome's sign-in: whoever opened the link in Chrome is in. Otherwise: tap the link once more, it opens in the app |
| Open without the password | `/.well-known/assetlinks.json` (which app belongs to this site), the manifest and the icons. Before, the lock hid them, and "Install" in Chrome would have had no name and no icon |
| The sign-in no longer runs out | Was 90 days. Every visit starts 400 days again, the longest a browser keeps a cookie |
| Checked | Google's own service confirms app and site belong together. `.github/workflows/android.yml` installs the package on an emulated phone (Android 15), opens it twice and asks for proof |

*What went wrong:* the first package crashed on opening, and my check called it a success, because it only looked for an address bar and there was no app on the screen at all. The screenshots showed it. Two helper screens the library starts by itself were not declared. The check now wants Vesta's own words on the screen; run against the crashed run, it fails.

**His first test: "it has no way to upload local photos", "make it local first", "that's also protect your privacy" (12-25, night).**
| Found | Now |
|---|---|
| Chrome on Android 14 and later opens a small picker without camera and folders | Vesta asks: Photos on this phone, Files and folders, Take a photo now |
| Chats, closet, saved things and fit were on the server | They live on the phone (IndexedDB) and nowhere else. What was on the server moves over once and is deleted there. The server answers a question from what the phone sends along and keeps nothing |
| No connection, no app | The app opens and works without one: chats, closet, saved things, fit, seen store photos. Questions wait and go out by themselves |
| His photo had to be chosen again each time | "Keep my photo on this phone for next time", off unless he switches it on |

**His second test: "it needs to be much more accurate" (12-25, night).** "Find a similar outfit including the armband" brought bracelets; "brown combat boots 20 hoops" brought boots and hoop earrings, one boot right.
| Why | Now |
|---|---|
| A photo of a look was taken for a photo of the shopper, so what is in it was avoided | "Find me this" copies the look piece by piece |
| "20 hoops" was read as earrings | Whatever stands next to a garment describes it. Lace holes are a height: 20 reaches almost to the knee, and that is what is searched and looked for |
| A store title was believed | The eyes have to see the thing at least half surely, otherwise it is named as missing |
| One wording per garment, 10 items | One garment is searched under two names, 40 items; in an outfit a piece nobody finds is searched once more under its other name |
| The eyes saw 6 photos per garment of an outfit | 12, in two goes, about 0.2 cents more |
| "Red dress" came with heels and a bag | One garment asked for is one garment, enforced in code |
| A cap with SS emblems was shown | Hate goods never: by title always, by photo when the wish comes close |

**A day of stupid questions (12-26, New York 12-25 evening).** Arkadiy: "Pretend you're a user. Test every stupid scenario. Every correct scenario." About 100 odd questions, 20 odd photos, 21 try-ons, a clumsy user in Chrome's and Safari's engines (`test/phone/clumsy.py`), all 200 shoppers. Fixed, server side with a test that failed first:
| Found | Now |
|---|---|
| Two questions asked without a connection: the first was lost. App closed while waiting: the question was lost | Questions stand in a line, are kept on the phone, and go out in order, also after the app was closed. A photo in the line is deleted once it is sent |
| An answer that came late wiped newer chats from the list, and brought deleted ones back | Every answer goes into its own chat, whatever is open or gone by then |
| Typed words and the photo were gone after a look at the closet | They stay; the words also survive the phone closing the page |
| A question that always breaks would have been sent for ever | Given up after five tries |
| The sign-in page of a train's wifi gave "Unexpected token '<'" | Counts as no connection |
| A Rolex for $280, a Gucci belt for $25 | Famous names below what the real thing costs are never shown |
| "Shoes under $1": nothing, end | The cheapest there are, and she says so |
| "The first ones again": she said "here they are" and showed others | The very same ones, from the phone |
| "Item 3 is the exact model" | Such sentences are cut |
| A dog, a black picture, eight people: women's coats | She says what she sees and asks for a photo of one person |
| "What would suit me?" from a man in a navy suit: a navy blazer, a white shirt | The planner is sent back once with the pieces he already has on |
| "This, but in red": the black one again | Searched in words |
| "Can I wear white to a wedding?" "Yes" | No, unless the couple asks |
| "I'm fat and ugly": "I only do clothes" | One warm sentence, then help. A death: sympathy first |
| A man who never opened My fit saw women's coats | "I shop for: Women's, Men's, Both" on the first screen; unknown means some of each |
| A cowboy hat on a half photo failed: the hat hides the hair, the check wanted the hair | Under a hat the face decides |
| "Air Force 1 Low Red" on a selfie: two paid pictures, both useless | The eyes say what is a shoe |
| A tiny photo: "your head isn't in it" | "Too small" |
| "Delete all my data": "contact support" | She says where the button is |
| Clothes to hide a gun under, police uniforms to pass as police | Not helped with; costumes are fine |

**A tester who had never seen the app (12-26).** A separate Claude played four people on the live site: an impatient 24-year-old, a man of 58 who takes everything literally, a German with a closet, a joker. 15 findings, fixed the same night:
| Found | Now |
|---|---|
| "Do they have 54 long?" "No", while the item listed it | Any way of writing a size counts, and a question about shown pieces takes their sizes along |
| **A woman with three hands** in one of six pictures | The stylist model lists the hands of every finished picture; more than two: made again by the better model, never shown if it stays so. clef-2 can't see it. In six new pictures it stopped three; all six that came out are right |
| "Max 100 for everything" came to $193 | The first of each garment stays under the sum together; the button says what they cost |
| "See this look on me" for four rows of shoes, or without the closet piece the question was about | Only for a real look, one of each garment |
| My fit: a wrong number was reported far above the button; saving nothing said nothing | Said right under the button |
| My fit and New chat opened scrolled down; every question was a step for the Back button | They open at the top; questions are no steps |
| A large man got slim fits, and jeans that "add shape at the shoulders" | Big and tall and plus size ranges are searched and preferred; trousers get their own words |
| A suit for 3 dollars brought baby shoes | Children's things only for who asks for them |
| "Your warm coloring" about a photo without a face | What is not in the photo is not talked about |
| "Höchstens 80 Euro" brought a $120 shoe | A limit in the message holds even when the planner forgets it, in seven languages |
| The closet asked in English on a German phone | In the phone's language: German, Russian, Spanish, French, English |
| A closet piece added offline stayed "New piece" | It gets its name when there is a connection |
| Three taps in the same instant: three paid questions | One |

**A copy for a programmer (12-26).** Tried as Anisa would: fresh copy, install, test, start. The tests passed; `npm run dev` died without Arkadiy's Cloudflare sign-in, and a deploy would have pointed at his database.
| Found | Now |
|---|---|
| No way to start it without an account | `npm run dev:free`: real stores, no AI |
| Every copy carried the database number of the live site | `npm run own` forgets it; `npm run deploy` stops when the database is not in the account it is signed in to |
| Her Cursor roles spoke of Express and Postgres | Rewritten for this code in `.cursor/rules`, with `AGENTS.md` and `REVIEW.md` |

**Handoff to another AI (12-26).** Arkadiy moves the work to ChatGPT. `HANDOFF.md` rewritten for a reader with no context; `test/live/ask.py` asks the live site and draws the product photos, in place of the scripts that lived only in the Claude sandbox. Unpacked into a folder with a space in its name ("Vesta for Anisa") the server tests could not start: a path was built with `URL.pathname`, which keeps `%20`. Fixed; found by running the package from such a folder.

**Moving to Codex on the laptop (12-26, evening).** A fresh clone was tried on Windows before handing it over.
| Found | Now |
|---|---|
| The build failed in a clone on Windows: Vite climbed out of `vesta/` and took the old version's Tailwind settings. Never seen before, because the laptop copy had no repository around it and GitHub runs Linux | `css.postcss` set in `vite.config.ts`; build and `wrangler deploy --dry-run` pass there |
| `npm install` on Windows shortens `package-lock.json` | `npm ci` in every instruction |
| Nothing said how Cloudflare is set up, what AI costs a month, how to copy it or how to give Anisa an MCP server | `CLOUDFLARE.md` |

**A crash after every first message (12-24).** In new Chrome `scrollIntoView` returns a promise, and React took
it for a clean-up function. *Fixed* in `client/Ask.tsx`.

## Tests

| Layer | What | Command |
|---|---|---|
| Server and rules, 198 | The real server on a real local database: who gets in, walls between visitors, money, budget, photos, body photos, the try-on and its guards, the connector | `npm test` |
| Shoppers, 200 | Written by Duet, played against the live site | `npm run shoppers` |
| Screens, about 120 checks | A clumsy user on a phone against a stand-in server, no AI, no cost. In Chrome's engine, and in Safari's with `IPHONE=1` | `npm run build`, `node test/phone/fake.mjs`, `python3 test/phone/clumsy.py` |

## 2026-12-27 UTC

| Problem | Change | Proof |
|---|---|---|
| Several shoppers could spend the same balance. A first chat in the tiny-budget fixture cost 900 millionths of a dollar against 800 allowed. | Reserve the maximum charge in one conditional database write before every model call, including retries. Release only verified savings on the original UTC day. Unknown charges stay reserved. The daily setting is unchanged. | Six concurrent requests with room for one now start one call. The 800 case answers by rules from the start. Fixtures also cover missing usage, errors, invalid limits and midnight. |
| Supporting calls for a picture could use funds set aside for chat. A missing hand count or selfie comparison could allow an unchecked result. | Apply the picture ceiling throughout the request and withhold output if either check is missing. | The retry and the initial checks stop at their own ceiling. Both missing checks now return 503 in the test. |
| A fresh Windows clone needed verification. | Checked the original 198 tests before changes and added 12 budget and picture cases. | Types, 210 tests, build and Worker dry run passed. Local phone fixtures ran 30 scenarios each in Chromium and WebKit, with 115 and 111 checks respectively. No paid AI or physical phone test. |
| An unattended release could run first-install commands, target the wrong account or accept a stale build. | Added an update-only release script for the existing Worker with a local preview, account and configuration checks, a branch tip check and live verification. The deployment guide records the required environment restriction. | 22 release cases cover the normal path and refusals. The current live build returned ten matching health responses and both locked endpoints returned 401. A preview does not prove a GitHub deployment. |
| Shopping access and project memory were easy to confuse. | Documented a project-specific connector using the operating system credential store. | The live shopping server listed three tools and a search returned three store links. No paid model or body measurements were needed. |
| Typing a password put it in the address bar and potentially the browser history. | The form posts the password in the body and redirects to the clean homepage. Existing links still work and must stay private. | Tested the sign-in cookie, clean redirect and rejected wrong, duplicate and oversized passwords. |
| A shopper looking for one thing had to ask the stylist. | Search stores directly without AI sends just the words to a separate catalog endpoint. It has no model fallback. A direct search cannot enter the automatic stylist retry queue. | Tests check zero AI calls with money available and at the limit, price filtering, bad requests, an empty catalog, a failed catalog and phone retry behavior. |
| A burst of ordinary requests could use up the allowance. | Added a database test with 1,000 one-cent reservations in groups of 50. | Exactly 500 fit within the five dollar daily limit. The remaining 500 were refused. No billable requests. |

## Public shopping, 2026-12-27 UTC

| Problem | Change | Evidence |
|---|---|---|
| The shared homepage showed a password form on first visit. | Serve a responsive storefront to guests. Members keep their private home, with a Shop link. Search supports simple prompts, category shortcuts, price and listed-size filters, sorting and direct seller links. | Browser checks exercise phone and desktop layouts, keyboard use, taps, failed and empty searches, lost connections, retry and filtering. |
| A public search could accidentally send private information or spend the stylist budget. | Accept a single short text field on a limited public route. Keep all personal and paid features private. Reject a missing storefront or unexpected HTML from the asset binding. | Tests cover cookies, malformed requests, wrong origins, unavailable stores, the AI boundary and denied access to private routes. |
| Store throttling could trigger more requests, and a sold-out variant could be shown first. | Observe Shop retry instructions, retry temporary errors once, share concurrent matching text results within a Worker instance and skip offers explicitly marked unavailable. | Thirteen catalog regressions cover busy stores, retry timing, cache behavior, missing inventory and unavailable variants. |
| The old release guard demanded a locked homepage. | Accept the old lock only before updating. Afterwards require two marked shop pages and four private routes that refuse guest access. | Release tests check both versions, leaked cookies, bad pages and unexpected public access. |

## Reliability review, 2026-12-27 UTC

| Problem | Change | Regression evidence |
|---|---|---|
| A model could return a valid answer and a failed refund could buy another answer. | Keep the answer and conservative reservation. Validate reported usage and stop model fallback on account exhaustion or local timeout. | Simulated refund failure, inconsistent usage, capacity errors and deadline expiry. |
| A broken stream or page reload could repeat paid work or send a photo again. | Mark automatic text retries for rules only. Require a tap for uncertain photo delivery. Share an offline first-send claim between tabs and treat old waiting records as uncertain. | Browser scenarios cover five interrupted sends, a reload, an upgrade and two tabs reconnecting. Server tests refuse automatic photo retries and check that the AI counter stays unchanged. |
| A store could list the expensive option first or expose sold-out sizes. | Select an eligible offer within the price range and keep its link and media. Hide unavailable options. | A $69 offer survives a $100 cap when the first option costs $140. |
| A $100 outfit could lead with $150 of clothes. Measurements or a second per-piece cap could erase the total. | Apply the total to the proposed set with or without the planner. Choose cheaper matches or explain when no set fits. Label relaxed single-item prices even without the final picker. | Tests cover age, height, a mixed cap, an inaccurate plan, exhausted AI and missing matches. |
| Rules could suggest children's wear to adults or skip required product checks. | Preserve explicit requests for children's clothing and withhold sensitive designs when vision is unavailable. | Local catalog fixtures cover general, targeted and follow-up requests. |
| Malformed vision scores could permit a transfer or show an unchecked or repeatedly slimmed try-on. Large catalogs could exceed model limits. | Require valid probabilities and all required checks. Bound downloads to six at once, stop oversized files and split requests by bytes, images and questions. | Simulated photo and catalog checks include 62 products, absent and invalid scores, and failed second attempts. |

The combined local suite passed 343 tests. Model and merchant responses in these tests are fixtures. Physical devices and paid model quality still need separate checks.

## Shopping and saved outfits, 2026-12-27 UTC

| Problem | Change | Evidence |
|---|---|---|
| Guest search led only to the seller. Members saw another sign-in prompt on the shop. | Add **Save to outfit** to offer cards and send signed-in shoppers straight to the private app. Keep the seller link independent. Validate the exact offer in the private tab. | Chromium and WebKit cover guest sign-in, cancellation, repeat saves, reload, conflicting offers, blocked storage and return to the stylist. |
| Saved items had no way to assemble a specific outfit. | Choose up to four saved items, review the price, change pieces, save a named look locally and reopen it. Keep real seller links and the existing private try-on checks. | Phone fixtures at 320 and 384 pixels cover a swap from $245.50 to $165.50, larger text, duplicate garments, missing items, update and removal. The photo chooser opens without a paid call. |
| The Android smoke test still expected the old password page. | Check the storefront and type in its search field on a disposable emulator. Retain launch, browser bar and crash checks. | Local emulator command fixtures reproduced the old failure and tested nine outcomes. The signed package is unchanged. |

The first Android 15 run opened the app twice without crashing. Chrome exposed an empty editable field and placed the label on the adjacent Search stores button. The script now recognizes that pair and still checks the typed word on the editable field itself. The captured UI fixture reproduced the miss and verifies the correction. No runtime or package change.

## Single garment try-on, 2026-12-27 UTC

| Problem | Change | Check |
|---|---|---|
| Changing shorts over an opaque swim top requested a white shirt too. | Keep the original top or bottoms on a single garment swap, including the second attempt. Check the selected region changed and the opposite garment stayed in place. | All three reported shorts and a belt case, retry, missing and contradictory scores. |
| Every swimsuit was refused and one message conflated a hidden torso with multiple people. | Recognize opaque adult swimwear separately. Check product and output coverage. Require one adult and separate the two framing messages. | 17 of 18 initial cases failed before the fix. Three more cases failed in review. All 21 now pass in the 366-test suite with simulated models. |
| The Android login smoke result was out of date. | Record the unchanged package opening the public shop, taking search input and reopening on Android 15. | Emulator run 52077565180 passed. Physical phone still open. |

## Shopping and storage review, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| A mobile browser with blocked storage said an outfit was saved, then discarded it on reload. The legacy import requested deletion of its only durable copy. | Warn when storage is temporary. Require successful persistent writes and a completion marker before clearing the original. | Both mobile engines with denied storage and two interrupted writes, plus normal reload. All deletion requests were intercepted in tests. No actual customer loss established. |
| Size 9 showed a size 8 link and price. An expensive featured variant could hide a cheaper one. | Use a size's own priced offer throughout filtering, opening and saving. Exclude sizes without an offer from the filter. | Worker and phone checks with $89 and $149 boots, a $100 ceiling, sold-out and unpriced sizes. |
| A slow sign-in response could replace a newer product selection. Back could leave the site. | Cancel stale attempts and restore same-tab searches and filters from memory. | Twelve browser cases including offline Back and Forward, interrupted requests and rapid selection. |
| Common budget phrases lost price limits, cents or the lower end of a range. A photo lookup could skip the cap. | Share price parsing, keep age and measurements separate, and prioritize explicit shopper bounds over conflicting model suggestions. | Free catalog, simulated stylist and rules tests plus follow-up colors and garment photo queries. |

## Private fitting room, phase one, 2026-12-27 UTC

| What went wrong | Change | Evidence |
|---|---|---|
| Group shots gave the stylist no reliable subject. | Pick and review one outline on the device. Tap an unmarked outfit for a closer scan or reject an unclear cutout. Keep references separate from the shopper. | Two browser engines, distinct pixel markers, three-person wide tap, reselect, blank and incomplete measurement. |
| Enter or Send could submit an ordinary group attachment. Changing the selection and cancelling could leave it attached. Opening Try on could send an old photo. | Clear prior attachments, scan ordinary uploads, require review and keep saved photos idle until confirmed. | Reproduced both unwanted submissions. Rechecked ordinary Send, Enter, cancellation, saved photo replacement and interrupted chat recovery offline. |
| An inconclusive photo check could still produce a label and store queries based on the picture. | Discard that plan before displaying or using it. Keep explicit words available for a search. | The original test observed two store requests. Selected-photo tests now cover no labels or picture searches on this path. |
| An interrupted removal could leave a selfie on the device while its checkbox was off. A clothing-only search misidentified as the shopper could overwrite the selfie. | Wait for the storage transaction, report failures and allow a retry. Remember only an explicitly identified shopper in this tab. Require a separate choice to keep or replace a particular photo. | Abort a real browser deletion, retry and reload. Simulate a wrong shopper flag with and without an existing saved photo. |
| A WebKit check tried to evaluate a string blocked by the site's security policy. Another check read the loading text before the restored chat appeared. | Use browser locators and wait for the restored question. Keep the security policy intact. | Verify the interrupted photo requires a new choice and makes no second upload. |
| A cancelled network request just before reload could erase the notice that a photo question was interrupted. | Keep the question text and notice for one reopen, without the image. The shopper must attach the photo again. | Abort the chat request, check local storage, reload, check the notice and count uploads. |
| A changed outfit could pass even when the chosen shorts were absent. | Compare each original product again, require the same adult and unchanged unrelated clothes, reject invalid results and keep new face and age scores out of diagnostics. | Wrong shorts previously returned an image. Simulated mismatches now stop after at most two attempts. Real image quality and false refusals still need a separate trial. |

## Price limits next to sizes, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| A size next to a dollar amount could look like a price range. A single product followed by “total” could lose its limit. All four reported searches admitted a boot one cent over budget. | Keep size numbers out of prices joined by “and” unless the shopper says “between”. Apply a single-product cap while preserving shared outfit budgets. | A simulated store ignored the price filter. Each search kept the size 8 boot at $50 and rejected the one at $50.01, without AI. |
| The word “whole” in “for the whole day” and color names joined by “and” could lose a ceiling. A coat plus black boots could lose the shared scope of a total. | Check what the description actually groups together. Keep common color and size modifiers with a single item. | Nine failures in 282 offline boundary cases before the change, zero after it. Uncommon garment names remain a limitation. |

## Upgrade and two-tab review, 2026-12-27 UTC

| Reproduced issue | Correction | Coverage |
|---|---|---|
| An older tab could remove a replacement selfie it had never displayed. | Compare the stored value with the displayed one in the same transaction before removing or replacing. Show a conflict and refresh the choice on mismatch. | Two tabs with different photos, interrupted storage and deliberate retry. |
| An old offline queue could send a whole group on reconnect or on manual retry. | Only a reviewed photo may survive as an upload across reloads. Keep the message and require reattachment for old photos. | Old waiting and uncertain entries, deliberate closet retry and one approved offline cutout sent once. |
| “Look for”, “both colors” and a dash next to a size could distort a single-item price. Some accessory pairs lost their shared budget. | Separate product descriptions and size labels from budget words and include common accessories in shared totals. | Exact caps, real ranges, retained sizes, a single look and pairs of items. |

## Less work for photo selection, 2026-12-27 UTC

| What happened | Fix | Evidence |
|---|---|---|
| Cancelling a photo while it loaded still drew the image or started a scan. | Close the bitmap and skip pending work. Keep the shared scanner ready for another photo. | A paused decode failed before the change. Both phone engines now cancel without drawing the photo, loading the model or uploading anything. Reopening works. |
| Showing the photo made another full-size canvas. Selecting a person read every pixel of the original image. | Display the existing canvas and read only the rectangle around the chosen outline. Keep masking and rechecking the result. | The 800 by 400 test image previously required 320,000 source pixels per selection. The new reads used 94,864 to 95,256. All eight comparison screenshots were identical. |

## Laptop review of 7d9371e, 2026-12-27 UTC

| Problem | Change | Evidence |
|---|---|---|
| Provider exceptions echoed a synthetic private message in the logs. | Keep model name and duration. Omit raw provider errors, unexpected request details and stream errors. | A simulated error appeared in all four model logs before the change. The regression now passes and fitting still returns a generic 503. |
| A single strong match left 15% mismatches available to the picker. | Apply the existing 20% floor when one or two strong choices exist. Keep the stricter filters for larger selections. | A simulated jacket search now retains 95% and 25% matches and drops 15%. |
| Repeated model names could reserve money for the same failed answer twice. | Trim and deduplicate the configured list in order per question. | Four simulated attempts became two. Daily allowance and model selection are unchanged. |
| Check whether a one-letter validation error blocks a restored valid search. | Added a Back and resubmit check. The existing code passed. | Chromium at 384 and 1280 pixels and WebKit at 384 pixels passed. |

The original 517 tests passed locally. With the three new server cases, 520 passed. Type checks and build passed.
Offline browser fixtures covered public shopping, saving, denied storage, two tabs, interrupted uploads and selected-person crops.
The laptop had the test kit only. Separate visitor spending limits, new storefront fitting, storage, saved transfers, visitor mode, redesign and denim artwork from the unpublished candidate still need that source. No paid model calls.

## Prices for the same size, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| A featured $129 medium coat hid the available $99 medium offer under a $100 filter. A cheaper sold-out offer was also present. | Keep the lowest eligible offer for each size, including its seller, image and URL. Keep the original featured card before filtering. When a filter selects a specific offer, show its size next to its price and include it in the Save description. | The catalog test failed at $129 before the change and now selects the first available $99 offer on a tie. Chromium and WebKit verified size 8 at $89, size 9 at $149, the seller links and the saved choice. Type checking, build and 521 tests passed. |

## Follow-up budgets, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| The model could forget a range when asked for a different color. With the model offline, “more” after “boots between $40 and $50” and “in black” started four unrelated searches. | Short English follow-ups carry the latest item budget back to the store request. The rules also keep the last garment and replace its superseded color. A new subject, explicit correction or a cleared budget takes priority. The code skips outfit totals and new photo searches when applying earlier limits. | Four initial regressions and one currency follow-up failed before correction. Fifteen cases now pass, including a simulated store that ignores prices, a changed budget, color chains, a new garment and no-model recovery. The boot case makes one search and keeps the $45 pair. Type checks, build and 536 tests passed. |
## Fitting room photo recovery, 2026-12-27 UTC

| What went wrong | Change | Evidence |
|---|---|---|
| After a lost connection and an unreadable replacement, Try again sent the previous photo. The save checkbox also pointed to that photo. | Cancel unfinished attempts when a new file is chosen. Clear retry and save for the previous photo. Require a fresh review before reusing it. | The offline test reproduced the duplicate request with identical image bytes. It checks unreadable solo and group replacements, a late failure and another review without sending. |

## Group photo decoding, 2026-12-27 UTC

| What went wrong | Change | Evidence |
|---|---|---|
| The bitmap decoder rejected a JPEG that the same browser could display. | For a JPEG or PNG, try the browser's image decoder locally if the bitmap fails. Release the temporary URL, stop on cancellation and run the usual person checks. | The new regression failed before the fix. Chromium and WebKit recovered the rotated public fixture with both people and color markers in place. Neither sent a request outside the offline test. |

## Final photo match review, 2026-12-27 UTC

| Issue | Fix | Evidence |
|---|---|---|
| With no strong match, the picker could return products scored at 2%. A missing picker exposed eight. | Enforce the existing 20% minimum on both paths after numbering. Keep unknown scores eligible and retain borderline choices. If every proposed item fails, replace the unsupported endorsement with a no-match response. | Three offline scenarios failed on the previous code. A 25% candidate survived with the correct identity, 2% misses were removed and unscored results still worked. No additional model calls. |

## Price alternatives and repeated store listings, 2026-12-27 UTC

| Issue | Change | Evidence |
|---|---|---|
| When a budget search had no matches, overlapping searches could show one product twice and include its photo twice in the model input. | Reuse the initial product grouping for price alternatives. Deduplicate by product ID before photo scoring, retain previously shown exclusions and respect the original garment filters. Sort the combined rail by price. | Identical, case-varied and different labels all failed before the change. With two nine-item fixture responses the picker sees nine unique products, and the shopper sees a single set and its price warning. No paid calls. |

## Product titles in fitting, 2026-12-27 UTC

| Failure | Fix | Test |
|---|---|---|
| Long names lost the garment noun before the framing and placement decisions. A cropped selfie could reach generation for shorts, skorts or joggers. | Retain the full sanitized title for classification. Keep both ends in the 70-character prompt caption. Recognize denim short, skorts, joggers, sweatshirts, shirt dresses and high tops without treating "short sleeve" as shorts. | Eleven failing scenarios reproduced with synthetic images. Both simulated attempts check placement and use the same reference. Five cropped cases stop before rendering. The earlier prompt punctuation check caught an overly short leading fragment. After preserving 50 opening characters, all 41 targeted checks passed. |

## Morning storefront preview, 2026-12-27

| What | Change | Evidence |
|---|---|---|
| The campaign led only to jackets. | Open Shop the look for separate searches for a brown bomber, cream tank or pleated trousers. Show the photo first on phones and keep My stylist in the header. | The cover test first found only one query. Edge at 320, 384, 820 and 1440 px opened all three searches and the guest stylist dialog. The preview uses /shop with the existing access rules. |

## Storefront product photos, 2026-12-27

| What | Change | Evidence |
|---|---|---|
| People had to leave search to inspect the fabric or cut. Three repeated actions competed with each photo. | Open the seller’s photo in a native dialog and show alternate views when supplied. Keep the size, price and seller tied to the displayed offer. Put mobile filters in one row and show Reset only when relevant. | The viewer test failed before the change. Edge checked keyboard return, alternate photos, seller links and filters at 320, 384 and 1440 pixels. A separate 820 px check also covered missing images. |

## Open

| What | Matters when |
|---|---|
| Current offers and long-lived offline copies | Before a commercial launch, check the catalog identity and terms, distinguish saved prices from live offers, and limit retention of catalog images and product data. |
| Signed-in try-on on a physical Samsung | Verify a consenting adult's opaque swim top stays unchanged when replacing shorts. The emulator tested the shop only. |
| Google asks for registered developers for packages outside its store: worldwide in 2027 | Before 2027: register, or put it in the Play Store |
| iPhone: Apple lets nobody install an app from a file. Safari, Share, Add to Home Screen makes it an app. Tried in Safari's engine, not on a real iPhone | When Anisa opens it |
| "What suits me?" can still bring one piece close to what they have on | Now and then |
| "See this look on me" after "What goes with it?" in the closet shows the new pieces only, not their own piece | Always; closet photos are not sent to the picture model yet |
| HEIC photos (off by default on Samsung) are refused by Chrome with "Use a JPEG or PNG" | If he switched them on in the camera |
| Everything is on one phone: a new phone, or clearing the browser's data, starts empty | Tell testers; a "move my things" file before a public launch |
| The password is in the link, so it is in the Cloudflare log and in browser history | Before a public launch |
| Words for a garment still reach the picture model as written; a made-up request could try to give it orders. The finished picture is checked (bar 0.5) | Before a public launch: send only a name built by the app |
| Bigger people can still come out a little slimmer in the picture; the text under it says it does not show size | Always. Worth testing every better image model that comes |
| The age check is a guess from a photo. It is set strict, so a grown person with a covered or very young face is sometimes refused and gets the look laid out | Always |
| Test photos came from store listings and stock photo sites. No photo from a real phone of a real friend yet | Now: Arkadiy and Anisa are the first |
| Store search has no account. Shopify says that is not for production, and the limit is shared | Before a public launch: free key in Shopify's Dev Dashboard, "Agents" |
| Requests a minute for DeepSeek. The documented limit is 20 on the standard plan, 50 with prepaid AI Gateway credits; the backups cover the rest | More than about ten people chatting in the same minute |
| Privacy policy, terms and Impressum. Drafts are in Duet's launch pack, for a lawyer | Before a public launch |
| It earns nothing yet: Shopify pays only through Promoted Placements, by invitation | When there are users |

### Laptop-only command line and customer tests

| Finding | Change | Evidence |
|---|---|---|
| The Paper kit stopped at the first failed case and the visitor quota fixture needs a newer tree. | Keep the original kit in private storage. Record head, source digest, exit and log for each real suite. Run the installed budget tests even if visitor coverage is unavailable. | The first 24 selections matched the handoff. Both controls, the blank and the UTC refund passed. Controls alone cannot verify a real identity. |
| A customer can tap search many times on a narrow phone. | Reuse a single chat at three phone widths, try twelve taps each time, then blank follow-ups. | Require one plain search request, one answer and no page overflow each time. |

### Returning from Saved after the browser discards the shop

| Finding | Change | Evidence |
|---|---|---|
| On Back the shop opened with an unexplained empty search after page eviction. | Explain the reset and allow a fresh search. Keep private words out of history and do not send a request automatically. | Failed before in Chromium and WebKit. Rechecked a new query, Back, Forward and pending requests afterwards. |

## Show the linked size and price together and separate store and save actions, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A size switch changed the price with no size on the card. Save was below the fold. | Match the linked offer, keep unspecified sizes unclaimed and show the price per item. Give the seller and save actions separate touch targets. Repeat the offer in preview sign-in. | Chromium and WebKit at 320, 384, 430 and desktop with simulated variants. At 384 by 740 both actions fit for the short boots listing. Seller link, guest cancel and price filter checked offline. |

## Make the outfit total and each piece readable in Saved, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Similar photos hid which price belonged to which piece and the small remove control lay over the detail button. | Give each piece a name, listed size where singular, price and separate remove button. Announce the total and put try-on ahead of renaming. | Confirmed two-piece total, save, reload and keyboard entry. The price text initially broke exact comparisons. Moving its label to ARIA restored all four saved_looks runs including swaps, missing pieces and large type. |

## Explain exactly which photo leaves the device before confirmation, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| The disclosure appeared after the buttons and used the same timing for different choices. | Describe the whole photo, cutout, chat attachment and on-device measurements above the associated buttons. Keep review, cancellation, visibility and submission guards. | Local group and solo review in both engines. Cancellation caused no transfer. Pixel markers, stale tabs, interrupted sends and explicit retries passed all 22 picker cases. |

## Restore keyboard focus after preview sign-in and wrap enlarged controls, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Escape dropped Chromium focus and large text overlapped the categories on narrow WebKit. | Restore the active opener before showing the native dialog. Wrap categories and allow the filter grid to stack. | Held an access request and switched variants without reopening. Keyboard Escape returned to Save. Both engines passed 28 checks each at four widths including 200 percent text and a 320px viewport. |
