import { afterEach, expect, test, vi } from "vitest";
import { answer } from "../worker/stylist";
import { clearShopCache } from "../worker/shop";
import type { Env } from "../worker/env";

const planner = vi.hoisted(() => ({ result: null as object | null }));
vi.mock("../worker/ai", () => ({
  ask: async (_: unknown, call: { maxTokens: number; parse: (p: object) => unknown }) =>
    planner.result && call.maxTokens === 1200 ? call.parse(planner.result) : null,
}));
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

const variant = (id: number, label: string, amount: number, available = true) => ({
  availability: { available }, url: "https://fixture.invalid/offer?variant=" + id,
  price: { amount, currency: "USD" }, options: [{ name: "Size", label }],
  media: [{ url: "https://fixture.invalid/image/" + id }],
});

async function discover(message: string, audience: "masculine" | "feminine", planned: boolean, photo = false,
    options: { title?: string; plan?: object } = {}) {
  const calls: { query: string; audience: string; ceiling?: number }[] = [];
  planner.result = planned ? {
    audience, photo_shows: photo ? "shopper" : "none", asks_for: "outfit",
    searches: [{ label: "Jacket", query: "leather coat" }, { label: "Pants", query: "jeans" }],
    ...options.plan,
  } : null;
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { query, filters } = JSON.parse(String(init.body)).params.arguments.catalog;
    const dept = filters.attributes?.[0].values[0] ?? "any";
    calls.push({ query, audience: dept, ceiling: filters.price?.max });
    const products = !/dress|bikini|swimsuit|shirt|tights|stockings|jeans|clothing|jacket/.test(query) ? [] : [{
      id: String(query.length) + query[0].charCodeAt(0), title: options.title ?? query,
      variants: [variant(1, "L", 2100), variant(2, "M", 10500), variant(3, "M", 4500), variant(4, "M", 1400, false)],
    }];
    return Response.json({ result: { structuredContent: { products } } });
  });
  const result = await answer({} as Env, { message, audience, closet: [], used: new Set(),
    past: [{ ask: "men’s shirts", reply: "", shown: [] }],
    ...(photo ? { photo: { contentType: "image/jpeg", base64: "" }, photoIntent: "me" as const } : {}) });
  expect(result.by).toBe(planned ? "ai" : "rules");
  return { calls, items: result.rails.flatMap(rail => rail.items) };
}

for (const planned of [false, true]) {
  test.each([
    ["This is me. I want to try on a bikini", "masculine", "bikini", "any"],
    ["This is me. I want to try on stockings", "masculine", "stockings", "any"],
    ["This is me. I want to try on jeans", "feminine", "jeans", "any"],
    ["This is me. I want to try on men's clothes", "feminine", "men's clothing", "Male"],
    ["This is me. I’m a man and I want to try on a red dress", "masculine", "red dress", "any"],
    ["This is me. I want to try on a men's black jacket", "feminine", "black jacket", "Male"],
    ["red dress", "masculine", "red dress", "any"],
    ["red dress for him", "masculine", "red dress", "any"],
    ["I'm a man looking for a women’s red dress", "masculine", "red dress", "Female"],
    ["I'm a woman looking for a men's black jacket", "feminine", "black jacket", "Male"],
    ["opaque bikini", "masculine", "opaque bikini", "any"],
    ["opaque bikini set", "feminine", "opaque bikini set", "any"],
    ["black swimsuit", "masculine", "black swimsuit", "any"],
    ["opaque bikini top", "feminine", "opaque bikini top", "any"],
    ["opaque bikini bottoms", "feminine", "opaque bikini bottoms", "any"],
    ["bikini top and bottom set", "masculine", "bikini set", "any"],
    ["men's black shirt", "feminine", "black shirt", "Male"],
  ] as const)("explicit garment %s beats a conflicting preference, planner " + planned, async (words, profile, query, audience) => {
    const result = await discover(words, profile, planned, true);
    expect(result.calls).toEqual([{ query, audience }]);
    expect(result.items.map(i => i.name)).toEqual([query]);
  });

  test.each([
    ["men's black shirt and women's tights", ["black shirt", "tights"]],
    ["red shirt and black tights", ["red shirt", "black tights"]],
    ["opaque bikini top and black bikini bottoms", ["opaque bikini top", "black bikini bottoms"]],
    ["bikini bottoms and matching top", ["bikini bottoms", "bikini top"]],
  ] as const)("exact separates %s, planner " + planned, async (message, pieces) => {
    const result = await discover(message, "masculine", planned);
    const departments = message.startsWith("men's") ? ["Male", "Female"] : ["any", "any"];
    expect(result.calls).toEqual(pieces.map((query, i) => ({ query, audience: departments[i] })));
    expect(result.items.map(i => i.name)).toEqual(pieces);
  });

  test("size and price survive conflicting departments, planner " + planned, async () => {
    const result = await discover("women's red dress size M under $50", "masculine", planned);
    expect(result.calls).toEqual([{ query: "red dress", audience: "Female", ceiling: 5000 }]);
    expect(result.items).toMatchObject([{ priceCents: 4500, url: "https://fixture.invalid/offer?variant=3" }]);
  });

  test.each([
    ["red dress", "red dress shirt"], ["opaque bikini", "opaque bikini top"],
    ["bikini top", "bikini bottoms"], ["bikini set", "bikini top sold separately"],
    ["bikini", "board shorts"], ["black swimsuit", "swimsuit cover-up"],
  ])("reject a substitute for %s: %s, planner " + planned, async (message, title) => {
    const result = await discover(message, "feminine", planned, true, { title });
    expect(result.items).toEqual([]);
  });

  test("empty explicit search keeps a strict cap and size, planner " + planned, async () => {
    const result = await discover("red dress size M under $15", "masculine", planned, true);
    expect(result.calls).toEqual([{ query: "red dress", audience: "any", ceiling: 1500 }]);
    expect(result.items).toEqual([]);
  });

  test("one size and cap on each separate piece, planner " + planned, async () => {
    const result = await discover("red shirt size M under $50 and black tights size L under $25", "feminine", planned);
    expect(result.calls).toEqual([{ query: "red shirt", audience: "any", ceiling: 5000 },
      { query: "black tights", audience: "any", ceiling: 2500 }]);
    expect(result.items.map(i => i.priceCents)).toEqual([4500, 2100]);
  });

  test("a single named shirt does not inherit a department in text, planner " + planned, async () => {
    const result = await discover("blue shirt for him", "feminine", planned);
    expect(result.calls).toEqual([{ query: "blue shirt", audience: "any" }]);
  });
}

test("a planner's inferred department does not survive as a query qualifier", async () => {
  const result = await discover("black shirt", "masculine", true, true,
    { plan: { searches: [{ label: "Shirt", query: "men's black shirt" }] } });
  expect(result.calls).toEqual([{ query: "black shirt", audience: "any" }]);
});

test("a matching planner query cannot restrict an unqualified dress to a profile", async () => {
  const result = await discover("red dress", "masculine", true, false,
    { plan: { searches: [{ label: "Red dress", query: "red dress" }] } });
  expect(result.calls).toEqual([{ query: "red dress", audience: "any" }]);
});

test("a teen's restricted photo request cannot reactivate a search the planner refused", async () => {
  const result = await discover("opaque bikini", "masculine", true, true,
    { plan: { under_18: true, searches: [], reply: "Use a clothed photo.", photo_shows: "body" } });
  expect(result.calls).toEqual([]);
  expect(result.items).toEqual([]);
});
