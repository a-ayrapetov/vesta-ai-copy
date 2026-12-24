# Vesta

A stylist you can send a photo of yourself. Say your style, and she brings back real clothes from real
stores that suit you, then shows them on you.

Built from Anisa's Vesta AI. What changed and why: [CHANGES.md](CHANGES.md).

## Run it

| To do | Command |
|---|---|
| Try it on this computer, without AI | `npm install`, then `npm run dev` |
| Put it online, or update it | `npx wrangler login` once, then `npm run deploy` |
| Check the code | `npm run check` and `npm test` |
| Play 200 shoppers against the live site | `npm run shoppers` (about 20 cents) |

`npm run deploy` makes the database and photo storage, sets the password, uploads the app, and checks that
strangers are refused. The link with the password in it is then in `Link.txt`. Neither file goes to git.

## How an answer is made

1. **Plan.** DeepSeek V4.1 reads the message, the chat so far, the photo and the closet, and writes store searches.
2. **Search.** Shopify's store search returns live items with prices and links. Anything over budget is dropped here.
3. **Look.** Cloudflare's clef-2 looks at up to 32 product photos and says how surely each shows what was asked.
4. **Pick.** DeepSeek chooses, and writes one or two sentences.

Try it on is Pruna's P-Image Try-On, after clef-2 has checked that the photo shows one adult and that the
clothes are not underwear or swimwear.

## Settings, in `wrangler.jsonc`

| Setting | Meaning |
|---|---|
| `AI_DOLLARS_PER_DAY` | The most AI may cost in a day, all visitors together. After that, chat goes on without AI, for free. Try-on stops at 80% so chat has the rest |
| `AI_MODELS` | Models, best first. The next one answers when one fails or is over its limit. Prices are in `worker/ai.ts` |

## Use it from Claude or another assistant

Address: `https://<your site>/mcp`, with the header `Authorization: Bearer <the password>`.
Tools: `vesta_search_clothes`, `vesta_style_me`, `vesta_clothes_for_body`. They only find clothes; nothing is bought.

## What is kept about a visitor

Chats, saved items, closet photos and fit numbers, tied to a random cookie. No name, no email. A photo sent in
chat is not kept; one or two sentences about what suits the person stay with that chat. Try-on photos go to
Pruna through Cloudflare and are deleted there within 30 days ([terms](https://docs.api.pruna.ai/terms), 6.5).
Everything of a visitor who has not come back for a year is deleted.
