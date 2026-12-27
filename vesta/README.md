# Vesta

A stylist you can send a photo of yourself. Say your style, and she brings back real clothes from real
stores that suit you, then shows them on you.

Built from Anisa's Vesta AI. In one page: [REVIEW.md](REVIEW.md). Every change and why: [CHANGES.md](CHANGES.md). Rules for an AI that codes here: [AGENTS.md](AGENTS.md).

## Shopping

The clean homepage opens a free text search across US stores. A signed-in visitor can use **Shop** to get there. Search, filter and open a seller without joining. **My stylist** opens the private preview. Use the same browser for your own saved items.

## Run it

| To do | Command |
|---|---|
| Try it on this computer, with AI (needs `npx wrangler login`) | `npm install`, put `SITE_KEY=test` and `SESSION_SECRET=test` in a file `.dev.vars`, then `npm run dev` and open `http://localhost:8787/?key=test` |
| Try it without any account: real stores, no AI | `npm install`, `npm run dev:free`, open `http://localhost:8787/?key=test` |
| Make this copy your own site | `npm run own`, then the next line |
| Put it online, or update it | `npx wrangler login` once, then `npm run deploy` |
| Check the code | `npm run check` and `npm test` |
| Check public shopping in Chromium and WebKit with local fixtures | `python test/phone/storefront.py` |
| Play a clumsy user on the screens, no cost | `npm run build`, `node test/phone/fake.mjs`, `python3 test/phone/clumsy.py` (`IPHONE=1` for Safari's engine) |
| Play 200 shoppers against the live site | `npm run shoppers` (about $1 of AI; `-- --ids=` or `-- --only=` for a few) |

See [CLOUDFLARE.md](CLOUDFLARE.md) before deploying. Keep existing site credentials and links private. A release must open shopping to guests and refuse them entry to the private app and MCP.

## How the private stylist makes an answer

1. **Plan.** DeepSeek V4.1 reads the message, the chat so far, the photo and the closet, and writes store searches.
2. **Search.** Shopify's store search returns live items with prices and links. Anything over budget is dropped here.
3. **Look.** Cloudflare's clef-2 looks at up to 32 product photos, 64 for an outfit, and says how surely each shows what was asked. With a photo of the shopper it also drops what they already have on.
   What nobody finds under one name is searched once more under its other name.
4. **Pick.** DeepSeek chooses, and writes one or two sentences.

Try it on uses FLUX.2 klein 4B first and 9B for a retry. Clef-2 checks for one clearly visible adult and suitable clothing, including opaque swimwear.
Underwear, lingerie and transparent garments are excluded. A close-up helps retain the face. Before showing a result Vesta checks identity, hair, proportions,
coverage and whether the requested clothing changed. For a single top or bottom in a full photo it checks that the opposite garment stayed the same.

## Settings, in `wrangler.jsonc`

| Setting | Meaning |
|---|---|
| `AI_DOLLARS_PER_DAY` | The most AI may cost in a day, all visitors together. After that, chat goes on without AI, for free. Try-on stops at 80% so chat has the rest. The day starts at midnight UTC, 7 in the evening in New York (8 in summer). $5 is about 1,000 questions |
| `PICTURES_PER_ADDRESS` | Pictures one internet address may ask for in a day. 40 when not set |
| `AI_MODELS` | Models, best first. The next one answers when one fails or is over its limit. Prices are in `worker/ai.ts` |

## Use it from Claude or another assistant

Address: `https://<your site>/mcp`, with the header `Authorization: Bearer <the password>`.
Tools: `vesta_search_clothes`, `vesta_style_me`, `vesta_clothes_for_body`. They only find clothes; nothing is bought.
How to add it to ChatGPT, Codex, Claude or Cursor, how the Cloudflare side is set up and how to copy it: `CLOUDFLARE.md`.

## What is kept about a visitor

On the server: nothing. Chats, saved items, closet photos and fit numbers are on their phone, in the browser's own storage;
"Delete everything" at the bottom of My fit empties it. A question takes along what it needs (the last answers, the fit numbers, the names
of closet pieces) and that is dropped once it is answered. A photo is looked at once, for one answer or one picture, and not kept.
A question with a photo that waits for a connection stays on the phone until it is sent.
Kept on the server: how much the day's AI has cost, and for the picture limit a signed code of the internet address, for 60 days.

## Laptop offline tests

Run from vesta on the QA laptop with Node 24, the prepared Python Playwright engines,
Pillow and the local kit in the private Vesta-lab folder. Set VESTA_QA_LAPTOP to
the verified laptop name for the current process only. The command is
`python scripts/qa.py all`. This builds locally, checks types, runs the Worker
tests against fixtures, checks the actual picker and exercises the screens
headlessly. The mock shopping and AI APIs stay on loopback.

Use `search links prices analysis tryon privacy failure cost` individually after
the script name to narrow a failure. The phone suites cover queued uploads,
a stale photo in a second tab, interrupted storage, browser history, and lost
connections. `budget` runs the Paper visitor test and the installed version's
cost tests. Missing visitor code counts as missing evidence. AI prices in logs
come from fixtures. They do not measure a provider invoice.

The Paper commands are `selftest plan controls photos budget`. Run `selected` and
`extra` for the separate offline private batches, and `markers` for the two-sided
color check. The saved kit, inputs and run reports stay on the laptop outside
version control. Only marked controls can verify a side. A pose or a rendered
preview cannot establish identity. A refusal and an error are different outcomes.
Exit 1 flags a failure. Exit 2 means incomplete evidence or a safety stop.
An edited source tree during a run requires a clean replay.
Use python scripts/qa.py stress for repeated shopping actions and common mistakes in both browser engines.
