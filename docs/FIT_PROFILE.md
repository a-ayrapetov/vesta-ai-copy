# Fit profile

The shopper tells Vesta about their body once (a photo, or four numbers, or just a shape) and Vesta suggests cuts that suit it: on the My Fit page and in every chat answer.

Think of a tailor who measures you once and keeps a card on file. Every time you come in, they skip the rack of things that will not sit right and hand you the ones that will, and tell you why.

## How it works

| Step | What happens | Where |
|------|--------------|-------|
| 1. Profile | From measurements: shape by the published FFIT-derived rules, height band by petite (163 cm and under) and tall (175 cm and up) conventions. From a photo: one Claude vision call that must answer through a tool, so the result is data, not prose. By hand: the shopper picks. | `shared/bodyProfile.ts`, `server/services/bodyPhoto.ts` |
| 2. Rules | Each shape, height band, proportion and fit preference has cuts it favours and cuts it ranks lower, plus one goal sentence ("balance your hips with your shoulders"). | `server/services/fitStyling.ts` |
| 3. Products | Cut words are read from each product's title and description (wrap, A-line, high-rise, cropped, ...). A feed can also send `fitTags`. | `deriveFitTags`, `productFitTags` |
| 4. Ranking | Fit adds at most 6 points to a product that already passed the chat plan (category match is 8). It reorders cards inside the right category and audience; it cannot pull in a wrong one. | `server/services/catalog.ts` |
| 5. Reasons | Every boosted card carries a `fitNote` the UI shows. | `OutfitGrid.tsx`, `Profile.tsx` |

No AI call is needed for steps 2 to 5, so recommendations cost no tokens and give the same answer every time.

## API

| Route | Does |
|-------|------|
| `GET /api/body-profile` | The session's profile with guidelines, or `null` |
| `PUT /api/body-profile` | Save details (`audience`, `heightCm`, `measurements` in cm, `shape`, `verticalProportion`, `fitPreference`); replaces the profile |
| `POST /api/body-profile/photo` | `{ imageData, audience?, heightCm? }`; 422 if the photo cannot be used, 503 if the AI service is unavailable; 5 per minute per IP |
| `DELETE /api/body-profile` | Remove it |
| `GET /api/body-profile/recommendations?limit=&category=` | Products picked for the profile, with `fitNote`, `fitReasons`, `fitTags` |

The profile belongs to the browser cookie (`vesta_sid`), like the cart and wardrobe.

## Privacy

- The photo is sent to the Anthropic API for one check and is not written to disk, stored or logged.
- Stored: shape, height, the measurements the shopper typed, preferences. The request log skips `/api/body-profile` bodies.
- The photo prompt forbids comments on weight, size, age, health, attractiveness or identity, and refuses photos of children, groups or unclothed people.
- Copy talks about cuts and proportion, never about flaws or what to hide.

## Known limits

- The photo path is tested with a stand-in for Claude. It has not been run against the real API yet (no key in the build environment). Try it with a key before showing it to users.
- A photo read is an estimate. The page shows the confidence and lets the shopper correct the shape.
- The shape thresholds come from women's measurements; for men they are a starting point.
- Ranking needs cut words in the product text. Bare titles get no fit ranking.
- The 19 extra demo products reuse the photos of the original 12, so several cards show the same picture.
- DeepFashion image cards (the fallback when the catalog has no match) are not ranked by fit yet.
- No sizes: "what size should I get" (E1) still needs size data from merchants.
