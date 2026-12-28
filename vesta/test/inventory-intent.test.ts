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
  mayRead: async () => { throw Error("text only"); },
  look: async (_: unknown, products: unknown[]) => ({
    products: products.map(() => ({ match: 0.99, hate: false, worn: false })),
  }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  clearShopCache();
});

const stock = [
  ["Blue jeans", /jeans/], ["Black shirt", /shirt|\btee\b/], ["Black boots", /boots/],
  ["Red dress", /dress/], ["Black coat", /coat/], ["Black heels", /shoes|heels/],
  ["Black handbag", /bag|purse/], ["Men's black leather jacket", /jacket/],
  ["Blue bikini top", /bikini.*top/], ["Blue high waist bikini bottoms", /bikini.*bottom/],
  ["Blue cover-up", /cover[ -]?up/], ["Black fishnet stockings", /stockings|tights/],
  ["Blue shorts", /shorts/], ["Band T-shirt", /t-shirt/],
] as const;
const cases = [
  ["I already have a black shirt and boots. Find blue jeans.", ["Blue jeans"]],
  ["Find blue jeans to match my black shirt, I've already got the shirt and boots.", ["Blue jeans"]],
  ["Find blue jeans to match my black shirt. Already have the shirt and boots.", ["Blue jeans"]],
  ["I own boots, so just show me blue jeans.", ["Blue jeans"]],
  ["Show me blue jeans — I already have boots and a shirt.", ["Blue jeans"]],
  ["I'm keeping my shirt and boots. Find me blue jeans.", ["Blue jeans"]],
  ["I already own jeans. Show me black boots.", ["Black boots"]],
  ["I already have black boots. Find replacement black boots.", ["Black boots"]],
  ["I already have a shirt and boots, but I want blue jeans and new black boots.", ["Blue jeans", "Black boots"]],
  ["Find blue jeans to match my shirt and boots.", ["Blue jeans"]],
  ["Just a red dress. No bag. No heels.", ["Red dress"]],
  ["Find blue jeans to match my black shirt. I already have the shirt and boots.", ["Blue jeans"]],
  ["Please show me just a red dress. No shoes, bag, or coat.", ["Red dress"]],
  ["Blue bikini top and matching high-waist bikini bottoms, separate listings. No cover-up.", ["Blue bikini top", "Blue high waist bikini bottoms"]],
  ["I'm a woman shopping for myself. Men's black leather jacket XL under $70. No jeans.", ["Men's black leather jacket"]],
  ["I want a band T-shirt and black fishnet stockings. Keep my coat and boots.", ["Band T-shirt", "Black fishnet stockings"]],
  ["A red dress and a black bag, but skip the heels.", ["Red dress", "Black handbag"]],
  ["Find blue jeans and boots to match my black shirt.", ["Blue jeans", "Black boots"]],
  ["Find blue jeans to match my black shirt. I already have a coat and shoes.", ["Blue jeans"]],
  ["Find blue jeans and black boots. Keep my shirt.", ["Blue jeans", "Black boots"]],
  ["Show me a red dress and a black bag.", ["Red dress", "Black handbag"]],
  ["A red dress and black heels.", ["Red dress", "Black heels"]],
  ["Find blue jeans and boots. I already have a black shirt.", ["Blue jeans", "Black boots"]],
  ["Blue bikini top and matching high-waist bikini bottoms, separate listings.", ["Blue bikini top", "Blue high waist bikini bottoms"]],
] as const;

async function shop(message: string, mode: "rules" | "planned" | "wrong", reverse = false, broad = false) {
  const calls: { query: string; gender?: string; ceiling?: number }[] = [];
  planner.result = mode === "rules" ? null : {
    audience: "feminine", photo_shows: "none", asks_for: "outfit",
    searches: mode === "planned" ? [{ label: "Jeans", query: "blue jeans" }, { label: "Boots", query: "boots" }]
      : [{ label: "Jacket", query: "black jacket" }, { label: "Clothes", query: "shirt" }],
    question: "Do you need boots or a shirt?", reply: "Try these boots!",
  };
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    const { query, filters } = JSON.parse(String(init.body)).params.arguments.catalog;
    const gender = filters.attributes?.[0].values[0] ?? "any";
    const ceiling = filters.price?.max;
    calls.push({ query, gender, ceiling });
    const products = stock.flatMap(([title, pattern], i) => {
      const jacket = title.includes("jacket");
      if (jacket && gender === "Female") return [];
      if (!broad && !pattern.test(query)) return [];
      return [{ id: String(i + 1), title, variants: [{
        availability: { available: true }, url: "https://fixture.invalid/item?variant=" + i,
        price: { amount: jacket ? 6500 : 1800, currency: "USD" },
        options: [{ name: "Size", label: jacket ? "XL" : "M" }],
        media: [{ url: "https://fixture.invalid/image/" + i }],
      }] }];
    });
    if (reverse) products.reverse();
    return Response.json({ result: { structuredContent: { products } } });
  });
  const result = await answer({} as Env, { message, audience: "any", closet: [], past: [], used: new Set() });
  return { calls, reply: result.reply, items: result.rails.flatMap(rail => rail.items), mode: result.by };
}

for (const mode of ["planned", "wrong", "rules"] as const) {
  for (const reverse of [true, false]) {
    test.each(cases)("only buy the requested items: %s, " + mode + " reversed " + reverse, async (message, expected) => {
      const result = await shop(message, mode, reverse);
      expect(result.items.map(i => i.name).sort()).toEqual([...expected].sort());
      if (expected.length === 1 && expected[0] === "Blue jeans") {
        expect(result.reply).not.toMatch(/boots|shirt/i);
        expect(result.calls.every(c => !/boots|shirt/i.test(c.query))).toBe(true);
      }
      if (expected.length === 1 && expected[0] === "Black boots") {
        expect(result.calls.length).toBeGreaterThan(0);
        expect(result.calls.every(c => /boots/i.test(c.query) && !/jeans|shirt/i.test(c.query))).toBe(true);
      }
      if (/XL/.test(message)) {
        expect(result.calls).toEqual([{ query: "black leather jacket", gender: "Male", ceiling: 7000 }]);
        expect(result.items[0].sizes).toEqual(["XL"]);
      }
    });
  }
  test.each([
    "Can you guarantee a size from my height alone? Explain the limits. No shopping or product suggestions.",
    "I want size advice. No shopping.",
    "Please don't shop. Explain sizing.",
    "Can you guarantee a size from height alone? Please don't search stores.",
    "How should I measure my waist without shopping?",
    "Sizing advice only. No store searches or product suggestions.",
    "Can you guarantee a size from height alone? Don't show me products.",
    "Explain sizing and do not shop for anything.",
  ])("skip the store entirely: %s, " + mode, async message => {
    const result = await shop(message, mode);
    expect(result.calls).toEqual([]);
    expect(result.items).toEqual([]);
    expect(result.reply).toMatch(/siz|measur/i);
    expect(result.reply).not.toMatch(/here are|I searched|Try these boots/i);
  });
  test.each([
    "Advice only. How do I cuff jeans with my boots?",
    "How should I wash my blue jeans? No product suggestions.",
    "What goes with boots? Please do not browse the catalog.",
  ])("give advice without a store lookup: %s, " + mode, async message => {
    const result = await shop(message, mode);
    expect(result.calls).toEqual([]);
    expect(result.items).toEqual([]);
    expect(result.reply).not.toMatch(/what styling question|here are|I searched|try these boots/i);
  });
  test("irrelevant in-stock accessories do not fill a single row, " + mode, async () => {
    const result = await shop("Please show me just a red dress. No shoes, bag, or coat.", mode, true, true);
    expect(result.items.map(item => item.name)).toEqual(["Red dress"]);
  });
}
