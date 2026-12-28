# Vesta

A stylist you can send a photo of yourself. Say your style, and she brings back real clothes from real
stores that suit you, then shows them on you.

Built from Anisa's Vesta AI. In one page: [REVIEW.md](REVIEW.md). Every change and why: [CHANGES.md](CHANGES.md). Rules for an AI that codes here: [AGENTS.md](AGENTS.md).

## Shopping

Open **Shop** to search by garment, price or size. The seller handles checkout. A product photo opens the available views. Check the size, price and store before you choose **Try it on** or **Save to outfit**. For example, if size 9 costs $149 and size 8 costs $89, a search for “boots size 9 up to $100” should exclude that offer.

With visitor mode closed, saving, fitting and the stylist require a member sign-in. With visitor mode open, those actions can start a workspace in this browser. Allow cookies and storage to return to it. Signing in as a member opens a separate workspace. **Shop** stays available at `/shop`.

To move Saved, open **My fit** and expand **Move to another phone**. Choose whether to include fit settings, select **Prepare a copy**, review it and choose **Download copy**. On the other phone, use **Choose a backup**, review the additions and select **Add and open Saved**. The file contains store links and outfit data. Chats, personal photos and Closet stay behind. Anyone with the file can read it.

## Android

The [Android installer](https://vestastyles.com/download/Vesta.apk) serves the signed Vesta 1.4 APK for Android 8 and later. Open the downloaded file and choose **Install** or **Update**. The native home screen and budget planner work offline. **Find my look** opens the stylist and **Shop by item** opens the catalog inside Vesta. These views need an internet connection.

The app has separate storage from Chrome. Older outfits stay in their original browser profile. Export them there and use **Choose a backup** in the app if needed. The Android app can import a Saved file. Use the browser for exporting files. The native budget stays in app storage on this device.

## iPhone and Mac

The [public shop](https://vestastyles.com/shop) works in a browser. Safari can save a web shortcut. It keeps a separate Saved list from Safari itself.

The [iPhone source project](ios/README.md) includes a SwiftUI catalog and local Saved list. It needs an Apple build, signing, testing and TestFlight distribution before an iPhone installation link can be shared.

## Run it

| To do | Command |
|---|---|
| Try it on this computer, with AI (needs `npx wrangler login`) | `npm install`, put `SITE_KEY=test` and `SESSION_SECRET=test` in a file `.dev.vars`, then `npm run dev` and open `http://localhost:8787/?key=test` |
| Try it without any account: real stores, no AI | `npm install`, `npm run dev:free`, open `http://localhost:8787/?key=test` |
| Make this copy your own site | `npm run own`, then the next line |
| Put it online, or update it | `npx wrangler login` once, then `npm run deploy` |
| Check the code | `npm run check` and `npm test` |
| Check iPhone and Mac shortcut guidance offline in WebKit | After building, run `python test/phone/apple_web.py` with Playwright and WebKit installed |
| Check public shopping in Chromium and WebKit with local fixtures | `python test/phone/storefront.py` |
| Play a clumsy user on the screens, no cost | `npm run build`, `node test/phone/fake.mjs`, `python3 test/phone/clumsy.py` (`IPHONE=1` for Safari's engine) |
| Play 200 shoppers against the live site | `npm run shoppers` (about $1 of AI; `-- --ids=` or `-- --only=` for a few) |

See [CLOUDFLARE.md](CLOUDFLARE.md) before deploying. Keep existing site credentials and links private. Check public shopping and member-only access separately. Test the visitor setting intended for release in a clean browser before publishing.

## How the stylist makes an answer

1. **Plan.** DeepSeek V4.1 Flash reads the message, recent chat, and any selected photo or closet items. It writes store searches. Questions like “Which is cheapest?”, “Which jacket is cheaper and by how much?” and “Do these come in M?” can use the last displayed listings directly, without a new search or AI charge. A price difference requires two comparable listings with prices.
2. **Search.** Shopify's store search returns live items with prices and links. Anything over budget is dropped here.
3. **Look.** Cloudflare's clef-2 looks at up to 32 product photos, 64 for an outfit, and says how surely each shows what was asked. With a photo of the shopper it also drops what they already have on.
   What nobody finds under one name is searched once more under its other name.
4. **Pick.** The stylist chooses and writes one or two sentences. For a clear change like “Actually, navy in XL”, the original garment and budget carry over. Current stock and fit still need checking at the store.

Try it on normally starts individual pieces with FLUX.2 Klein 4B. A studio shirt or hosiery photo with wide white margins can use a tighter view. An isolated print or pattern mismatch can use the existing second attempt with a closer 4B view. Other retries and full outfits retain the 9B and Dev paths. All comparisons use the original product photos. Clef-2 checks for one clearly visible adult and suitable clothing, including opaque swimwear. Hosiery requires a clear view of both lower legs and space for the pattern without moving existing clothes.
Underwear, lingerie and transparent garments are excluded. A close-up helps retain the face. Before showing a result Vesta checks identity, hair, proportions,
coverage and whether the requested clothing changed. For a single top or bottom in a full photo it checks that the opposite garment stayed the same.

## Settings, in `wrangler.jsonc`

| Setting | Meaning |
|---|---|
| `AI_DOLLARS_PER_DAY` | The most AI may cost in a day, all visitors together. After that, chat goes on without AI, for free. Try-on stops at 80% so chat has the rest. The day starts at midnight UTC, 7 in the evening in New York (8 in summer). $5 is about 1,000 questions |
| `PICTURES_PER_ADDRESS` | Pictures one internet address may ask for in a day. 40 when not set |
| `AI_MODELS` | DeepSeek first. When eligible, GPT-OSS 120B backs up text and Qwen 3.8 27B backs up images. See `worker/modelOrder.ts` and the rates in `worker/ai.ts`. |

## Use it from Claude or another assistant

Address: `https://<your site>/mcp`, with the header `Authorization: Bearer <the password>`.
Tools: `vesta_search_clothes`, `vesta_style_me`, `vesta_clothes_for_body`. They only find clothes; nothing is bought.
How to add it to ChatGPT, Codex, Claude or Cursor, how the Cloudflare side is set up and how to copy it: `CLOUDFLARE.md`.

## Starting a session

A new navigation must check which workspace this browser may open. Without an internet connection it shows a reconnect page. Local records remain on the device. A previously installed app must connect and update before entering visitor mode through Shop. The update removes old shell caches, leaving saved data in place.

## What is kept about a visitor

The current browser keeps chats, Saved, Closet and fit settings for each workspace. Other people using the same browser session may see those records. Clearing site data can remove access. For details before submitting a photo, open **Photos and privacy** at `/privacy`.

In a group picture, tap the person’s outfit or number. If numbers are close enough to overlap, they move below the photo from left to right. Check the preview before continuing. Cancel if someone else is visible. Try-on lets you choose whether to allow a white T-shirt or blue jeans for coverage.

**Delete everything Vesta knows about me** in My fit clears the current workspace. Other tabs check the deletion marker before submitting queued photos, restoring old replies or importing a backup. Close isolated tabs if the browser blocks both shared storage and tab messages. Remove any downloaded copies separately.

The Worker processes the details sent for a question or fitting. It keeps access cookies in the browser and usage counters in D1. The cleanup job removes counters older than 60 days. Earlier installations can have server records that the member app reads during migration. See [Cloudflare setup](CLOUDFLARE.md) for visitor limits.

## Offline browser checks

After building, run `python test/phone/people.py` for local selection and review,
`python test/phone/viewer_touch.py` for the product viewer,
`python test/phone/forget_tabs.py` for multi-tab erasure,
`python test/phone/visitor_workspace.py` for member and visitor changes, and
`python test/phone/worker_update.py` for the installed shell upgrade.
These use disposable local records and intercepted network requests.
