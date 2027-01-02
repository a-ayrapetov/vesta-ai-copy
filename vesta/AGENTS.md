# Vesta: rules for the AI that codes here

Reader: any coding agent (Cursor, Claude Code, Codex). The human steers: she decides scope, taste, wording and what goes live. You propose, implement and prove.

## Record

| What | Where |
|---|---|
| Why things are as they are; every decision, fault, fix, open item | `CHANGES.md`. Read "Open" and the section about the part you touch before the first edit. Add one row for every change you finish |
| How it works, settings, commands | `README.md` |
| Short overview | `REVIEW.md` |
| Full handoff: state, deploy, Android, tests, open items | `HANDOFF.md` |
| Cloudflare setup, a copy in another account, MCP servers | `CLOUDFLARE.md` |

## Map

| Part | File |
|---|---|
| Routes, limits, who gets in | `worker/index.ts`, `worker/visitor.ts` |
| One chat answer: plan, search, look, pick | `worker/stylist.ts` |
| Text model calls, prices, daily money limit | `worker/ai.ts`, `worker/data.ts` |
| Looking at photos (clef-2 yes/no scores) | `worker/eyes.ts` |
| Store search | `worker/shop.ts` |
| Pictures of the shopper | `worker/tryon.ts`, `worker/pictures.ts` |
| Garment, color, audience, hate and fake words | `worker/words.ts` |
| Answers without AI | `worker/rules.ts` |
| Fit advice, used by server and phone | `worker/fit.ts`, `shared/bodyProfile.ts` |
| What a person has, on the phone only | `client/store.ts`, `client/Mine.tsx` |
| Questions waiting for a connection | `client/App.tsx` |
| Offline | `client/sw.js` |

## Commands

| Do | Run |
|---|---|
| Types | `npm run check` |
| Server tests, no account, no cost | `npm test` |
| The app without account and AI | `npm run dev:free`, then `http://localhost:8787/?key=test` |
| The app with AI | `npx wrangler login`, `npm run dev` |
| A clumsy user on the screens | `npm run build`, `node test/phone/fake.mjs` in one terminal, `python3 test/phone/clumsy.py` in another (`IPHONE=1` for Safari's engine) |
| Scripted shoppers against a live site, about $1 for all 200 | `npm run shoppers -- --ids=brand-01,more-02` |
| Go live | `npm run deploy`, only when she says so |

## Hard rules

- Write the failing test first in `test/server.test.ts`. Watch it fail. Then write the least code that passes.
- Done means `npm run check` and `npm test` pass and the output is quoted. For a change on the screen also a picture of it at 384 x 740.
- One slice per change. No drive-by refactoring. No new package without asking.
- No fake buttons: wire it or leave it out.
- A photo of a person is never stored, never logged, never sent to the stores.
- What a person has (chats, closet, saved, fit) stays on the phone. No new server storage without her word.
- Pictures only of adults and only after every check in `worker/tryon.ts`. Never lower a threshold to make a picture pass.
- Every AI call goes through `ask()` or `judge()`, which count the money. A model must be listed with its price in `worker/ai.ts`.
- `AI_DOLLARS_PER_DAY` changes only on her word.
- `SITE_KEY` and `SESSION_SECRET` of a running site are never changed: every link sent would stop working.
- No password, key or `*.p12` in the repository. It is public.
- Android: `android/` is only a window onto the site. A new package is needed only when that folder changes. A site at another address needs its own package name, signing key and `client/public/.well-known/assetlinks.json`.

## Lessons that cost something

- A rule in a prompt is followed most of the time. What must always hold goes into code, with a test.
- Never judge clothes by their titles. Look at the product photos.
- A model fills in a form from the top: ask what it sees before what it decides. It copies examples word for word.
- Reproduce a wrong answer with the same words, several times, before and after the fix.
- Test with ordinary phone photos, a selfie first.
- Never test fitting with AI-generated people (owner's standing rule, 2027-01-01). Real photos of real people only, all sorts: singles, groups, bad light, the worst ones. A made-up person flatters the editor and the checks. Keep every real photo and every result off the repository.
