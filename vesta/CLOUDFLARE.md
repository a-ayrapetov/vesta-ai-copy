# Vesta on Cloudflare: how it is set up, how to copy it, how to connect an AI to it

Reader: the AI that works on Vesta, and through it Arkadiy and Anisa. Written 2026-12-26.
Record of state: `HANDOFF.md` and `CHANGES.md`. This file holds the setup, the cheap AI plan and five recipes: GitHub, go live, a copy in Anisa's own account, linking the shop connector, an MCP server of her own.

Analogy: Cloudflare is a shopping mall that rents a stall by the visit. The stall (Worker) is the app. The mall also lends a notebook (D1), a storage room (R2) and a few clever assistants (Workers AI). Nobody keeps a computer running, and nobody pays rent for an empty stall beyond the base fee.

## 1. What is there

| Piece | Name | Made by | Does |
|---|---|---|---|
| Worker | `vesta` | `wrangler deploy` | All of it: screens, API, connector `/mcp`, daily job |
| Static files | `dist/`, binding `ASSETS` | the build | The Worker runs first. Guests see the storefront and its approved assets. Private screens require sign-in. |
| Database D1 | `vesta`, binding `DB` | `scripts/deploy.mjs` | The day's AI money, picture limit, leftovers of old visitors. One migration, `migrations/0001_start.sql` |
| Storage R2 | `vesta-photos`, binding `PHOTOS` | `scripts/deploy.mjs` | Legacy photos. New private features can send photos to Cloudflare for processing. Only a garment photo cleared by the person check may go to store image search. |
| Workers AI | binding `AI` | `wrangler.jsonc` | Text, eyes, pictures. No API key, nothing that expires |
| Rate limiter | binding `LIMITER`, 20 a minute | `wrangler.jsonc` | Per visitor |
| Cron | `17 8 * * *` UTC | `wrangler.jsonc` | Daily clean-up |
| Secrets | `SITE_KEY`, `SESSION_SECRET` | `scripts/deploy.mjs`, once | The password in the link; the signature under cookies. Never change on a running site |
| Plain settings | `AI_MODELS`, `AI_DOLLARS_PER_DAY`, `AI_GATEWAY` | `wrangler.jsonc` | Model order, $3 daily estimate and vesta gateway |
| Address | `vesta.aglitch.workers.dev` | Cloudflare | Free `workers.dev` address. No domain of its own yet |

`wrangler.jsonc` describes all of it except the two secrets. `wrangler` is Cloudflare's command line tool, installed by `npm ci`.

## 2. The cheap AI plan

Vesta now pays for Workers AI from [prepaid gateway credits](https://developers.cloudflare.com/ai-gateway/features/unified-billing/). On the vesta gateway enable Unified Billing for Workers AI. Leave request logs, retries and response caching off. The app checks its own $3 limit each UTC day. Hosting, databases, other applications and the 5% credit purchase fee are separate. The optional Pruna shirt route uses the separately authenticated vesta-fitting gateway with third-party Unified Billing enabled, request logging and caching off. It requires explicit consent on each photo. See the [model price](https://developers.cloudflare.com/ai/models/pruna/p-image-try-on/). Standard plan figures below are historical comparisons.

Prices read 2026-12-26 at `developers.cloudflare.com/workers/platform/pricing/`, `.../workers/platform/limits/` and `.../workers-ai/platform/pricing/`:

| | Workers Free | Workers Paid (what Arkadiy has) |
|---|---|---|
| Base | $0 | $5 a month for the whole account, all Workers together |
| AI | 10,000 neurons a day, then it stops | The same 10,000 a day free, then $0.011 per 1,000 |
| Computing time per request | 10 ms | up to 5 minutes |
| Outgoing calls per request | 50 | 10,000 |
| Requests | 100,000 a day | 10 million a month included |

Take Workers Paid. Free is too tight for Vesta: one answer runs several searches and looks at up to 64 photos. Not tried on Free.

Historical measurements from the live site before the routing update

| Thing | Models | Cost |
|---|---|---|
| Question about one garment | DeepSeek V4.1 Flash plans and picks, clef-2 looks at the photos | 0.27 cents |
| A whole outfit | the same, more photos | 0.46 cents |
| Picture of the shopper | FLUX.2 klein 4B | 0.2 cents |
| Picture that failed the check | again with FLUX.2 klein 9B | about 2 cents |
| Store search itself | Shopify's catalog, no AI | nothing |

What a month costs, calculated from that (10,000 free neurons are worth 11 cents a day):

| Use | AI a month | With the $5 |
|---|---|---|
| Up to 40 questions a day, no pictures | $0 | $5 |
| 100 questions and 20 pictures a day, half of them needing the big model | about $12 | about $17 |
| Limit `AI_DOLLARS_PER_DAY` = 1 reached every day | at most about $27 to $30 | at most about $35 |
| Limit = 5 (today) reached every day | at most about $147 to $150 | at most about $155 |

The limit is the real plan: whatever happens, AI stops there and the app goes on with plain rules. The production cap is now $3 a day. For a new copy in Anisa's account start at `"AI_DOLLARS_PER_DAY": "1"` in `wrangler.jsonc`.

### Model selection

DeepSeek V4.1 Flash won the earlier 57-shopper comparison. The [1017 alias](https://developers.cloudflare.com/changelog/post/2026-12-14-deepseek-v4.1-flash-1214-workers-ai/) resolves to 1214 from December 28. Vesta normalizes it before reserving money. For the current and previous production lists, a busy primary or metered invalid answer can use one independent backup. [GPT-OSS 120B](https://developers.cloudflare.com/workers-ai/models/gpt-oss-120b/) handles text and [Qwen 3.8 27B](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/) handles photos. All run on Workers AI. Check the exact list with the release dry run. The Worker also recognizes the old deployment list if retained in settings.

With a 1,200-token answer limit, the initial DeepSeek hold is $0.316013. The text backup needs $0.045700, the image backup $0.121805. Either fits a fresh $0.50 guest allowance even if the first call's cost is unknown. Other actions and shared limits can consume the remaining room. The former GLM 5.3 hold alone exceeded $1.47. An account quota error, safety refusal, ambiguous accounting write or timeout ends the attempt.

At one output megapixel and one combined input megapixel per draw, two eligible Klein 4B edits cost about $0.002764 versus $0.018382 for 4B followed by 9B at [published rates](https://developers.cloudflare.com/workers-ai/platform/pricing/). These estimates exclude inspection, verification, failed requests and retries outside that pair. Vesta still reserves the conservative $0.002 or $0.018 for each edit, plus checks.

Further experiments to measure with `npm run shoppers` before and after
1. Fewer photos per garment for clef-2 (`worker/stylist.ts`). Accuracy falls first here, so measure.
2. Keep the small picture model first. Never drop the check that follows it.
3. Remember answers to the same store search for an hour.
4. Try new cheap models when Cloudflare adds them. A model needs its price in `worker/ai.ts`, or the money counter is wrong.

Everyday AI for other small jobs (reading, sorting, looking things up) can use the same `AI` binding in the same account. It shares the free 10,000 neurons, but Vesta's limit does not count it: give every other Worker its own limit.

R2 needs a card on file; the first 10 GB are free.

### How the spending guard works as of 2026-12-27 UTC

The table above estimates typical use. The free allocation is shared across the account. Question count varies with the models, other Workers and picture use.

The AI counter holds an upper bound before a call starts. One D1 statement accepts or refuses the hold for all concurrent visitors. Chat calls reserve the chosen model's published context window plus the requested completion cap. Clef-2 allows 65,536 tokens. Successful metered calls release unused money. A timeout or invalid usage report leaves the full hold in place. Image charges keep the conservative fixed allowance per attempt for the current input and output sizes. This can switch chat to rules early. The guard applies to this app at the configured model prices. It cannot set an account-wide invoice limit.

Before changing a model, check [Cloudflare pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), the model context and completion cap, [clef-2 limits](https://developers.cloudflare.com/workers-ai/models/clef-2/) and the image sizes used in the app. Run the budget tests before release.

### Store searches and charges

The direct search button calls `POST /api/search` and forwards a text query to [Shop MCP](https://shopify.dev/docs/agents/shop-mcp). It makes zero Workers AI calls. Hosting traffic, logs and storage can still cost money. The paid AI path is the send arrow or Enter. The earlier per-question figures are historical examples, not fixed charges.

The daily limit applies only to this application's AI calls with the current price table. At five dollars a day for thirty days it permits up to 150 dollars of estimated AI use before shared allowances. A UTC reset can fall inside a rolling hour. [Cloudflare account spending limits](https://developers.cloudflare.com/billing/manage/spend-management/) for Workers cover requests and CPU across the account. Do not enable an account-wide cutoff for this one app.

The public storefront sends its text query to the catalog. It needs no account or Vesta AI call. Hosting traffic still counts. Member access and the shopping MCP use the existing credential. The optional visitor workspace has its own route checks.

### Visitor access to the stylist and fitting room

Visitor mode defaults to closed. The Worker checks `VISITOR_MODE` for the exact value `on` and requires the existing site credential, session signing secret and rate limiter. Verify the intended setting separately from the source tree. The update script keeps existing Worker variables. Check `GET /api/visitor` on the intended build in a clean browser. A value of `enabled: true` indicates that the shop can request a visitor workspace. Opening the homepage alone issues no workspace.

In a local HTTPS test with cookies allowed, choose **Try it on** from an offer. Check the exact item, logged-out access to the privacy notice, and a second browser with empty Saved. Repeat with rejected cookies. The shopper should keep the same offer and see a retry message. Sign in as a member in a disposable test profile and verify the visitor's records stay separate. An ordinary visitor must never be able to open the member wardrobe or MCP.

The counters in `worker/data.ts` enforce two limits at once. A visitor workspace can start six eligible requests a day, and a shared network can start twelve. With the AI binding present, chat, try-on and Closet naming use this allowance, including attempts that later fail. A separate spending check reserves at most $0.50 per workspace and $1.00 per network per UTC day within the existing site budget. Identifiers rotate daily. Plain Shop searches remain available when the visitor allowance runs out. Keep the fallback, picture limit and site ceiling in force.

## 3. GitHub

| Thing | Value |
|---|---|
| Repository | `github.com/a-ayrapetov/vesta-ai-copy`, public, a fork of `AnisaAl/vesta-ai-copy` |
| Branch | `vesta-cloud`, app in the folder `vesta/`. `main` is Anisa's original: never touched |
| Get it | `git clone --branch vesta-cloud https://github.com/a-ayrapetov/vesta-ai-copy.git` |
| Checks on every push | `.github/workflows/ci.yml`: types, tests, build. `android.yml`: opens the apk on an emulator |
| Rights | `gh` on Arkadiy's laptop is signed in as `a-ayrapetov` and may push |

Use the current branch in a clone. The handoff archive is historical. For every change run `npm run check`, `npm test` and `npm run build`, inspect the staged diff for private data, then commit and push. Check the result on GitHub.

### Production release setup

Use a GitHub environment named `vesta-production`. Allow only the branch `vesta-cloud` and no tags. Verify that rule before storing secrets. Only the release job after successful tests on a push to this repository may reference that environment. Never run a second automatic deployer alongside it.

After approval, use a [Cloudflare account token](https://developers.cloudflare.com/workers/authorization/workers/) with Editor access only to the existing Worker `vesta`. Leave the expiry blank. This role can also edit this Worker's secrets. Give it no separate storage or other Worker permissions. Store `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the restricted environment. Expose them only to the final release step. The running site and the shopping connector do not use these credentials.

The update-only release script checks the source, account, Worker configuration, migration, daily budget and branch tip. It checks both remote secret names and access boundaries before deployment. It runs no migrations and writes no secret values. Verify ten consecutive matching health replies, the signed-out storefront at both addresses and the private paths below. Test a real anonymous search and member access separately without putting the site password in GitHub.

Check for a successful release job with `VERIFY:` before relying on automation. Without it the manual procedure below remains available.

## 4. Go live from the laptop

Needs: the laptop's Cloudflare sign-in. It belongs to the Windows user, not to a folder, so every folder on the laptop can use it.

```
cd <clone>\vesta
git status --short                     # must be empty: what goes live is what is on GitHub
npm ci
npm run check
npm test
npm run deploy
```
The last command builds, sends, checks and ends with a line starting `VERIFY:`. No `VERIFY:` means it is not live; `FAILED:` says why.
With `.site-key` in the folder it also proves that the link opens. Without it the password on the site is left alone.

Look at the live site:

| Want | Run in `vesta/` |
|---|---|
| Is it up, which build | `curl https://vesta.aglitch.workers.dev/api/health` |
| Who may enter | Guests see marked storefront HTML at the bare address and `/shop`. They may use `POST /api/store-search`. Signed-out `/index.html`, `/closet`, `POST /api/search` and `POST /mcp` must return 401. |
| Logs while you ask it something | `npx wrangler tail vesta --format json` |
| Money spent, by UTC day, in millionths of a dollar | `npx wrangler d1 execute vesta --remote --command "SELECT day,n FROM counters WHERE name='ai_microdollars' ORDER BY day DESC LIMIT 5"` |
| Versions, and back to the one before | `npx wrangler deployments list`, `npx wrangler rollback` |

To go live on every push without the laptop: `HANDOFF.md` section 14, "Open job".

## 5. The same app in Anisa's own account

Result: her own address, password, database, bill and AI limit. Arkadiy's site keeps running untouched.

She does (nobody else may, these are her accounts and her card):
1. Cloudflare account, `dash.cloudflare.com`. Open Workers & Pages once: that creates her `workers.dev` address.
2. Workers Paid, $5 a month. Without it AI ends after 10,000 neurons a day.
3. R2 Object Storage: switch on, card needed.

Then on the computer that will put it live, in a separate fresh clone, never in the folder that deploys Arkadiy's site:
```
npm ci
npm run own              # forgets Arkadiy's database; refuses if .site-key is there
#   now set "AI_DOLLARS_PER_DAY": "1" in wrangler.jsonc
npx wrangler login       # she signs in to HER account in the browser
npx wrangler whoami      # must show her account before the next line
npm run deploy           # makes database, storage, password; prints VERIFY: and writes Link.txt
```
On Arkadiy's laptop `wrangler login` replaces his sign-in for the whole laptop. Do this on her computer. If it must be the laptop: afterwards `npx wrangler login` again as Arkadiy and check with `whoami`.

After it:
- Put `.site-key` into her password manager. It is the only copy of her password.
- Her `wrangler.jsonc` now holds her database id: commit it to her repository, not to this one.
- Android: the apk opens Arkadiy's address. Hers needs its own package name, signing key and `client/public/.well-known/assetlinks.json` (`HANDOFF.md` section 15). iPhone: her link in Safari, Add to Home Screen, works at once.
- Things people keep are on their phones per address. They do not move to the new address.

State: `npm run own` and the guard against a foreign database are tested. A first deploy into somebody else's account has not been done yet.

## 6. Two different MCP servers

MCP is a wall socket for AI apps: one shape, and ChatGPT, Codex, Claude and Cursor can all plug in.

| | Shop connector | Her project memory |
|---|---|---|
| Answers | "find me brown boots under $200" | "what did we decide, what is open, how does the app work" |
| State | Live at `/mcp` of the site | To be built, section 8 |
| Who uses it | A shopper's AI | Anisa, Arkadiy and the AIs that build Vesta |
| Sign-in | The site's password as Bearer | GitHub account on a list |

When someone says "her own MCP server" and does not say which: the project memory.

## 7. Link the shop connector

Address `https://vesta.aglitch.workers.dev/mcp`, streamable HTTP, header `Authorization: Bearer <site password>`. Code: `worker/mcp.ts`. Read-only: `vesta_search_clothes`, `vesta_style_me`, `vesta_clothes_for_body`. Checked live 2026-12-26: 401 without the password; with it the three tools are listed and a boot search returns real items. `vesta_style_me` shares the app’s $2 daily limit.

For a local Codex project, prefer a project-scoped stdio connector that reads the existing site credential from the operating system's credential manager. Pass it only in the HTTPS Authorization header to this Worker's fixed endpoint. Keep the connector and project settings outside the public clone. Avoid command-line secrets and permanent user-wide environment variables. Require confirmation before sending body measurements or using the paid stylist.

With a trusted project, verify tool discovery and try a store search before using the stylist. The local setup is separate from project memory and from any ChatGPT web connection.

ChatGPT on the web: custom servers there sign in with OAuth or with nothing (`developers.openai.com/api/docs/guides/custom-mcp-server`), not with a fixed password. To use Vesta there, `/mcp` first needs OAuth as in section 8. Never open `/mcp` without a password to get around this: anyone could spend the day's AI money.

## 8. Her own MCP server: the project memory

What it gives: one notebook all her AIs read first and write to after. She changes from ChatGPT to Claude or Cursor and nothing has to be explained again.

### Model to copy

Arkadiy runs such a server in his private repository `a-ayrapetov/sharedkb`: one Worker, a database per project, GitHub sign-in, every version kept. Read it, never change it, never deploy from it. It is private: names and rules of his other work sit in the code, tests, documents and git history. So:
- Never give Anisa that repository, a fork or its history. Start a new repository with one clean first commit.
- Its `setup.ps1` deploys to a Worker named `sharedkb` unless told otherwise. Run from a copy in his account, it would overwrite his live server. In the copy change the default name first.

| Take | Leave out |
|---|---|
| `src/container.ts` (database: `docs`, `versions`, `fts`, `audit`) | `src/ai.ts`, `ai-config.ts`, `verify.ts`, `ci-checks.ts`, `search-all.ts`, `mail.ts`, most of `health-rules.ts` |
| From `src/index.ts`: OAuth with GitHub, the allow list, tools, `/health`, hourly backup | Rules of his other projects, housekeeping jobs, Code Mode (`LOADER`), the mail tool, sign-in watch |
| The secret check in `src/guard.ts` (`findSecrets`) | The private-figure rules in the same file |
| `src/outline.ts` | Vectorize and Workers AI bindings: not needed to start |
| `lib/kb-common.ps1`, `setup.ps1` cut down to one container | `projects.json` as it is, folder sync, `prompts/`, `STATUS.md`, `docs/` |
| `test/mock-github.mjs`, `test/e2e.mjs`, `test/lib.mjs`, renamed to the new container | The other tests, unless they cover something kept |

### Target

| Thing | Value |
|---|---|
| Repository | New, private, `vesta-kb`, in her GitHub (hers: `AnisaAl`) |
| Worker | `vesta-kb` in her Cloudflare account |
| Address | `https://vesta-kb.<her name>.workers.dev/vesta/mcp` |
| Storage | Durable Object with SQLite and full-text search; R2 `vesta-kb-files`, `vesta-kb-backups`; KV `vesta-kb-oauth` for sign-ins |
| Sign-in | GitHub OAuth app of hers; callback `https://vesta-kb.<her name>.workers.dev/callback`; allow list: her login and `a-ayrapetov` |
| Secrets in Cloudflare | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `ADMIN_TOKEN` |
| Libraries | `@cloudflare/workers-oauth-provider` with `OAuthAuthorizationServer` and `OAuthResourceServer`, pinned as in the model. Read its current documentation before writing code |

| Tool | Does |
|---|---|
| `vesta_kb_brief` | First call of every chat: `_brief.md`, folders, last changes |
| `vesta_kb_search`, `vesta_kb_list`, `vesta_kb_read` | Find and read, long documents in pages |
| `vesta_kb_write` | New version. Replacing needs `expected_version`, so two AIs cannot wipe each other's work |
| `vesta_kb_edit` | Change one passage without sending the whole document |
| `vesta_kb_history`, `vesta_kb_restore`, `vesta_kb_delete` | Nothing is ever really lost |
| `vesta_kb_activity` | Who changed what, from which app |

The names start with `vesta_kb_` because `vesta_` is taken by the shop connector.

First documents: `INSTRUCTIONS.md` (rules: brief first, search before answering, write back after, no secrets), `_brief.md` (one page: what Vesta is, what is live, what is open), then `HANDOFF.md`, `CHANGES.md` and this file, each without passwords, laptop paths and Arkadiy's account data. After that the server is the record for decisions and open items, and the repository stays the record for code.

### Rules the model learned the hard way

- Sign-ins must renew themselves on use: `refreshTokenIdleTTL` set, not only `refreshTokenTTL`. Without it every connection died 30 days after sign-in, however often it was used.
- A token for one address must be refused at another: one `OAuthResourceServer` per address, resource = the exact `/vesta/mcp` address.
- Every write goes through the secret check. A hit is refused and only the kind is logged, never the value.
- The allow list is checked on every call, so removing a person works at once.
- Back up the database to R2 every hour and read one backup back before trusting it.
- A client that is not signed in must get 401 with `WWW-Authenticate` naming the resource metadata; that is how ChatGPT and Claude find the sign-in page.

### Order of work

1. New private repository, code taken over by the table above. Types clean.
2. Name check: take every container name, title and user from the model's `projects.json` and `wrangler.jsonc`, search the new repository for each. Zero hits except the two allowed logins. Show the list of zeros.
3. Tests on the computer with the mock GitHub: sign-in, a login not on the list is refused, all tools, six writes at once, restore, secret refused.
4. Her accounts: section 5, steps 1 to 3; she makes the GitHub OAuth app and types the client secret into the setup window herself.
5. Deploy. Prove: `/health` answers; `/vesta/mcp` without sign-in answers 401; a real sign-in works; a login not on the list is refused.
6. Load the first documents. Search for something in them and get it back.
7. Connect and ask each app "Run the brief": it must name the server and the number of documents.

### Connect

| App | How |
|---|---|
| ChatGPT web | `chatgpt.com/plugins`, plus button, **Add custom MCP server**, name `Vesta memory`, the address, OAuth, client id and secret empty, then sign in with GitHub. If the button is missing: Settings, Security and login, Developer mode |
| ChatGPT desktop app and Codex | Settings, MCP servers, Add server, Streamable HTTP, the address, save, Restart, Authenticate |
| Claude | Settings, Connectors, Add custom connector, the address, Connect |
| Claude Code | `claude mcp add --transport http vesta-kb <address>`, then `/mcp` to sign in |
| Cursor | `.cursor/mcp.json`: `{ "mcpServers": { "vesta-kb": { "url": "<address>" } } }` |

And one line into the instructions of every AI project of hers: "First call `vesta_kb_brief`. Search it before answering anything about Vesta. Write every decision and finished change back."

### Defaults until Arkadiy or Anisa says otherwise

| Question | Default |
|---|---|
| Cost of this server | Nothing extra: it runs inside the $5 plan and uses no AI |
| Whose Cloudflare account | Hers. Until she has one: build and test on the laptop, do not deploy it into Arkadiy's |
| Who may enter | Anisa and Arkadiy |
| What goes in | Product, decisions, open items, how-to. No passwords, no photos of people, no company papers |
