# Vesta AI — Implemented features

What exists today, phrased as user capabilities. A UX test guide will follow separately.

**Status legend**

| Status | Meaning |
|--------|---------|
| Live | Works end to end and is reachable in the UI |
| Demo | Works, but results are placeholder quality and labeled as such |
| Backend only | Implemented and callable via API, no UI yet |
| Placeholder | Screen exists with static content; no real data behind it |

---

## Chat & styling intelligence

| # | User can… | Status | Where |
|---|-----------|--------|-------|
| 1 | Ask open fashion questions and get styling advice | Live | `server/services/fashionAi.ts` |
| 2 | Ask what to **combine** with a garment and get complementary categories (tee → bottoms, shoes, bags) instead of more tops | Live | `fashionIntent.ts` (`combine`) |
| 3 | Ask for **similar** pieces and stay within the same garment category | Live | `fashionIntent.ts` (`similar`) |
| 4 | Ask for **color** advice and get a palette plus color-leaning looks | Live | `fashionIntent.ts` (`color`) |
| 5 | Ask for a **style/occasion** direction (office, casual, minimal) and get matching looks | Live | `fashionIntent.ts` (`style`) |
| 6 | Upload a clothing photo and get advice about that item (defaults to *combine* unless "similar" is asked) | Live | `useChat.ts` → `POST /api/chat` |
| 7 | Say who the outfit is for and **not** see the opposite gender's clothes — "outfits for women" excludes `MEN-` looks and masculine-coded captions (gentleman, guy, his) | Live | `detectAudience` / `itemMatchesAudience` |
| 7a | Rely on a **locked retrieval plan** (heuristic + policy) so chat images follow combine/similar/color/style instead of model whim | Live | `buildRetrievalPlan` / M3.5 |
| 7b | Get fewer or empty cards instead of random filler when color/style filters miss | Live | `searchDeepFashionDetailed` |
| 7c | **Browse** a named garment (“show me party dresses”) and see that category only; dresses imply women | Live | `fashionIntent.ts` (`browse`) |
| 7d | Get a follow-up (men vs women, casual vs party) for ambiguous items like blazers before mixed cards | Live | `needsFollowUp` |
| 7e | Replay scripted chats locally with a mock catalog (no Claude tokens) via `npm run eval:chat` | Backend only | `server/scripts/evalChat.ts` |
| 8 | Get outfit images and accessories in a reply; color advice is a short sentence (not swatch tiles) | Live | `ChatBubble.tsx` |
| 9 | Keep chatting when the Anthropic API is down or out of quota (rule-based local fallback) | Live | `fashionData.ts` |
| 10 | Reopen past conversations from the history sidebar and start a new chat | Live | `HistorySidebar.tsx` |

Intent, audience, anchor garment, and target categories are returned in the reply's JSON block, so retrieval decisions are inspectable.

---

## Fit profile ("use your body, get clothing options")

Details and limits: [FIT_PROFILE.md](FIT_PROFILE.md).

| # | User can… | Status | Where |
|---|-----------|--------|-------|
| F1 | Enter height, bust/chest, waist and hips (cm or inches) and have the body shape and height band worked out | Live | `/profile` (My Fit), `shared/bodyProfile.ts` |
| F2 | Pick or correct the shape, proportion and preferred fit by hand | Live | `/profile` |
| F3 | Upload a body photo and have Claude read the shape from it; the photo is never stored | Live with an API key (not yet run against the real API) | `server/services/bodyPhoto.ts` |
| F4 | See which cuts suit them and why, in plain words | Live | `server/services/fitStyling.ts` |
| F5 | See catalog products picked for their fit, each with its reason, filter by category, add to bag | Live | `GET /api/body-profile/recommendations` |
| F6 | Get chat product cards ranked by their fit without asking, and a mentor that knows the profile | Live | `fashionAi.ts`, `catalog.ts` |
| F7 | Name a shape or fit in chat ("what suits a pear shape", "petite", "oversized") with no profile saved | Live | `detectFitMention` |
| F8 | Delete the profile | Live | `DELETE /api/body-profile` |

---

## Product catalog (affiliate, online-only)

No owned inventory. Checkout stays on the merchant; the in-app cart is Milestone 3.

| # | User / operator can… | Status | Where |
|---|-----------|--------|-------|
| 11 | Store affiliate products in Postgres (title, image, merchant, price, buy link, category, audience, colors, style tags) | Live | `shared/schema.ts` |
| 12 | Load a product feed offline with `npm run catalog:ingest`, re-runnable without duplicates | Live | `server/scripts/ingestCatalog.ts` |
| 13 | Point ingest at a custom feed via `AFFILIATE_FEED_PATH` | Live | same |
| 14 | Browse/filter the catalog by audience, category, color, style, free-text search, with paging | Backend only | `GET /api/catalog` |
| 15 | Receive shoppable affiliate products in chat instead of research imagery, when the catalog has matches | Live | `resolveOutfitSuggestions` |
| 16 | Fall back to DeepFashion imagery automatically when the catalog is empty or filters miss | Live | `server/services/catalog.ts` |

`GET /api/catalog` still has no UI consumer — products reach users only through chat.

---

## Shopping & checkout

| # | User can… | Status | Where |
|---|-----------|--------|-------|
| 17 | See the price and merchant on shoppable product cards in chat | Live | `OutfitGrid.tsx` |
| 18 | Add a product to a bag from chat, with the header badge updating | Live | `useCart.ts` |
| 19 | Keep the bag across refreshes and restarts without logging in | Live | `carts` + `vesta_sid` cookie |
| 20 | Review the bag grouped by merchant, change quantities, and remove items | Live | `/cart` |
| 21 | See a subtotal, and "Price at merchant" when a price is unavailable | Live | `Cart.tsx` |
| 22 | Be told when an item is no longer listed by the merchant | Live | `isActive` join |
| 23 | Click through to the merchant to buy, with the click recorded first-party | Live | `GET /api/go/:productId` |
| 24 | See the affiliate commission disclosure wherever outbound links appear | Live | `AffiliateDisclosure.tsx` |

Vesta never takes payment. Affiliate deep links are per product, so each line opens its own merchant page rather than a single merchant-level checkout.

---

## Imagery & retrieval

| # | User can… | Status | Where |
|---|-----------|--------|-------|
| 25 | See real garment photos from the local DeepFashion-MultiModal corpus rather than stock filler | Live | `server/services/deepFashion.ts` |
| 26 | Get looks filtered by garment role, color words, and style tags parsed from captions | Live | `searchDeepFashion` |
| 27 | Query DeepFashion outfits directly over HTTP | Backend only | `GET /api/recommendations` |

---

## Try-on

| # | User can… | Status | Where |
|---|-----------|--------|-------|
| 28 | Click "Try it on" on a chat card, upload a photo, and see a composite (Demo overlay by default; Live when hosted VTO is keyed) | Demo / Live | `VirtualTryOn.tsx` / `virtualTryOn.ts` |

---

## Wardrobe, profile, trends

| # | User can… | Status | Where |
|---|-----------|--------|-------|
| 29 | Upload wardrobe items that survive refresh; remove items | Live | `Wardrobe.tsx` + `wardrobe_items` + `objectStorage` |
| 29a | Have chat name or show owned pieces (non-shoppable) while still suggesting affiliate catalog | Live | `fashionAi.ts` / `wardrobe.ts` |
| 30 | View a profile preview (avatar, style preferences, favorite colors) | Placeholder | `Profile.tsx` — static, no editing |
| 31 | Browse trending styles and color trends | Placeholder | `Trends.tsx` — hardcoded, images currently broken |

Trends (catalog aggregates) lands in Milestone 7; profile persistence needs auth.

Shopping-question coverage (what chat can and cannot answer today) is tracked in [SHOPPING_QUESTIONS.md](SHOPPING_QUESTIONS.md) (Milestone 6).

---

## Platform & operations

| # | Operator can… | Status | Where |
|---|-----------|--------|-------|
| 32 | Run Postgres, the API, and the try-on sidecar via Docker Compose profiles | Live | `docker-compose.yml` |
| 33 | Move Compose Postgres off a busy host port with `POSTGRES_HOST_PORT` | Live | same |
| 34 | Apply schema with `npm run db:push` (Drizzle) | Live | `shared/schema.ts` |
| 35 | Check liveness and config flags | Live | `GET /api/health` |
| 36 | Keep uploads local now and swap to S3 later behind one interface | Live | `objectStorage.ts` |
| 37 | Use chat without auth via a seeded local MVP user | Live | `ensureLocalUser` |
| 38 | Rely on an anonymous session cookie so carts survive without auth | Live | `server/middleware/session.ts` |

---

## Demo feed contents

`server/fixtures/affiliate-products.json` — 12 rows loaded by `npm run catalog:ingest`.

**These are not real products.** Images are Unsplash; every `affiliateUrl` is a placeholder `https://example.com/affiliate/...` that leads nowhere.

| externalId | Audience | Category | Title | Price | Colors | Style tags |
|---|---|---|---|---|---|---|
| `demo-w-tee-001` | feminine | top | Soft Cotton Crew Tee | $29.00 | white, cream | casual, minimal |
| `demo-w-jeans-001` | feminine | bottom | High-Rise Straight Jeans | $78.00 | blue, navy, denim | casual |
| `demo-w-skirt-001` | feminine | bottom | Pleated Midi Skirt | $64.00 | beige, cream | office, elegant, minimal |
| `demo-w-blazer-001` | feminine | outerwear | Structured Navy Blazer | $128.00 | navy, blue | office, formal, business, minimal |
| `demo-w-dress-001` | feminine | dress | Black Wrap Dress | $98.00 | black | elegant, party, formal |
| `demo-w-tote-001` | feminine | bag | Canvas Everyday Tote | $45.00 | beige, brown | casual, office |
| `demo-m-oxford-001` | masculine | top | Oxford Button-Down Shirt | $59.00 | blue, navy | office, formal, business |
| `demo-m-chinos-001` | masculine | bottom | Slim Khaki Chinos | $72.00 | khaki, beige | casual, office |
| `demo-m-sneakers-001` | masculine | shoes | Grey Runner Sneakers | $95.00 | grey, gray | casual, sporty |
| `demo-m-jacket-001` | masculine | outerwear | Olive Field Jacket | $145.00 | olive, green | casual, weekend |
| `demo-w-sneakers-001` | any | shoes | White Leather Sneakers | $89.00 | white | casual, sporty |
| `demo-u-belt-001` | any | accessory | Leather Belt | $35.00 | brown | casual, office |

### Why these twelve

The set is sized to exercise every retrieval path without padding:

- **Audience filtering** — the masculine rows mirror the feminine ones (top, bottom, shoes, outerwear), so a feminine query must return only the six feminine plus two `any` rows, and the reverse for masculine.
- **Combine** — a feminine top anchor targets bottom, shoes, and bag; exactly four rows qualify (jeans, skirt, white sneakers, tote), matching the four-outfit limit chat requests.
- **Similar** — both audiences have a top, bottom, shoes, and outerwear to match against.
- **Color** — navy appears on three rows (jeans, blazer, oxford).
- **Style** — office, casual, formal, elegant, sporty, and weekend are spread across rows.
- **Unisex handling** — the two `any` rows verify that unisex items surface for every audience.

---

## Not built yet

Live trends from catalog aggregates (M7) · price/size/comparison/policy question support ([SHOPPING_QUESTIONS.md](SHOPPING_QUESTIONS.md)) · authentication, per-user profiles, and cart claiming on login · a browsable catalog page (products currently reach users only through chat) · abandoned-cart cleanup job · local Kolors VTO ([KOLORS.md](KOLORS.md)).

See also [RISKS_AND_BACKLOG.md](RISKS_AND_BACKLOG.md) for deferred risks to pull into later milestones.
