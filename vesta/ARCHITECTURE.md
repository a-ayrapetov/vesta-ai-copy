# Vesta architecture and verification

This map covers the implementation in this checkout. A green local build identifies a candidate. Only the running Worker and its served assets establish which revision shoppers receive.

## From the phone to the store

```text
Browser or Android WebView           iOS catalog source
          |                                   |
          +------ /shop or /api/store-search -+
          |                    |
          |             Worker catalog adapter ---- Shop catalog
          |                    |
          |              offer, cents, size, image and URL
          |                    |
          +------ /api/visitor and one-time handoff
          |
     React workspace ---- scoped IndexedDB and temporary tab state
          |
          +------ /api/search ---------------- catalog adapter
          +------ /api/chat ------------------ planner, catalog, review
          +------ /api/tryon ----------------- input checks, render, output checks
          +------ member migration ----------- legacy D1 rows and R2 objects
          |
     Explicit retailer link ------------------ retailer checkout
```

The [Worker entry](worker/index.ts) runs before static assets. [Vite](vite.config.ts) builds the React client and the versioned service worker. The public storefront uses its own [HTML](client/public/shop/index.html), [early listener](client/public/shop/start.js) and [store script](client/public/shop/store.js). Both web surfaces ship together. The listener handles Skip immediately, buffers one early request, and retires stale intent on edits or navigation.

| Surface | What executes | Storage and release boundary |
|---|---|---|
| Web, iPhone Safari and Mac | Public catalog and React stylist on the same origin | The browser owns local state. Another browser, profile or origin has a separate workspace. |
| [Android](android/src/main/java/co/ayrapetov/vesta/) | Native Home and Budget, plus a WebView loading the website | The native budget has separate private preferences. A website update changes what the WebView loads. A shell change needs a signed APK. The public download route is `/download/Vesta.apk`. |
| [iOS project](ios/README.md) | SwiftUI catalog, local Saved and a WebKit stylist | Native Saved and web Saved are separate. Compiling, signing and device testing require Apple tooling. WebKit tests alone cannot verify the native package. |
| Store checkout | The shopper opens the selected retailer URL | The retailer handles payment. These routes do not connect a bank or establish a commission. |

## Entry, access and boundaries

[Visitor handling](worker/visitor.ts) checks the existing visitor setting, prerequisites and signed browser cookie. [Routing](worker/index.ts) checks the request origin and workspace header before admitting visitor actions. A visitor can use chat, search, similar items, picks, garment naming, ideas and fitting. Migration reads are empty. Member records, deletion and [MCP](worker/mcp.ts) remain separate. Changing a tab's URL cannot select a different workspace.

[Workspace keys](client/workspace.ts) separate visitor and member data. The [service worker](client/sw.js) uses a fresh server decision for workspace navigation. Failed navigation returns a neutral reconnect page. It does not serve a cached member page to a visitor. Shop, API calls, MCP, updates and downloads bypass the app cache. Bundled static assets, local pose models and public product images use separate cache rules.

## Shopping and fitting

1. `POST /api/store-search` serves public Shop and `POST /api/search` serves direct text search. Neither calls a model. Both still depend on the external catalog in production. [Query parsing](shared/asked.ts) separates sizes from price expressions. [Catalog conversion](worker/shop.ts) checks eligible variants, currency, stock, price, seller and photo. Unavailable siblings cannot supply the chosen variant's picture. Text queries can share an in-flight fetch or a ten-minute cache. Image queries bypass that cache.
2. [Offer validation](shared/offer.ts) checks the one-time handoff. [Mine](client/Mine.tsx) and [Saved](client/Saved.tsx) identify the linked offer by product ID and URL. Saving or removing through the stylist also verifies the committed offer. Outfit totals sum known USD cents before tax and shipping. A whole-outfit limit in [rules](worker/rules.ts) is separate from a per-item filter.
3. [The composer](client/Ask.tsx) distinguishes personal styling from matching an outfit. [Group selection](client/groupPhoto.ts) and [review](client/PersonPicker.tsx) run on the device before confirmation. The catalog receives product requests, never the shopper's personal photo. A selected image can go to Vesta's AI for the confirmed task. A local photo retained for future fittings needs another review.
4. [Chat](worker/stylist.ts) plans, searches, checks product photos, then selects an answer or uses rules. [Vision](worker/eyes.ts) returns scores. [Fitting](worker/tryon.ts) accepts one to four garments. Input checks cover age, visibility, framing and coverage. Output checks cover the subject, garment match, other clothing and unsafe results before a preview is returned. [The fitting UI](client/TryOn.tsx) aborts a closing sheet and keeps retries deliberate. A client abort cannot retract work already accepted by a provider.

## Persistence and recovery

| Boundary | Normal operation | Failure handling |
|---|---|---|
| [IndexedDB](client/store.ts) | Chats, pieces, Saved and notes use a reset marker checked inside writes. Notes include fit, named outfits, pending questions and an optional saved photo. | Temporary mode is tab-only. A reset blocks late writes. An Ask preference changes only that field. Concurrent outfit updates compare the exact prior outfit inside the transaction. |
| [Chat outbox](client/App.tsx) | Reload the queue before sending. Commit an answer and consume its pending entry together. | Reconnect and manual retry preserve same-chat order. A reviewed photo can wait locally for its first send. An interrupted photo needs a new decision. A text retry can bypass AI. |
| [Transfer](client/Transfer.tsx) | The user previews a local file of saved offers and outfits, optionally fit. | Revalidate state before the download or import. A file can outlive browser deletion. Private photo bytes and chats are outside this transfer. |
| [Legacy migration](client/Mine.tsx) | A member copies old records to durable local storage before requesting server removal. | Temporary storage cannot authorize removal. Show unconfirmed deletion. Explicit Forget clears local data first and offers a deliberate retry if the server fails. Visitors never issue that member delete. |
| [D1 and R2](worker/data.ts) | D1 holds counters, cached ideas and legacy member records. R2 holds legacy garment images. See the [schema](migrations/0001_start.sql). | Reserve a blank-name row until upload completes. A cancellation negates the timestamp. Zero marks a closed upload for cleanup. These records stay hidden and owner scoped. Delete objects before acknowledging their exact references. |

The daily job at 08:17 UTC prunes old data and refreshes ideas. It processes up to 1,000 expired garment references, keeps overflow for later, and excludes recent pieces and active owners. Interrupted hidden uploads have a one-day grace period. Failed bucket deletion leaves references for retry. D1 and R2 do not share a transaction. A failed sweep can postpone the idea refresh. Files already missing a reference before this change require a separate inventory. No live inventory or deletion is part of local testing.

## Operating costs and release checks

- [Configuration](wrangler.jsonc) binds static assets, Workers AI, D1, R2, the scheduled trigger and a limiter of 20 per 60 seconds per applied key. [Visitor admission and reservations](worker/data.ts) use a UTC day. The visitor controls allow six eligible requests per workspace and twelve per network, with separate $0.50 and $1 spending limits inside the $5 site ceiling. A daily admission is separate from a model charge.
- [Text calls](worker/ai.ts) use priced models and a 25-second budget including reservation time. A model that never starts releases its hold. Known usage settles against the original day. Uncertain costs retain their reservation. Fitting uses the first 80% of the shared ceiling with a separate address count. This is an application AI limit, not an invoice estimate for hosting, storage or every external service.
- [Release checks](scripts/release.ts) verify the expected project, branch, schema and bindings. Production deployment retains existing variables using `--keep-vars`. A missing visitor setting fails closed. `GET /api/health` reports build liveness only. Validate the effective visitor setting, assets, sign-in boundary, catalog and both phone engines separately. Selecting the preceding Worker version rolls back code, without reversing data changes.

## Verification

Run `npm run check`, `npm test` and `npm run build` in the same checkout. Run `node --experimental-strip-types scripts/release.ts --dry-run` for local package validation. [Worker tests](test/server.test.ts) use fixtures and local bindings. [Phone checks](test/phone/) use isolated profiles, intercepted requests or a loopback server. The private laptop CLI checks its own controls, synthetic selections and UTC accounting outside the repository. Its separate scheduler records revision, suite, exit status and duration.

Account for unsuccessful runs, replays, skipped tests and mock boundaries separately. An offline pass establishes control flow and data handling for the tested inputs. Recognition quality, likeness, real billing, inventory freshness and device installation each require different evidence.
