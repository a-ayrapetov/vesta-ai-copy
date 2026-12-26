# Vesta for Anisa: the review

Your idea, your pages, a new engine. Your original (`main`) is untouched.

## What pushes it forward

| | Your version | Now | Look here |
|---|---|---|---|
| Clothes | 12 demo products and research photos | Live items from real stores, with price, sizes and a link to buy | `worker/shop.ts` |
| Getting it right | Words matched to captions | One AI writes the searches, a second looks at the product photos, the first picks. In 200 scripted conversations 93% of the answers were fully right | `worker/stylist.ts`, `worker/eyes.ts` |
| Try it on | Demo with a warning banner | A real picture of you in the look, checked before you see it: same person, clothes really changed, two hands | `worker/tryon.ts` |
| Your photo | Advice about a garment | Also reads you: colors and cuts that suit you | `worker/stylist.ts` |
| Wardrobe, profile | Lost on refresh; a static page | Both work, stay on your phone, and work without a connection | `client/Mine.tsx`, `client/sw.js` |
| Running it | Node, Postgres, Docker, Python, an Anthropic key | One Cloudflare Worker. No AI key; AI stops at $5 a day | `wrangler.jsonc` |
| Size | About 7,800 lines without the UI kit, 64 packages | About 4,600 lines, 10 packages, 198 tests | `test/` |

Still yours inside: "combine or similar", never the wrong gender's clothes, no fake buttons, pay at the store. Your garment, color and
audience readers live on in `worker/words.ts`.

## What I left out

Your bag with click counting and the affiliate disclosure, the trends page, the product feed, the Expo app. The bag is the one worth
bringing back: today Vesta earns nothing.

## Weak spots, honestly

1. `worker/stylist.ts` does planning, searching and picking in one file, and the long prompt is where most behavior lives. Change it only with a test.
2. Everybody shares one password in the link. Accounts come before a public launch.
3. The store search has no account. Shopify wants one for production.
4. In the pictures bigger people can still come out a little slimmer.

## Start

```
npm install
npm test             # 198 tests, no account needed
npm run dev:free     # real stores, no AI, no account: http://localhost:8787/?key=test
```

Your own live copy with AI: `npm run own`, `npx wrangler login`, `npm run deploy`. It makes its own database and password in your Cloudflare.
Heavy AI use needs Cloudflare's paid Workers plan.

## You steer, Cursor codes

Your four roles are back in `.cursor/rules`, rewritten for this code. Open this folder in Cursor and say, for example:

- `@orchestrator` Plan the bag in slices of a day. Merchant pays, we count the click.
- `@analyst` Why did "red dress" show me these? Trace it from the message to the items.
- `@developer` Do slice 1. Failing test first.
- `@debugger` Try to break slice 1 on a phone screen, then without a connection.

You decide taste, scope and what goes live. The looks on the first screen are in `worker/ideas.ts`, Vesta's taste and voice at the top of
`worker/stylist.ts`. Every change we made, with the reason: `CHANGES.md`.
