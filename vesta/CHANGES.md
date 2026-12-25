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

**A crash after every first message (12-24).** In new Chrome `scrollIntoView` returns a promise, and React took
it for a clean-up function. *Fixed* in `client/Ask.tsx`.

## Tests

| Layer | What | Command |
|---|---|---|
| Server and rules, 155 | The real server on a real local database: who gets in, walls between visitors, money, budget, photos, body photos, the try-on and its guards, the connector | `npm test` |
| Shoppers, 200 | Written by Duet, played against the live site | `npm run shoppers` |
| Screens, 30 steps | Every page at phone and computer size, by hand-run script | not in the repo |

## Open

| What | Matters when |
|---|---|
| The Android package on a real Samsung, already signed in, with a photo | Now: Arkadiy is the first. The emulator only saw the password page |
| Google asks for registered developers for packages outside its store: worldwide in 2027 | Before 2027: register, or put it in the Play Store |
| iPhone: no package. "Add to Home Screen" in Safari gives an icon; it may ask for the password once | If a tester has an iPhone |
| "What suits me?" can still bring one piece close to what they have on | Now and then |
| "See this look on me" after "What goes with it?" in the closet shows the new pieces only, not their own piece | Always; closet photos are not sent to the picture model yet |
| HEIC photos (off by default on Samsung) are refused by Chrome with "Use a JPEG or PNG" | If he switched them on in the camera |
| A visitor is one browser: the same link on a second phone, or in an app's built-in browser, is a new empty closet | Tell testers; a "move my things" code before a public launch |
| The password is in the link, so it is in the Cloudflare log and in browser history | Before a public launch |
| The yearly clean-up goes by last chat, not last visit; someone who only uses the closet loses pieces older than a year | Before a public launch |
| Words for a garment still reach the picture model as written; a made-up request could try to give it orders. The finished picture is checked (bar 0.5) | Before a public launch: send only a name built by the app |
| Bigger people can still come out a little slimmer in the picture; the text under it says it does not show size | Always. Worth testing every better image model that comes |
| The age check is a guess from a photo. It is set strict, so a grown person with a covered or very young face is sometimes refused and gets the look laid out | Always |
| Test photos came from store listings and stock photo sites. No photo from a real phone of a real friend yet | Now: Arkadiy and Anisa are the first |
| Store search has no account. Shopify says that is not for production, and the limit is shared | Before a public launch: free key in Shopify's Dev Dashboard, "Agents" |
| Requests a minute for DeepSeek. The documented limit is 20 on the standard plan, 50 with prepaid AI Gateway credits; the backups cover the rest | More than about ten people chatting in the same minute |
| Privacy policy, terms and Impressum. Drafts are in Duet's launch pack, for a lawyer | Before a public launch |
| It earns nothing yet: Shopify pays only through Promoted Placements, by invitation | When there are users |
