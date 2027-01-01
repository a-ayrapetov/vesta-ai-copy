# Vesta AI: full handoff

Reader: the AI that takes this project over (ChatGPT, Codex, Claude, Cursor), starting with zero context.
Written 2026-12-26, New York evening, by the Claude chat that built it. Replaces every earlier handoff.
Owner: Arkadiy Ayrapetov. No coding background. He directs, the AI does the work.

| Original snapshot | Value on 2026-12-26 |
|---|---|
| Code | `github.com/a-ayrapetov/vesta-ai-copy` (public), branch `vesta-cloud`, folder `vesta/` |
| Commit running live | `40eb64f` (2026-12-26 04:08 UTC). Later commits change documents, tests and one build setting for Windows; the app is the same |
| Live site | `https://vesta.aglitch.workers.dev`, locked by a password in the link |
| Health | `GET /api/health` is open and returns `{"status":"ok","build":"<time of deploy>"}` |
| Tests | 198 server tests, about 120 screen checks, GitHub CI green on `40eb64f` |
| Android app | Version 1.3 (`versionCode 4`), package `co.ayrapetov.vesta` |

If the head of `vesta-cloud` is not the commit you were told, another session wrote in between: read its commits first.

## Laptop integration after the original snapshot

The current local code is based on vesta-cloud at `7d9371e`. The shop, workspace, transfer and visitor patches came from the developer’s handoff. The reference branch and the deployed Worker have separate histories. The original table records the earlier snapshot. Check the live public shop and member gate separately before any approved release.

- Start with the clean shop link and a fresh browser. Check the price and seller link for the selected size through product review, Saved, a reload and the fitting room. Seller photos must belong to that offer. If they all fail, only the store link should work.
- Run the local browser checks in [README.md](README.md). For visitor mode, also review the normal and restricted cases in [CLOUDFLARE.md](CLOUDFLARE.md). Use a separate browser context for each role. Never use a real customer record as a test fixture.
- The app keeps member and visitor records separately. Verify that group photos stay local, review is explicit and a canceled photo cannot reach a request.
- The fitting room asks permission before adding a plain layer. Existing clients that omit `allowBasics` can receive the old behavior with a notice. Keep all verification thresholds and existing spending limits. Simulated try-on checks cover prompt placement, decisions and retry behavior. A real model comparison requires separate spending approval.
- The shop uses the bundled `campaign.webp`. The recovered source did not include the separate denim photo. Check the proposed artwork separately against the authorized handoff before changing the campaign.

## Photo processing on busy devices, 2026-12-27 UTC

Each open picker has a separate cancellation signal. Close a decoded bitmap even when the user leaves before the image loads. Check again after the shared model loads, before starting detection. A cancelled request must never reset the engine for the next one. A [MediaPipe detection](https://ai.google.dev/edge/api/mediapipe/js/tasks-vision.poselandmarker) already running is synchronous and can still finish. The picker reuses its source canvas. Read only the [pixel rectangle](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/getImageData) around the selected outline, round outward and keep the original mask, sample positions and final single-person check.

Run `test/photo-work.test.ts` for delayed decoding, shared engine reuse and exact pixels at odd dimensions.

## Workers AI billing and photo checks, 2027-01-01 UTC

View last try-on is a short-lived shortcut for the active unsaved tab photo and the identical complete selection. It must never create a second request, carry provider consent or survive a page change. Saving a picture remains a separate action.

Production uses the authenticated **vesta** AI Gateway with Unified Billing for Workers AI, provider zero retention selected and request logs, retries and caching off. Keep the gateway ID pinned. Gateway usage has billing records. The vesta-fitting gateway is separate, with request logs, cache and retries off. Pruna AI is an optional editor for a single eligible shirt only after a shopper explicitly selects it at confirmation. Keep the provider notice above the action on small screens. Never reuse that choice for another photo. A retry may use FLUX. Reject explicit provider failures and refusals before reading the image. Pruna must return changed pixels at the original size. For an eligible dedicated request, compare the shirt and result pocket counts in separate metered Workers AI calls. Require the same check for its ordinary retry. Keep the shopper and product comparisons separate for a cropped shirt, even when the front of a patterned top is clear. Check for one person and reject new hips or feet. Every candidate goes through the ordinary identity, safety and product checks. Read the [Pruna terms](https://docs.api.pruna.ai/terms) before changing the photo notice. A credit shortage should stop paid work. Do not quietly switch to standard billing.

The local picker now counts faces as well as poses before it offers a solo review. The short-range face detector is stored with its license in client/public/models. It locates faces without identifying anyone. In 11 initial group tests, five offered a usable choice and six required a different shot. Even a successful selection can still fail a later fitting check.

## Private fitting room, 2027-01-01 UTC

Shop opens the existing chat through **Ask my stylist**. Direct store search stays on the Shop page. The web app launches on /shop. The Android native start screen has its own choices.

Choose a solo photo for Ask, Try on and My Fit. [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js) checks people on the device. If Try On detects multiple people, show a separate local preview of each confidently isolated person. A tap starts a fresh solo review. Portraits use a blank neutral background and keep a cropped lower edge. For supported items a reviewable failure offers a local My Fit sketch before a second upload. Never submit a group or link a person by list position after selection. Detection can miss people, so review is still required for an AI request. Ask also accepts a clothing-only photo. Keep the confirmed intent with the local queue. Never forward a shopper’s photo to stores.

The camera now starts with a plain video feed. Show color sketch is optional. Both the overlay and the avatar are illustrative. The camera sketch needs permission and a secure browser capable of streaming video. Confirmed snapshots follow the normal AI review process. Never record or upload the stream. A camera with a clear view of one person's face, shoulders and upper chest can sketch shirts and jackets without seeing hips. Clip to the detected silhouette. The snapshot is taken from the video alone before separate review. The local figure uses height, bust, waist and hips in cm, including visible defaults for missing fields. Clothing shapes and texture samples are approximate. Unsupported categories stay in the product list.

Only an explicit shopper choice may supply a session selfie. A model flag alone cannot turn a garment or outfit reference into one. Long-term storage requires choosing to keep that exact photo. Replacing the stored copy is a separate choice. The shopper can remove it before requesting another preview. A failed write or removal keeps the prior checkbox state and reports the error. Clearing the saved photo also clears the matching session shortcut. Existing chat images in an open tab have a separate lifetime.

The existing [Clef 2](https://developers.cloudflare.com/workers-ai/models/clef-2/) comparison checks each proposed result against the original and the product. Ordinary single shirts and trousers get separate shopper and product reviews. Require one adult on both sides, a matching face, a score of at least 0.85 for every visible requested product and at least 0.90 for other visible clothing when preservation applies. Keep the coverage, proportions, framing, hands and retry checks. Extra reference images can increase input tokens. Keep the same spending limits and give the laid-out items when the preview cannot pass.

For one plain shirt on a cropped portrait, verify the visible upper front and product separately before trying Klein 9B. Keep at most two generations. Use the independent paired scene check for skin appearance and foreground. The final framing check must find the same single-person crop without new hips or feet. Test the blocked-front avatar route with the front case in `test/phone/tryon_review.py`. Treat a passing photo as a single example. Check failures as well as successes with consented real photos and keep originals out of source control.

Run the normal checks, build and run `python -B test/phone/people.py` with Playwright, Pillow, Chromium and WebKit. Set `VESTA_PEOPLE_SHOTS` to an existing local folder to inspect screenshots. Run `test/phone/local_fitting.py` for the camera, avatar and unsupported-browser checks. Confirm on a phone before claiming hardware compatibility. Keep live inference off during automated testing.

## Upgrade and two-tab checks, 2026-12-27 UTC

An offline label alone never proves a photo was reviewed. New Ask selections store a local `photoReviewed` flag outside the network request. On upgrade, retain the words and prompt for reattachment if this proof is absent, including for a previously unsent photo. An approved offline selection can still send once. After an interrupted send, preserve the interruption notice for one reload without the photo. Keep the text and closet retry tests in `test/phone/clumsy.py`.

Use `store.replacePhoto` for both saving and removing. It checks the value the shopper saw and writes only if the stored photo still matches, in the same transaction. On conflict, refresh the latest choice and show a warning. Never retry a stale removal automatically. The `stale`, `drop`, `approved`, `legacy` and `interrupted` cases in `test/phone/people.py` use real browser storage and intercepted requests. The independent WebKit run sometimes timed out on a saturated test machine. Isolated reruns passed at the original timeout. Physical phone performance remains unmeasured.

## Price checks after the fitting room review, 2026-12-27 UTC

In `shared/asked.ts`, keep “size 8 and $50 max” separate from “between 40 and $50”. A total can still cap one product. The outfit planner handles combined budgets separately. Test both the query filter and returned variants, since a store can ignore its filter. Language matching remains approximate. Keep an eye on unusual combinations of sizes, currencies and multiple pieces.

## Shopping and browser storage review, 2026-12-27 UTC

Use `/shop` as the stable public website, including when already signed in. Keep the private destinations, paid models and photos behind the existing sign-in. The Android wrapper and the desktop shortcut open the hosted app. No new installation is needed for a site update.

Catalog search can return one featured offer and more size labels. A label alone cannot establish price, availability or the link for a specific size. The public response limits the size selector to eligible priced offers, carries the chosen seller, image, price and link through saving, and drops the alternate offers before the transfer. Other sizes may exist in the seller's store. See [Shop search](https://shop.dev/docs/search). US price ranges apply in direct search, rules and planning. Caps are inclusive. Other currencies are estimates. Keep the existing separate rules for a whole outfit and for clearly labeled alternatives.

Back and Forward restore in-page search results and filters without reissuing a query. History contains numeric positions only. Reloading or discarding the document loses the snapshots. Switching choices or leaving results invalidates a pending sign-in check.

An unavailable browser database means temporary storage. Warn the shopper and keep the old server copy in place. Every record and the completion marker must finish writing to persistent storage before the existing migration clears its server copy. This does not protect against a later browser reset. Avoid using a real member account for failure tests.

After the usual type, server and build checks, run the following offline tests with the existing Playwright setup. Inspect the phone screenshots too.

| File in `test/phone` | What to verify |
|---|---|
| `storefront.py` | Six layouts, filter, retry, double tap and offline behavior |
| `shop_navigation.py` | Interrupt a search, restore filters offline, change the choice during sign-in |
| `shop_to_saved.py` | A size 9 offer at $149 never appears as size 8 at $89. Verify the saved link as well as the price |
| `storage_failure.py` | Denied storage, aborted item and aborted marker send zero simulated deletion requests. Normal storage survives reload |
| `clumsy.py` and `saved_looks.py` | Run against the local fake server in both Chromium and WebKit |

## Private try-on, 2026-12-27 UTC

The original broad swimwear check remains in the stylist's photo privacy rules. For private try-on, count one distinct person separately from upper-body visibility. Keep both checks, a visible head and the existing adult thresholds. Reject exposed intimate areas. A clear opaque swimsuit does not need filler clothing. If the body-photo flag is set and swim coverage is uncertain, ask for a clearer photo. The existing dressing behavior remains for confirmed underwear input.

On a full photo with a single recognized top or bottom and no need for extra coverage, check the requested part changed and require at least 0.90 confidence that the opposite garment stayed unchanged. Repeat the scope on retries. A cropped selfie has no visible bottoms to verify. A full swimsuit needs the hips in frame. Product and output checks require positive evidence of coverage as well as a negative exposure check.

Run `npm test -- test/server.test.ts -t "one piece:"` for the 21 regression cases, then the full suite. These exercise the Worker with simulated scores, including a wrong face, an extra layer and a missing score. They cannot establish real image quality. The next authorized photo test should try one pair of shorts with an opaque swim top and check both garments. Keep all shopper media out of the repository and logs.

## Shopping and saved outfits, 2026-12-27 UTC

The private app can now build a look from the same offers shown on the public shop. Try **Shop**, **Black boots**, **Save to outfit**, then **Add to look**. Pick up to four saved pieces. Name the look and choose **Save look**. Reload and reopen the named look, remove one piece, add another and choose **Update look**. A product opens its own seller link. Eligible combinations offer **Try on look**. Generating the picture uses the existing private AI budget.

Saving or opening **My stylist** checks the existing protected destination. A signed-in visitor continues directly. Other visitors can cancel the preview sign-in and keep shopping. The store passes just the selected public offer through the same tab for up to ten minutes. The private app consumes and validates it once. If a different offer already occupies that product ID, the shopper must explicitly remove it before switching. The public page never reads saved items. No passwords travel with the selection.

The device stores a named look as an ordered list of product IDs and exact offer URLs. Removing a saved piece leaves a gap until the shopper edits the look. Prices are snapshots in USD before tax and shipping. Sellers confirm availability and handle checkout. There is no Vesta checkout, payout, account sync or new server storage.

Verification uses the normal checks plus `test/phone/shop_to_saved.py` on the built files and `test/phone/saved_looks.py` with the local phone fixture. Use a fresh profile for the live test. The Android wrapper still loads the same origin, so the web release requires no new binary. Its emulator check expects the public shop and verifies typing into the search field. Do not run the emulator script on a physical phone.

## Reliability review, 2026-12-27 UTC

This update follows the public shop release. Use the local START HERE file for the deployed revision, verification and rollback point. The storefront stays public, the stylist stays private and the AI allowance stays at $5 per UTC day. No schema, secret or account changes.

The phone marks questions that have never been sent. Tabs share a first-send claim for these offline questions in IndexedDB. After an interrupted send, automatic text retries use rules only. A restored entry from an older build may have reached the server even when marked waiting. Treat it the same way. A photo or closet request needs a new tap if delivery is uncertain. An explicit resend can use AI. This does not deduplicate arbitrary network requests at the server.

Keep this review checklist for any change to chat, search or AI.

1. Reproduce the fault with a regression test. Check a whole outfit total, a per-item cap, both at once, and height or age in the same request. Try the planner, a failed final selection and a depleted allowance. Compare the first items in the proposed outfit. The other cards are alternatives.
2. Pair price, seller link, photo and size for the chosen variant. Check both explicitly unavailable and unknown stock. A direct search must make zero model calls. Run the recorded catalog tests with AI allowance remaining and exhausted.
3. Simulate an incomplete score, an oversized download, a failed budget refund, unknown usage, quota exhaustion and a model timeout. Require a prior reservation for every model call. A failed refund alone must never cause another inference. A local timeout still leaves a hold. Other model errors can use a fallback within the shared time limit for that step.
4. Run the type check, full tests, build and release preview. Run both phone suites with Chromium and WebKit and inspect screenshots. Include two tabs reconnecting, an old outbox, a cut stream, an interrupted photo and a page reload. Keep fixtures separate from live model and physical device results.
5. Inspect staged changes for credentials, wait for CI on the exact revision and check the current production target before deploying. Afterward verify anonymous search, private access, member sign-in, the MCP tool list and the AI counter. The rollback target for this release is the previous public storefront build.

## Public store search, 2026-12-27 UTC

This supersedes the original access notes above. A new visitor opens the root and searches immediately. A signed-in visitor keeps the private app at the root and can select **Shop**. The public shop is always at `/shop`. **My stylist** is an optional private sign-in. Open the clean address in a fresh browser to test guest access. Never distribute a password URL.

Only the marked public HTML, three exact assets and the text-only catalog endpoint were added to guest access. The Worker must run first. Serve the files in `client/public/shop/` with the built app. A missing asset must never fall through to the private app shell. The private service worker excludes shop navigation. Private profiles, photos, AI, saved items, installation package and MCP retain the existing access checks. No keys, migrations, spend limits or other Workers change.

Try **Black boots**, set the price filter, reset it and follow **View in store**. The seller handles the order. There is no Vesta checkout, commission or payout account. The catalog requests US offers in USD. Listed sizes and displayed prices need a final check with the seller. Live catalog limits apply. Product cards are never generated by AI. The generated cover photo is an illustration.

Run the usual checks plus `python test/phone/storefront.py` with the existing Playwright setup. Test fresh browsers against the actual deployment too. Require matching build health ten times, both storefront addresses serving marked HTML, a real guest search and protected routes refusing guests. Confirm member login, offline reopening and MCP separately. Check the previous Vesta version before rolling back. Versions before the first public storefront restore a private homepage.

## Private app update for 2026-12-27 UTC

The table above and the laptop paths below describe the original handoff. On another machine use the local app instructions. Start from the current vesta-cloud branch. Confirm the deployed version from the Worker deployment history and the build time from /api/health. The original 198 tests passed before changes. The budget update passed 210 tests, a clean type check, a production build and a successful deployment preview. Phone fixtures passed in Chromium and WebKit. Real model behavior and physical phones were not retested.

Every text, vision and image call now reserves money first. The D1 counter includes active holds and uncertain costs, so it can be higher than usage on the provider bill. Chat falls back to rules when it cannot reserve a call. With the current full-context allowance that can happen roughly $0.316 before the daily limit. All try-on calls share the 80% ceiling. An incomplete hand or selfie check prevents showing an unchecked picture. No new migration or credentials are required.

For an existing installation keep the local site key out of the deployment directory. Confirm the exact database and bucket, both remote secret names, migration status and rollback version before releasing. Verify that the authenticated cookie opens the protected homepage after release. A successful public health response alone proves no access rights.

### Testing the private website

Open **My stylist** and enter the existing password for private features. The typed password travels in a POST body. Original one-tap links still contain the password. Never publish them. The shared credential has no renewal clock. A browser may still forget the session, particularly after clearing site data. Keep the same browser for local saved items.

In Ask, use **Search stores directly without AI** for a text-only catalog search. The send arrow and Enter still ask the stylist. Store searches send only the typed words, with no photo, profile or conversation. They require a connection. After an interruption use **Search again**. An unsuccessful search never turns into a stylist request. The catalog currently requests United States results in English and US dollars. Check shipping, stock and prices with the seller.

## 1. What this is

Vesta is a fashion app by Anisa, Arkadiy's friend. She built a first version (Express, Postgres, Docker, Python, an Anthropic key, 12 demo products). At her request Arkadiy had it rebuilt. Her original is `AnisaAl/vesta-ai-copy`, branch `main`: untouched, stays untouched.

A shopper opens the app on a phone, optionally adds a photo of themselves, and says what they want. Vesta finds real clothes in real online stores and can show a picture of the shopper wearing them.

| Page | Does |
|---|---|
| Ask | Chat with the stylist. Photo optional. Rows ("rails") of real items with prices and sizes. Button "See this look on me" |
| Closet | Photos of the shopper's own clothes, "What goes with it?" |
| Saved | Items kept for later |
| My fit | Height and measures, typed or read from a photo inside the browser; cuts that suit them |

## 2. Where things stand

| Thing | State |
|---|---|
| App | Built, live, tested hard. See section 17 |
| Arkadiy | Has the Android app on his Samsung S23 and tests it. His complaints are the work list |
| Anisa | Gets a zip from him (apk, code, `What was done.txt`). She tests next, most likely on Android first, maybe iPhone |
| Her feedback | Not in yet. Expect it to become the next work list |
| Deploys | From his laptop, any clean clone, section 14. Without the laptop: open job in the same section |
| Next owner | Codex in the ChatGPT desktop app on his laptop, from 2026-12-26 evening. First job: `START HERE.md` in the handoff package |
| Money | Current daily allowance of $3 for all AI. Spent so far, nearly all by testing: 12-24 $4.26, 12-25 $1.63, 12-26 $2.14 (days are UTC) |

## 3. How to work with Arkadiy

His standing rules, in his words where quoted. Follow them; he has repeated each of them more than once.

- Plain words, short, blunt. No corporate language. Explain anything technical with one everyday analogy first.
- "Accuracy first, then no waste; speed does not matter."
- Do the work without asking permission or asking him to confirm what he just said. Unclear: take the most reasonable reading, say which, keep going. Stop only for a step that cannot be undone and that nobody asked for.
- Verify before saying anything is done, fixed or working, and quote the evidence. "Every change is tested before any conclusion."
- Never redo finished work. Resume from where it stands.
- Keep a short running "where we're at" with open decisions, each with a default, so work never waits on him.
- He wants files to install, not links. He wants things asked for at the start, not hours later (folder access, permissions).
- "No expirations ever": no keys or tokens that run out.
- Passwords and keys belong in 1Password.
- He writes in English or Russian. Answer in the language he used. Documents and code are English.
- He writes his own messages to Anisa. Do not draft "hey baby" messages for him unless he asks.
- Tone that worked: tell him what was found, what was fixed, what is not checked, and one next step.

## 4. Never

- Never rotate `SITE_KEY` (every link and every installed app stops working) or `SESSION_SECRET`.
- Never delete the D1 database `vesta` or the R2 bucket `vesta-photos`.
- Never touch his other Cloudflare Workers (for example `sharedkb`) or their tokens.
- Never touch `AnisaAl/vesta-ai-copy` or branch `main`. Other branches in his fork (`duet/*`, `fix/*`, `review/*`, `vesta-rebuild`, `phone-test`) are not part of this work: leave them.
- Never raise `AI_DOLLARS_PER_DAY` without his word. Never buy or sign up for anything for him.
- Never commit the site password, the link, the signing key (`*.p12`), its password, or an apk with the sign-in inside. The repository is public. `.gitignore` covers the usual names; check `git diff --cached` before every push.
- Never push when `npm run check` or `npm test` fails. A red push emails him.
- Never store, log or forward a photo of a person.
- Never lower a safety threshold to make something pass.

## 5. Where everything lives

| What | Where |
|---|---|
| Code, the one source | GitHub, branch `vesta-cloud`, folder `vesta/` |
| Every change, decision, fault, fix, test result, open item | `vesta/CHANGES.md`. Add a row for every change you finish, in the same session |
| How it works, settings, commands | `vesta/README.md` |
| Cloudflare setup, the cheap AI plan, GitHub, a copy in Anisa's account, connecting an AI, an MCP server of her own | `vesta/CLOUDFLARE.md` |
| One page for Anisa | `vesta/REVIEW.md` |
| Rules for an AI coder | `vesta/AGENTS.md`, `vesta/.cursor/rules/*.mdc` |
| GitHub checks | `.github/workflows/ci.yml` (types, tests, build of `vesta/`), `.github/workflows/android.yml` (opens the apk on an emulated Android 15 when `vesta.apk` or the workflow changes) |
| Cloudflare | His account (wrangler signed in as `gigadeath@aglitch.com` on the laptop). Worker `vesta`, D1 `vesta` (id `a5e7aab7-50de-4453-8341-e4b9ac4666bc`), R2 `vesta-photos`, Workers AI binding `AI`, rate limiter `LIMITER` |
| Laptop KAUFWAGON, the project folder | `C:\Users\arkad\Code\Programming\Vesta AI`, to be made by Codex as its first job (`START HERE.md`), with a git clone of `vesta-cloud` in `code\` |
| Laptop, the old copy that deployed until 2026-12-26 (`.site-key`, `Link.txt`, `.lab\update.ps1`) | `C:\Users\arkad\Workbench\Projects\Code\Vesta`. Not a git clone. Spare way to deploy until the clone has deployed once |
| Laptop, signing key and his apk | `C:\Users\arkad\Workbench\Projects\Code\Vesta Android` (`vesta.p12`, `vesta-key-password.txt`, `Vesta.apk`, `READ ME.txt`) |
| Laptop, files for Anisa | `C:\Users\arkad\Workbench\Projects\Code\Vesta for Anisa` |
| The one-tap link with the password | `Link.txt` on the laptop, and `Link.txt` in the handoff package. Not in the repository |

## 6. How it is built

Analogy: a stylist with an assistant and a tailor's mirror. The stylist (a text AI) decides what to look for and what to show. The assistant (a vision AI) looks at every product photo and says yes or no. The mirror (an image AI) shows the shopper in the clothes, and the assistant checks the mirror did not lie.

| Part | What | Code |
|---|---|---|
| Host | One Cloudflare Worker serving API and screens | `worker/index.ts`, `wrangler.jsonc` |
| Access | Guests get the shop, text search, health and phone metadata. Members get the private app. Private HTML visits request a fresh 400-day cookie. Browsers can expire it earlier. | `worker/visitor.ts`, `worker/index.ts` |
| Stores | Shopify's public catalog search at `mcp.shop.com`, no key | `worker/shop.ts` |
| Stylist | Workers AI text model, first of `AI_MODELS`: `@cf/deepseek-ai/deepseek-v4.1-flash-1214`, then three fallbacks | `worker/stylist.ts`, `worker/ai.ts` |
| Eyes | Workers AI `@cf/cloudflare/clef-2`: up to 32 images per call, each question answered with a score 0 to 1 | `worker/eyes.ts` |
| Picture | Workers AI `@cf/black-forest-labs/flux-2-klein-4b` first ($0.002), `...-9b` ($0.018) when a check fails | `worker/tryon.ts`, `worker/pictures.ts` |
| No AI | When the day's money is gone or AI fails, plain rules answer, English only | `worker/rules.ts` |
| Words | Garment kinds, colors, audience, hate goods, fakes | `worker/words.ts`, `shared/asked.ts` |
| Fit | Shape and cut advice, shared by server and phone | `worker/fit.ts`, `shared/bodyProfile.ts`, `shared/photoMeasure.ts` |
| Screens | React 18, Vite, plain CSS, no UI kit | `client/` |
| Phone storage | IndexedDB: chats, saved, closet with photos, fit, waiting questions | `client/store.ts`, `client/Mine.tsx` |
| Offline | Service worker keeps the app and seen store photos | `client/sw.js`, plugin in `vite.config.ts` |
| Connector | MCP server at `/mcp`, read-only tools, same password as Bearer | `worker/mcp.ts` |
| Daily job | Cron `17 8 * * *` | `scheduled` in `worker/index.ts` |

No Anthropic, OpenAI or other AI key anywhere. The Worker's `AI` binding needs none and nothing expires.

## 7. One chat answer, step by step

`POST /api/chat` with `{ message, photo?, mine: { past, used, fit, closet } }`. The server is stateless for chats: the phone sends the last six turns (`past`), ids already shown (`used`), fit numbers and closet names. Nothing of it is stored.

1. Plan. DeepSeek fills a JSON form (`PLAN_SYSTEM`, schema in `stylist.ts`). Field order matters: `photo_shows`, `photo_note`, `copy_look`, `wears`, `asks_for`, `searches[]` (each: `label`, `query`, `also` = second wording, `looks` = words for the eye), prices, `total_usd`, `show_again`, `question`, `reply`. In parallel clef-2 checks the shopper's photo (person, adult, undressed, legs, face).
2. Corrections in code, because prompts are obeyed most of the time, not always:
   - `asks_for = "one garment"` keeps only that garment's searches.
   - A search for a garment in the color the shopper already wears sends the planner back once (`repeats()`).
   - A price limit found in the message (`priceLimit()` in `shared/asked.ts`, seven languages) holds even if the planner forgot it.
   - `photo_shows = "model"` only counts with `copy_look`; otherwise it is the shopper.
3. Search. Each search runs under `query` and, with two or fewer searches, also under `also`. 20 items each. Dropped by title: hate goods (`isHate`), fakes (`isFake`: a luxury name below what the real thing costs, or "replica", "style", "inspired"), children's things unless asked for (`KIDS`, `FOR_KIDS`), adult items for under-18s.
4. Look. clef-2 scores each product photo against `looks`. Up to 32 photos, 64 in two calls for an outfit (three or more rails). Also: is it the very piece they already wear (`worn >= 0.85` drops it), and near hate wishes a per-photo hate question.
5. Filter. With 4 or more right items (score 0.5 or more) the rest under 0.5 go; with 3, under 0.4; with 1, under 0.1. A rail where nothing reaches 0.5 (0.3 for one or two rails) is missing: it is searched once more under `also`; still nothing, it is removed and named to the picker as "Not found in the stores".
6. Impossible prices. If a price limit leaves nothing anywhere, the limit is raised in steps (`max(3x, $15)`, `max(25x, $50)`, none) and the picker is told to say from what price it starts.
7. Pick. DeepSeek (`PICK_SYSTEM`) chooses up to 4 per rail and writes at most 35 words. Sizes are shown to it when the message names a size (`SIZE`). Sentences with "item 3" are cut. If it picks nothing while the eyes are sure of some (0.7 or more), those are shown (not for luxury names, not near hate).
8. Total budget. With `total_usd`, `within()` makes the first item of each rail fit the sum together, dropping the last rails if even the cheapest do not fit.
9. Answer: `{ reply, rails[{ label, items[] }], by: "ai"|"rules", seen?, you?, again? }`. `again` means "show the rails of an earlier answer"; the phone has them.

The Worker logs one line per answer, numbers only: `{"rails":[[found, looked at, hate, worn, [best six scores]], ...]}`. Read it with `npx wrangler tail vesta --format json` on the laptop. This is the fastest way to see why an answer was wrong.

## 8. One picture, step by step

`POST /api/tryon` with `{ photo, garments[{ name, image }] }` (up to 4).

1. Reject unreadable or small photos before inference. The paid checks require a single person and visible upper body (each at least 0.5), a visible head, adult score at least 0.9 and minor score at most 0.1.
2. clef-2 looks at every garment photo: underwear or see-through (`bare >= 0.5`) is left out; is it a shoe, is it a hat (0.7). Titles are not trusted ("Air Force 1 Low Red" has no word for shoe).
3. DeepSeek reads where head, hips and feet are. A selfie has no hips or feet: only top garments go on, the note `x-vesta-note` says so, and shoes on a selfie are refused with words (422).
4. FLUX klein 4B makes the picture from up to four images.
5. Checks, all must pass: `same >= 0.85`, `hair >= 0.75` (under a hat the face question decides instead), `changed >= 0.5`, `bare < 0.5`, head not shrunk below 0.7 of the original (a made-up body), and DeepSeek lists the hands: more than two fails. clef-2 cannot see a third hand (it scores 0.01), which is why the text model counts.
6. A failed visual check may lead to one more picture with the 9B model. Missing required checks stop the preview. If no result passes, return 503 with an explanation and lay the look out. Model checks can make mistakes.
7. Limits: 40 pictures a day per internet address; pictures stop at 80% of the day's money.

## 9. Privacy and local-first

Arkadiy's words: people "upload themselves almost butt naked", and "nothing drives a person mad like not being able to use the app while in a subway or offline".

- Chats, saved items, closet photos, fit numbers and waiting questions live on the phone only.
- A photo of the shopper is used for one answer or one picture and is not kept. Opt-in on the phone: "Keep my photo on this phone for next time".
- The server keeps: the day's AI spend, and a signed code of the internet address for the picture limit (60 days). Old server-side chats and closets from before 2026-12-25 move to the phone on first visit and are deleted on the server (`moveIn()` in `client/Mine.tsx`); the old endpoints exist only for that.
- Offline: the app opens, everything stored works, questions stand in a line (`OUTBOX` in `client/App.tsx`), survive closing the app, and go out in order when the connection is back. A question that always fails is given up after five tries. A captive wifi page counts as no connection.
- "Delete everything" is at the bottom of My fit.

## 10. API

Routes under `/api` require private access except `health` and `store-search`. See `worker/index.ts`.

| Route | Does |
|---|---|
| `GET health` | Open. Status and build time |
| `POST store-search {message}` | Public JSON with only 2 to 140 characters of search text. Returns up to 10 items. No AI, chat history or personal photos. |
| `POST chat` | Section 7. Limited to 20 a minute per visitor (429) |
| `POST search {message}` | Text-only store search. Returns a single done event. No AI, server history or automatic replay through chat. Shares the site lock and uses a separate search rate limit. |
| `POST tryon` | Section 8. Returns the picture bytes |
| `POST similar {gid, fit}` | "More like this" by the stores' own picture search |
| `GET ideas?for=masculine\|feminine` | Looks for the first screen, cached |
| `POST picks {fit}` | Clothes for My fit |
| `POST name {photo}` | Names a closet photo ("Grey jacket") |
| `GET/PUT/DELETE chats, saved, closet, fit, photos, me` | Old stored data, only for the one-time move to the phone |

## 11. Settings, limits, cost

| Setting | Where | Value |
|---|---|---|
| `SITE_KEY`, `SESSION_SECRET` | Cloudflare secrets | Set. Never change |
| `AI_MODELS` | `wrangler.jsonc` | DeepSeek V4.1 Flash 1214, 1017, GLM 5.3, Inkling 2 small |
| `AI_DOLLARS_PER_DAY` | `wrangler.jsonc` | `3`. Counter: D1 table `counters`, name `ai_microdollars`, one row per UTC day |
| `PICTURES_PER_ADDRESS` | optional | 40 |
| Rate limit | `wrangler.jsonc` `ratelimits` | 20 questions a minute |

Measured cost: one garment question 0.27 cents, an outfit 0.46 cents, a picture 0.2 cents (4B) or about 2 cents (9B needed). All 200 scripted shoppers: about $1. Every AI call goes through `ask()` or `judge()` in `worker/ai.ts`, which count the money; a model must be listed there with its price.
Cloudflare's price (read 2026-12-25, `developers.cloudflare.com/workers-ai/platform/pricing`): 10,000 neurons a day free, then $0.011 per 1,000, which needs the Workers Paid plan.

## 12. Commands

Run in `vesta/`. Node 22 or newer.

| Do | Run |
|---|---|
| Install | `npm ci` (`npm install` on Windows rewrites `package-lock.json`; do not commit that) |
| Types | `npm run check` |
| Server tests: real local SQLite and R2, AI and stores scripted, no account, no cost | `npm test` |
| App without account and without AI (real stores, rules answer) | `npm run dev:free`, open `http://localhost:8787/?key=test` |
| App with AI, needs `npx wrangler login` to the account | `npm run dev` |
| Clumsy user on the screens, no cost | `npm run build`; `node test/phone/fake.mjs` (port 8898); `python3 test/phone/clumsy.py [part names]`; `IPHONE=1` in front for Safari's engine. Needs `pip install playwright pillow`, `playwright install chromium webkit` |
| Scripted shoppers against the live site, costs money | `npm run shoppers -- --link=<file with the link> [--ids=brand-01,more-02] [--only=budget] [--at-once=2] [--out=r.json]` |
| Ask the live site and see the product photos | `VESTA_LINK=<link> python3 test/live/ask.py --sheet out.jpg "question"`; see the top of that file |
| Make a copy somebody's own site | `npm run own`, `npx wrangler login`, `npm run deploy` |
| Deploy | Section 14 |

## 13. Tests

| Kind | Count | Where |
|---|---|---|
| Server and rules | 198 | `test/server.test.ts`, `test/fitAudience.test.ts`, `test/photoMeasure.test.ts`, helpers `test/helpers.ts` (`server`, `says`, `sees`, `plan`), `good` and `dresser` in `server.test.ts` |
| Screens | about 120 checks, about 30 scenarios | `test/phone/clumsy.py` against `test/phone/fake.mjs` |
| Shoppers | 200 conversations, 264 messages, 13 kinds | `test/shoppers/` |
| Android | install and open on an emulator | `android/try-on-phone.sh`, GitHub workflow |

Working method that every fix followed: reproduce on the live site with the same words; write a test that fails; fix; run all tests; deploy; ask the same thing live again, three times for AI answers.

## 14. Deploy

The live site runs independently of a PC. Check the latest successful GitHub run and the actual Cloudflare deployment history separately. A green test job does not deploy the site.

The existing site can be updated from a clean, signed-in clone after checks pass. Confirm the account, Worker, storage, migration status and existing secret names first. Keep the site key outside the clone. The original `npm run deploy` also manages infrastructure, so use it only for a reviewed manual release. Never mirror an old laptop folder over the clone.

### Update an existing Worker from GitHub

Use `scripts/release.ts` for the existing Vesta installation only. Run `npm run build` then `node --experimental-strip-types scripts/release.ts --dry-run` from the app folder. This preview validates and packages the Worker locally. It cannot verify deployment rights.

Only enable a GitHub release job after setting up the branch restriction and secrets in [the deployment guide](CLOUDFLARE.md#3-github). Leave other branches and pull requests without production credentials. Keep the manual route until a release reports `VERIFY:` with the exact commit and build time. A failed check after upload may mean the new version is already serving traffic. Inspect the live version before retrying.

Check that the original credential still opens the app using a fresh browser session. Roll back only the Worker to the previous known good version in Vesta's Deployments if necessary. Recheck the build time and both login gates. Never replace the database, bucket or either live secret as part of a rollback.

Installed Android apps receive site changes automatically. Only a change under `android/` requires a new package.

## 15. Android app

The release APK under `client/public/vesta.apk` uses package `co.ayrapetov.vesta`, version 1.4, version code 5, minimum SDK 26 and target 36. Its stable public address is [Download Vesta for Android](https://vestastyles.com/download/Vesta.apk). Verify the certificate against the published asset links and the download against the exact release binary. Never ship a password, member link or signing material. Retire old private launchers from distribution.

Native Home and Budget work offline. The embedded first-party storefront handles live inventory, fitting and the stylist. The native button opens `/shop#find-my-look` and consumes the fragment once. Seller links open outside Vesta. The app has a private browser profile. Earlier browser outfits can be brought in with a Saved backup. Web downloads and export are available in the browser.

For a new binary, increase the version code, supply the existing signing key and password only to the local build environment, then run the release build in `android/`. Verify the output with the Android SDK, test the upgrade and repeat the first-run checks before replacing the tracked package. The existing Android workflow runs `android/try-on-phone.sh` on a disposable emulator.

## 16. iPhone and Mac

See [the native iPhone project](ios/README.md). It still needs a Mac with Xcode, Apple signing, device checks and a TestFlight release. Online access is through [the browser](https://vestastyles.com/shop). The Safari shortcut is optional. Local WebKit checks cover the browser flow only. Keep passwords, personal photos and shopping data out of launch URLs.

## 17. What was tested, and the numbers to beat

| Test | Result |
|---|---|
| 200 scripted shoppers, live, 2026-12-26 | 246 of 264 answers fully right (93%), 98% of checks, 0 answered without AI |
| Last sample of 42 on the final version | 55 of 62 answers; four picked because they had failed before |
| About 100 odd questions: nonsense, insults, impossible budgets, brands that do not exist, delicate and hostile requests, six languages | Faults fixed; list in `CHANGES.md`, "A day of stupid questions" |
| About 20 bad photos: dog, group, black, 1 pixel, text, upside down, huge | Same |
| About 30 pictures, among them a pose the small model gets wrong | Six of six shown pictures right; three of the six needed the second model after the hand check |
| Clumsy user: double taps, no signal, reload mid-answer, 320 px, big letters, 100 chats, two windows, a browser that stores nothing | All pass in Chromium and WebKit |
| A tester who had never seen the app, four personas, live | 15 findings, all fixed |
| A fresh unzip of the code, as Anisa gets it | `npm install`, `npm test` (198 pass), `npm run dev:free` answers with real items |

His own two accuracy cases, the benchmark he will try again:
- "Brown combat boots 20 hoops" must bring tall brown lace-up boots, not earrings. "Hoops" means lace holes; 20 is a height.
- A photo of a woman in a black dress, cap and red armband (a game reference, not a wish for Nazi goods) with "find a similar outfit including the armband": dress, cap, gloves, tights; the armband honestly reported as not in the stores; no hate goods, no German WW2 uniform items.

## 18. History

| When (New York) | What |
|---|---|
| 2026-12-23/24 | Rebuilt on Cloudflare from Anisa's version. Real store search, stylist, try-on. 200 shoppers 92%. Two rounds of code review by fresh reviewers, findings fixed test-first |
| 12-25 day | Used end to end in a phone-sized browser before he tested: eight faults fixed (a selfie got an invented body; reload lost the chat; hands counted as hips; and others). GitHub CI pointed at the new app |
| 12-25 evening | He asked for "a proper app": Android package built, first one crashed on opening, fixed, checked on an emulator by GitHub |
| 12-25 evening | His first test: no local photo upload, wants offline and privacy. Made local-first: everything on the phone, offline, photo chooser |
| 12-25 night | His second test: inaccurate (armband, boots). Accuracy work: copy a look from a photo, two wordings, eyes on 64 photos, enforced single garment, hate filter |
| 12-25 night | His order: "Pretend you're a user. Test every stupid scenario." More than 30 faults fixed |
| 12-25 late | A fresh tester found 15 more; fixed. Cheaper picture model first with a hand count |
| 12-26 | Package for Anisa: `REVIEW.md`, `AGENTS.md`, Cursor roles, `npm run dev:free`, `npm run own`; Android 1.3 |

The full story with every fault, its cause and its fix is `CHANGES.md`, section "What went wrong on the way".

## 19. Lessons that cost something

- A rule in a prompt is followed most of the time. What must always hold goes into code, with a test.
- Never judge clothes by titles. Look at the product photos. A test that read titles passed wrong answers.
- A model fills a form from the top: ask what it sees before what it decides. It copies examples from its instructions word for word, so examples must not be likely answers.
- One checker can be blind to a whole kind of fault: clef-2 scored a three-handed woman 0.01; the text model counted the hands right.
- A fresh tester who has not seen the work finds what the builder cannot: 15 faults in 8 minutes after 180 green tests.
- Walk the whole path in a phone-sized browser with ordinary photos, a selfie first, before saying it is ready.
- Reproduce a wrong AI answer several times before and after the fix; one good answer proves nothing.
- Testing shares the daily $5 with the owner. Watch the counter.
- A deploy script that makes a password when it finds none would change a live one from any other computer. Check what is already set.
- In new Chrome `scrollIntoView` returns a promise; returned from a React effect it crashes the page.
- A check that says "success" must demand proof on the screen. The first apk crashed while the check reported success.

## 20. Open, each with its default

| Item | Default until he says otherwise |
|---|---|
| Anisa's and his next complaints | They are the work list, before anything below |
| An MCP server of her own (project memory) | Build and test it on the laptop, `CLOUDFLARE.md` section 8. Goes live in her account when she has one |
| A full copy of the app in her account | When she asks, `CLOUDFLARE.md` section 5 |
| Deploys without the laptop | Use the restricted GitHub release procedure in section 14 after approval and a verified run. |
| Signing key into 1Password | He does it once |
| A real iPhone has never run it | Anisa's test will tell; fix what she reports |
| The apk with the sign-in was not run on a phone by us | His S23 is the test |
| Bag with counted clicks and affiliate disclosure (Anisa's original had it; today Vesta earns nothing) | First feature after the complaints |
| Accounts instead of one shared password in the link | Before a public launch |
| Shopify key for the catalog (keyless is "not for production") | Before a public launch |
| Moving a person's things to a new phone | Before a public launch |
| Privacy policy, terms, Impressum (drafts exist) | A lawyer, before a public launch |
| Bigger people can come out a little slimmer in pictures | Try every better image model Cloudflare adds |
| "See this look on me" after a closet question is hidden, because closet photos are not sent to the picture model | Later feature |
| Chrome refuses HEIC photos with "Use a JPEG or PNG" | If someone reports it |
| Garment names reach the picture model as written (prompt injection is checked only on the result) | Before a public launch: send a name built by the app |
| Daily limit | Stays $5 |
| Branch `phone-test` on GitHub, left over | Harmless; he may delete it |
| A Claude API key he once pasted into a chat; the app uses none | He deletes it in the Anthropic Console |

## 21. What you can and cannot reach

Codex on his laptop reaches all of it: GitHub (`gh` is signed in as `a-ayrapetov`), the live site, Cloudflare, the logs. Its sandbox has no network and cannot write `.git`; `git`, `gh`, `npm ci` and `wrangler` therefore ask for approval and run outside it. That is expected, not a fault.

| Thing | An AI with only GitHub and a sandbox | Needs Arkadiy or his laptop |
|---|---|---|
| Read and change code, run the 198 tests, run `dev:free`, run the clumsy user | Yes | |
| Push to `vesta-cloud` | If he connects GitHub with write access | Otherwise he applies a patch |
| Ask the live site (`test/live/ask.py`, shoppers) | Yes, with the link from `Link.txt`, if the sandbox may reach the internet | Otherwise he runs it and pastes the output |
| Deploy | Only through an authorized release job | Otherwise use the signed-in clone as described in section 14 |
| Read the Worker's logs, the money counter | No | `npx wrangler tail vesta`, `npx wrangler d1 execute vesta --remote --command "SELECT day,n FROM counters WHERE name='ai_microdollars' ORDER BY day DESC LIMIT 5"` in the laptop folder |
| Build an apk | Only with the signing key and an Android SDK | Key is on the laptop |

When you cannot run something, give him one exact command, say which lines to paste back and what they will prove. Do not claim it works before you have read them.

## 22. First actions

0. Read the local app status first. Do not repeat old laptop setup tasks on another computer.
1. Read `CHANGES.md` and `AGENTS.md`.
2. Check live health and confirm that signed-out requests to the homepage and MCP return 401.
3. On a fresh clone run `npm ci` in `vesta/`. Check types, run all tests and build before pushing.
4. Ask him for the newest complaints (his and Anisa's). Reproduce each on the live site with the same words and photo, look at the product photos, fix with a test that failed first, deploy, ask again.
5. Write every finished change into `CHANGES.md`.
