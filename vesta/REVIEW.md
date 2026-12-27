# Vesta for Anisa

This review describes the laptop candidate. Your original (`main`) is untouched. The live site may run an earlier version.

## Getting started

Open [Vesta](https://vestastyles.com/shop) and choose **Find my look** to start with a photo, or **Shop by item** for a store search. The [Android installer](https://vestastyles.com/download/Vesta.apk) includes an offline budget planner. The iPhone project is source only. An Apple build and distribution are pending.

## Try the shopping flow

1. In **Shop**, search for “boots size 9”. Lower the price limit. A cheaper size 8 should appear only if you choose size 8 or All sizes. **Reset filters** brings back the size you typed.
2. Open the photo. Check the price and seller link, then choose **Save to outfit** or **Try it on**. Saving, fitting and the stylist need a member sign-in when visitor mode is off.
3. In **Saved**, combine pieces into a look. A fitting starts only after you review and confirm the photo. A finished outfit preview lists the pieces and their shop links. Check any note about pieces missing from the picture.

Store search skips AI. A confirmed fitting on a connected site can use paid AI. The local tests use recorded products and simulated AI responses.

## What pushes it forward

| | Your version | Now | Look here |
|---|---|---|---|
| Clothes | 12 demo products and research photos | Live items from real stores, with price, sizes and a link to buy | `worker/shop.ts` |
| Getting it right | Words matched to captions | The stylist plans the search, checks product photos and selects items | `worker/stylist.ts`, `worker/eyes.ts` |
| Try it on | Demo with a warning banner | Choose a person locally, review the photo and confirm. Vesta checks the generated preview before displaying it | `client/PersonPicker.tsx`, `worker/tryon.ts` |
| Your photo | Advice about a garment | The stylist suggests colors and cuts to try | `worker/stylist.ts` |
| Wardrobe, profile | Lost on refresh | Member and visitor workspaces use separate local storage. Reconnect to reopen the app. Move Saved and optional fit settings with a reviewed backup that excludes photos | `client/Transfer.tsx`, `client/sw.js` |
| Running it | Node, Postgres, Docker, Python, an Anthropic key | One Cloudflare Worker with a shared $5 daily AI limit in this configuration | `wrangler.jsonc` |
| Checks | | Automated tests and phone scenarios cover search, outfit prices, photo confirmation, storage and access | [Run the checks](README.md#run-it) |

You can still combine pieces or look for similar clothes. The store handles checkout. Your garment, color and audience readers live on in `worker/words.ts`.

## What I left out

Your bag with click counting and the affiliate disclosure, the trends page, the product feed, the Expo app. The bag is the one worth
bringing back: today Vesta earns nothing.

## Weak spots, honestly

1. `worker/stylist.ts` does planning, searching and picking in one file, and the long prompt is where most behavior lives. Change it only with a test.
2. Visitor mode is off by default. When enabled, local visitor workspaces are tied to the browser. Keep member links private.
3. Confirm catalog access and terms before a commercial launch. Stock and prices can change after an item is saved.
4. In the pictures bigger people can still come out a little slimmer.

## Start

```
npm install
npm run check
npm test             # No account needed. The summary gives the current count.
npm run build
npm run dev:free     # real stores, no AI, no account: http://localhost:8787/?key=test
```

For a release, review the [Cloudflare setup](CLOUDFLARE.md) and the [current test notes](CHANGES.md) first.

## You steer, Cursor codes

Your four roles are back in `.cursor/rules`, rewritten for this code. Open this folder in Cursor and say, for example:

- `@orchestrator` Plan the bag in slices of a day. Merchant pays, we count the click.
- `@analyst` Why did "red dress" show me these? Trace it from the message to the items.
- `@developer` Do slice 1. Failing test first.
- `@debugger` Try to break slice 1 on a phone screen, then without a connection.

You decide taste, scope and what goes live. The looks on the first screen are in `worker/ideas.ts`, Vesta's taste and voice at the top of
`worker/stylist.ts`. Every change we made, with the reason: `CHANGES.md`.
