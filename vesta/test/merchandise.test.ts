import { afterEach, expect, test, vi } from "vitest";
import { answer } from "../worker/stylist";
import { clearShopCache } from "../worker/shop";
import type { Env } from "../worker/env";

const scenario = vi.hoisted(() => ({ planned: false, query: "" }));
vi.mock("../worker/ai", () => ({
  ask: async (_: unknown, call: { maxTokens: number; parse: (plan: object) => unknown }) =>
    scenario.planned && call.maxTokens === 1200 ? call.parse(scenario.query ? {
      audience: "any", photo_shows: "none", asks_for: "one garment",
      searches: [{ label: "Item", query: scenario.query }],
    } : {
      audience: "any", photo_shows: "shopper", photo_note: "Black leather trench coat", asks_for: "outfit",
      searches: [{ label: "Coats", query: "leather trench coat" }],
    }) : null,
}));
// Every product passes the visual score. The catalog must still identify the object for sale.
vi.mock("../worker/eyes", () => ({
  MAX_PHOTOS: 8,
  mayRead: async () => ({ allowed: true, person: true, face: true, legs: true }),
  look: async (_: unknown, products: unknown[]) => ({
    products: products.map(() => ({ match: 0.99, hate: false, worn: false })),
  }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  clearShopCache();
});

const tee = "Motörhead England Tee";
const tights = "Black Celestial Fishnet Tights";
const message = "I want motorhead shirts and stockings.";
const decoys = [
  "White cotton shirt", "Motorheadz England T-shirt", "Metallica tour T-shirt", "Motörhead T-shirt poster",
  "Motörhead sweatshirt", "Motörhead hoodie", "Black leather trench coat", "Black ankle socks",
  "Fishnet tights print T-shirt", "Stockings sewing pattern PDF", "Stockings garter belt",
];
function shirtOffer(id: number, color: string, amount: number) {
  return {
    id: "gid://shopify/ProductVariant/" + id,
    availability: { available: true }, url: "https://fixture.invalid/shirt?variant=" + id,
    price: { amount, currency: "USD" },
    options: [{ name: "Size", label: "M" }, ...(color ? [{ name: "Color", label: color }] : [])],
    media: [{ url: "https://fixture.invalid/offer/" + id }],
  };
}
type Listing = string | { title: string; variants: ReturnType<typeof shirtOffer>[] };
async function find(text: string, titles: Listing[], plan: boolean, query = "", colors: string | string[] = "") {
  clearShopCache();
  scenario.query = query;
  scenario.planned = plan;
  const queries: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { query, like } = JSON.parse(String(init.body)).params.arguments.catalog;
    expect(like).toBeUndefined();
    queries.push(query);
    const products = titles.map((title, i) => {
      if (typeof title !== "string") return { id: String(i + 1), ...title };
      const color = typeof colors === "string" ? colors : colors[i];
      return {
        id: String(i + 1), title, variants: [{
          availability: { available: true }, url: "https://fixture.invalid/product/" + i,
          price: { amount: title === tee ? 3000 : title === tights ? 1399 : 899, currency: "USD" },
          options: [{ name: "Size", label: title === tee ? "2XL" : "One size" }, ...(color ? [{ name: "Color", label: color }] : [])],
          media: [{ url: "https://fixture.invalid/image/" + i }],
        }],
      };
    });
    return Response.json({ result: { structuredContent: { products } } });
  });
  const result = await answer({} as Env, { message: text, audience: "any", closet: [], past: [], used: new Set(),
    ...(query ? {} : { photo: { contentType: "image/jpeg", base64: "" }, photoIntent: "me" as const }) });
  expect(result.by).toBe(plan ? "ai" : "rules");
  const items = result.rails.flatMap(r => r.items);
  return { items, titles: items.map(i => i.name), queries, reply: result.reply };
}

for (const planned of [true, false]) {
  for (const reverse of [true, false]) {
    test.each([[true, true], [true, false], [false, true], [false, false]])(
      "verify actual merchandise, tee %s, tights %s, planner " + planned + ", reversed " + reverse, async (top, legs) => {
        const wanted = [...(top ? [tee] : []), ...(legs ? [tights] : [])];
        const stock = [...decoys, ...wanted];
        const result = await find(message, reverse ? stock.reverse() : stock, planned);
        expect(result.queries).toEqual(["motorhead shirts", "stockings"]);
        expect(result.titles).toEqual(wanted);
        if (top && legs) {
          expect(result.items.map(i => i.priceCents)).toEqual([3000, 1399]);
          expect(result.items.map(i => i.sizes)).toEqual([["2XL"], ["One size"]]);
        } else if (top) expect(result.reply).toMatch(/couldn’t find.*stockings/i);
        else if (legs) expect(result.reply).toMatch(/couldn’t find.*motorhead shirts/i);
      });
  }
  test.each([
    ["Stockings and Motörhead shirts", ["MOTORHEAD T-Shirt", "Black pantyhose"], ["Metallica tee", "Socks"], ["Black pantyhose", "MOTORHEAD T-Shirt"]],
    ["Iron Maiden tees and stockings", ["Iron Maiden tour t-shirt", tights], ["Iron Man shirt", "Maiden Iron shirt"], ["Iron Maiden tour t-shirt", tights]],
    ["AC/DC shirts and stockings", ["AC/DC Tour Tee", tights], ["DC Comics shirt", "AC tee"], ["AC/DC Tour Tee", tights]],
    ["Show me shirts and tights", ["Cotton shirt", "Black hosiery"], ["Ankle socks", "Hoodie"], ["Cotton shirt", "Black hosiery"]],
    ["T-shirts by Motörhead", [tee], ["Plain T-shirt", "Metallica tour tee", "Motörhead poster"], [tee]],
  ] as const)("check the complete request %s, planner " + planned, async (text, right, wrong, expected) => {
    const result = await find(text, [...wrong, ...right], planned);
    expect(result.titles).toEqual(expected);
  });
}

for (const planned of [false, true]) {
  test.each([
    ["motorhead shirts", tee, "Metallica T-shirt"],
    ["stockings", tights, "Ankle socks"],
    ["motorhead shirts", "Motörhead Cap Sleeve T-Shirt", "Motörhead T-Shirt Cap"],
    ["motorhead shirts", "Motörhead T-shirt with patch pocket", "Motörhead T-shirt patch"],
    ["motorhead shirts", "Motörhead patch-pocket tee", "Motörhead tee iron-on patch"],
    ["motorhead shirts", "Motörhead Cap-sleeve T-shirt", "Motörhead poster"],
  ])("a single search for %s retains %s and rejects %s, planned " + planned, async (query, actual, wrong) => {
    for (const prefix of ["I want ", "Only "]) {
      const mixed = await find(prefix + query, [wrong, actual], planned, query);
      expect(mixed.titles).toEqual([actual]);
      const absent = await find(prefix + query, [wrong], planned, query);
      expect(absent.titles).toEqual([]);
    }
  });
}

for (const planned of [false, true]) {
  test.each([
    ["Motörhead T-shirt phone case", "Stockings for dolls"],
    ["Motörhead T-shirt design SVG", "Stockings knitting pattern"],
    ["Motörhead T-shirt quilt", "Fishnet stockings for a doll"],
    ["Motörhead T-Shirt Tour Poster, 18 x 24", "Stockings crochet pattern"],
    ["Motörhead T-shirt iPhone case", "Stockings PDF pattern"],
  ])("reject non-wearable listings %s and %s, plan " + planned, async (first, second) => {
    const right = "Motörhead Tour Poster Graphic T-Shirt";
    const mixed = await find(message, [first, second, right, tights], planned);
    expect(mixed.titles).toEqual([right, tights]);
    const absent = await find(message, [first, second], planned);
    expect(absent.titles).toEqual([]);
  });

  for (const pair of [false, true]) {
    const context = ", stockings " + pair + ", plan " + planned;
    const shop = (request: string, right: string, color: string, wrong: string, other: string) =>
      find("I want " + request + (pair ? " and stockings" : ""), [wrong, right, tights], planned,
        pair ? "" : request, [other, color, "Black"]);
    const wanted = (title: string) => pair ? [title, tights] : [title];

    test.each([
      ["black motorhead", tee, "Black", "Red"],
      ["red motorhead", tee, "Red", "Black"],
      ["black iron maiden", "Iron Maiden Tour Tee", "Black", "White"],
      ["black metallica", "Metallica Tour Tee", "Black", "White"],
      ["red black sabbath", "Black Sabbath Tour Tee", "Red", "Black"],
      ["black black sabbath", "Black Sabbath Tour Tee", "Black", "Red"],
      ["white blue oyster cult", "Blue Oyster Cult Tee", "White", "Blue"],
      ['white "Green Comet"', "Green Comet Tour Tee", "White", "Green"],
      ['green "Green Comet"', "Green Comet Tour Tee", "Green", "White"],
    ])("bind the selected offer to %s shirts" + context, async (phrase, title, color, other) => {
      const request = phrase + " shirts";
      const search = (variants: ReturnType<typeof shirtOffer>[]) =>
        find("I want " + request + (pair ? " and stockings" : ""), [{ title, variants }, tights], planned, pair ? "" : request);
      const correct = shirtOffer(101, color, 4200);
      const cheaper = shirtOffer(102, other, 1800);
      for (const variants of [[cheaper, correct], [correct, cheaper]]) {
        const result = await search(variants);
        expect(result.titles).toEqual(wanted(title));
        expect(result.items[0]).toMatchObject({
          listedColor: color, variantId: correct.id, priceCents: 4200,
          url: correct.url, image: correct.media[0].url, images: [correct.media[0].url],
        });
      }
      for (const unavailable of [cheaper, shirtOffer(103, "", 2000), shirtOffer(104, "Mystery", 2100)]) {
        const result = await search([unavailable]);
        expect(result.titles, unavailable.id).toEqual(pair ? [tights] : []);
      }
    });

    test.each([
      ["Green Day", "Black", "Day trip T-shirt", "Green"],
      ["Black Sabbath", "White", "Sabbath T-shirt", "Black"],
      ["Deep Purple", "Black", "Deep sea T-shirt", "Purple"],
      ["Pink Floyd", "White", "Floyd T-shirt", "Pink"],
    ])("require the complete artist name %s regardless of capitalization" + context, async (artist, color, wrong, other) => {
      const right = artist + " Tour Tee";
      for (const phrase of [artist, artist.toLowerCase(), '"' + artist.toLowerCase() + '"']) {
        const result = await shop(phrase + " shirts", right, color, wrong, other);
        expect(result.titles, phrase).toEqual(wanted(right));
        expect(result.items[0].listedColor, phrase).toBe(color);
      }
    });

    test.each([
      ["green shirt", "Classic shirt", "Green", "Cotton shirt", "Black"],
      ["green shirts", "Green Day tee", "Green", "Green Day Tour Tee", "Black"],
      ["green cotton tee", "Cotton tee", "Green", "Cotton T-shirt", "Black"],
      ["red Green Day shirts", "Green Day tee", "Red", "Green Day Tour Tee", "Black"],
    ])("respect an explicit color in %s" + context, async (request, right, color, wrong, other) => {
      const result = await shop(request, right, color, wrong, other);
      expect(result.titles).toEqual(wanted(right));
      expect(result.items[0].listedColor).toBe(color);
    });
  }
}
