import { afterEach, expect, test, vi } from "vitest";
import { answer } from "../worker/stylist";
import { clearShopCache } from "../worker/shop";
import { productLimits, requestedSeparates } from "../worker/rules";
import type { Env } from "../worker/env";

const planner = vi.hoisted(() => ({ value: null as object | null }));
vi.mock("../worker/ai", () => ({
  ask: async (_: unknown, call: { maxTokens: number; parse: (p: object) => unknown }) =>
    planner.value && call.maxTokens === 1200 ? call.parse(planner.value) : null,
}));
vi.mock("../worker/eyes", () => ({
  MAX_PHOTOS: 8,
  mayRead: async () => { throw Error("text only"); },
  look: async (_: unknown, inputs: unknown[]) => ({
    products: inputs.map(() => ({ match: 0.99, hate: false, worn: false })),
  }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  clearShopCache();
});

const messages = [
  "Don't show me products over $50. Find blue jeans.",
  "Don't show me products over $50, just find blue jeans.",
  "Find blue jeans. Don't show me products over $50.",
  "Find blue jeans. Don't show me products over $50 please.",
  "Please do not show me any products above $50. Find blue jeans.",
  "Show blue jeans up to $50.",
  "No shopping. How do I cuff jeans?",
  "Show blue jeans. Do not show me products over $50. No accessories.",
];

async function probe(message: string, mode: "rules" | "aligned" | "conflict", reverse: boolean, amount = 4700, distractor = false) {
  const calls: [string, number][] = [];
  const jeans = { label: "Jeans", query: "blue jeans" };
  planner.value = mode === "rules" ? null : {
    audience: "masculine", photo_shows: "none", asks_for: mode === "aligned" ? "one garment" : "outfit",
    searches: mode === "aligned" ? [jeans] : [{ label: "Boots", query: "black boots" },
      { ...jeans, query: distractor ? "red jeans" : "blue jeans" }],
  };
  vi.stubGlobal("fetch", async (_: string, req: RequestInit) => {
    const { query, filters } = JSON.parse(String(req.body)).params.arguments.catalog;
    calls.push([query, filters.price?.max]);
    const stock = [["Blue jeans", amount], ["Black boots", 2800], [distractor ? "Red jeans" : "Blue premium jeans", distractor ? 1900 : 5001]] as const;
    const products = stock.flatMap(([title, amount], i) =>
      !query.includes(title.endsWith("boots") ? "boots" : "jeans") ? [] : [{
        id: String(i + 1), title, variants: [{
          availability: { available: true }, url: "https://fixture.invalid/item?variant=" + i,
          price: { amount, currency: "USD" }, media: [{ url: "https://fixture.invalid/image/" + i }],
        }],
      }]);
    if (reverse) products.reverse();
    return Response.json({ result: { structuredContent: { products } } });
  });
  const answerData = await answer({} as Env, { message, past: [], closet: [], used: new Set() });
  return { calls, shown: answerData.rails.flatMap(rail => rail.items.map(item => item.name)) };
}

for (const mode of ["rules", "aligned", "conflict"] as const) {
  for (const reverse of [false, true]) {
    for (const amount of [4999, 5000, 5001]) {
      test.each([
        "Don't show me products over $50. Find blue jeans.",
        "Find blue jeans. Don't show me products over $50.",
        "Find blue jeans. Don't show me products over $50 please.",
        "Find blue jeans. Don't show me products over $50. No accessories.",
        "Don't show me products. How should I care for suede boots?",
      ])("color distractor " + mode + ", reverse " + reverse + ", cents " + amount + ": %s", async message => {
        const { calls, shown } = await probe(message, mode, reverse, amount, true);
        const shopping = !message.includes("suede boots");
        expect(calls).toEqual(shopping ? [["blue jeans", 5000]] : []);
        expect(shown).toEqual(shopping && amount <= 5000 ? ["Blue jeans"] : []);
      });
    }
    test.each(messages)("filter order " + mode + ", reverse " + reverse + ": %s", async message => {
      const { calls, shown } = await probe(message, mode, reverse);
      const shopping = !message.startsWith("No shopping");
      expect(calls).toEqual(shopping ? [["blue jeans", 5000]] : []);
      expect(shown).toEqual(shopping ? ["Blue jeans"] : []);
    });
  }
  test.each([4999, 5000])("an exact cent ceiling " + mode + " %i", async amount => {
    const { calls, shown } = await probe("Don't show me products over $49.99. Find blue jeans, please.", mode, false, amount);
    expect(calls).toEqual([["blue jeans", 4999]]);
    expect(shown).toEqual(amount === 4999 ? ["Blue jeans"] : []);
  });
  test.each([
    "Don't show me products above $50. No shopping. Explain sizing.",
    "Find blue jeans. No shopping. Don't show me items over $50.",
    "Don't show me products. Find blue jeans.",
    "Please don't show me products over $50.",
    "Don't show me products over $50. No accessories.",
    "Don't show me products above $50. Thanks.",
    "Don't show me products over $50. No jeans.",
    "Don't show me products over $50. Advice only about blue jeans.",
    "Don't show me products over $50. How do I cuff jeans?",
    "Don’t show me products above $50, advice only. Explain sizing.",
  ])("genuine opt-out wins, " + mode + ": %s", async message => {
    const result = await probe(message, mode, false);
    expect(result.calls).toEqual([]);
    expect(result.shown).toEqual([]);
  });
}

test.each([
  ["Don't recommend products above $60. Find blue jeans under $50.", 5000],
  ["Don't show me items over $50. Find blue jeans under $60.", 5000],
  ["Don't show me items over $50. Find blue jeans. Don't show me products that cost more please.", 5000],
])("the strictest ceiling survives: %s", (message, cap) => {
  const pieces = requestedSeparates(productLimits(message));
  expect(pieces.map(p => [p.query, p.prices.maxPriceCents])).toEqual([["blue jeans", cap]]);
});

test("a negative color and accessory clause remain in force", () => {
  const [piece] = requestedSeparates(productLimits("Find blue jeans. Don't show me products in red. No accessories."));
  expect(piece.query).toBe("blue jeans");
  expect(piece.accepts("Blue jeans")).toBe(true);
  expect(piece.accepts("Red and blue jeans")).toBe(false);
});

test.each([
  ["Shirt under $35 and stockings under $20. No accessories.", 3500, 2000],
  ["Don't show me items above $25. Shirt under $35 and stockings under $20.", 2500, 2000],
  ["Show a shirt and stockings. Don't show me products above $25.", 2500, 2500],
  ["Show a shirt under $15 and stockings. Don't show me products above $25.", 1500, 2500],
])("the shared product filter cannot merge separate caps on %s", (message, first, second) => {
  const pieces = requestedSeparates(productLimits(message));
  expect(pieces.map(piece => [piece.query, piece.prices.maxPriceCents])).toEqual([["shirt", first], ["stockings", second]]);
});
