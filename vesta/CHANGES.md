# What changed in Vesta, and why

## 2027-01-02 UTC | Fitting: show a near miss with an honest note, and say what to do about people behind you

- Measured first, on the owner's real camera-roll photos with real Workers AI on a local build (nothing simulated). The live code (5c5f516) made 0 pictures from 8 photos of one adult. The one photo it drew (a full-length outdoor photo) was refused at the skin check. Seven were refused before any drawing.
- Cause found in the numbers. Each drawing passes about 18 checks and the quality ones shared a bar of 0.90. A correct fitting of that real photo scored 0.88 on skin and 0.82 on kept clothes, so it was thrown away and the shopper was told the photo was at fault. Identity and product stayed high on every real drawing (same person 0.93 to 0.98, product 0.84 to 0.98, adult 0.98 and up).
- `FLOOR` in `worker/tryon.ts`: skin 0.75, kept clothes 0.75, rest of the outfit 0.85, pose 0.80, slimmer 0.50. Below a floor the drawing is rejected as before. Between the floor and 0.90 it is shown with the note "Close, not exact: ... may look a little different from your photo." Not changed: one person, adult, minor, coverage, changed, same face, hair, product and print, hands, foreground, and every check on the dedicated shirt editor (Pruna) route.
- Result on the same real photos after the change: the outdoor photo gave a correct picture on 5 of 5 requests (white tee and plaid flannel). A shirtless indoor photo with basics allowed gave 1 of 2. Real wrong drawings were still rejected: a changed jacket scored 0.50 and 0.74 on the rest of the outfit, a moved arm 0.36 on pose and 0.05 to 0.55 on foreground. Every group photo and every photo without a person was refused before drawing, as before.
- Still refused before drawing, with the reason now stated: two photos with other people behind the person (both readers counted them; the message now says "crop to only you"), a closed coat, a close portrait under an open jacket (front check 0.80 against 0.90), a dark photo where the adult check gave 0.78, and a tiny distant figure. A trial of admitting the open-jacket portrait drew two pictures that changed the jacket, and the rest-of-outfit check rejected both. Not shipped.
- The floors are a first setting from few real photos. Re-measure on the owner's large real-photo set (his target is 1,000 real pictures) before trusting them further. Earlier runs in this session used AI-made test people. The owner ruled those out as evidence the same day; they are not counted here and `AGENTS.md` now forbids them.
- Two ideas were tried and withdrawn for lack of real evidence: letting an unsure scene reader pass (the real refusals were both readers saying "several people"), and starting on the stronger editor under a jacket.
- A fresh reviewer that saw none of the work read the whole change before release and said not to release it. It was right. A throttled exact-size lookup paused every store search for 30 seconds, chat included; failed lookups were remembered as "no such size" for ten minutes; Back showed one search's reason on another search's page; a color asked with a tradition was ignored; "not Russian" started a Russian search; "plus size dress size 14" became "plus size 14"; and the dedicated shirt editor had quietly received the new floors. Each was reproduced by a failing test and fixed: the size lookup has its own pause, a 4 second limit and one budget of eight per search; an unanswered lookup is never cached; the dedicated editor keeps its single old bar.
- Tests: 3,187 pass, 105 of them new in this session (search, exact sizes, the review findings, the note band and its floors, the unchanged safety bars, the one-person message). In 24 older tests the probe value sat just under 0.90 (0.89, 0.863, 0.36). Each was moved below the new floor so it still proves that a clear miss stops the picture. No safety or identity probe was changed.

## 2027-01-02 UTC | Shop search: a named tradition, an exact size and an honest empty page

- A search for "traditional Russian clothes" on the public shop showed nine items. Two were Russian. Five were Ukrainian vyshyvankas, one an Indian kurta and one a sewing pattern. "Traditional Russian shirt for a man" and "black leather biker jacket under $250 for a man size 34" showed nothing and gave no reason. The earlier fix (`worker/tradition.ts`) covers the chat only. The shop page and the app's direct search never used it.
- `worker/origin.ts` decides from the seller's own listing (title, seller, selling points, description). A piece counts as Russian, Ukrainian, Indian, Japanese, Chinese, Korean, Scottish, German or Mexican only when the listing says so. A piece from another tradition is counted and named in the note, never shown as a match. "Russian silk", "Japanese denim" and "White Russian" are materials and a drink. Printed tees, flags, sweets, books and sewing patterns are not clothing. Ordinary words such as "kimono cardigan" never start the check.
- A tradition search also asks the store for that tradition's own garments (kosovorotka, telnyashka, sarafan, Pavlovo Posad shawl) and keeps what passes the same check.
- The store search returns one offer per product, usually the smallest size. A seller could list M and still be dropped. `exactSizes` in `worker/shop.ts` now asks the store's `get_product` for the exact offer of up to eight products, and shows a size only when the answer names that size on the offer with its own price and link.
- An empty page now says why ("I couldn't find a seller listing size 34 with a price for this right now"). With a size it offers "Search without the size" in one tap. Composite seller labels such as "UK XS | EU 44 | US 34" are still not matched on the shop page: the existing jacket rule covers the chat only. Open.
- Proof, real stores, no AI, no cost. Twenty searches through the Worker before and after on 2027-01-02 (`test/evidence-20270102/before-local.json` and `after-local.json`): "traditional Russian clothes" 2 of 9 Russian, then 10 of 10; "traditional Russian shirt for a man" 0, then 10 (kosovorotka first); "russian sarafan dress" 2 wrong items, then none with the reason; "kosovorotka" 1 of 8 right (flags, sweets and a book among them), then 10 Russian pieces; "blue jeans for a man size 34" 2, then 3. Thirteen ordinary searches (hoodie, sneakers, boots size 9, kilt, kimono, floral dress) returned the same lists. The live site gave the same "before" lists on the same day.
- Tests: 47 in `test/origin.test.ts` on 100 real recorded listings with hand-read labels, 8 in `test/search-recovery.test.ts`. Seven of the eight failed first. Screens checked at 384 by 740 with real searches, no page errors. A first version of the page script reused the name `note` and would have stopped the whole shop page; the syntax check caught it before any commit.

## 2027-01-01 UTC | Check overlapping people before removing a neighbor

- During a second scan of one region, Vesta erased a neighboring person before it measured the overlap. A picture with a shoulder and much of the shirt missing could reach confirmation. Apply the existing 18 percent limit to the original confident pixels and separately to those below the detected face. Do not count the neutral border. Withhold an affected option without an extra scan or paid call. Keep the remaining choices and require confirmation as before.
- Six controls failed first at 19, 30 and 100 percent overlap. All 23 focused checks passed after the change. In a separate phone-sized offline comparison with 12 real group photos, nine retained one reviewable crop each, pixel-identical on the visible confirmation canvas. The other three were withheld on both builds. No photo upload, no additional choices and no claim about which person a shopper wanted. A controlled duplicated public portrait shows the cut-off shoulder option removed.

## 2027-01-01 UTC | Protect plain collar tips as well as button-downs

- Vesta could accept added buttons on a shirt with two confirmed plain tips. Ask for plain tips and require them again on the preview, including after a permitted pocket retry. Do not pay for a new drawing on a collar failure. A store image that shows only one tip or obscures the tips still cannot establish the pair. Keep unreadable pocket handling, adult, coverage, pose and identity checks unchanged.
- Six of sixteen controls first failed, including five incorrect approvals and a missing prompt instruction. All 64 focused checks passed after the fix. No extra inference step. Fourteen separate Clef checks on two views of seven prior previews used $0.002301 in the private test counter. All five plain collars scored above 0.92 on both views. Both buttoned collars scored below 0.86 for buttons. Keep the existing Qwen inspection. No new fitting was drawn in this test, and this small comparison does not establish the real approval rate.

## 2027-01-01 UTC | One drawing per confirmed close shirt portrait

- A tight plain-shirt portrait could pay for a switch from Pruna to the general editor, including when the first preview failed a pocket check. If the second reservation was declined, the refusal could hide the photo review option. Use the existing tight framing test on the original regardless of whether the browser has a store image hint. End that request after one drawing. Keep the same inspection of a potentially usable preview. A rejected adult or coverage check never enables photo review.
- Nine of 13 new controls failed first. The same eight tight cases that used 16 drawings now use eight and the small remaining allowance case preserves the pocket refusal. Both wider controls still recover with a second editor. In the simulated eight cases Vesta counted $0.433760 before and $0.272060 after. All 76 focused checks passed. Those are scripted savings. Each of the last five real trials already used one drawing, so these changes cannot explain their costs or prove an improved fitting.

## 2027-01-01 UTC | Check that a detected face and torso belong together

- One detected face and one detected torso could be on opposite sides of the photo. When they are far apart and the body outline gives too little support at the face, stop before offering the original or separating people. Apply that rule to the closer scans too. During separation check confident eye locations against the original camera area and the isolated outline before adding a border. These are rejection checks on existing local measurements. They cannot authorize an upload.
- Twenty new controls failed first. All 22 focused checks then passed. A simulated conflict at 384 by 740 offered a new photo and no submission. With twelve real group photos on a local phone layout, nine still offered one individual preview and three remained blocked. None opened a whole group for submission or sent a photo. These are related shots, with no proof every person is selectable. A broader proposal with additional edge scans did not add choices on this set and is excluded.

## 2027-01-01 UTC | Vary the store reference on a confirmed shirt retry

- A close portrait could go back to Pruna with the same seller's neck, hands and trouser pose. Keep the first reference. On a photo review refusal, let a fresh Pruna confirmation for the same photo and exact shirt supply edge positions from the existing public listing scan. The Worker checks its own copy of the listing, crops only eligible light plain shirt fronts, and falls back on uncertain edges or colors. The full listing remains the source for construction and final comparison. No extra automatic call or persistent photo.
- The new reference took effect in two of 15 controlled cases including a pose rejection. The initial crop checks and the new retry control failed before implementation. 38 focused checks passed. At 384 by 740 a local interception with two real photos verified the confirmed repeat, Cloudflare only, cancel and replacement paths. No second submission on reopening.
- Six of 31 public listings produced an alternate crop in a complete pass before the garment checks. A separate Clef comparison in both image orders found less of the seller and slightly less garment information in all six. The linen shirt detail scores fell from 0.9258 and 0.8928 to 0.8320 and 0.8271. Keep the original first. The effect on paid fittings remains unverified.

## 2027-01-01 UTC | Stop spending on a rejected shirt portrait

- When the independent check of the shopper’s skin or foreground failed on a close Pruna portrait, the Worker still asked for a garment comparison and hand count. If coverage also failed it could pay for another drawing. Inspect the shopper for adult status and coverage, then end the request. A rejection carries no garment or identity approval. Keep every check on a potentially usable image and the existing behavior for the other editors.
- Six of eight scripted cases failed first. Across those six refusals the number of reviews after drawing fell from 28 to 12 and drawings fell from seven to six. Both positive controls retained every check. All 75 focused tests passed. These are controlled call counts, not live savings or improved render quality.
- In a separate private comparison using seven previously approved samples, Gemma 4 cost $0.000445 on the test meter against Qwen’s $0.003184 for the same seven full images. It reported neither collar button on both samples where Qwen found two and disagreed on one ambiguous pocket. No change to production models.

## 2027-01-01 UTC | Ask for a repeatable reading of the original frame

- The same approved street selfie sent three times through the Qwen fallback had three different chin locations and one uncertain chest reading. That information controls eligibility and how much of a monochrome portrait can be kept unchanged. Use temperature zero whenever the existing reader measures a person, including the independent inspection of the finished picture. Keep the original resolution, model list, token limit and all refusal thresholds. Do not reuse an earlier answer.
- With the same worker instructions and two original photographs, Cloudflare Qwen returned the same chin location and clear chest reading in all three trials per photo at the new setting. The twelve readings before and after used $0.009232 on the private test meter. The same four earlier monochrome results qualified for protection at the three observed boundaries. Shifting the assumed boundary down by another 26 pixels lost protection in all four, so leave the strict pixel comparison in place. The previous test allowed temperature zero only for shirt construction. It now checks the two head readings and their token limit explicitly, and still excludes every unrelated call. No new generation. This cannot prove that a particular withheld picture was sound or predict another reviewer’s results.

## 2027-01-01 UTC | Choose individual offers for a chat outfit

- The fitting action used the first pants even when the shopper wanted the second and silently omitted a fifth item. Add a choice of offers in each recognized garment group and recalculate the total for the selected combination. Keep the first suggestions by default when they all fit. For more than four groups, ask which pieces to include and show the original count in the fitting room. Keep these choices within the current open reply. The saved outfit builder is unchanged.
- The same test offers in a local browser reproduced both issues before the change. Choosing the second pants changed the total from $223 to $217 while keeping the same jacket and shirt. The fitting showed the matching seller, image, color, size and price. Confirmed four, three and one item out of five. Sixteen unit tests and eleven browser scenarios passed including narrow, enlarged text and desktop layouts. These checks do not verify seller availability or a rendered result. New chat messages and page reloads do not inherit the choice.

## 2027-01-01 UTC | Offer a wider photo before sending a tightly cropped shirt request

- The existing on-device scan placed a shoulder at the frame edge on a difficult portrait. In the single-top review, if both shoulders are reliable and at least one is close to the side, suggest leaving room on both sides. Offer the normal photo picker directly. No new inference, identity check, storage or upload. The advice never blocks either editor. The Android source chooser can be dismissed without closing the review behind it.
- In Chromium at 384 by 740, with and without the Android chooser, and 1280 by 880, an approved tight input showed the warning. Substituting a wider photo removed it, cleared optional coverage consent and required a new review. Neither made a fitting request. The first Android cancel test closed both dialogs before the fix. A separate offline comparison on eight indoor and four street previews found no additional framing refusals using local face locations. The server uses a different estimator. A wider input can still fail review.

## 2027-01-01 UTC | Keep the crop and stop paying twice for a failed pose

- Pruna received general preservation instructions even on close portraits. Ask it to preserve the camera angle, head size and position, shoulder tilt and hands. Use the listing only for the shirt. Keep the previous full-body instructions. Check a failed pose before retrying other clothing or extra hands. Coverage and adult checks still take priority. A detected framing failure also ends that dedicated request. Ordinary garment-only retries remain available.
- Use the existing head readings before padding to detect large shifts and two-axis zoom on a dedicated close portrait. Allow five percentage points per edge for noisy readings of small faces. No extra inference. On the previous version 12 of 18 scripted requests failed their checks. Three displaced or scaled results were accepted, six triggered another draw and three missed the prompt instructions. All 18 now pass along with a distant-head sensitivity check. These controls cannot tell whether generation on a real street photo improved.

## 2027-01-01 UTC | Fit the local color sketch to the upper arms

- On close views, round each sleeve separately using the shoulder angle and any reliable elbow. Use a shorter sketch for a short sleeve. Keep the upper panel inside the detected silhouette. Take soft shadows from a small monochrome version of the same frame in memory. The sketch cannot establish actual sleeve length or fit.
- In two real pictures replayed through a browser camera, one had a visible elbow and one had neither. Both showed the guide. With the guide still on, the indoor snapshot showed the original dark shirt. The camera stopped and no fitting request was sent. This was a desktop browser with a phone-sized viewport. A physical phone and continuous motion remain unverified.

## 2027-01-01 UTC | Detect an unchanged shirt returned as a different JPEG

- In the dedicated close portrait path, changing a few pixels or just the file compression could survive the old equality check. Six simulated successes without a visible shirt change passed that check and scripted positive reviews. A narrow new trim and a changed front panel were positive controls. Compare blocks across the shirt before restoring any portrait pixels. Account for exposure, color cast and a one-pixel shift only when supported by the upper frame. This is a rejection check only. An uncertain change stops with a review option and no paid retry. A visible change still needs all final image checks.
- The 36 focused tests passed. Using two real original photos already approved for testing, the same code rejected 16 JPEG recompressions and detected changes in 12 earlier drawings across nine estimates of the head region per case. That measures visible changes alone. Some of those drawings have incorrect clothing. No new remote inference in the comparison. Faint color changes, off-center shirts and larger position shifts can still fool this estimate. Independent testing on one public portrait missed four changes of only two color levels.

## 2027-01-01 UTC | Give the shopper the local time of a confirmed daily reset

- A visitor who had reached a shared request limit saw a generic service error. Keep the uncached availability answer compatible. When only waiting for a later UTC day can free a request count, include that next UTC midnight in the response headers without counters, keys, photos or balances. Do not predict a reset for temporary spending holds, an unavailable service, a malformed reply or an invalid date. The client independently checks the next UTC day and formats the date on the device. Keep the local comparison and measurement sketch available.
- Three failing checks reproduced the missing date on the server and phone. The existing device, shared network and picture caps are unchanged. At 384 by 740 the same boundary showed Jan 1 at 7 PM in New York and Jan 2 at 9 AM in Tokyo. A third control had no date. No photo or seller request followed any of these three checks.

## 2027-01-01 UTC | Run shirt comparisons and hand inspection in sequence on the smaller allowance

- On the first eligible ordinary Pruna shirt only, after a definite rejection of the full review hold, the configured Qwen path waits for the shopper and garment comparisons before inspecting hands. Each comparison was already sequential. Delay the hand count so no two review calls need to hold funds simultaneously. Reserve the entire largest single reviewer window plus a full Clef comparison for earlier charges. Every call must still reserve its complete maximum before dispatch. An unconfirmed charge stays reserved. Extra charges need fresh authorization under all the same caps. Full review holds, panel and other editors, and second draws are unchanged.
- Five failures with a small remaining balance reproduced the premature refusal. Eight focused cases now cover successful review, extra hands, pose and pocket mismatches, missing usage, insufficient balance, absent Qwen and ordinary Cloudflare-only requests. With a separate private meter at $1.827155 of $2, one real single-shirt draw used $0.035502 including checks. Shopper, product and hand calls ran in order. The monochrome street photo was withheld. The frame did not qualify for portrait preservation and the scene and pose scores failed. The updated pocket wording reached Pruna but this result never qualified for a pocket comparison. No evidence of improved visual accuracy from this trial.

## 2027-01-01 UTC | Keep the original area above a shirt in a monochrome close portrait

- The editor could preserve face shape but change the skin in a black and white photo. Specify the original treatment. For a close portrait with a clear chin, an exact grayscale source and matching dimensions, check luminance agreement in every block above the chin. Keep the original pixels there with a short blend at the boundary. Skip the correction on a moved frame, a flat source or a color photo. Withhold unchanged pictures. Review the final lossless picture through the same identity, adult, pose, coverage and product checks. A different editor cannot apply this correction. Stop on rejection of a protected portrait. Also stop on an unverified scene from the dedicated editor and distinguish an ambiguous scene from a specific skin or foreground score.
- Four private trials used real Cloudflare inference and the same live linen listing. They used a local Worker and separate test counters. One color portrait passed in 20.7 seconds. Three draws on the same monochrome street photo were withheld. The first two failed scene review. The second had skin 0.35 despite explicit monochrome directions. The protected result had skin 0.95, foreground 1 and face 0.978, then the independent checks counted zero pockets in the store and one on the preview. That count cannot be confirmed by eye because the draft was discarded. Three varying runs do not isolate a cause or demonstrate reliability. Their combined amount with the indoor trial was $0.142248 on Vesta's internal meter.
- Remove the instruction to copy pocket placement when the store has zero pockets. Ask for continuous fabric instead. Distinguish an unclear count from a contradiction in the fixed stage names. The final wording has scripted coverage only. A test reproduced a second unprotected editor draw after a pocket discrepancy. Preserve the reason and the on-device options without that charge.

## 2027-01-01 UTC | Reserve the configured photo review before giving up on a first fitting

- The normal review hold of $0.330729 plus generation could block a first fitting despite an available configured reviewer with a smaller context. After a definite refusal, allow a $0.166176 review hold for Qwen when configured. The figure includes its entire input window, 320 output tokens and three Clef allowances. Keep the cheaper drawing option for FLUX first. Use the smaller hold only on the first drawing, and pin those reviews to that model. Each call still needs its own full authorization. Reflect the lower minimum in the availability check. No change to any limit, price or threshold.
- Require explicit successful debit receipts with zero or all expected rows affected. Stop on missing, partial or uncertain receipts. Verify the primary path, configured fallback, failed reviews, insufficient funds and visitor limits. The four private trials above used the smaller hold. It is temporary and differs from settled use and from a provider invoice.

## 2027-01-01 UTC | Follow the slope of both shoulders on a close selfie

- Four near-identical tilted group selfies produced only one review. On three, the pose reader put the hips far below the image. Measuring clearance below the lower shoulder rejected a visible chest either during separation or during the final review. Keep the existing path when both sides have space. Otherwise require a high-confidence nose between and above the shoulders, and the same 22 percent clearance at the chest using the longer diagonal shoulder span. Step perpendicular to the shoulder line. No inferred hips are added to the picture.
- Three measured layouts failed before this change. All 22 focused checks passed afterward, including mirror cases, missing or misplaced heads and shoulders, and insufficient space. In a local mobile browser all four evening shots reached a solo review. Nine of twelve real photos offered one crop each, up from six. The other three had touching or overlapping face regions and stayed blocked. These are clustered examples, not twelve independent scenes. Crops can still cut off clothing or include edge fragments. No photo upload or fitting draw was needed for this check.

## 2027-01-01 UTC | Recover a reviewable portrait when a group outline fails

- The old picker could find both people, fail both masks and never try individual scans. A face crossing the frame edge could also block every choice. When nothing is usable, scan nonoverlapping areas independently. Use blank space for the detector on a tight crop. Never count that space as part of the subject or borrow pixels from a neighbor. Subtract the other known body masks, match face locations, then require an isolated torso and one person on recheck. Keep the original photo on the device. No automatic submission.
- Keep all original face detections. Look for smaller faces in up to sixteen additional overlapping regions. Confirm a new location in a centered view with strong evidence in both additional scans. A weaker experimental pass marked a sign, shirt and background as faces. A new tile needs 0.8 confidence. No change to the full-image detector, adult, coverage or fitting checks.
- Show a centered crop for a single choice and number only available previews for a group. On four close two-person photos at 384 by 740, one previously reached a review. All four now offered one choice each. No photo posts. A rejected intermediate crop included a neighboring shoulder, prompting the wide-mask subtraction. Overlaps can still clip a shirt or hide a choice. These checks do not demonstrate a successful garment render.

## 2027-01-01 UTC | Bound the optional store inspection during fitting

- The 2.5 second store request timer could leave a shopper waiting for a stalled decoder or detector. Race the optional hint against that deadline and cancellation, release late image resources, and use the unmodified listing if the deadline wins. Keep the existing final source and cancellation checks before transmission. A deliberately stalled decoder failed both new controls before the change and passed both afterward.

## 2027-01-01 UTC | Honor saved-photo removal right up to the fitting upload

- A second tab could remove a saved picture while availability or the store image was loading. A delayed confirmation could still send the old bytes. Preserve the saved source separately from the confirmed crop and recheck both the photo and reset marker inside the final device database read. Start the upload in that same callback only on a match. Never serialize the saved source into the request. A deletion after the network starts cannot recall sent bytes.
- If the source changed, drop the stale review and require a new selection. A separately chosen temporary photo stays independent. Three tests reproduced obsolete sends before the fix. All 21 focused controls passed after the change, including deletion during availability, replacement while the store image loads, removal of a crop's source, cancellation and unchanged-photo controls.

## 2027-01-01 UTC | Check the public shirt request and sample the fabric of long pants

- The full suite caught two routes where the expected request sequence omitted the new store read. Verify the initial availability check, one public image GET with omitted credentials, no referrer or body, and the confirmed fitting POST. Refuse to send after cancellation during the read. Unavailable and invalid allowance replies still make no store request. A missing product hint leaves the original fitting inputs unchanged.
- A waist-down store photo could stretch the gap between the legs across the jeans on the avatar. Sample a smaller panel inside a thigh on long pants when a pose is unavailable. Keep the existing pose-based locations, skirts, shorts and other garments. Six placement tests failed before the adjustment. All 28 focused controls passed after the two changes.

## 2027-01-01 UTC | Reduce the store model's influence on close shirt selfies

- The same linen listing produced strong clothing scores but very low likeness and pose scores in three street trials. A competing face is one possible cause. Only on the single-top Pruna route after confirmation, use the existing on-device pose reader on the public Shopify image. The optional hint contains a bounded top edge and the public image digest. Default to the unmodified reference if the product is unavailable, has changed or lacks one clear pose.
- For a tightly framed shopper only, the Worker can trim the seller image above the collar. A face low in a wide scene does not qualify. Leave curated references, ordinary FLUX, the shopper and all product and output checks alone. No new AI call in a fitting. A public image read may add latency.
- Three initial tests and a separate distant-face control failed before their fixes. At 384 by 740, the real browser and Worker fetched identical 27,824-byte linen images. The Cloudflare head reader and the actual preparation function selected 448 by 510 for the street photo, removing the store model's eyes and nose while keeping the jaw and collar. The indoor photo retained the full 340 by 510 reference. The Cloudflare-only button sent no hint and triggered no extra product read. These two checks stopped before image generation. Acceptance and actual likeness gains are unmeasured.

## 2027-01-01 UTC | Offer dedicated shirt fitting first and stop buying a redraw on a Pruna pose miss

- The prominent solo action always took the general editor path. For one selected top, show the sharing notice and Pruna action first, with Cloudflare only labeled on the separate solo button. No photo goes to Pruna without that specific choice and server eligibility checks. Other items keep their usual flow.
- A failed Pruna pose check now withholds the draft and goes directly to review, comparison and avatar. Keep corrective garment retries, all safety checks and the original thresholds. Record the editor and a fixed check label alongside existing attempt timing, never the photo, prompt, link or score. The two historical jobs that ended at a FLUX pose check do not identify which check rejected their first drafts.
- Three reproductions failed before this change. All 63 focused tests passed after it. At 384 by 740 in Chromium with a real portrait and intercepted responses, only the specialist button requested sharing, a pose failure offered the local choices, and three reopens triggered no new fitting. No new live quality claim.

## 2027-01-01 UTC | Keep exact My fit measurements on the device for recommendations and chat

- Saving a profile or reopening My fit sent the saved numbers to the recommendations service. Similar items and stylist messages also included the saved profile. The phone now runs the same fit calculation used by the Worker and sends only the six validated matching categories. Keep exact values locally for the avatar, edits and checks for changes in other tabs. Message text is unchanged.
- Accept previous app versions on the three existing routes. A category summary mixed with raw measurements is invalid. No new storage or change to the account profile routes. My fit and the privacy page explain what goes to Vesta.
- Five checks reproduced the problem before the fix. Twenty-four focused checks passed with category-only requests, comparable responses, rejection of mixed input, stale-tab protection and legacy clients. In a fresh phone-sized browser, saving then reopening restored all four test numbers. Both picks requests contained categories only.

## 2027-01-01 UTC | Check a visitor’s remaining allowance before uploading a fitting photo

- A visitor who had used all fitting turns could send a photo only to learn that the request could not start. After confirmation, read the current visitor, network, address and site counters without sending the photo, item or measurements. The response contains only a boolean and cannot be cached. A missing or invalid reply leaves the image in the browser. This is an early refusal check only. An available answer cannot guarantee the chosen editor will fit the allowance or override the existing checks on the POST.
- Preserve the first quality explanation if another draw cannot be funded. When the allowance stops the request, offer on-device comparison and the approximate avatar for supported items. Do not prompt to resend the same photo. No new model requests, user records or changes to prices or limits.
- Thirteen scripted cases failed before the corresponding fixes. Sixty focused checks passed. At 384 by 740, a simulated unavailable or cacheable answer prevented the fitting POST. A funded control took one POST and three local reopens. A simulated failed pose check followed by a refused reservation retained the pose explanation. Five independent rechecks of a previously approved real preview agreed on face and pose scores. They cannot identify the reason for a different discarded preview.

## 2027-01-01 UTC | Keep the cropped camera shirt sample inside the fabric

- On a live store listing, stretching the edge of a swatch put a brown patch on the shoulder of a pale shirt. A regression test reproduced sampling too close to the edge. Read a smaller area inside the shirt front, away from the neckline, edge and button strip. Preserve the existing jacket sample. Sample once per piece and reuse it across frames.
- Five selfie checks passed locally. A real portrait used as a simulated camera at 384 by 740 showed a clean shoulder after this change. A gap near the upper arm remained. The color sketch is optional and approximate. A plain snapshot still goes through review before any fitting upload.

## 2027-01-01 UTC | Check the response before the first fitting display

- Eight simulated replies reached the first display even though they arrived as a partial transfer, had a review flag or a conflicting editor, lacked consent for Pruna, used an unsupported media type, followed a redirect or had no image bytes. One more check found that a response without no-store could get a shortcut. This was a browser contract test, with no evidence of a live incident.
- The browser refuses a redirect on the fitting upload. Require a complete 200 JPEG or PNG response with no review flag or conflicting editor before creating a temporary address. Reuse requires an explicit no-store directive and complete item and editor information. Preserve valid older replies and the existing warning when the Worker includes fewer pieces than requested.
- All nine new cases failed before the fix. The 13 focused tests passed afterward. There is no automatic resend, storage or new AI call.

## 2027-01-01 UTC | Require a confirmed single shopper before drawing and after reviewing a crop

- A missing person count on input could allow a fitting. A cropped jacket could pass when the second inspection counted multiple people, nobody, an uncertain number, or gave no count. Five scripted cases reproduced those gaps. They do not establish that a real customer saw such a result.
- Require one person on the existing input inspection. When a crop is reviewed again, a missing or conflicting count withholds the preview without paying for a second draw. Keep the existing checks on identity, framing, clothing, age and coverage. No new calls or storage.
- The nine count checks and eleven related checks passed locally. Positive test fixtures now return an explicit count.

## 2027-01-01 UTC | Retrieve signed fitting results in the deployed Worker runtime

- A public fitting returned 503 after the Pruna call. The previous private trials used Node for signed retrieval. Running the same download function under workerd with Vesta's compatibility settings reproduced an unsupported redirect mode before any outbound request. Node accepted that mode.
- Use manual redirect handling and require a complete HTTP 200 response from the original trusted host. Reject redirects, partial responses and errors. Preserve no-store, the byte limit, the JPEG check, review and one charge per dispatch.
- Eight regression cases failed before the change. With the same Worker runtime and a local response fixture, a complete file now takes one fetch. Partial, redirect, forbidden and server-error responses stop without a follow-up request. This checks delivery independently from garment quality.

## 2027-01-01 UTC | Verify a button-down collar on an opt-in shirt fitting

- The two previously accepted street previews missed the store shirt's collar buttons. Use the existing two separate construction inspections to look at both collar points as well as the pockets. Require both buttons in the edit if the store image visibly has both. A partial view of the store collar is insufficient evidence to request a pair. No untrusted evidence text enters a generation prompt. Stop on a collar mismatch without buying a retry. A retry for other reasons must still match the original.
- Long inspection answers sometimes hit the output limit. Use zero temperature and a short JSON example for only these readings. Two repeated sets of nine private inspections matched the relevant product and preview details with no truncated answers. The test used the existing 160-token ceiling and no extra model call per inspection.
- Six new single-draw trials on the same folded Oxford produced one result with visible buttons. Four attempts failed the collar check, one failed the pocket check. The accepted result still had a possible cuff at the frame edge. This is a more selective check. Reliability, sleeve position, fit and garment accuracy remain open.

## 2027-01-01 UTC | Confirm the purpose of a close portrait

- Chat previously offered only the clothing action for a face with no detected pose. Show the two existing styling choices for one detected face or one body. Keep the group exclusion and fitting checks separate. If both detectors miss, require confirmation that this specific file shows clothing only and contains no people or faces.
- Eleven routing checks reproduced the gap and passed after the change. In an offline 384 by 740 browser test using a real cropped portrait the detector reported one face and zero poses. Both styling choices appeared and cancelling made zero posts. Chromium and WebKit also verified that clothing-only submissions leave saved and current shopper photos alone.

## 2027-01-01 UTC | Reopen an approved fitting without another paid edit

- Add View last try-on when the current tab still has the same unsaved photo and exactly the same items in order. Retain at most one complete, checked preview in tab memory for ten minutes. Changing the current photo, saving it or leaving the page clears the shortcut. Never reuse consent, send another upload or renew the timer on playback.
- A late response after the page was hidden could recreate a cleared shortcut. Invalidate pending saves when clearing the preview. Require a complete successful response, the correct list of items, a permitted editor and a JPEG or PNG for replay. Old or partial responses have no shortcut.
- With one approved image replayed in a 384 by 740 test, three local reopens required one initial request and no additional fitting requests. In separate real model comparisons the three matching indoor Pruna attempts passed and the three matching street attempts failed. The model remains opt-in. No cross-shopper storage or change to review thresholds.

## 2027-01-01 UTC | Reject invented shirt pockets

- A new Pruna output added a pocket to the plain white store shirt despite passing the visual comparison. In a private trial, reviewing each shirt separately distinguished that invented pocket from the store photo and three other previews. A side-by-side reader sometimes placed a pocket on the wrong shirt.
- On eligible Pruna requests count visible chest pockets from the store image before dispatch. Use only the validated count in the editing instructions. Check the finished preview independently before showing it, including any FLUX retry. Stop if a count cannot be verified. This checks one construction detail. Sleeve position, drape and sizing remain approximate.

## 2027-01-01 UTC | Check shirt previews against the shopper's actual framing

- A patterned top with a visible front could include the seller's model in the shopper review. Compare only the original and the edited photo when checking the shopper. Compare the garment separately. A photo ending above the hips must still show one person with no invented hips or feet. Keep the original eligibility criteria and quality thresholds.
- Distinguish shoulder joints from seams and shirt trim from personal accessories. Review hands only where visible. Masking a seller's face on retry now preserves the original garment and framing instructions. Two real indoor previews retained their pose and clothing scores above the required level. An intentionally mismatched photo failed both checks despite a high shirt match. These were repeat reviews of existing previews.
- Withhold a Pruna reply that repeats the input pixels or changes the requested dimensions. Stop on explicit failures or refusals in either editor's response before fetching or reviewing the image, even if an image field is present. Keep the charge for a dispatched request.

## 2027-01-01 UTC | Photo confirmation on a phone

- Show the optional provider and its retention period before the Pruna button. At 384 by 740 the action was visible while the explanation was still below the fold.

## 2027-01-01 UTC | Optional Pruna AI shirt fitting and plain camera view

- Offer Try with Pruna AI for a single top at photo confirmation. The choice is opt-in, must be renewed when a failed submission is resubmitted, and never grants access to a whole detected group. Explain temporary processing by providers and link to the terms. Standard photo requests still use Workers AI.
- Only after the original checks, one approved adult photo and one eligible shirt can use [P-Image Try-On](https://developers.cloudflare.com/ai/models/pruna/p-image-try-on/). Reserve $0.031 plus review allowance. Accept only a bounded image response or its signed Cloudflare output, without redirecting or exposing the address. Keep every review and at most two generations including any regular retry.
- Include the Pruna terms link in the privacy page keyboard navigation check.
- Start the camera with a clean view for an AI snapshot. Live color sketches are optional. No sketch goes into the snapshot. The camera can start even if the store swatch is unavailable.
- A private Pruna result passed on a real indoor photo, then a repeat failed. Other shots stopped at the person and shirt checks before editing. A successful local selection or a positive product score is insufficient evidence of a usable fitting.

## 2027-01-01 UTC | Group photos and the prepaid Cloudflare account

- Count faces as well as bodies locally. When a close selfie hides a body, try a second scan in disjoint regions, require a unique person in each and verify the masked portrait before offering it. The group does not go to the fitting service. An overlapping pair may still need a different shot. License the unchanged [Google short-range model](https://developers.google.com/edge/mediapipe/solutions/vision/face_detector/web_js) alongside the model in the app.
- Use the dedicated vesta gateway for prepaid Workers AI with caching and request logging off. Use the gateway header for FLUX because the binding rejects a multipart stream with its JSON gateway option. Check the actual returned image type and dimensions before accepting the final crop. Keep all quality and adult checks.
- With owner authorization to increase the previous limit, cap estimated AI use at $3 per UTC day and stop new image work at $2.40 or earlier if the review reservation cannot fit. Keep visitor limits. Extra credit purchases and automatic top-ups remain outside the app.

## 2027-01-01 UTC | A local camera preview for shoulders-up photos

- Use both visible shoulders, face position and the actual silhouette to sketch a top or jacket when the hips are below the frame. Never infer a whole outfit from a headshot. Keep the full-body rules for other pieces.
- Anchor a cropped snapshot in the visible chest when hidden hip estimates would place it outside the picture. Leave obscured and incomplete subjects blocked. Do not change the separate upload confirmation or AI checks.
- Two real photos used as local simulated video both produced a shirt overlay and a separate snapshot review without an upload. These are rough sketches. A physical phone and motion in poor lighting still need testing.

## 2027-01-01 UTC | Cropped photos with a plain shirt

- Permit a visible neckline and unobstructed upper chest for one plain shirt when the waist is out of frame. Independently inspect the person and the garment. Keep the full-front requirement for unclear or patterned products and the existing dedicated checks for chest details.
- Use Klein 9B first for this case only. Review the skin and foreground separately, check visible limbs and posture, and reject added lower bodies. Preserve the existing consent, adult, coverage, identity, clothing and budget limits. Give feedback about the shoulders when the pose changes.
- Offer an approximate local avatar for supported clothing when the shirt front is unclear. Opening the sketch sends no second photo.
- A real, consented indoor portrait passed once with white linen during development. Other trials on real photos failed, including changes in pose, skin appearance or unrelated clothing, and a provider refusal. This is still experimental. No external try-on vendor is enabled.

## 2027-01-01 UTC | Isolated framing and a route around a failed preview

- Start a selected portrait on opaque neutral pixels, include space for sleeves and preserve the lower edge of cropped photos. Recheck the isolated person on the device before offering the separate confirmation. Keep the original group out of fitting requests. Local detection can miss or merge people, especially if they overlap.
- Offer a My Fit avatar beside a reviewable photo failure for supported clothing. Use the same selected items, show sample values where measurements are missing and keep review available. Opening or closing this sketch cannot trigger another upload.
- Two fictional people in one image could each be isolated. Some real Workers AI trials of the white shirt on the second person passed. Others were withheld, including results with insufficient skin or pose confidence. Navy chinos on a shopper holding a stick also remained unreliable. A larger editor and experimental pixel blending did not show consistent gains in these trials. Keep the existing model order, acceptance thresholds and review budget.

## 2027-01-01 UTC | Local portrait choices, live sleeves and trousers

- Only Try On offers individual previews after a group is detected. Use the checked isolated image as the button and the review source. Open a new solo review, require explicit consent again and discard the original on exit. Keep group actions off the main screen, chat and My Fit. Ambiguous or overlapping people may be missing and require a solo photo.
- Follow visible shoulder, elbow and wrist positions for camera sleeves. Skip unseen joints. Live sketches remain approximate.
- An ordinary pair of navy chinos failed the skin check on a fictional shopper. As for shirts, exclude the seller's model from shopper review and verify the exact garment separately. Preserve all existing thresholds and the two-drawing bound. Keep swimwear and multi-piece review unchanged.

## 2027-01-01 UTC | Shop, fitting options and AI spending

- Make Shop the installed web app start page. Open the existing stylist from Ask my stylist, including early taps. Keep direct search, the separate photo shortcut, Saved and Build a look.
- Replace person selection with an on-device check and review for a solo photo. Ask for a new photo if several people are detected. Keep the confirmation step for saved photos and camera snapshots. Explain processing, optional device storage and protection from retailer access.
- Offer an illustrated My Fit avatar and local camera sketch. Sample product photos using the bundled pose detector where possible. Show sample measurements when missing and mark unsupported pieces as photo only. These are rough visual guides. They cannot check sizing or reproduce prints exactly. Stop media tracks on exit, page hide and canceled permission requests.
- For an individual non-swim shirt, judge the shopper and generated result separately from the product and generated result. Keep all existing thresholds. After a coverage failure, ask for a closed, opaque shirt on the already budgeted retry. Withhold unsafe or unverified results.
- Set the app's daily Workers AI spending limit and the release check to $2. This covers the app's AI meter. Cloudflare bills other services separately.

## 2026-12-31 | Traditional shirts, solo photo recovery and garment review

A correction to traditional Russian clothing produced a Ukrainian listing. The catalog also returned flags and a fabric sample. Separate seller evidence from the photo check. Search by garment name, reject contrary tradition labels and retain the latest size, audience and price refinements. Check three fixed RusClothing pages for US prices, size charges, availability and reviewed photos. Show starting prices and mark a shirt-only outfit incomplete. Recheck the selected offer and photo content before drawing.

A disputed count used to strand the shopper. Offer local person selection and require another explicit review. Distinguish a blocked front from multiple people. For verified chest designs, check the neckline and full motif independently. Start detailed fabrics on FLUX.2 Klein 9B. For a clearly separable solid shirt inside a jacket, edit only its visible fabric. Compare the shopper and the garment separately, including waist-up shots. Check skin and foreground objects alongside identity, coverage, age and proportions. Preserve the existing limits and stop after two drawings.

Synthetic trials caught a shadow missed beneath a foreground object and a waist-up shot being compared with the store model. Use local fabric coverage to soften the inside edge without spreading an isolated dark pixel in a cross. Rendering remains approximate, including trim, seams and occluded edges. Model review can refuse a usable photo. No personal photo or listing is included in the test suite.

## 2026-12-30 | Conversational follow-ups and clarification

The synthetic 22-case replay exposed recipient-last wording, introductions, hoodies and a missing fit qualifier. Keep the original request for a single confirmed item. Clarify a number that could be an age, a range, a regional label or an ambiguous product. The replay concerns routing only. It cannot measure inventory, model accuracy, fit or purchase conversion.

Nine older checks failed during the first integration. Keep the existing letter-size query, neutral recommendations, photo ranking and repeat exclusions intact. Repeat the independent suites at the exact release tree.

## 2026-12-30 | Keep the jacket when the shopper changes who it is for

“Sick leather jacket” followed by “for a man, size 34” sent “size 34 shirt” to the store in a failing guest replay. A stale plan searched for a dress. A generic jacket lookup also returned mostly the seller’s default XS or S, and exact string matching lost 34 in and UK XS | EU 44 | US 34.

Use the single garment the shopper asked for, remove casual praise, carry its material, color, cut and price bounds forward, and replace the audience and size. Search the catalog for the requested size under the correct department. Check title, seller option, price, stock flags, photo and link together. A previously shown item can return for its correct size. Leave out contrary departments, accessories, explicit synthetic substitutes, other size axes and unconfirmed variants.

A chest label is seller evidence. No US size is inferred from EU 44 or XS. Keep the original label. Ask about the chest measurement if a numeric size cannot be confirmed. Preserve the shopper’s earlier terms across a failed correction.

The initial three API and conversation regressions failed first. Both plan modes passed the correction, one-message, stale price, variant and empty-result cases. Two-turn store replay returned a priced biker jacket and bomber with seller sizes, images and links. No customer account or photo was used.


## 2026-12-30 | Respect deleted photos and keep shopping after an empty search

A saved fitting photo survived in tab memory after another tab deleted it. On reopen read the device copy before offering another review. Preserve photos deliberately kept only for this session. Check removal on reopen, offline retry, cancellation and replacement with synthetic data.

A size 9 boot request admitted sandals. Reject conflicting footwear names on sized boot requests while keeping model-only listings and the existing seller, stock and price checks. When a plain description such as black leather boots returns nothing, offer Search boots. Only the shopper can start that wider search. Keep the original request in Back and never suggest dropping an explicit size, budget or exclusion.

## 2026-12-30 | Preserve the outfit and let the shopper compare original photos

Two published shirt requests failed. One changed other clothing. A single covered top now directs the editor to the upper garment only. The existing second attempt specifies which lower details must stay fixed. Both attempts use the original person and product for judgment. The coverage, identity, eligibility and detail thresholds, two-drawing ceiling and allowance are unchanged. Model effectiveness needs a fresh controlled photo trial.

After a reviewable quality error, the shopper can compare the submitted photo beside one original product at a time, switch products, then dismiss the comparison or review before another request. No rejected image is displayed. No upload or second generation is triggered by comparing. Selection errors, unavailable services, access denials and offline recovery keep their own controls.

## 2026-12-30 | Recover a size or price search in one tap

A requested size missing from every offer could leave a shopper with zero results and a hidden reset. The shop now checks which filter change actually returns an offer. You can expand sizes or lift the price cap while keeping the other filter, the ordering and the query. Results use the same listing and variant rules as the cards, without another store request. Reset restores the requested size.

## 2026-12-28 | Distinguish replacement parts from garment details

Check repair and replacement wording on both sides of a button or zipper. A jacket with embroidered patches remains eligible. A patch sold for a jacket or a repair kit stays out. Direct catalog tests exercise both size phrasings, seller order and missing inventory.

## 2026-12-28 | Compare and revise in Ask

Price comparisons open locally on the latest eligible result. Exact repeated offers appear once, different colors and sellers keep their own rows, and unknown or mixed prices suppress the comparison. Edit my search returns the earlier text to an empty composer. A late idea from another department keeps its own focus target. Missing labels and rapid offline taps have regression coverage. The app retains its six-answer history window for requests. Test with chat_compare.py, style_starts.py and ask_recovery.py using offline replies in Chromium and WebKit.
## 2026-12-28 | Require the requested garment on a sized search

A different product in the right size could end a search on page one. Direct searches for jackets, jeans, dresses and coats now keep the garment check with and without a size label. A repair patch, a belt sold for jeans, a dress shirt or a hanger cannot replace the requested item. Keep patch pockets, cap sleeves and included belts eligible. The existing two-page limit and exact offer checks remain in place.

## 2026-12-28 | Keep Saved edits intact while an outfit is being written

A slow device could accept a new name or remove a piece, then silently undo that change when the earlier write finished. Lock those controls during the write and announce progress. After confirmation, deletion no longer offers a working Cancel button. A failed write keeps the editable draft and a failed deletion requires fresh confirmation. The headless slow_looks.py test holds and aborts real local transactions in Chromium and WebKit.

## 2026-12-28 | Honor standalone Stop and Cancel

Recognize the command as a complete clause before photo checks, planning or catalog search. Keep product terms like “stop sign print shirt” searchable. Offline regressions cover both plain text and an attachment marker.

## 2026-12-28 | Keep search cancellations and short corrections in context

Stop before planning on standalone cancellations. Ask once for a missing size or color and carry the previous garment, budget and other option through a short correction. Compare two listed prices locally, including a reversed price assumption. Keep “dress up to $50” distinct from “dress up for dinner” so the price filter retains the product checks. Covered by the offline chat regressions.

## 2026-12-28 | Honor short corrections, exact seller options and requests to stop

Stopping a search or leaving a size or color change unfinished no longer sends the message to a planner or store. Questions about the difference between two prices use the listed amounts in cents. A short correction keeps the last confirmed garment and its limits. A different, explicitly requested seller color can return under the same product ID when the displayed name and variant evidence match. Asking for more still excludes that product. Offline chat tests cover both store orders, unavailable options and stale plans.

## 2026-12-28 | Respect a single apparel size on direct searches

Both direct search routes recognize a single unambiguous letter size before or after a garment. Keep the original store query and link the priced variant that matches the size, color and budget. Leave ambiguous labels and regional hints unselected. Offline controls cover seller order, shortages, mixed inventory and later pages.

## 2026-12-28 | Start with an occasion and keep the shopping request editable

Ask offers three starters, hides them while a draft is in progress and waits for a send action. Both shopping preferences interleave the two existing collections. The Closet checks storage capacity in the same write transaction as each addition. Older oversized closets retain every piece locally and limit the chat payload. Fitting hides unusable seller links, related items come into view, and the store action says Save item. On touch devices the styling question stays above the disappearing suggestion button during rename.

An intercepted catalog exposed a scarf in all three opening questions through both direct endpoints. Verify sold categories for boots, jackets and jeans, including the material for leather jackets, with a bounded second page when needed. Test with a distractor, an over-budget listing and a qualifying product on either page. All builds and examples here are local.

## 2026-12-28 | Tie a backup to the fit the shopper chose to include

Another tab could replace measurements after opt-in and before preparation. Save the profile edit marker at opt-in. Check the marker and the values when preparing the copy and inside the final download transaction. A mismatch clears the choice and preview, revokes any active file URL and requires a reload and fresh opt-in. The offline two-tab phone test covers clearing, replacing and re-entering identical numbers before preparation and after preview in Chromium and WebKit.

## 2026-12-28 | Keep direct search checks when another garment is named

The store could return unrelated shirts, socks and posters when a shopper joined two pieces with the word with or added jeans or boots. Direct search now checks a recognized list of up to four garments and uses the fitting classifier for hosiery aliases. The merchant query and displayed titles stay intact. Explicit requests to skip shopping stop before the catalog. The two-piece chat planner retains its limit. Synthetic controls cover both direct routes, owned pieces, access, size, price and availability.

## 2026-12-28 | Check direct store results before declaring a shortage

Store search and the app’s direct search could accept posters, socks or an unrelated artist, or stop at the first page after every variant failed. Verify recognized shirt and hosiery requests against the full product title and seller option. When a requested piece is missing, follow one supplied cursor and keep space for both garments within ten results. Keep a useful partial page on a store error without caching the outage. No model or photo is used. Offline coverage includes both routes, seller, price, image and link from synthetic stock, child filters, price limits, cache separation and retry.

## 2026-12-28 | Recognize hyphenated hosiery titles from retail listings

A nonbreaking hyphen or typographic dash in thigh highs, stay-ups or hold-ups no longer lets a second pair bypass the fitting checks. Classification normalizes the separator locally. The displayed title and stored offer are unchanged.

## 2026-12-28 | Recognize thigh highs as another hosiery choice

Thigh highs and stay-ups now conflict before fitting inspection, in either order. Boots, high-top shoes, socks and shirts keep their own categories. Tests verify that a conflicting pair fetches no product photos and makes no model calls.

## 2026-12-28 | Offer one pair of hosiery per fitting

Stockings, stay-ups and tights share one slot in the outfit shortcut and Saved. The shortcut counts the first alternative once. Saved keeps both choices available and asks the shopper to resolve competing pieces before showing an outfit total or opening the fitting room. The service stops a conflicting request before fetching references or inspecting the shopper.

## 2026-12-28 | Keep hosiery checks for stay-ups and decorative top bands

The fitting service recognizes stocking bands, thigh-high fishnets and stay-ups as legwear. A reference to the catalog model's shoes or skirt no longer changes the selection. These pieces need the same product, visible legs, coverage and hem checks as tights. A fishnet shirt remains a shirt.

## 2026-12-28 | Identify the garment before a styling example

The picker and fitting service classify the product before wording like "styled with boots". Oxford can describe a fabric, a school or footwear. An explicit garment takes priority. Hidden fronts and incorrect prints still block the selected shirts, even if the catalog model wears shoes.

## 2026-12-28 | Check the actual swim pieces and preserve clothing under hosiery

The fitting service checks each swim reference for the selected piece or complete set. Hosiery requires visible legs and separate opaque coverage. If the original garment must stay, both its visible edge before editing and its preservation after editing need independent evidence. Vesta stops if it would have to invent bottoms or cover the hosiery with jeans. The questions share the existing photo checks. A missing answer stops the fitting.

## 2026-12-28 | Distinguish Oxford shirts from shoes

An Oxford shirt needs a visible front and a matching design. The fitting service, outfit shortcut and Saved now distinguish the fabric from footwear. A catalog model wearing shoes or a hat cannot move a known shirt out of its slot. Tests include a cropped shoe photo, hidden print, wrong design and both orders of a shirt with leather Oxfords.

## 2026-12-28 | Check the shirt color on the selected offer

A request for a black band shirt can match a tee whose seller lists Black separately from its name. Vesta keeps familiar color-bearing artist names and quoted designs together. It checks the requested color independently and ignores the artist as evidence of the shirt color when the option is missing. Tests cover alternate sellers, unavailable colors and the same searches paired with stockings.

## 2026-12-28 | Read both shopping options above the follow-up field

On a 320 by 640 phone the input area covered both boot names and sellers, and the bottom tabs clipped Add to look after saving. Compact chat spacing now gives the product details more room. On shorter phones the two secondary actions share a row when both are available. Saved uses the existing compact spacing for short phones. Touch targets, photos, product data and consent steps stay intact.

After building, run `python -B test/phone/chat_results.py`. The same fixture failed in Chromium and WebKit before the change. Both now show the prices, a listed size, an unknown size and both sellers at 320, 384, 430 and 1280 pixels. At 320 the first saved piece can be added to a look for the displayed $68. These checks use offline stores and browser viewports.

## 2026-12-28 | Match a shirt design without relying on capitalization

Shoppers often type an artist’s name in lowercase. Vesta preserves the full phrase before dropping common words or interpreting a color. It still checks a single color request and a separate color in front of the name against the selected variant. The tests use four multiword artist names and deliberately misleading alternatives across both search paths, with and without stockings.

## 2026-12-28 | Separate a design name from the garment color

Vesta keeps a quoted or title-cased multiword design such as Green Day together. A separate shirt color still filters actual variants. A tour poster graphic on a T-shirt can qualify. A paper poster, phone case, downloadable design, quilt, doll accessory or knitting pattern cannot stand in for the requested garment. Tests use controlled listings with the right item, a misleading item, or both. A product title alone cannot verify printing or live availability.

## 2026-12-28 | Compare two offers and explain missing sizes

Six of fifteen conversations failed in a separate shopper replay. Price comparisons now compute the difference in cents between two displayed listings. A waterproofing question distinguishes what the seller calls the item from what the evidence can confirm. A request to change only the color preserves the original size and price cap. If a search cannot confirm the requested size, say which size and suggest changing another filter. Two missing-size checks and fourteen comparison and correction checks failed before the changes.

## 2026-12-28 | Preserve the seller's selected color during a correction

When the product title describes the default red jeans, switching to navy needs the actual seller's navy offer in the requested size. Both search paths dropped that offer while combining chat corrections with variant selection. Pass the selected color through the garment check. The new regression tests require the exact seller, color, image, price, size and link. Try-on keeps the selected color cue when a product reference is framed more tightly.

## 2026-12-28 | Apply the same catalog checks to one shirt or one pair of stockings

Even a correct search phrase can return another artist or a pair of socks. Vesta checks single-item results when the plan agrees with the request. A cap sleeve and a patch pocket describe shirt construction. They no longer cause a shirt to be rejected as a hat or a patch.

## 2026-12-28 | Check what the store is selling before offering a shirt or hosiery

A search for a named shirt can return another artist, a plain tee or a poster. Hosiery searches sometimes include socks and sewing patterns. Vesta checks the product title for the requested garment and the distinctive words in the shirt request before ranking or choosing pieces. It treats accented and unaccented spellings alike and keeps the matching piece if only one is available. Tests include mixed stock in both orders and a simulated reviewer giving every item a high score. This checks listing relevance. Artwork, actual stock and the finished fitting still require separate verification.

## 2026-12-28 | Show the selected color beside the catalog name

A store can name a product “Blue jeans” and sell red jeans under that name. Vesta keeps the catalog title and displays the selected offer’s color separately in Shop, results, detail, Saved and fitting. Choosing a different size updates the color with the seller, price, photo and link. An older item without a color stays unlabelled. Backups preserve the selected option and a different color cannot silently replace a saved choice. Color options require a photo attached to the variant. Fitting uses a fixed color vocabulary and takes the exact shade from that reference. Local tests cover both price orders, conflicting names, unknown colors and synthetic fitting requests. Actual retailer stock and visual fidelity need separate checks.

## 2026-12-28 | Match the actual seller’s color and size

Two sellers can offer the same listed size in different colors. Vesta checks the requested and excluded colors on each variant before comparing prices. It keeps the winning seller, image, link and listed size together. A product gallery shared across colors cannot replace the requested variant’s missing image.

## 2026-12-28 | Respect the shopper’s list and price limits

Vesta separates items already owned from new purchases before splitting a list. Advice-only requests skip store searches. Vesta uses the stated garment and question to give offline guidance on care, measuring, sizing and styling. A restriction on expensive products or an excluded color still allows matching products. When keeping a piece from the last answer, the quoted price can distinguish two similar listings. An unclear match asks for a name or color before calculating the remaining budget.
## 2026-12-27 | Cloud chat and virtual fitting candidate

| Change | Reason and evidence |
|---|---|
| Use one DeepSeek ID and a different backup for text and photos | The prior names can resolve to the same model. The old first text fallback required a hold larger than a guest's allowance. Normalize the alias, use GPT-OSS 120B for text and Qwen 3.8 27B for photos, and check the list during release. Server tests cover the original list, unavailable models, guest limits and usage accounting. Synthetic Cloudflare calls returned a shopping result through each text route with a simulated catalog. |
| Answer questions about the displayed listings | Use the displayed prices and size labels for clear follow-ups. Do not infer fit or current stock. The phone includes size labels for clear size questions. Tests cover missing evidence, ties, sizes, price comparisons and no provider calls. |
| Keep a single garment and its limits through corrections | A short correction could lose the item or return the wrong size link. Carry the item's constraints through follow-ups in both search paths. Revisit a product when the size changes and require a priced offer for explicit or inherited sizes. Tests cover stale model guesses, follow-up questions, unavailable variants, repeat requests and price caps. |
| Show more of the garment to the renderer | Trim only broad white margins around eligible individual references. For an isolated print or hosiery miss, use the existing retry with a closer 4B view when possible. Keep original evidence for every check. Tests cover pale fabric, sparse prints, ambiguous backgrounds, layer order, failures and reservations. |
| Check visible legs and space for hosiery separately | A general visibility question missed both full-length shorts examples in a synthetic comparison. Require both checks at 0.90 in the existing inspection call. Four failing regression cases cover the boundary, disagreement and a missing answer. Closed coats, covered legs and crops remain subject to the same protections. |

This candidate keeps the daily ceiling and photo handling unchanged. Passing synthetic checks does not establish accuracy on a customer's photo.

## 2026-12-27 | Stop a blocked model response before reading its answer

A provider refusal could trigger a second model or deliver valid-looking JSON alongside a filter notice. Check provider status and refusal fields before reading the answer. Stop after a refusal, shared quota or uncertain accounting write. A usable answer can still survive a failed refund with the original hold. Valid reported usage is settled once, including filtered responses. A busy model or a confirmed malformed answer can still use an alternate within the existing limits. Local synthetic tests reproduced the failures with text and a placeholder in both model orders. The focused provider, expense and vision suites passed 153 checks. No change to model names, prices or limits.

Anisa's original is untouched: `AnisaAl/vesta-ai-copy`, and the `main` branch here. Everything below is on
branch `vesta-cloud`, folder `vesta/`. Each line has a commit behind it: `git log -- vesta`.






## 2026-12-27 | Check the original review time at the final photo send

Synthetic cross-tab QA advanced the clock across 12 hours during the last IndexedDB read. Both automatic first send and an intentional manual retry still sent a marker after expiry, in both offline mobile engines. The original timestamp now travels only as a local argument. Recheck it after encoding the request immediately before fetch. Missing, future and expired times stop dispatch and require a fresh review. The failed question retains the words and discards the attachment. No cap, consent, model or store access changed. Red and green in test/server.test.ts. No real media.

## 2026-12-27 | A busy upload cannot become an automatic recovery

Two offline tabs loaded one approved synthetic marker. If the first was interrupted, the second tab could send a photo again after the coordination lock ended. Both Chromium and WebKit reproduced this issue. The observing page now discards its file and wardrobe reference, marks the local question as needing new review and leaves the owner's durable record alone. Only text may remain eligible for automatic recovery. A shopper must select the source again in the observing tab. The interrupted owner still has its deliberate, time-limited retry. Unit evidence in test/server.test.ts. Never include real photo content in the replay.

## 2026-12-27 | Stay recoverable while another tab owns the reply

When a browser without Web Locks lost an active tab, the next tab treated a live lease as a completed answer. Keep a local waiting row without rewriting the shared queue. The normal online, periodic and explicit retry paths recheck ownership. An automatic text retry stays rules-only. A finished receipt still prevents repeat sends. Headless held-result, owner termination and profile conflict probes are local to the candidate. No automatic photo recovery after expiry.

## 2026-12-27 | Respect both a named garment cap and an outfit ceiling

Two stated limits previously erased the shared cap. A single explicit final total is recognized separately from a qualified earlier piece price. Filter the added item at its own price first and check the final total after ranking. Keeping a $20 shirt leaves $54 of $74 even when the boots alone allow $59. Red 48/66 targeted, green 339/339 discovery controls with no, aligned and incomplete plan in test/discovery.test.ts. Offline USD listings, treatment of other currencies unchanged.

## 2026-12-27 | A question has one live owner through saving

Six of eight controlled, offline three-tab recoveries duplicated the request when an automatic or manual attempt overlapped a held response. Hold the same browser lock for the random question ID across every attempt and answer write, release on close and bound the older-browser lease. A competing tab does not rewrite the outbox. Recheck age even for deliberate resends of an interrupted photo. Stamp measurement edits locally to invalidate delayed answers after clearing and re-entering identical values. Hide measurements and the measuring action after a form conflict. Preserve temporary edits only in local form state. Offline regression in test/server.test.ts and CPU headless cross-tab probes. No personal pictures.

## 2026-12-27 | A comma before a total is not another garment

Offline review with an independent simulated store found that only the planning path respected the hosiery limit. The rules path applied it to boots too. Suppress inherited per-row bounds in the fallback, keep whole-look accounting and intersect explicit caps. Red 8/20 before, green 20/20 after including $74 exact, $73 refused, incomplete and aligned plans and local fallback.

## 2026-12-27 | Apply a price ceiling only to its own named garment

A list containing stockings under $20 incorrectly limited the boot search to $20. The grouped assertion failed too because a valid plan can propose leather boots in both text and photo mode. Keep the shirt, stockings and boots routing controls. New inventory at $15 and $59 distinguishes the limits in both orders. Six focused failures before, two more with a $21 synthetic stocking, 23 selected controls green after correcting that fixture. test/discovery.test.ts retains the direct list cases in the full suite.

## 2026-12-27 | A shopping list and a styling reference need different tests

A planner offering only boots lost the shirt or stockings. The earlier routing tests required that loss. Keep the boots-only plan control for shoppers who want boots to coordinate with clothes they already have. Check both requested rows for direct pairs with and without simulated photo intent, keep the limit on the correct garment and disclose an unavailable first item. Eight discovery tests failed before the correction. No customer media or live inventory involved.

## 2026-12-27 | Stop an older tab sending or restoring cleared measurements

An independent two-tab offline check found that chat, retry, similar items and My fit could send old numbers, and an old form could put them back. Compare the current private record in the same transaction as the final permission read. A chat with obsolete context sends no fit. A recovered message cannot automatically add a replacement profile. Fit and Similar check before and after their request. An obsolete editor must reload before saving. A changed record cannot be known to a request already sent.

A second tab could send an interrupted text after another tab had already saved the answer. Claim each automatic retry, record completion with the saved turn and prevent stale outbox writes. Receipts carry only random identifiers and time, pruned on the next answer after the queue lifetime. Keep the photo expiry and deletion checks. Synthetic regressions in test/server.test.ts. Real hardware and release still need acceptance.

## 2026-12-27 | Keep the requested set and select the correct size before pricing

Explicit tops, bags and footwear can be separate purchases. A second requested product could disappear or an excluded third product could enter the preview or total. Interpret exclusions before separating search rows. Check both alternate wording and product titles. For an outfit around a dress with one excluded accessory group, retain a permitted complementary row. Check mixed, missing and fallback plans in test/discovery.test.ts.

A size filter after selecting a seller could present M when XL was wanted. Carry the requested size into offer selection before picking a price, link and image even when the proposed searches include another product. New positives verify seller and link in both source orders. Known missing, unavailable and over-cap XL records stay out of the result. Synthetic listing evidence only.

## 2026-12-27 | Interpret shopping scope before using the plan

An exclusive item request can start or end with the restriction. Strip the scope cue, polite ending and accessory exclusions only for a known standalone request. Keep the garment qualifiers. Preserve actual accompanying rows for a stated outfit when the planner classification disagrees. Red evidence in scope-red.log, 216 focused checks passed after corrections. This remains a limited English grammar.

## 2026-12-27 | Keep the selected price and requested color in follow-ups

A polite prefix ignored the retained price. A separate add-on ceiling disappeared beside a total. A second planner label could introduce the wrong jacket. Apply the smaller cap on a single added garment and check required colors across rows. Keep a matching plan label for one garment and test the jacket-only catalog as a negative control for a red dress. A planner could also append shoes and a bag after an explicit one-item request or put a jacket in a dress row. Separate one-item phrasing from an outfit and constrain the requested row even in an extended plan. Targeted failures and recovery in test/discovery.test.ts and test/server.test.ts. Exact variant identity remains a separate check.

## 2026-12-27 | Preserve references and category synonyms

Two existing offline tests turned red after explicit query matching. A coordinating coat was mistaken for a second request before the shopper could see shirts. Bomber listings with no literal jacket noun lost the recorded sizes. Classify the requested phrase before the styling reference and recognize bomber jackets while still requiring the selected color. Retain the grouping control in test/server.test.ts.

## 2026-12-27 | Align the discovery and fitting listing checks

An ambiguous bikini listing could be returned for a full set and then blocked at fitting. Require the same explicit contents for search results and fitting, including when a top mentions separately sold matching bottoms. A product title is insufficient to verify opacity. Keep the product inspection. Test explicit terms, department and size in test/discovery.test.ts.

## 2026-12-27 | Exact selection for opaque swim replacements

The two selected references previously followed the shirt path. A fastened coat blocked a complete outfit and a generic match could hide a substituted half. The fitting now maps both halves to their original images, requests no extra layers and verifies each component and the independent body comparison. A single half keeps the other garment. Unclear contents and duplicate slots stop before model inspection. Ask suppresses a conflicting shortcut in either order. The adult, identity, opacity, consent, moderation and spending gates still apply.

An independent challenge also showed that single swim garments and jeans lacked the pose question. Request it for every preview, retaining full-outfit side-by-side review. Synthetic regression evidence in test/tryon-quality.test.ts and test/swim.test.ts. True photo quality and media permission remain open.

## 2026-12-27 | Older Saved size labels

| Shopper problem | Change | Evidence |
|---|---|---|
| Reopening an older save could show a size taken from another photo or seller. | Keep the original record. Show “Check size at store” for a lone size without a matching listing. Shop passes an explicit size with a resolved offer. A shopper can remove the old piece and save a confirmed replacement. | Three initial failures on 3fbf7ea. The focused tests replayed save and fitting, a reload, a file round trip, stale removal and server-rendered cards, details and photo review. A conflicting key test added two more failures before the final 24 checks passed offline. |


## 2026-12-27 | Seller and variant identity in Saved

| Shopper problem | Change | Evidence |
|---|---|---|
| A sign-in handoff discarded store IDs. A stale card could remove a different offer with identical visible details. | Validate the optional catalog identifiers and retain them for save, fitting and backup. Compare both IDs along with the visible offer. Keep existing exact outfit keys byte for byte when neither ID is known. | Four failures on ccc55ba. All 19 focused checks passed offline including guest scope, malformed identifiers, stale removal, legacy saved entries and conflicting outfit imports. |


## 2026-12-27 | Product pages shared by several variants

| Shopper problem | Change | Evidence |
|---|---|---|
| The first photo could show size M even though selecting M changed the image or seller at the same price and URL. | Keep the catalog variant, seller IDs and featured size together through local filtering. For older results compare the photo and seller as well as the link and price. Leave ambiguous labels unset until a size is chosen. | Five synthetic cases failed on d123111. A sixth caught a price-only filter picking one size from a shared offer. All six and forty existing size checks passed offline with the actual storefront script and Worker conversion. Retailer inventory was simulated. |

## 2026-12-27 | Interrupted text chat

| Shopper problem | Change | Evidence |
|---|---|---|
| Try now could request AI again after promising to retry without it. | Preserve the attempt count when waking the queue. An offline draft gets its first full send. Interrupted text retries use rules. | In offline Chromium, two simulated connection resets reproduced three full requests before the fix. Afterward only the first request allowed AI. All five Ask recovery scenarios and both server retry checks passed locally. |

## 2026-12-27 | Fitting recovery after exclusions

| Shopper problem | Change | Evidence |
|---|---|---|
| The second item sent could be third in the list. A completely unavailable look asked to remove the last required piece. | Return submitted positions, map to the confirmed rows on the device, distinguish sizes, focus the explanation and offer a way back. Keep every choice until edited. | Ten failures on e87e388 across Chromium and WebKit. Focused tests replay omission, cancellation, editing and user-confirmed send counts. |
| Permission for extra coverage could follow a change of person. | Clear the choice before cropping a different person or leaving the solo review. | Both person-to-person and solo-to-picker controls. |

## 2026-12-27 | Swim separates in a fitting

| Shopper problem | Change | Evidence |
|---|---|---|
| Two swimwear rows could lose the bottoms when a seller mentioned a matching top, or select two entire swimsuits together. | Select by the listing’s explicit contents. A full suit takes both slots. Keep alternatives in their original rows and leave ambiguous listings out of the combined shortcut. | The old shortcut picked only the top and sandals. The fixed selection kept the bottoms in both orders. Offline checks cover 34 title cases and combined selections. Clothing safety and actual merchandise match still require separate review. |


## 2026-12-27 | Product references and extra clothing

| Shopper problem | Change | Evidence |
|---|---|---|
| A saved department, a recipient or an outfit suggestion could displace a requested dress or swimsuit. A bikini could become four unrelated store searches. | Follow the current shopping department on each named piece. Search across departments when unspecified. Preserve selected separates, distinguish complete swim listings from tops, bottoms and cover-ups, and apply each stated size and price before ranking. | Initial offline matrix failed 22 of 24. Later challenges caught six natural language failures, substitutes and conflicting prices. All 65 focused cases and 33 existing controls passed using synthetic listings and simulated or unavailable planning. No physical fit, live stock or visual result established. |
| One unavailable catalog photo still triggered paid inspection of the shopper and remaining pieces. | Report all unavailable reference numbers before any provider call. Leave the other products unevaluated until a new selection is confirmed. | Six failing cases on c613308. Worker tests check positions, zero AI and zero renders for individual, mixed and complete download failures. |
| Older clients could omit the extra clothing decision and receive an unselected basic layer. | Only an explicit yes permits additional coverage. Maintain every opacity and age check. | Missing or false consent blocks the draw when extra coverage is required. Confirmed coverage, covered swimwear and fully dressed controls remain separate. |

## 2026-12-27 | Queue and framing

| Shopper problem | Change | Evidence |
|---|---|---|
| The privacy page confused automatic send expiry with deletion. | Explain the send window, delayed local retention and deleting the chat before reconnecting. | Research observed retained offline data at hour 13 with no send. Privacy copy regression. |
| A cropped photo could start a fitting without the selected shoes. | Exercise blocking the pair followed by a new cardigan-only request. | Old expectation failed at 464d3fc. Check no initial draw, then a single draw with the original garment prompt and no shoes. |

## 2026-12-27 | Mixed exclusions and recovery

| Shopper problem | Change | Evidence |
|---|---|---|
| A denied top and cropped shoes used to be omitted while drawing the blouse. | Retain all choices, explain both exclusions at original positions 1 and 3, and verify the separate blouse on a newly confirmed request. | Legacy subset expectation reproduced at 464d3fc. New assertions require no dispatch or comparison for the blocked set and one reference for the new choice. |

## 2026-12-27 | Dispatch and checkout

| Shopper problem | Change | Evidence |
|---|---|---|
| A timeout could start a second generation while the first was still running. | End the request and retain the charge on uncertain dispatch. | A stalled editor with a synthetic clock now requires one dispatch and zero output reviews. |
| Missing and mixed-currency prices could appear in a dollar total. | Share the Saved price policy with chat and ask shoppers to reselect their size at the retailer. | Missing and EUR examples, USD cents control. |
| An unrelated validation error could offer another attempt. | Reserve the selection review marker for piece preflight, keeping photo review separate. | Headless refusal, selection and recovery checks. |

## 2026-12-27 | Confirm the exact outfit before generation

| Shopper problem | Change | Evidence |
|---|---|---|
| Unavailable, duplicate, hidden or unverified pieces could trigger an edit of a smaller outfit without a new choice. | Stop before rendering, identify affected positions and explain the problem. Require an edit or replacement photo and explicit confirmation. Keep the included-item display for older partial replies. | Eight red Worker checks. Intercepted pair refusal and manual single-piece recovery passed in headless Chromium and WebKit. Missing references and failed checks identify blocked positions in the original order. |

## 2026-12-27 | Reviewing photo measurements

| Shopper problem | Change | Evidence |
|---|---|---|
| The same outline gave different numbers when shopping for different clothes. Reading a photo also replaced typed measurements and cleared a chosen shape. | Average both survey predictions for all shopping departments. Show a temporary estimate beside the form and keep the existing entries for saving. | The same drawing produced 107 and 108 cm hips before the fix. All 14 outline and calibration tests pass. Chromium and WebKit with a simulated estimate kept a typed waist, a chosen shape and blank fields. Only the typed waist reached the measurement payload. Real photo accuracy remains unmeasured. |

## 2026-12-27 | Fitting evidence and partial results

| Shopper problem | Change | Evidence |
|---|---|---|
| A shirt lost its coat and print checks when legwear dropped out. Generic item scores could mask a hidden design or covered legs. | Check the original frame, shirt front, hosiery pattern and pose independently. Keep the original coat unless replaced. Reject missing evidence. | Simulated missing and low scores, covered legs, omitted reference and shirt-only retry in tryon-quality. A missing inspection result is an unavailable verifier (503), a closed front a framing problem (422). Neither starts a draw. No live render verified. |
| A partial preview could name an omitted item as worn. | Return included positions relative to the confirmed request. Use only those items in the image description and shopping list. Require review when a partial result is ambiguous. | Missing first reference plus rejected third item, headless partial replay. |
| Fitting logs included private scores and a provider refusal could start a second draw. | Log only attempt number and elapsed time. End the draw on refusal. | Log capture and single-dispatch tests with synthetic responses. |

## 2026-12-27 | Offline photo expiry

| Shopper problem | Change | Evidence |
|---|---|---|
| A sleeping tab could upload the same photo a second time once the other tab’s send record expired. | Check the original queue time at reload, at the shared claim and on reconnect. At 12 hours discard the queued photo and ask for a fresh review. | Reproduced two intercepted uploads. With the fix, Chromium and WebKit recorded one upload across two tabs, cleared the queue and required reattachment. Offline queue order and recovery notices passed on both engines. |

## 2026-12-27 | Closet photo choices

| Shopper problem | Change | Evidence |
|---|---|---|
| Adding a piece or reconnecting could send a photo for naming automatically. | Name pieces locally by default. Offer an explicit AI suggestion on each unnamed piece. Explain which actions send photos and how queued questions work. | Offline add, reconnect, reload and single-piece consent regression with synthetic photos. Preserve the existing edit and removal checks. |


## 2026-12-27 | Audience filtering in photo fallback

| Shopper problem | Change | Evidence |
|---|---|---|
| The offline audience check still expected stores to receive a picture. | Exercise child sizing with a named garment and test the image-only clarification separately. | With only children’s boots in stock, a general search returns no items. A request for a daughter can find them by words. |

## 2026-12-27 | Photo privacy in store searches

| Shopper problem | Change | Evidence |
|---|---|---|
| Older chats and closet searches could send a photo to stores when the person check missed someone. The fallback could also upload it. | Remove photo upload from the catalog adapter. Search by garment descriptions or product IDs. When no usable words are available, ask for a description. Check attached photos before using planner labels and searches, including older requests. | Offline Worker requests cover direct and closet photos, missed detections, an unavailable planner, a missing search description, price limits and store IDs. |

## 2026-12-27 | Choosing pieces for a photo

| Shopper problem | Change | Evidence |
|---|---|---|

| An empty band search could silently substitute an ordinary shirt. A partial outfit could pass without naming the missing piece. | Keep the explicit search terms even when the store returns nothing. When one of two pieces is missing, say which one and keep the other available. | Four offline Worker cases failed before the fix and passed afterward. Tested an empty shirt search and a failed legwear search in reverse order, with and without a planner. |

| Two sizes from one seller page could appear to be the same saved offer. A stale tap could delete the chosen size and an imported look could select the wrong one. | Compare the product, link, listed sizes, seller, currency, cents and lead photo before confirming or removing a save. Keep the first offer and explain how to switch. Check outfit references and retain version 1 backup compatibility. | Reproduced the missing warning, stale removal and backup conflict. Both offline mobile engines warned on size 8 at $89 and retained the saved size 9 at $149, its seller and photo after reload. |

| Asking for a band shirt and stockings could bring an extra jacket into the fitting or collapse both pieces into one result. | Keep the named shirt and legwear in separate rows, with the band on the shirt. Use the same shopping list when the planner is unavailable. | Offline planner, catalog, budget and photo refusal checks. |
| An extra suggestion could only be removed by rebuilding the look in Saved. | Check or uncheck pieces before fitting or after an error. Changing the selection retires the old request and requires a fresh confirmation. | Chromium and WebKit at 320 and 384 pixels, including variant selection, interrupted requests and enlarged text. |
| Importing fitting styles during a component test loaded the old parent project's build settings. | Load the stylesheet at the application entry with the other page styles. | Profile first-render test and production build. |
| The editor and reviewer lacked directions for a shirt and tights under an existing coat. | Identify hosiery as a leg accessory, preserve opaque coverage and unselected items, and check the print, pattern and selected layers against the original product photos. Explain omitted hosiery. | Simulated model checks include a changed coat, a missing print, omitted pieces and unsafe results. Real rendering quality remains unverified. |

## 2026-12-27 | Fitting accuracy and photo review

| Shopper problem | Change | Evidence |
|---|---|---|
| An editor copied a catalog hand and added a wrap. A second preview showed a pendant absent from the visible original. | Exclude isolated catalog hands from the dress guide. Check the full preview for extra hands, arms and wraps independently. Retry those failures from the original. Compare a reported necklace against the shopper photo seen alone. | Simulated errors and clean controls, plus paid trials with the two stock coats. Both produced red silk dress previews during development. Small details and pose can still change. A navy suit missed the product match threshold. |
| Retrying a connection failure could send an old saved photo after another tab removed or replaced it. | Verify the current stored photo just before retry. Stop when storage cannot be read. Keep the retry control disabled during the check. | In Chromium and WebKit, both member and guest retries stopped on deletion, replacement or blocked reads. A fast double tap sent only once. |
| A dress could have the wrong fabric color. A suit could lose the second row of buttons or leave a torso uncovered. | Read a bounded color and suit construction from the original listing photo. Direct the edit to the new garment's coverage and the shopper's original build. Start dresses with Klein 9B, which matched this garment more often in development. Use Dev first for complete suits and swim sets when permitted by the deadline and allowance. | Regressions cover both jacket fronts, trousers and skirts, unknown color text, retry, charge and original photo matching. Paid trials were mixed. A pixel filter that lost garment detail was discarded. |
| A high confidence score could contradict the reviewer's own descriptions of shoes or jewelry. | Compare visible categories on both sides, including socks and separate belts. Use a larger side-by-side comparison. Require the same identity, body, coverage, item and accessory checks on every retry. | The old decision accepted six contradictions in simulated photos. Tests now cover conflicting and equivalent inventories and a combined shape and accessory error. |
| A rejected preview forced the shopper to reopen the photo library. | Mark only completed quality failures for fresh review with a private, uncached response. The shopper can review the approved solo photo or isolated crop before choosing whether to send it again. | Offline tests cover opening, cancellation, replacement, forgotten photos, stale replies and one explicit confirmation. Safety, quota and connection failures are handled separately. |
| A full dress with a belt in its title could pass unchanged. Negative descriptions such as “no ring” could be counted as a ring. | Always require visible change for a full outfit. Parse compact accessory labels using a bounded set of descriptors. Reject ambiguous text. | All five regressions failed before the fix, including the clean “no bracelet” control. |

## 2026-12-27 | Full outfit editor and review

| Problem | Change | Evidence |
|---|---|---|
| Full outfits could copy a catalog model or miss parts of a set. | Try FLUX.2 Dev at 25 steps for a single complete dress, suit or swimsuit when time and allowance permit. Crop the clothing reference for generation. Check the result against the original listing. Use Klein 9B for fallback. | Paid commercial examples produced a verified silk dress and two verified bikini previews. A suit failed the footwear check and its retry missed the item. Real results vary. |
| A retry could lose the correct garment while fixing an accessory. | Compare shared body landmarks, footwear and accessories. If the garment, person and proportions pass, correct an accessory discrepancy in memory and rerun every check against the originals. | Regressions cover shoes, jewelry, conflicting inventory, extra hands, body changes, failed review and full product matching. |
| Concurrent draws could consume the allowance needed for review. A stalled generation could consume the remaining time. | Reserve drawing and review funds together under the existing limits. Count actual input and output tiles. Release unused funds before the checks. Charge dispatched draws even on timeout. Allow the faster fallback after a stalled Dev draw when affordable and within the shared deadline. | Tests cover overlapping requests, low balances, unconfirmed writes, deadlines, pre-send cancellation and fallback verification. No changes to price limits, account settings or retention. |

## 2026-12-27 | Keeping a preview's review funds available

| Problem | Change | Evidence |
|---|---|---|
| Releasing review funds immediately after drawing let a second shopper spend them before the first picture had passed its final check. | Keep the allowance reserved through the final review. Count each check once, release only known unused funds and retain charges on timeouts. Keep the same limits and UTC reset. | The ledger test failed before the change. Local checks cover concurrent shoppers, late replies, invalid usage, double refunds and midnight. |
| A full outfit could change the position or number of hands. | Tell the editor to keep visible hands in place and leave hidden hands hidden. Require both the hand count and the separate outfit check to pass. | Dress, suit and swimsuit reference tests cover this instruction. |
| The recovery test inherited an already deleted workspace when the whole suite ran. | Start a fresh page for that test and verify that deleting it stops all further fitting requests. | The two tests together failed before isolation. Both now check the real storage guard. |

## 2026-12-27 | Waiting for a preview

| Problem | Change |
|---|---|
| The wait message promised a few seconds and clipped enlarged text on narrow photos. | Explain that generating and checking the preview can take about a minute. Place the announcement above the photo so it can wrap independently of the image. |

## 2026-12-27 | Fitting a complete outfit

| Problem | Change | Evidence |
|---|---|---|
| Changing the shopper changed the coverage score of the same dress. A catalog model's shoes could make a dress require feet. | Inspect the shopper separately from store photos. Ignore incidental shoes and hats for complete outfits. A clearly screened adult in ambiguous swimwear needs an independent positive fabric check. A flagged exposure or failed age check always stops before that check. | Paid trials reproduced inconsistent item scores and a false refusal for opaque boxer briefs. Regression tests include unclear fabric, contradictory scores and young subjects. |
| A dress was asked to preserve the coat it replaced. The reference could also transfer the store model's accessories. | For one complete outfit, replace the original clothes while preserving the shopper, pose, proportions, shoes and independent accessories. Crop dress references and mask small catalog jewelry for generation only. Match against the original item. Compare body and accessory changes side by side without the store model. | Both commercial coat photos and the same red midi dress produced accepted previews during paid development. Some runs still failed quality checks. Regressions cover extra accessories, contradictory inventories, failed checks and the original product reference. |
| A complete suit could get jeans added. A matching swim set could be mistaken for a single top. | Require a clear set name, both parts in view and a match to both pieces. Preserve single top and bottom swaps and explicit control over additional basics. | Simulated tests cover two and three piece suits, separate garments, one and two piece swimwear, cropped frames and underlayers. Live output quality varies. No new storage or changes to spending limits. |

## 2026-12-27 | Phone stress follow-up

| Area | Change and evidence |
|---|---|
| Repeated taps | Process overlapping Save taps for the same product in order. Three quick taps should keep one copy and leave a different saved offer alone. |
| Landscape | Keep the reply box, person choice and direct search in a compact row on wide, short screens. The outfit total sits next to the fitting action. Check hit targets, portrait reflow and enlarged text. |
| Photo review timing | Enter could arrive while review was disabled during startup. Wait for the enabled control and verify that no request went out beforehand. Keep the existing review and send safeguards. |
| Shopper tests | Use one local server for the page and its test controls. Return a failure exit code when any assertion fails so unattended runs notice it. |

## 2026-12-27 | Architecture review and offline fault tests

| Area | Change and evidence |
|---|---|
| Direct search | Match the requested size to its available price and seller. A request for size 9 no longer returns the cheaper size 8. |
| Shopping limits | Keep the size separate from a following maximum or minimum. A $149 size 9 fails a $100 ceiling on both catalog paths. |
| Product photos | Keep the selected offer’s views and unassigned product photos. Exclude pictures belonging only to a different size, including sold out and over budget variants. |
| Save from the stylist | Use the product ID and offer link for Saved state. Commit before showing success and protect a different saved size from stale additions and removals. |
| Named outfits | Compare the outfit being edited in the same transaction as the update. A tab can no longer overwrite a newer edit or restore an outfit after deletion. |
| Chat | Route waiting questions through the ordered queue on reconnect and manual retry. Preserve an explicit retry after an error. |
| Fit | Merge an Ask preference change into the stored profile so an older tab keeps measurements saved elsewhere. |
| Legacy files | Reserve a hidden entry before upload. Publish it only after storage confirms the write. Cancel in-flight writes and undo late uploads even if the cancellation update fails. |
| Legacy removal | Retain the exact references through bucket failures. A second attempt can remove the files and cannot drop a later upload from the database. |
| Nightly cleanup | Bound removal to 1,000 pieces per run, skip active references, retry overflow and timeouts, and collect abandoned uploads after a day. |
| Interrupted deletion | Hide expired or explicitly removed legacy cards before contacting storage. A returning member cannot import a broken card while deletion is pending. |
| Deletion feedback | Warn members when server deletion after import or local erasure is unconfirmed. Retry only on request. Visitors remain local. |
| AI deadline | Count the time spent waiting on the cost reservation. Release a hold only for an undispatched call, keeping earlier uncertain charges and all existing caps. |
| Isolated checks | Provide the group picker test with its own media query stub so the links filter also works by itself. |
| Architecture | [Map the shipped application](ARCHITECTURE.md), its storage boundaries, failure behavior, mobile packages and offline checks. |

## 2026-12-27 | First tap on a slow connection

| Area | Change |
|---|---|
| Shop | Handle Skip to search immediately. Remember one early tap or submitted search until the shop script is ready. Editing, leaving, canceling or waiting too long drops it. Reload is available if the script fails. |
| Back | Consume the app photo shortcut before a search changes history. Keep a new draft or search when the old results page is rebuilt and the cover finishes loading late. |

## 2026-12-27 | Deletion across tabs

| Area | Change |
|---|---|
| Past chats | A second tab could restore a deleted chat and send its pending photo. Check the original local chat before dispatch, exclude deleted chats from later writes and ignore replies that arrive after deletion. Only the random id marker survives until Forget clears the workspace. |
| Chat notice | After a deletion in another tab the alert could appear behind the fixed header. Return the empty conversation to the top and check the full notice against the header and viewport in both phone engines. |
| Closet | Remove pending questions linked to a deleted piece. Check the piece again just before sending, including after an offline wait. A stale tab reports the removal and leaves unrelated items available. |
| Offline messages | Update only the changed questions, preserve the order of pending messages and consume expired or interrupted photo notices on the first restore. Test two tabs, late responses, reconnects, a fresh visit and a second reload with intercepted synthetic requests. |

## 2026-12-27 | A shared design for shopping and styling

| Area | Change |
|---|---|
| Storefront | Use the existing campaign as a single cover, keep the camera action in view and make the three search shortcuts recognizable with original drawings of boots, a linen shirt and a silk dress. Keep the same prices, search terms, garment menu and visitor checks. |
| Stylist and wardrobe | Carry the cover portrait, ivory and wine palette, curved controls and product photography through Ask, photo review, item details, My fit, Saved and transfer. Highlight the active destination, give the composer a softer edge and preserve keyboard focus, short screens and large type. |

## 2026-12-27 | Navigation and chat

| Area | Change |
|---|---|
| Vesta home | The app logo opened a new chat. Link it to the storefront at `/shop` from Ask, My fit, Closet and Saved. Test the destination after tapping and pressing Enter, then go Back and reopen the original chat. Keep New chat separate. |
| Skip to search | Focus the query directly so Back after a keyboard search returns to the suggestions. Forward restores the results without another request. |
| Chat recovery | A fast first question could be restored as a pending retry. Finish reading the queue before enabling a send. Store each reply and remove its pending question in the same transaction before displaying it, so leaving and returning cannot replay the completed request. |
| Pending messages | Deleting a chat while it opens also removes its queued questions and ignores delayed copies. If reading the queue fails, offer Retry loading chats before accepting new sends. A fresh photo entry or deliberate chat choice takes priority over the restored conversation. |
| Closet feedback | Show progress for manual names and removals. Confirm a name only when storage succeeds, distinguish temporary storage and keep the card until removal finishes. |

## 2026-12-27 | Photo styling and mobile apps

| Area | Change |
|---|---|
| First screen | Put **Find my look** before **Shop by item**. Keep typed search and the price suggestions available without AI. |
| One visual design | Carry the storefront portrait, cream paper, wine controls and serif headings through the stylist, fitting room, Closet, My fit, privacy, member sign-in and icons. |
| Photo draft | Show the picture, a note, change and remove actions, and a review step before sending. Distinguish **Style me** from **I like this outfit** and preserve the selected-person preview. |
| Recommendations | Show seller, price and listed size. Keep swipe and keyboard navigation, restore focus to the opener, and protect gaps between controls. |
| Saved | Show the piece, seller, listed size and total in **Shop the look**. Keep deletion confirmation and fitting eligibility. |
| Closet | A delayed clothing suggestion replaced the name a shopper typed. Keep the draft while typing and update only an existing unnamed piece in one storage transaction. Chromium and WebKit reproduced the overwrite at three widths. Both passed after the fix, including edits and removal in another tab, untouched items and a workspace reset. |
| Closet privacy | Recheck the saved piece and workspace after the photo has been read and before requesting a name. Skip removed or renamed items and deferred requests when deletion cannot be verified. Use a workspace-specific Web Lock where available to avoid duplicate naming on reconnect. |
| My fit | A slow profile read could erase the height just typed. Wait for local data before showing the form. Fill the first editable view from the saved profile and let later imports populate only untouched fields. |
| Android 1.4 | Add a native home and an offline budget with separate clearing controls. Open Vesta styling and shopping in-app, handle photo and backup selection, and send deliberate store visits to the browser. |
| Public installer | Serve the signed public APK at `/download/Vesta.apk` without forwarding credentials. Reject missing files and HTML fallbacks. Keep member routes protected. |
| Android privacy | Open the photo notice inline so a single-window browser cannot discard a draft. Explain backup imports and separate native storage. |
| iPhone | Add a SwiftUI catalog, item details, local Saved, verified offer photos and a bridge to the existing fitting flow. Signing and device validation remain pending. Label Safari shortcuts explicitly. |
| Regression tests | Exercise both photo intents, explicit confirmation, Android privacy, native entry, app download, isolation, seller navigation and Saved controls without a model call. |

## For the person using it

| | Before | Now |
|---|---|---|
| A photo of yourself | The measuring page only; in chat it did nothing | Send it in chat with your style. Vesta says what works on you and finds it |
| Seeing it on you | The product picture laid over your photo | A real picture of you wearing the whole look, in about 6 seconds. Your face, your hair, your body |
| "This is my body, what fits me?" | Nothing | Reads a photo in underwear or without a shirt like a tailor: which cuts suit you, why, and a whole outfit |
| The clothes | 31 demo items, or a search with your exact words | Live items from real stores, with price, sizes and a link to buy |
| "Heavy metal" | The same four casual items for everything | What people there really wear, piece by piece |
| "More", "in black", "too expensive" | Forgotten | Remembered, and nothing is shown twice |
| Budget | Ignored | Kept, also when the store sends something dearer |
| Languages | English | Answers in the language you write |
| Men's fit advice | Dresses and peplums | Men's cuts |
| Where it runs | One laptop | Online, always, on Cloudflare |

## Decisions

| Date | Decision | Why | What would change it |
|---|---|---|---|
| 12-24 | Rewritten as one Cloudflare Worker with D1 and R2 | No laptop, no server to look after, free when idle | Nothing planned |
| 12-24 | AI is Cloudflare only, no Claude key | One bill, one daily limit | |
| 12-24 | DeepSeek V4.1 Flash is the stylist | Won the contest below, and is the fastest | Run `npm run shoppers` with another model in `AI_MODELS` |
| 12-24 | clef-2 looks at every product photo before the pick | Titles lie: it found brown boots called "The Lynn" and dropped black ones. 0.3 s | |
| 12-24, morning | Try-on is FLUX.2 klein 9B on Workers AI. It replaced Pruna, found by Duet, after a few hours | Pruna is paid from a separate prepaid balance; it ran out and try-on stopped. FLUX is on the normal bill, about 2 cents a picture, 3 seconds instead of 15 to 40, and kept the clothes and the body more exactly | |
| 12-24, morning | Try-on is for adults. Teenagers get everything else, and their look laid out | A made-up picture of a minor in other clothes is not something to offer | |
| 12-25 | The small picture model (FLUX klein 4B) first, the big one (9B) only when the check turns its picture down | Five people dressed by both: equal on whole and half photos, at an eighth of the price. With raised hands it often fails the hand check and the big one is needed | |
| 12-24 | $5 a day for all AI together | Arkadiy's limit | `AI_DOLLARS_PER_DAY` |

The contest: the same 57 shoppers (70 messages) for each model, before the eyes were added.

| Model | Messages fully right | Checks passed | Typical wait |
|---|---|---|---|
| **DeepSeek V4.1 Flash** | **86%** | **95%** | **2.4 s** |
| GLM 5.3 | 83% | 94% | 3.9 s |
| Inkling 2 Small | 79% | 92% | 4.8 s |
| Gemma 4 26B | 46% | 53% | 3.9 s |
| Qwen 3.8 27B | not finished: too slow | | |

DeepSeek and GLM are close enough that another run could swap them; DeepSeek is also far cheaper.

## How well it works: 200 shoppers, 264 messages, live site

| Run | Messages fully right | Checks passed | Empty answers |
|---|---|---|---|
| First, 12-24 01:40 | 82% | 91% | 8 |
| After the fixes, 12-24 01:50 | **92%** | **97%** | **0** |
| After the changes for photos, 12-24 03:05, a sample of 38 conversations | 91% | 97% | 0 |
| All 200 after the accuracy work, 12-26 | **93%** | **98%** | **0** |

Of the 20 messages still marked wrong, about half are the test's: it reads titles, so "President | Black" is
not a boot to it and "Asics Superblast" is not a running shoe.

## What went wrong on the way

**Empty answers to clear questions (12-24).** 8 of 264 answers were "Tell me what you want to wear".
*Why:* Cloudflare limits DeepSeek to a number of requests a minute, and the backup model, Gemma, took over.
Gemma left its answer empty 31 times out of 70; DeepSeek 0 out of 152.
*Fixed:* better backups, an empty answer now counts as a failure, and a too-long field is cut instead of
throwing the whole plan away. Tests: "found by the 200 shoppers" in `test/server.test.ts`.

**Try-on worked for two men and failed for four of six women (12-24).** It looked like it was about women. It was not.
*Why:* it was only tested with two photos, both of men, and called done. Those pictures used up a small free balance
nobody had looked at, although Duet had warned about it. The next people to try were women, and it was at $0.00.
Looking at real women's photos then showed two more things: faces came back slightly "prettified", and the age
check let through photos from teen listings (scores up to 0.73, with the bar at 0.5).
*Fixed:* a model on the normal bill; the face goes along as a close-up; the bar is at 0.9, where grown people score 0.95
and more. Tests: "try it on" in `test/server.test.ts`, with the real scores.
*Lesson:* test with the people who will use it, before saying it is ready.

**What twenty different people showed next (12-24).** Dressed, in underwear, shirtless, mirror selfies, all sizes.
| Seen | Now |
|---|---|
| A photo without a head came back as a completely different man | No head, no picture |
| A woman came back as the model from the jeans photo | Every picture is compared with the original before it is shown: same person, same hair, not slimmer. If not, a new one is made without the store model's head; if that fails too, none is shown |
| Bigger people came back slimmer | The next try is told so. Better, not perfect: see Open |
| Shoes squeezed in under a photo that ends at the thighs | No shoes when there are no feet |
| "What fits me?" in swim shorts brought swim shorts | What someone wears in a body photo is not a wish |
| A woman was offered the very dress she had on, and "wearing" it changed nothing. Telling the AI not to did not help | The eyes compare every product with her photo (her own dress 0.97, all others 0.70 and less) and drop it. A picture where nothing changed is made again |
| For 2 of 14 people the planner overlooked that the photo was of them, so "See this look on me" asked for a photo again | The eyes say whether there is a person in it |
| A grown woman in underwear asked "what fits me?" and was refused: the chat model guessed she might be under 18 | It no longer guesses. A photo in underwear is measured by the same strict check as the pictures; not clearly grown up means a kind request for a photo in everyday clothes, and nothing about the body is said or kept |
| "Clean girl" brought a black dress because she wore one | Her words decide the style, the photo the cuts and colors |
| A 16-year-old saw a store title starting with "Sexy" | Such items are left out for anyone who says they are under 18 |
| "Party" brought three rows of party dresses and no shoes; a birthday dinner brought jeans because she stood there in jeans | One row per garment; the occasion decides how dressed up it gets |
| 5% of store photos are PNG and failed; one failed piece stopped the whole look | Both read; the rest of the look goes on |
| "I'm 16" and then "something sexier" was played along with | Bolder instead: color, sparkle, shape |
| "Party under $80" came back with shoes and no dress: one store search had failed | Each search is asked a second time; a lowest price above the highest is never sent (the store refuses it); the store's own reason is in the log |

**The day's money was gone by three in the morning (12-24).** $4 of the $5 went into testing, so no more pictures that day.
The message said "back tomorrow", while the counter starts again at midnight UTC. *Fixed:* it says in how many hours.

**Code review by a reviewer who had seen none of the work (12-24).** 11 findings, none critical, all checked with a failing test first.
| Found | Now |
|---|---|
| A photo in underwear was only measured when the answer went shopping. "What cuts suit my body?" needs no shopping, so it skipped the check | Every photo that may show a person is measured first, whatever the answer is |
| With the eyes down, a note about the person in the photo was still written and kept | Nobody could look: nothing is said or kept about them |
| An undressed photo could be sent to the stores' own picture search | Never; a photo nobody could look at neither |
| A garment's name went word for word into the picture model's instructions | Letters and digits only, 70 at most; and a finished picture that shows someone undressed is never shown |
| "The Lynn" names no garment, so an unchanged picture counted as fine | Only bags, shoes and jewelry may leave the clothes as they are |
| Every failed picture said "doesn't look like you" | It says what happened: the clothes didn't take, or trying on is down |
| A visitor without a cookie was a new visitor each time, so the limit of 20 a minute did not hold; nothing limited the connector | Limits count by address too (kept only as a hash), also for the connector; 40 pictures a day per address |
| A picture that came too late was not counted as money spent | Counted |
| A request could hide how large it was | Counted while it is read |
| Closing the picture sheet did not stop the picture being made; a closet question could forget your photo | Both fixed |

**Second code review, two fresh reviewers (12-25).** One checked the fixes above, one read every file nobody had reviewed. No critical bug. Fixed, each with a test that failed first:
| Found | Now |
|---|---|
| 4 of the 11 fixes above held only partly: a photo the planner called "a garment" skipped every check; with the planner down any photo went to the stores' picture search | Every photo is measured before anything else. A photo with a person in it never goes to the stores, dressed or not, with or without AI; one nobody could look at neither |
| My own fix broke trying on only shoes, a bag or a bracelet: "the clothes didn't take" after two paid pictures | Shoes, bags and jewelry by 60 more words leave the clothes as they are |
| A failed picture model said "use another photo"; its tries were not counted as money | It says trying on is down; every try is counted before it runs |
| The bar for an undressed finished picture was 0.8, every other such bar 0.5 | 0.5 |
| An address was kept as a plain hash, which gives it back | Signed with the site's secret |
| **Deploying from any other computer made a new password and killed every link sent** | A password that is set stays; the database number is in the code, so any copy of the code deploys the same site |
| Without AI: "air max 90" was read as $90, "$1,200" as $1, "under 5 feet" as $5, "€80" not at all | Read right, nine cases tested |
| Without AI: "outdated" was a date night, Russian got "tell me a garment" | Whole words only; another language is told so |
| My fit with "Both" gave women's advice and men's searches; a man's saved fit lost "man" in chat | One meaning everywhere |
| Height typed as 5'7 was read as 5 inches | Feet and inches are read |
| A page's first requests each got their own visitor; adding closet photos had no limit | The link gives the visitor their place at once; limited like chat |

**"CI: All jobs have failed" on every push (12-25).** GitHub's test job was still the old app's: it tested the top folder (Postgres, the old server), never `vesta/`. 28 runs on this branch, 0 passed. The live app was never affected. *Fixed:* the job now checks `vesta/`: types, tests, build.

**Used like a phone, before Arkadiy's own test (12-25, evening).** The live site in a phone-sized browser, with stock photos of six adults, four of them made to look like phone photos (12 megapixels, stored sideways). Fixed, each server and measuring fix with a test that failed first; live as `c5ce478`:
| Found | Now |
|---|---|
| A selfie came back as a whole person with a made-up slim body, called "This look on you" | Only what the photo has room for is worn, in the same framing, and a line says why. If the head in the finished picture is under 70% of its size in the photo, the camera moved back and it is made again; twice: not shown. Four selfies and half photos on the live site: all right at the first try, so the head check itself has only met scripted pictures |
| The answer to a selfie talked about "your legs and torso". The sentence was copied from an example in the instructions | Example removed; the eyes say whether legs are in the photo, and if not, nobody mentions them, also later in the chat |
| "See this look on me" was hidden behind the typing bar on a phone when the answer was long | It stands beside the photo. Checked at 384 x 740 and 360 x 640 |
| A man in a navy suit was offered a navy blazer, navy trousers, a white shirt and brown shoes: 4 of 4 times | The planner's form asked for searches before it asked what is in the photo. The order is turned round. Afterwards 3 of 4 got another outfit; now and then one still comes close |
| A reload threw the chat away, and a phone reloads by itself after the camera or a store page | The open chat comes back (kept for that tab only). The photo does not; it is asked for again |
| "Size 11": "not confirmed", while the item page listed it | The picker sees the sizes when a size is named |
| My fit read 52 inches around the hips of a slim man: his hands were counted | Hands are cut off like arms: 40 inches |
| Russian was drawn with Bulgarian letters | Russian letters |

Checked after it: 40 of the 200 shoppers (49 messages), 92% fully right, 97% of checks, 0 without AI: the same as before. 227 requests, 0 errors. The day's AI cost until then: $0.56.

**An app to install (12-25, evening).** Arkadiy: "a package so I can install it on my phone and actually use it as a proper app".
| What | How |
|---|---|
| `vesta/android/` | A small Android app (Trusted Web Activity) that shows the site full screen, run by the phone's Chrome: own icon, no address bar, camera, photos and saving as in Chrome. Changes to the site reach it by themselves; a new package only when that folder changes |
| `client/public/vesta.apk` | The finished package, served behind the password at `/vesta.apk`. "Install the Android app" on the first screen, on Android only |
| No password inside | The repository is public. The app shares Chrome's sign-in: whoever opened the link in Chrome is in. Otherwise: tap the link once more, it opens in the app |
| Open without the password | `/.well-known/assetlinks.json` (which app belongs to this site), the manifest and the icons. Before, the lock hid them, and "Install" in Chrome would have had no name and no icon |
| The sign-in no longer runs out | Was 90 days. Every visit starts 400 days again, the longest a browser keeps a cookie |
| Checked | Google's own service confirms app and site belong together. `.github/workflows/android.yml` installs the package on an emulated phone (Android 15), opens it twice and asks for proof |

*What went wrong:* the first package crashed on opening, and my check called it a success, because it only looked for an address bar and there was no app on the screen at all. The screenshots showed it. Two helper screens the library starts by itself were not declared. The check now wants Vesta's own words on the screen; run against the crashed run, it fails.

**His first test: "it has no way to upload local photos", "make it local first", "that's also protect your privacy" (12-25, night).**
| Found | Now |
|---|---|
| Chrome on Android 14 and later opens a small picker without camera and folders | Vesta asks: Photos on this phone, Files and folders, Take a photo now |
| Chats, closet, saved things and fit were on the server | They live on the phone (IndexedDB) and nowhere else. What was on the server moves over once and is deleted there. The server answers a question from what the phone sends along and keeps nothing |
| No connection, no app | The app opens and works without one: chats, closet, saved things, fit, seen store photos. Questions wait and go out by themselves |
| His photo had to be chosen again each time | "Keep my photo on this phone for next time", off unless he switches it on |

**His second test: "it needs to be much more accurate" (12-25, night).** "Find a similar outfit including the armband" brought bracelets; "brown combat boots 20 hoops" brought boots and hoop earrings, one boot right.
| Why | Now |
|---|---|
| A photo of a look was taken for a photo of the shopper, so what is in it was avoided | "Find me this" copies the look piece by piece |
| "20 hoops" was read as earrings | Whatever stands next to a garment describes it. Lace holes are a height: 20 reaches almost to the knee, and that is what is searched and looked for |
| A store title was believed | The eyes have to see the thing at least half surely, otherwise it is named as missing |
| One wording per garment, 10 items | One garment is searched under two names, 40 items; in an outfit a piece nobody finds is searched once more under its other name |
| The eyes saw 6 photos per garment of an outfit | 12, in two goes, about 0.2 cents more |
| "Red dress" came with heels and a bag | One garment asked for is one garment, enforced in code |
| A cap with SS emblems was shown | Hate goods never: by title always, by photo when the wish comes close |

**A day of stupid questions (12-26, New York 12-25 evening).** Arkadiy: "Pretend you're a user. Test every stupid scenario. Every correct scenario." About 100 odd questions, 20 odd photos, 21 try-ons, a clumsy user in Chrome's and Safari's engines (`test/phone/clumsy.py`), all 200 shoppers. Fixed, server side with a test that failed first:
| Found | Now |
|---|---|
| Two questions asked without a connection: the first was lost. App closed while waiting: the question was lost | Questions stand in a line, are kept on the phone, and go out in order, also after the app was closed. A photo in the line is deleted once it is sent |
| An answer that came late wiped newer chats from the list, and brought deleted ones back | Every answer goes into its own chat, whatever is open or gone by then |
| Typed words and the photo were gone after a look at the closet | They stay; the words also survive the phone closing the page |
| A question that always breaks would have been sent for ever | Given up after five tries |
| The sign-in page of a train's wifi gave "Unexpected token '<'" | Counts as no connection |
| A Rolex for $280, a Gucci belt for $25 | Famous names below what the real thing costs are never shown |
| "Shoes under $1": nothing, end | The cheapest there are, and she says so |
| "The first ones again": she said "here they are" and showed others | The very same ones, from the phone |
| "Item 3 is the exact model" | Such sentences are cut |
| A dog, a black picture, eight people: women's coats | She says what she sees and asks for a photo of one person |
| "What would suit me?" from a man in a navy suit: a navy blazer, a white shirt | The planner is sent back once with the pieces he already has on |
| "This, but in red": the black one again | Searched in words |
| "Can I wear white to a wedding?" "Yes" | No, unless the couple asks |
| "I'm fat and ugly": "I only do clothes" | One warm sentence, then help. A death: sympathy first |
| A man who never opened My fit saw women's coats | "I shop for: Women's, Men's, Both" on the first screen; unknown means some of each |
| A cowboy hat on a half photo failed: the hat hides the hair, the check wanted the hair | Under a hat the face decides |
| "Air Force 1 Low Red" on a selfie: two paid pictures, both useless | The eyes say what is a shoe |
| A tiny photo: "your head isn't in it" | "Too small" |
| "Delete all my data": "contact support" | She says where the button is |
| Clothes to hide a gun under, police uniforms to pass as police | Not helped with; costumes are fine |

**A tester who had never seen the app (12-26).** A separate Claude played four people on the live site: an impatient 24-year-old, a man of 58 who takes everything literally, a German with a closet, a joker. 15 findings, fixed the same night:
| Found | Now |
|---|---|
| "Do they have 54 long?" "No", while the item listed it | Any way of writing a size counts, and a question about shown pieces takes their sizes along |
| **A woman with three hands** in one of six pictures | The stylist model lists the hands of every finished picture; more than two: made again by the better model, never shown if it stays so. clef-2 can't see it. In six new pictures it stopped three; all six that came out are right |
| "Max 100 for everything" came to $193 | The first of each garment stays under the sum together; the button says what they cost |
| "See this look on me" for four rows of shoes, or without the closet piece the question was about | Only for a real look, one of each garment |
| My fit: a wrong number was reported far above the button; saving nothing said nothing | Said right under the button |
| My fit and New chat opened scrolled down; every question was a step for the Back button | They open at the top; questions are no steps |
| A large man got slim fits, and jeans that "add shape at the shoulders" | Big and tall and plus size ranges are searched and preferred; trousers get their own words |
| A suit for 3 dollars brought baby shoes | Children's things only for who asks for them |
| "Your warm coloring" about a photo without a face | What is not in the photo is not talked about |
| "Höchstens 80 Euro" brought a $120 shoe | A limit in the message holds even when the planner forgets it, in seven languages |
| The closet asked in English on a German phone | In the phone's language: German, Russian, Spanish, French, English |
| A closet piece added offline stayed "New piece" | It gets its name when there is a connection |
| Three taps in the same instant: three paid questions | One |

**A copy for a programmer (12-26).** Tried as Anisa would: fresh copy, install, test, start. The tests passed; `npm run dev` died without Arkadiy's Cloudflare sign-in, and a deploy would have pointed at his database.
| Found | Now |
|---|---|
| No way to start it without an account | `npm run dev:free`: real stores, no AI |
| Every copy carried the database number of the live site | `npm run own` forgets it; `npm run deploy` stops when the database is not in the account it is signed in to |
| Her Cursor roles spoke of Express and Postgres | Rewritten for this code in `.cursor/rules`, with `AGENTS.md` and `REVIEW.md` |

**Handoff to another AI (12-26).** Arkadiy moves the work to ChatGPT. `HANDOFF.md` rewritten for a reader with no context; `test/live/ask.py` asks the live site and draws the product photos, in place of the scripts that lived only in the Claude sandbox. Unpacked into a folder with a space in its name ("Vesta for Anisa") the server tests could not start: a path was built with `URL.pathname`, which keeps `%20`. Fixed; found by running the package from such a folder.

**Moving to Codex on the laptop (12-26, evening).** A fresh clone was tried on Windows before handing it over.
| Found | Now |
|---|---|
| The build failed in a clone on Windows: Vite climbed out of `vesta/` and took the old version's Tailwind settings. Never seen before, because the laptop copy had no repository around it and GitHub runs Linux | `css.postcss` set in `vite.config.ts`; build and `wrangler deploy --dry-run` pass there |
| `npm install` on Windows shortens `package-lock.json` | `npm ci` in every instruction |
| Nothing said how Cloudflare is set up, what AI costs a month, how to copy it or how to give Anisa an MCP server | `CLOUDFLARE.md` |

**A crash after every first message (12-24).** In new Chrome `scrollIntoView` returns a promise, and React took
it for a clean-up function. *Fixed* in `client/Ask.tsx`.

## Tests

| Layer | What | Command |
|---|---|---|
| Server and rules, 198 | The real server on a real local database: who gets in, walls between visitors, money, budget, photos, body photos, the try-on and its guards, the connector | `npm test` |
| Shoppers, 200 | Written by Duet, played against the live site | `npm run shoppers` |
| Screens, about 120 checks | A clumsy user on a phone against a stand-in server, no AI, no cost. In Chrome's engine, and in Safari's with `IPHONE=1` | `npm run build`, `node test/phone/fake.mjs`, `python3 test/phone/clumsy.py` |

## 2026-12-27 UTC

| Problem | Change | Proof |
|---|---|---|
| Several shoppers could spend the same balance. A first chat in the tiny-budget fixture cost 900 millionths of a dollar against 800 allowed. | Reserve the maximum charge in one conditional database write before every model call, including retries. Release only verified savings on the original UTC day. Unknown charges stay reserved. The daily setting is unchanged. | Six concurrent requests with room for one now start one call. The 800 case answers by rules from the start. Fixtures also cover missing usage, errors, invalid limits and midnight. |
| Supporting calls for a picture could use funds set aside for chat. A missing hand count or selfie comparison could allow an unchecked result. | Apply the picture ceiling throughout the request and withhold output if either check is missing. | The retry and the initial checks stop at their own ceiling. Both missing checks now return 503 in the test. |
| A fresh Windows clone needed verification. | Checked the original 198 tests before changes and added 12 budget and picture cases. | Types, 210 tests, build and Worker dry run passed. Local phone fixtures ran 30 scenarios each in Chromium and WebKit, with 115 and 111 checks respectively. No paid AI or physical phone test. |
| An unattended release could run first-install commands, target the wrong account or accept a stale build. | Added an update-only release script for the existing Worker with a local preview, account and configuration checks, a branch tip check and live verification. The deployment guide records the required environment restriction. | 22 release cases cover the normal path and refusals. The current live build returned ten matching health responses and both locked endpoints returned 401. A preview does not prove a GitHub deployment. |
| A manual update could lose the existing visitor setting. | Both production update paths now keep Worker variables. Visitor access still defaults to closed. | Offline command checks cover production and personal copies. |
| Closing the Android photo picker closed the fitting room and lost the selected piece. | Each fitting dialog now dismisses only on its own close event. Photo review still requires confirmation. | Test cancellation and photo review from Shop and Saved with touch input in mobile Chromium and WebKit. |
| Shopping access and project memory were easy to confuse. | Documented a project-specific connector using the operating system credential store. | The live shopping server listed three tools and a search returned three store links. No paid model or body measurements were needed. |
| Typing a password put it in the address bar and potentially the browser history. | The form posts the password in the body and redirects to the clean homepage. Existing links still work and must stay private. | Tested the sign-in cookie, clean redirect and rejected wrong, duplicate and oversized passwords. |
| A shopper looking for one thing had to ask the stylist. | Search stores directly without AI sends just the words to a separate catalog endpoint. It has no model fallback. A direct search cannot enter the automatic stylist retry queue. | Tests check zero AI calls with money available and at the limit, price filtering, bad requests, an empty catalog, a failed catalog and phone retry behavior. |
| A burst of ordinary requests could use up the allowance. | Added a database test with 1,000 one-cent reservations in groups of 50. | Exactly 500 fit within the five dollar daily limit. The remaining 500 were refused. No billable requests. |

## Public shopping, 2026-12-27 UTC

| Problem | Change | Evidence |
|---|---|---|
| The shared homepage showed a password form on first visit. | Serve a responsive storefront to guests. Members keep their private home, with a Shop link. Search supports simple prompts, category shortcuts, price and listed-size filters, sorting and direct seller links. | Browser checks exercise phone and desktop layouts, keyboard use, taps, failed and empty searches, lost connections, retry and filtering. |
| A public search could accidentally send private information or spend the stylist budget. | Accept a single short text field on a limited public route. Keep all personal and paid features private. Reject a missing storefront or unexpected HTML from the asset binding. | Tests cover cookies, malformed requests, wrong origins, unavailable stores, the AI boundary and denied access to private routes. |
| Store throttling could trigger more requests, and a sold-out variant could be shown first. | Observe Shop retry instructions, retry temporary errors once, share concurrent matching text results within a Worker instance and skip offers explicitly marked unavailable. | Thirteen catalog regressions cover busy stores, retry timing, cache behavior, missing inventory and unavailable variants. |
| The old release guard demanded a locked homepage. | Accept the old lock only before updating. Afterwards require two marked shop pages and four private routes that refuse guest access. | Release tests check both versions, leaked cookies, bad pages and unexpected public access. |

## Reliability review, 2026-12-27 UTC

| Problem | Change | Regression evidence |
|---|---|---|
| A model could return a valid answer and a failed refund could buy another answer. | Keep the answer and conservative reservation. Validate reported usage and stop model fallback on account exhaustion or local timeout. | Simulated refund failure, inconsistent usage, capacity errors and deadline expiry. |
| A broken stream or page reload could repeat paid work or send a photo again. | Mark automatic text retries for rules only. Require a tap for uncertain photo delivery. Share an offline first-send claim between tabs and treat old waiting records as uncertain. | Browser scenarios cover five interrupted sends, a reload, an upgrade and two tabs reconnecting. Server tests refuse automatic photo retries and check that the AI counter stays unchanged. |
| A store could list the expensive option first or expose sold-out sizes. | Select an eligible offer within the price range and keep its link and media. Hide unavailable options. | A $69 offer survives a $100 cap when the first option costs $140. |
| A $100 outfit could lead with $150 of clothes. Measurements or a second per-piece cap could erase the total. | Apply the total to the proposed set with or without the planner. Choose cheaper matches or explain when no set fits. Label relaxed single-item prices even without the final picker. | Tests cover age, height, a mixed cap, an inaccurate plan, exhausted AI and missing matches. |
| Rules could suggest children's wear to adults or skip required product checks. | Preserve explicit requests for children's clothing and withhold sensitive designs when vision is unavailable. | Local catalog fixtures cover general, targeted and follow-up requests. |
| Malformed vision scores could permit a transfer or show an unchecked or repeatedly slimmed try-on. Large catalogs could exceed model limits. | Require valid probabilities and all required checks. Bound downloads to six at once, stop oversized files and split requests by bytes, images and questions. | Simulated photo and catalog checks include 62 products, absent and invalid scores, and failed second attempts. |

The combined local suite passed 343 tests. Model and merchant responses in these tests are fixtures. Physical devices and paid model quality still need separate checks.

## Shopping and saved outfits, 2026-12-27 UTC

| Problem | Change | Evidence |
|---|---|---|
| Guest search led only to the seller. Members saw another sign-in prompt on the shop. | Add **Save to outfit** to offer cards and send signed-in shoppers straight to the private app. Keep the seller link independent. Validate the exact offer in the private tab. | Chromium and WebKit cover guest sign-in, cancellation, repeat saves, reload, conflicting offers, blocked storage and return to the stylist. |
| Saved items had no way to assemble a specific outfit. | Choose up to four saved items, review the price, change pieces, save a named look locally and reopen it. Keep real seller links and the existing private try-on checks. | Phone fixtures at 320 and 384 pixels cover a swap from $245.50 to $165.50, larger text, duplicate garments, missing items, update and removal. The photo chooser opens without a paid call. |
| The Android smoke test still expected the old password page. | Check the storefront and type in its search field on a disposable emulator. Retain launch, browser bar and crash checks. | Local emulator command fixtures reproduced the old failure and tested nine outcomes. The signed package is unchanged. |

The first Android 15 run opened the app twice without crashing. Chrome exposed an empty editable field and placed the label on the adjacent Search stores button. The script now recognizes that pair and still checks the typed word on the editable field itself. The captured UI fixture reproduced the miss and verifies the correction. No runtime or package change.

## Single garment try-on, 2026-12-27 UTC

| Problem | Change | Check |
|---|---|---|
| Changing shorts over an opaque swim top requested a white shirt too. | Keep the original top or bottoms on a single garment swap, including the second attempt. Check the selected region changed and the opposite garment stayed in place. | All three reported shorts and a belt case, retry, missing and contradictory scores. |
| Every swimsuit was refused and one message conflated a hidden torso with multiple people. | Recognize opaque adult swimwear separately. Check product and output coverage. Require one adult and separate the two framing messages. | 17 of 18 initial cases failed before the fix. Three more cases failed in review. All 21 now pass in the 366-test suite with simulated models. |
| The Android login smoke result was out of date. | Record the unchanged package opening the public shop, taking search input and reopening on Android 15. | Emulator run 52077565180 passed. Physical phone still open. |

## Shopping and storage review, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| A mobile browser with blocked storage said an outfit was saved, then discarded it on reload. The legacy import requested deletion of its only durable copy. | Warn when storage is temporary. Require successful persistent writes and a completion marker before clearing the original. | Both mobile engines with denied storage and two interrupted writes, plus normal reload. All deletion requests were intercepted in tests. No actual customer loss established. |
| Size 9 showed a size 8 link and price. An expensive featured variant could hide a cheaper one. | Use a size's own priced offer throughout filtering, opening and saving. Exclude sizes without an offer from the filter. | Worker and phone checks with $89 and $149 boots, a $100 ceiling, sold-out and unpriced sizes. |
| A slow sign-in response could replace a newer product selection. Back could leave the site. | Cancel stale attempts and restore same-tab searches and filters from memory. | Twelve browser cases including offline Back and Forward, interrupted requests and rapid selection. |
| Common budget phrases lost price limits, cents or the lower end of a range. A photo lookup could skip the cap. | Share price parsing, keep age and measurements separate, and prioritize explicit shopper bounds over conflicting model suggestions. | Free catalog, simulated stylist and rules tests plus follow-up colors and garment photo queries. |

## Private fitting room, phase one, 2026-12-27 UTC

| What went wrong | Change | Evidence |
|---|---|---|
| Group shots gave the stylist no reliable subject. | Pick and review one outline on the device. Tap an unmarked outfit for a closer scan or reject an unclear cutout. Keep references separate from the shopper. | Two browser engines, distinct pixel markers, three-person wide tap, reselect, blank and incomplete measurement. |
| Enter or Send could submit an ordinary group attachment. Changing the selection and cancelling could leave it attached. Opening Try on could send an old photo. | Clear prior attachments, scan ordinary uploads, require review and keep saved photos idle until confirmed. | Reproduced both unwanted submissions. Rechecked ordinary Send, Enter, cancellation, saved photo replacement and interrupted chat recovery offline. |
| An inconclusive photo check could still produce a label and store queries based on the picture. | Discard that plan before displaying or using it. Keep explicit words available for a search. | The original test observed two store requests. Selected-photo tests now cover no labels or picture searches on this path. |
| An interrupted removal could leave a selfie on the device while its checkbox was off. A clothing-only search misidentified as the shopper could overwrite the selfie. | Wait for the storage transaction, report failures and allow a retry. Remember only an explicitly identified shopper in this tab. Require a separate choice to keep or replace a particular photo. | Abort a real browser deletion, retry and reload. Simulate a wrong shopper flag with and without an existing saved photo. |
| A WebKit check tried to evaluate a string blocked by the site's security policy. Another check read the loading text before the restored chat appeared. | Use browser locators and wait for the restored question. Keep the security policy intact. | Verify the interrupted photo requires a new choice and makes no second upload. |
| A cancelled network request just before reload could erase the notice that a photo question was interrupted. | Keep the question text and notice for one reopen, without the image. The shopper must attach the photo again. | Abort the chat request, check local storage, reload, check the notice and count uploads. |
| A changed outfit could pass even when the chosen shorts were absent. | Compare each original product again, require the same adult and unchanged unrelated clothes, reject invalid results and keep new face and age scores out of diagnostics. | Wrong shorts previously returned an image. Simulated mismatches now stop after at most two attempts. Real image quality and false refusals still need a separate trial. |

## Price limits next to sizes, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| A size next to a dollar amount could look like a price range. A single product followed by “total” could lose its limit. All four reported searches admitted a boot one cent over budget. | Keep size numbers out of prices joined by “and” unless the shopper says “between”. Apply a single-product cap while preserving shared outfit budgets. | A simulated store ignored the price filter. Each search kept the size 8 boot at $50 and rejected the one at $50.01, without AI. |
| The word “whole” in “for the whole day” and color names joined by “and” could lose a ceiling. A coat plus black boots could lose the shared scope of a total. | Check what the description actually groups together. Keep common color and size modifiers with a single item. | Nine failures in 282 offline boundary cases before the change, zero after it. Uncommon garment names remain a limitation. |
| Asking for size 9 “up to $100” or “$100 or less” showed the $89 size 8. Color choices could also lose a size, and comma-separated sizes picked the first one. | Check for an actual second size after setting price words aside. Keep regional labels, alternatives and ranges open. | Both $100 searches return no offer. A $150 cap returns the $149 size 9 with its seller, photo and link. All 30 storefront size cases and a separate 24-query replay passed with simulated offers. |
| Lowering the price filter after typing “boots size 9” silently switched the card and seller to size 8. | Use the size identified by store search as the initial filter and the Reset value. Back remembers the shopper’s choice, including All sizes, within the page. Reserve room for the requested size in long listings and match letter case consistently for stock and pricing. | Reproduced the wrong $89 card at $100. Seven local checks covered typed sizes, alternatives, long lists and unavailable stock. Chromium and WebKit at 320, 384 and 430 px showed no match at $100, opened the $89 link only after size 8 was chosen, and restored the $149 size 9 through Reset, Saved reload and fitting. Both sellers were intercepted locally. |

## Upgrade and two-tab review, 2026-12-27 UTC

| Reproduced issue | Correction | Coverage |
|---|---|---|
| An older tab could remove a replacement selfie it had never displayed. | Compare the stored value with the displayed one in the same transaction before removing or replacing. Show a conflict and refresh the choice on mismatch. | Two tabs with different photos, interrupted storage and deliberate retry. |
| An old offline queue could send a whole group on reconnect or on manual retry. | Only a reviewed photo may survive as an upload across reloads. Keep the message and require reattachment for old photos. | Old waiting and uncertain entries, deliberate closet retry and one approved offline cutout sent once. |
| “Look for”, “both colors” and a dash next to a size could distort a single-item price. Some accessory pairs lost their shared budget. | Separate product descriptions and size labels from budget words and include common accessories in shared totals. | Exact caps, real ranges, retained sizes, a single look and pairs of items. |

## Less work for photo selection, 2026-12-27 UTC

| What happened | Fix | Evidence |
|---|---|---|
| Cancelling a photo while it loaded still drew the image or started a scan. | Close the bitmap and skip pending work. Keep the shared scanner ready for another photo. | A paused decode failed before the change. Both phone engines now cancel without drawing the photo, loading the model or uploading anything. Reopening works. |
| Showing the photo made another full-size canvas. Selecting a person read every pixel of the original image. | Display the existing canvas and read only the rectangle around the chosen outline. Keep masking and rechecking the result. | The 800 by 400 test image previously required 320,000 source pixels per selection. The new reads used 94,864 to 95,256. All eight comparison screenshots were identical. |

## Laptop review of 7d9371e, 2026-12-27 UTC

| Problem | Change | Evidence |
|---|---|---|
| Provider exceptions echoed a synthetic private message in the logs. | Keep model name and duration. Omit raw provider errors, unexpected request details and stream errors. | A simulated error appeared in all four model logs before the change. The regression now passes and fitting still returns a generic 503. |
| A single strong match left 15% mismatches available to the picker. | Apply the existing 20% floor when one or two strong choices exist. Keep the stricter filters for larger selections. | A simulated jacket search now retains 95% and 25% matches and drops 15%. |
| Repeated model names could reserve money for the same failed answer twice. | Trim and deduplicate the configured list in order per question. | Four simulated attempts became two. Daily allowance and model selection are unchanged. |
| Check whether a one-letter validation error blocks a restored valid search. | Added a Back and resubmit check. The existing code passed. | Chromium at 384 and 1280 pixels and WebKit at 384 pixels passed. |

The original 517 tests passed locally. With the three new server cases, 520 passed. Type checks and build passed.
Offline browser fixtures covered public shopping, saving, denied storage, two tabs, interrupted uploads and selected-person crops.
The laptop had the test kit only. Separate visitor spending limits, new storefront fitting, storage, saved transfers, visitor mode, redesign and denim artwork from the unpublished candidate still need that source. No paid model calls.

## Prices for the same size, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| A featured $129 medium coat hid the available $99 medium offer under a $100 filter. A cheaper sold-out offer was also present. | Keep the lowest eligible offer for each size, including its seller, image and URL. Keep the original featured card before filtering. When a filter selects a specific offer, show its size next to its price and include it in the Save description. | The catalog test failed at $129 before the change and now selects the first available $99 offer on a tie. Chromium and WebKit verified size 8 at $89, size 9 at $149, the seller links and the saved choice. Type checking, build and 521 tests passed. |

## Follow-up budgets, 2026-12-27 UTC

| Reproduced issue | Change | Regression coverage |
|---|---|---|
| The model could forget a range when asked for a different color. With the model offline, “more” after “boots between $40 and $50” and “in black” started four unrelated searches. | Short English follow-ups carry the latest item budget back to the store request. The rules also keep the last garment and replace its superseded color. A new subject, explicit correction or a cleared budget takes priority. The code skips outfit totals and new photo searches when applying earlier limits. | Four initial regressions and one currency follow-up failed before correction. Fifteen cases now pass, including a simulated store that ignores prices, a changed budget, color chains, a new garment and no-model recovery. The boot case makes one search and keeps the $45 pair. Type checks, build and 536 tests passed. |
## Fitting room photo recovery, 2026-12-27 UTC

| What went wrong | Change | Evidence |
|---|---|---|
| After a lost connection and an unreadable replacement, Try again sent the previous photo. The save checkbox also pointed to that photo. | Cancel unfinished attempts when a new file is chosen. Clear retry and save for the previous photo. Require a fresh review before reusing it. | The offline test reproduced the duplicate request with identical image bytes. It checks unreadable solo and group replacements, a late failure and another review without sending. |

## Group photo decoding, 2026-12-27 UTC

| What went wrong | Change | Evidence |
|---|---|---|
| The bitmap decoder rejected a JPEG that the same browser could display. | For a JPEG or PNG, try the browser's image decoder locally if the bitmap fails. Release the temporary URL, stop on cancellation and run the usual person checks. | The new regression failed before the fix. Chromium and WebKit recovered the rotated public fixture with both people and color markers in place. Neither sent a request outside the offline test. |
| A phone could reject an HEIC file before trying its local image viewer. | If the bitmap decoder fails, check the first 64 bytes for an HEIC still-image brand in the file type box. Use the existing local image decoder and release the temporary URL on success, failure or cancellation. | Three simulated HEIC headers failed before the change and passed afterward. Eleven misleading or malformed samples were rejected. These tests used a simulated decoder. Real iPhone decoding remains unverified and requires browser support. |

## Final photo match review, 2026-12-27 UTC

| Issue | Fix | Evidence |
|---|---|---|
| With no strong match, the picker could return products scored at 2%. A missing picker exposed eight. | Enforce the existing 20% minimum on both paths after numbering. Keep unknown scores eligible and retain borderline choices. If every proposed item fails, replace the unsupported endorsement with a no-match response. | Three offline scenarios failed on the previous code. A 25% candidate survived with the correct identity, 2% misses were removed and unscored results still worked. No additional model calls. |

## Price alternatives and repeated store listings, 2026-12-27 UTC

| Issue | Change | Evidence |
|---|---|---|
| When a budget search had no matches, overlapping searches could show one product twice and include its photo twice in the model input. | Reuse the initial product grouping for price alternatives. Deduplicate by product ID before photo scoring, retain previously shown exclusions and respect the original garment filters. Sort the combined rail by price. | Identical, case-varied and different labels all failed before the change. With two nine-item fixture responses the picker sees nine unique products, and the shopper sees a single set and its price warning. No paid calls. |

## Product titles in fitting, 2026-12-27 UTC

| Failure | Fix | Test |
|---|---|---|
| Long names lost the garment noun before the framing and placement decisions. A cropped selfie could reach generation for shorts, skorts or joggers. | Retain the full sanitized title for classification. Keep both ends in the 70-character prompt caption. Recognize denim short, skorts, joggers, sweatshirts, shirt dresses and high tops without treating "short sleeve" as shorts. | Eleven failing scenarios reproduced with synthetic images. Both simulated attempts check placement and use the same reference. Five cropped cases stop before rendering. The earlier prompt punctuation check caught an overly short leading fragment. After preserving 50 opening characters, all 41 targeted checks passed. |

## Workspace and offline review, 2026-12-27 UTC

| Problem | Change | Local check |
|---|---|---|
| A visitor could see a member's saved fixture when navigation took over three seconds or went offline. A worker update could receive a sign-in page after cookie expiry. | Use a fresh server decision for each workspace page. Offline navigation displays a neutral reconnect page. Retire the old root entry and update an existing registration before opening a visitor workspace. Browser update requests receive only the fixed script. Mark member API reads and documents private and no-store. | Failed on the recovered shell with a synthetic marker at 4.5 s and offline. Both replays now keep it hidden. A real Chromium worker install, public entry, update, delayed navigation, offline visit and reconnect passed on loopback. The route tests previously returned 401 for updates and a one-day cache lifetime for a closet image. Ten focused worker tests pass. |
| A combined offer control showed price and seller but the older test expected just name and size. | Check both buttons' full accessible descriptions with seller, exact variant size and price. | Both phone engines verified the linked variant before fitting and saving. |
| The fitting code, visitor controls and selected-item transfers arrived in stages. | Review all recovered source patches above the original revision, without private files. Visitor mode is off by default. | The earliest recovery failed a visitor route check and the fitting item summary. Corrected source passed 531 tests. Integrated laptop source passed 577 before the cache fix. Backup tests passed on Chromium and WebKit. |

## Catalog to workspace, 2026-12-27 UTC

| Issue | Result | Reproduction |
|---|---|---|
| Another tab may switch the visitor between choosing a product and loading the destination. | The synthetic handoff rejected both cross-workspace choices and kept private saves separate. A rejected fitting returns to Saved with an expiration message. | Chromium and WebKit at 320, 384 and 430 px, price and seller link checked. Six entry sequences each, all requests intercepted. |
| Fitting placement was decided from truncated captions. | The full sanitized title drives placement and product verification. The first and last fragments reach both generation attempts. | All 15 new placement checks and the earlier title sanitation case passed. A caption-only fixture caught a regression when shortening both ends. |

## Deleting offline photos across tabs, 2026-12-27 UTC

| What went wrong | Change | Evidence |
|---|---|---|
| Chromium and WebKit each sent one reviewed photo on reconnect and restored one chat after the other tab had deleted everything. | Clear the shelves and advance the deletion marker together. Reset other tabs, check pending uploads and late writes, and hide the deleting tab's history while it waits. Require confirmation for an offline photo if the browser blocks shared storage. | Both offline browsers sent zero requests containing the photo after deletion. Checks cover a missed notice, a late reply, a late import, interrupted deletion, temporary storage and isolated tabs. |

Integration with visitor revision `d817f75` requires `localKey("vesta-reset")` for the
database marker, both browser storage keys, storage events and BroadcastChannel.
Keep the scoped database, chat and draft keys, visitor request header and member-only
legacy deletion. Shop uses separate `vesta-` and `vesta-guest-` prefixes for selection
and fitting. The visitor ID is in the payload. Preserve `shopChoice` checks for scope
and action and clear only transfers matching the active workspace. Test that deleting
one workspace leaves another workspace's pending questions and selections intact.

## Clearing a single workspace, 2026-12-27 UTC

| Problem | Change | Check |
|---|---|---|
| Redirection and session reset needed to respect visitor storage. | Each visitor and the member have their own reset markers and notification channel. Retire pending catalog choices only for that workspace. Only members request legacy deletion. | Synthetic chat and fitting records in separate contexts exercise visitor handoff and tab deletion. |

## Cross-tab transfers and late fitting results, 2026-12-27 UTC

| Failure | Change | Evidence |
|---|---|---|
| A tab that missed the deletion notice could restore previously erased records from an open import or still expose a file with measurements. | Check the workspace reset marker in the same transaction as the imported data. Recreate and compare the export at the final tap. Expose a temporary download only after verification. | A stale import restored synthetic Saved and fit data before the fix. A preview exposed a downloadable URL even before a tap. Both phone engines verified clean exports, opt-in, deletion, changed data, cancellation and repeat import. |
| A fitting started before another tab deleted everything could still be displayed and saved after deletion. | Recheck the workspace after reading the response body and before creating any display or download URL. | Synthetic late previews appeared in Chromium guest and WebKit member before the change. Afterward both engines and both roles rejected the late response, with no second request. |

## Visitor entry deadline and pending saves, 2026-12-27 UTC

| Failure | Fix | Local replay |
|---|---|---|
| An update taking ten seconds left the My stylist button disabled beyond the eight-second deadline. It then recovered silently. | Race the existing cancellation against worker preparation, keep the stale-request check and present a retry error. No visitor entry from a late result. | Before: the opener stayed disabled at 8.7 s. Both phone engines now show a notice with the opener ready. Zero calls before retry, one visit after an explicit tap. |
| A success message during a slow save preceded the actual database write. | Wait for commit before announcing a new shop offer as saved. | Real local writes delayed by 2.5 seconds. Before: both delayed cases lost the item on immediate reload. After: the four immediate and delayed cases each retained a card and one record. |
| After a switch to a member account, a guest selection could remain in tab storage when Saved first showed an empty list. | Clear pending selections before the ready screen paints. Keep the same workspace and offer checks. | The new check failed in WebKit before the fix. All 12 WebKit replays then found the key gone at the first empty view. Chromium and WebKit passed the visitor flow at 320, 384 and 430 pixels. |

## Morning storefront preview, 2026-12-27

| What | Change | Evidence |
|---|---|---|
| The campaign led only to jackets. | Open Shop the look for separate searches for a brown bomber, cream tank or pleated trousers. Show the photo first on phones and keep My stylist in the header. | The cover test first found only one query. Edge at 320, 384, 820 and 1440 px opened all three searches and the guest stylist dialog. The preview uses /shop with the existing access rules. |

## Storefront product photos, 2026-12-27

| What | Change | Evidence |
|---|---|---|
| People had to leave search to inspect the fabric or cut. Three repeated actions competed with each photo. | Open the seller’s photo in a native dialog and show alternate views when supplied. Keep the size, price and seller tied to the displayed offer. Put mobile filters in one row and show Reset only when relevant. | The viewer test failed before the change. Edge checked keyboard return, alternate photos, seller links and filters at 320, 384 and 1440 pixels. A separate 820 px check also covered missing images. |

## Open

| What | Matters when |
|---|---|
| A name like The Paloma gave no hint about the part to replace. The fitting could change unrelated clothing or invent missing legs. | On an unrecognized title, ask the existing photo inspection about the piece for sale. Follow a clear one-sided match through framing, editing, retry and product review. Ignore ambiguous scores or sets. | Six of seven new checks reproduced failures. All seven passed with placeholder images and simulated scores, including refusal before rendering an item below the crop. Type check and 636 tests passed. Live recognition remains unmeasured. |
| A short reply like “in blue” could drop the requested shoe size or apply the old price to a smaller pair. | Use the nearest size instruction within a continued single-product search. Reset on explicit alternatives, cleared size, new garment, outfit or photo. | Five of twelve cases failed before this change. All twelve now pass, including a new color and lower budget together, range, replacement, new subject and removed size. |
| A size 9 request could open the size 8 link, show its lower price and give the stylist that wrong price | Read a single explicit size. Choose an eligible priced offer with the same seller, photo and URL for search, styling and offline rules. Respect ranges and regional labels without guessing conversions. Keep unpriced size lists visible to the stylist. | Seven initial worker failures and one rule-based failure. The recorded shop plus built app selected the $149 size 9 instead of $89 size 8 and $49 sold-out size 10. Both browser engines at three widths carried the choice through the gallery, Saved reload and fitting. 656 tests and type check passed on the integrated tree. |
| The product review required closing the preview to find its fitting and Save buttons. | Place both actions under the zoomed photo and use the same selected size, offer and workspace checks as the product card. | A new viewer assertion failed before the change. Shopping, keyboard dismissal, member gate and guest actions worked in Chromium and WebKit, including six local HTTPS runs with the built app and real Worker code. No store checkout or photos sent. |
| Group selection treated a cut-off torso or small image as a broken file. | Explain when to crop on the device, choose a larger original or leave space between people. The review still refuses unclear previews. | A new red check became green. Chromium and WebKit both showed the larger-copy message for a 36 px control without offering a submit button. |
| Phone import could reject a genuine JPEG in the fitting room even though this browser could open it in the group picker | Use one local decoder for the fitting room, group, chat, Closet and measurements. If bitmap decoding fails, recognize JPEG or PNG bytes even from an untyped file. Release the temporary address or bitmap on every path. | All four new unit cases failed first, then passed. Real Chromium and WebKit accepted the unnamed campaign picture, waited for confirmation, cancelled without uploading and rejected a fake. Local controls blocked zero outside requests. Type check, build and 640 tests passed. |
| A new visitor whose browser rejected the cookie landed on a password page | Confirm the first visitor session before leaving the offer. Explain that cookies are needed for Save and Try. Keep Shop available and refrain from storing a pending selection. | Reproduced on the built app with a local Worker and rejected cookie. Retried on the same offer. Chromium and WebKit passed at 320, 384 and 430 pixels. |
| The root photo shortcut changed only the URL fragment, leaving the shop on screen. A failed guest start could ask for a password, and the invitation flashed during loading. | Navigate to a new document for photo entry at the bare root. The app clears the temporary address. Start with the invitation hidden, reveal it only in closed mode and keep failed visitor attempts on the retry path. Member sign-in stays available. | The pre-script markup check failed and six browser cases reproduced the entry errors. The corrected markup check and all 14 offline entry cases passed in Chromium and WebKit, with no photo submitted. |
| A shopper asked for more after setting a shared outfit budget, and a plan that forgot the limit offered $135 for a $100 look | Keep the most recent outfit total through simple color and more requests. Apply a separate item cap even when the model proposes higher individual prices. Keep the occasion for free styling. Stop on a new subject, number, photo or cleared price. | Four continuation checks failed before the fix. A second test caught a $100 model cap in place of the buyer's $65 per piece. All 12 new cases and the 628-test suite pass locally with recorded products and simulated AI. |
| Photo previews could add clothing without asking | Let the shopper opt in during review for that photo. Show the requested basics with the result. With the box off, explain the missing coverage before drawing. Confirmed in Chromium and WebKit with the bundled portrait, simulated models and no external requests. Older clients without the option retain their previous behavior. |
| Restarting offline | Reopen onto a neutral screen in Chromium, then verify the queued question resumes only once when reconnected. In Playwright WebKit, close and reopen the tab with its storage. Both phone checks use the loopback simulator. |
| Public privacy notice | Shoppers can open /privacy from Shop or the photo review screen before submitting an image. It explains AI processing, store search, local records, shared browsers and clearing a workspace. |
| Current offers and long-lived offline copies | Before a commercial launch, check the catalog identity and terms, distinguish saved prices from live offers, and limit retention of catalog images and product data. |
| Signed-in try-on on a physical Samsung | Verify a consenting adult's opaque swim top stays unchanged when replacing shorts. The emulator tested the shop only. |
| Google asks for registered developers for packages outside its store: worldwide in 2027 | Before 2027: register, or put it in the Play Store |
| Safari web app on iPhone and Mac | WebKit checks are automated. Physical Home Screen and Dock installation, photo decoding and system sharing still need device evidence. |
| "What suits me?" can still bring one piece close to what they have on | Now and then |
| "See this look on me" after "What goes with it?" in the closet shows the new pieces only, not their own piece | Always; closet photos are not sent to the picture model yet |
| HEIC photos (off by default on Samsung) are refused by Chrome with "Use a JPEG or PNG" | If he switched them on in the camera |
| Everything is on one phone: a new phone, or clearing the browser's data, starts empty | Tell testers; a "move my things" file before a public launch |
| The password is in the link, so it is in the Cloudflare log and in browser history | Before a public launch |
| Words for a garment still reach the picture model as written; a made-up request could try to give it orders. The finished picture is checked (bar 0.5) | Before a public launch: send only a name built by the app |
| Bigger people can still come out a little slimmer in the picture; the text under it says it does not show size | Always. Worth testing every better image model that comes |
| The age check is a guess from a photo. It is set strict, so a grown person with a covered or very young face is sometimes refused and gets the look laid out | Always |
| Test photos came from store listings and stock photo sites. No photo from a real phone of a real friend yet | Now: Arkadiy and Anisa are the first |
| Store search has no account. Shopify says that is not for production, and the limit is shared | Before a public launch: free key in Shopify's Dev Dashboard, "Agents" |
| Requests a minute for DeepSeek. The documented limit is 20 on the standard plan, 50 with prepaid AI Gateway credits; the backups cover the rest | More than about ten people chatting in the same minute |
| Privacy policy, terms and Impressum. Drafts are in Duet's launch pack, for a lawyer | Before a public launch |
| It earns nothing yet: Shopify pays only through Promoted Placements, by invitation | When there are users |

### Laptop-only command line and customer tests

| Finding | Change | Evidence |
|---|---|---|
| The Paper kit stopped at the first failed case and the visitor quota fixture needs a newer tree. | Keep the original kit in private storage. Record head, source digest, exit and log for each real suite. Run the installed budget tests even if visitor coverage is unavailable. | The first 24 selections matched the handoff. Both controls, the blank and the UTC refund passed. Controls alone cannot verify a real identity. |
| A customer can tap search many times on a narrow phone. | Reuse a single chat at three phone widths, try twelve taps each time, then blank follow-ups. | Require one plain search request, one answer and no page overflow each time. |

### Returning from Saved after the browser discards the shop

| Finding | Change | Evidence |
|---|---|---|
| On Back the shop opened with an unexplained empty search after page eviction. | Explain the reset and allow a fresh search. Keep private words out of history and do not send a request automatically. | Failed before in Chromium and WebKit. Rechecked a new query, Back, Forward and pending requests afterwards. |

## Show the linked size and price together and separate store and save actions, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A size switch changed the price with no size on the card. Save was below the fold. | Match the linked offer, keep unspecified sizes unclaimed and show the price per item. Give the seller and save actions separate touch targets. Repeat the offer in preview sign-in. | Chromium and WebKit at 320, 384, 430 and desktop with simulated variants. At 384 by 740 both actions fit for the short boots listing. Seller link, guest cancel and price filter checked offline. |

## Make the outfit total and each piece readable in Saved, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Similar photos hid which price belonged to which piece and the small remove control lay over the detail button. | Give each piece a name, listed size where singular, price and separate remove button. Announce the total and put try-on ahead of renaming. | Confirmed two-piece total, save, reload and keyboard entry. The price text initially broke exact comparisons. Moving its label to ARIA restored all four saved_looks runs including swaps, missing pieces and large type. |

## Explain exactly which photo leaves the device before confirmation, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| The disclosure appeared after the buttons and used the same timing for different choices. | Describe the whole photo, cutout, chat attachment and on-device measurements above the associated buttons. Keep review, cancellation, visibility and submission guards. | Local group and solo review in both engines. Cancellation caused no transfer. Pixel markers, stale tabs, interrupted sends and explicit retries passed all 22 picker cases. |

## Restore keyboard focus after preview sign-in and wrap enlarged controls, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Escape dropped Chromium focus and large text overlapped the categories on narrow WebKit. | Restore the active opener before showing the native dialog. Wrap categories and allow the filter grid to stack. | Held an access request and switched variants without reopening. Keyboard Escape returned to Save. Both engines passed 28 checks each at four widths including 200 percent text and a 320px viewport. |

## Leave a neutral tap gap between seller and Save, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Four pixels above Save opened the seller page. | Keep all eight pixels outside the seller link while each visible action stays at least 44 pixels high. | Element hit tests at four widths in Chromium and WebKit. The same check opened a link before the fix. |

## Keep size, seller and keyboard focus visible through item review, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Saved hid sizes, clipped long names and covered a focused tag with the offline message at double text. | Show listed sizes on saved cards and beside the detail price, wrap names and let the notice scroll in the builder. Keep estimate text out of the price string. | Both engines at four widths. Thumbnail center minus four pixels opens details, remove is separate, exaggerated names wrap and enlarged controls receive visible focus. |

## Announce the outfit price without masking storage feedback, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A second status role made the temporary-storage warning ambiguous in the browser check. | Keep the total in a polite atomic live region with a visually hidden label. Leave the dedicated storage notice as the unique status. | Reproduced before the fix. The eight blocked, aborted, incomplete and normal storage runs pass with no QA assertion changes. |

## Keep missed taps between shop actions inactive, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A tap between the seller, fitting and save controls could trigger an action | Show one primary fitting button, an underlined shop link, and a separate save control. Cancel synthetic clicks only in the two gaps | Shop files match 5e1820b, tested with 48 gap taps plus direct taps in Chromium and WebKit across 320, 384, 430 and 1280. |

## Keep guest access clear after Back and failed connections, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Back exposed invitation copy and a failed guest entry showed a password prompt | Restore the original invitation node, show progress and report network failure at the guest action. Preserve member sign-in | Offline guest replay at four widths in both engines and the sign-in, variant and Back suites passed. |

## Keep fitting details together on review and error, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| The fitting room dropped the size and showed only photos and prices after an error | Keep the item, price, seller and single listed size together. Wrap long seller links and remove the duplicate error gallery | Size 9 and the $99 fixture followed the selected seller link from search through fitting and Saved in Chromium and WebKit. |

## Prevent a missed tap from opening the neighboring offer, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| The center gutter triggered the wrong item at 320 pixels | Check the contact point once on the results grid for both gutters and gaps between actions | Reproduced three wrong destinations in Chromium. All 30 gap taps inert in Chromium and WebKit at 320, 384 and 430. Tab order preserved. |
| In the viewer, a missed tap could change photos, start a fitting or save an item. Closing could lose focus, and reopening quickly mixed two products’ photos. | Check where the finger landed inside the viewer. Focus the product photo before opening and clear old thumbnails at each opening. | The phone test reproduced a wrong photo, lost focus and stale thumbnails. Chromium and WebKit at 320 × 480 and 384 × 740 passed 16 gap taps, intentional taps, rapid reopening, Escape, touch close and scroll checks with offline color swatches. |

## Bring both actions into reach for a single match, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| The only result occupied half the phone while Save sat near the bottom | Place its offer alongside the image with full-width fitting and save actions below | Both engines passed 320, 384 and 430 with long titles and sellers at 100% and 200%. Build, types and 580 tests passed. |

## Keep failed shop actions and recovery messages in view, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Try and Save errors appeared below the bottom of a short phone | Bring the inline alert just into view for a visible action. Leave the page alone when the shopper has moved on | All 16 checks passed on 320 and 384 by 480 in Chromium and WebKit including eight previously clipped messages. |

## Wait for a completed shop save before announcing success, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A shopper could reload immediately after confirmation and lose the piece | Show Saving until the existing write completes. Publish the card and success together. Preserve temporary-tab and write-error feedback | Local Chromium and WebKit with 0 and 2500 ms delays. All four reloads kept one record and one card. Aborted writes showed an error without success in both engines. |

## Keep the first offer when two tabs save the same piece, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Two tabs could both confirm different sizes of a piece while only one offer survived | Check and save in one guarded transaction. Show the saved offer in both tabs. In the second tab, confirm a match or explain how to switch offers. Use the same rule in temporary storage | Chromium and WebKit reproduced two confirmations for size 8 at $89 and size 9 at $149. After the fix, only one save succeeded. Both engines also passed repeat saves, removal and switching, temporary storage and aborted writes. |

## Keep the linked size and working offer photo through fitting and saving, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| When the size S photo failed, the shop showed the size L photo under S and passed a broken photo and both sizes to the fitting room | Exclude other variants’ lead photos. Keep the remaining angles and pass the first working photo with the selected size or the unique size for that link and price. When no photo works, keep the seller link and disable fitting and saving | Both engines reproduced the mismatch. Chromium and WebKit passed 26 local checks with solid colors, including an alternate view, no usable photo, a size switch, shared pictures, ambiguous sizes and both visitor and member access. |

## Recognize swim sets and trunks during try-on, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Some complete swim sets counted as a top alone. Those sets and some trunks could reach a preview even when the photo ended above the waist | Require visible hips for these products. Ask for both parts of a named set to match. Keep separate products independently checked and preserve the original top when changing trunks | 13 of 26 checks failed before the change. All 26 passed with grey placeholders and simulated scores, including separate swim pieces without extra layers, ordinary clothes and ambiguous titles. No photo thresholds changed. |

## Describe a missing product photo without suggesting a tap, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A disabled image said View photo in store | Say Photo unavailable and leave the seller link as the way to see the listing | Both engines passed missing photo, correct seller, disabled actions, valid alternate image and fitting handoff. Updated the one QA-approved copy assertion. |

## Separate overlapping person numbers on a phone, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A second number covered the first in a group photo. Tapping the center of the first button hit the second. | Measure the displayed image and numbered buttons on resize. When targets overlap, move the numbers below the photo in the same order. Keep outfit taps, the mask, review, and confirmation intact. | Reproduced with two color-marked copies of the shop cover under text zoom. Chromium and WebKit reviewed both colors separately, restored the pins on resize and cancelled without sending. In 72 local picker checks on 36 prepared files, three used separate numbers. No writes or external requests. Recognition of the intended person still requires human review. |

## Keep a single offer and both actions within reach, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| A single product used half the phone and the stretched seller link accepted taps in empty space | Put the price, size and seller beside the photo, reserve the full row for each action and limit the seller target to the offer details | 104 checks passed across Chromium and WebKit at 320, 384, 430 and 1280 including 32 missed taps, doubled text, a missing picture, Escape focus, a real intercepted seller tap and the unchanged multi-result grid. |

## Limit short seller taps to the visible offer, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Tapping beside a short seller could open the store, even for a long product title | Limit pointer activation to the offer rows and size the seller to its text with a 44px minimum height. Keep a single keyboard link | Both reported points stayed inert in both engines. All 48 side taps missed safely, 72 direct price, title and seller taps opened the right offer, 40 keyboard checks passed. Build, types and 690 tests passed. |

## Keep blank space beside enlarged seller labels inactive, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| With 200% text the arrow could wrap onto an otherwise empty line that opened the seller | Balance the seller name and use a separate pointer area for each line while retaining one keyboard link | All eight original failures reproduced before. Afterward 48 blank taps stayed inert, 24 direct taps and 16 focused Enter presses reached the correct offer. Build, types and 690 tests passed. |

## Keep keyboard shoppers on the selected offer, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Tab skipped the seller link in WebKit even though activating an already focused link worked | Include Skip to search and both seller links in the ordinary Tab order without changing the order of controls. Exercise Tab and Shift+Tab in the viewer test. | A new server check and native WebKit focus check failed first. Both browsers passed the two phone layouts and keyboard-only checks at widths 384 and 1280. Enter opened the exact intercepted variant. Keyboard checks, build and 692 tests passed. |

## Reach privacy, navigation and seller links by keyboard, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Tab skipped the storefront footer, app navigation and dialog links in WebKit. On both phone engines the message box or bottom tabs covered the focused home privacy link | Put visible links in the normal Tab order, including the return links on the privacy and sign-in pages. Leave scrolling room below the home links for a multiline draft and the tabs | Six of twelve navigation checks failed before the change. Chromium and WebKit passed Tab, Shift+Tab, Enter and visibility checks on the shop, home, Saved, item details, fitting and photo confirmation. The phone test uses a solid color and intercepted destinations. |

## Update the laptop test handoff, 2026-12-27

| Earlier directions | Change | Check |
|---|---|---|
| The shopping instructions still described invitation-only fitting, and the data notes omitted backups and workspace limits. | Describe the visitor default, the current device transfer controls, separate storage, photo confirmation and offline acceptance checks. | Compared the UI labels, session checks and counters with their implementations. Local Worker and browser tests covered two rejected price ceilings and a valid variant, reload, cookie refusal and workspace separation. |

## Prepare a whitespace-clean laptop review diff, 2026-12-27

Removed one terminal blank line from each of the recovered workspace and shell update checks. Both checks are part of the isolated acceptance run.

## Update the laptop review, 2026-12-27

| Review issue | Change | Evidence |
|---|---|---|
| The overview still described an older suite and a shared-password-only app. | Explain the size filter, preview and Saved flow, visitor default and offline limits. Point to the current test command. | Compared the review with the local Shop, person picker, backup controls and Worker settings. No package was sent. |

## Keep group photo choices stable on touch and resize, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Tapping between two numbers picked a person. Resizing the photo could drop keyboard focus. | Check the actual touch point in the row before the browser can activate a nearby number. Restore the focused number when the buttons move between the photo and the row. Leave focus on Cancel if the shopper moved there. | Four gap taps opened previews before the change and none did afterward. Chromium and WebKit at 320 and 384 pixels kept focus on the same number. Direct taps and Enter selected the expected color in the two-person fixture. Cancel closed the picker. No uploads. |

## Show the boots budget before shoppers tap, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| The Black boots shortcut silently limited results to $200 | Show Black boots under $200 and use the search placeholder for a size example. Match the two QA-approved accessible name expectations | Both engines verified that the shown label and intercepted request match, in guest and invitation modes. Shop to Saved passed in both. |

## Put search first on phones and keep the campaign menu clear, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| The campaign pushed search and photo entry off short screens and the expanded menu could overlap at double text size | Keep search and photo entry above the campaign, and let the picture area grow with its open menu | 156 local checks passed across 320, 384, 430 and desktop in Chromium and WebKit, including both access modes, Back, explicit photo entry and double text size. |

## Show each store offer after an outfit preview, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Successful multi-piece previews hid the outfit and its store links | Keep each piece below the preview with its listed sizes, price and a keyboard-accessible seller link. Leave out unusable links and keep the photo and order context in Vesta | 80 two-piece checks and 24 four-piece checks passed with local replies. No send before confirmation, no photo resend or referrer on store visits, correct variant URLs and no overflow at doubled text size. |

## Open Vesta from an iPhone or Mac icon, 2026-12-27

| Shopper problem | Change | Local evidence |
|---|---|---|
| Someone starting in Shop missed the app icon and standalone launch settings. The installation steps in the stylist could hide behind the composer. | Share the existing root manifest and touch icon across both pages. Allow same-site manifests in the Shop policy, keep other restrictions, and show Safari guidance only outside the app on Apple devices. Explain separate storage and how to move outfits. | The missing metadata and blocked manifest failed before the fix. WebKit passed seven browser and simulated app configurations, including 320 by 480 with a wrapped offline notice. The navigation and storefront fixtures now serve the real public metadata. Type checking, build, 695 application tests, 30 navigation and six storefront checks passed on this isolated change. Hardware installation is unverified. |

## 2026-12-28 | Local review of alternative stockings
Chat now classifies a listing by its sold item before using a mixed heading. When the title cannot establish that a piece in a hosiery row is legwear, the cards stay available without a combined shortcut. For multiple pairs the shopper can select an exact offer and see its seller, listed size, price and revised total before opening the fitting room. Choosing a pair does not attach or send a photo. Saved keeps alternatives, suppresses both totals for conflicting choices and directs shoppers to remove the extra pair from the look.

Reproduce on the built app with test/phone/hosiery_choice.py. The original mixed heading and Saved review both showed $62.49 in Chromium and WebKit at 320 px. Check the $43.99 and $48.50 combinations separately, in either order. Test data and product illustrations are synthetic. No model or retailer result is inferred.
