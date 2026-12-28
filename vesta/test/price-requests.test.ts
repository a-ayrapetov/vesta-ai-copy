import { afterEach, expect, test, vi } from "vitest";
import { priceBounds, priceLimit, withoutPrices } from "../shared/asked";
import { answerByRules } from "../worker/rules";
import { clearShopCache } from "../worker/shop";

afterEach(() => {
  clearShopCache();
  vi.unstubAllGlobals();
});

test.each([
  ["black boots under 50", 5000],
  ["black boots under 50 for work", 5000],
  ["boots under 50 in black", 5000],
  ["boots 50 or less", 5000],
  ["black boots $50 max", 5000],
  ["black boots $50 or less", 5000],
  ["black boots up to USD 50", 5000],
  ["black boots under $49.99", 4999],
  ["Nike Air Max 90 under $1,200.50", 120050],
  ["boots under 5 feet", undefined],
  ["boots for someone under 18 years old", undefined],
  ["boots for boys under 12", undefined],
  ["jeans size 32x34, max 2 colors", undefined],
  ["Nike Air Max 90", undefined],
  ["outfit under $100 total and $60 max each", undefined],
  ["boots under $80 and coat under $100", undefined],
] as const)("the direct search ceiling for %s", (words, limit) => {
  expect(priceLimit(words)).toBe(limit);
});

test.each([
  ["jeans for men over 50", {}],
  ["jeans for ages between 30 and 50", {}],
  ["jeans under 32 inches", {}],
  ["jeans no less than $50", { minPriceCents: 5000 }],
  ["jeans nothing over $50", { maxPriceCents: 5000 }],
  ["jeans $40 to 50", { minPriceCents: 4000, maxPriceCents: 5000 }],
  ["jeans between 40 and 50 dollars", { minPriceCents: 4000, maxPriceCents: 5000 }],
  ["boots between $40 and 50 and 8 wide", { minPriceCents: 4000, maxPriceCents: 5000 }],
  ["boots size 8 and between 40 and $50", { minPriceCents: 4000, maxPriceCents: 5000 }],
  ["boots size 8 and $49.99 max", { maxPriceCents: 4999 }],
  ["boots under $50 and 8 wide", { maxPriceCents: 5000 }],
  ["boots under $50 total", { maxPriceCents: 5000 }],
  ["boots under $50 total and size 8", { maxPriceCents: 5000 }],
  ["black and white boots under $50 total", { maxPriceCents: 5000 }],
  ["boots under $50 total and free shipping", { maxPriceCents: 5000 }],
  ["boots under $50 for the whole day", { maxPriceCents: 5000 }],
  ["boots under $50 with a whole grain leather upper", { maxPriceCents: 5000 }],
  ["boots in black and white under $50 total", { maxPriceCents: 5000 }],
  ["boots under $50 all in", { maxPriceCents: 5000 }],
  ["boots under $50 altogether", { maxPriceCents: 5000 }],
  ["boots for under $50 everything included", { maxPriceCents: 5000 }],
  ["look for black boots under $50 total", { maxPriceCents: 5000 }],
  ["boots with a vintage look under $50 total", { maxPriceCents: 5000 }],
  ["boots in both black and white under $50 total", { maxPriceCents: 5000 }],
  ["boots under $50 - 8 wide", { maxPriceCents: 5000 }],
  ["boots, EU 43 - $50 max", { maxPriceCents: 5000 }],
  ["boots UK 9.5 - $50 max", { maxPriceCents: 5000 }],
  ["boots size 8 - $50 max", { maxPriceCents: 5000 }],
  ["boots US 9 - $40-50", { minPriceCents: 4000, maxPriceCents: 5000 }],
  ["boots $40-50", { minPriceCents: 4000, maxPriceCents: 5000 }],
  ["boots 40 - $50", { minPriceCents: 4000, maxPriceCents: 5000 }],
  ["look for both a coat and black boots under $50 total", {}],
  ["boots and a necklace under $50 total", {}],
  ["boots and a watch under $50 total", {}],
  ["boots and a backpack under $50 total", {}],
  ["boots and earrings under $50 total", {}],
  ["boots and sunglasses under $50 total", {}],
  ["a complete look for $100 total", {}],
  ["$80 total for both", {}],
  ["coat and black boots under $50 total", {}],
  ["boots plus a winter coat under $50 total", {}],
  ["boots and black jeans under $50 total", {}],
  ["boots and black jeans under $50 all in", {}],
  ["wedding outfit under $50 altogether", {}],
  ["whole outfit for $50", {}],
  ["$50 for everything", {}],
  ["wedding outfit under $100 total", {}],
  ["boots and coat under $100 total", {}],
  ["boots + a hat for $50 total", {}],
  ["what goes with my boots for $100 total?", {}],
  ["jeans over $40 and under $50", { minPriceCents: 4000, maxPriceCents: 5000 }],
] as const)("distinguish price bounds from measurements and ages in %s", (words, bounds) => {
  expect(priceBounds(words)).toEqual(bounds);
});

test("stripping a price keeps the size on either side of 'and'", () => {
  expect(withoutPrices("boots size 8 and $50 max")).toContain("size 8");
  expect(withoutPrices("boots under $50 and 8 wide")).toContain("8 wide");
  expect(withoutPrices("boots under $50 - 8 wide")).toContain("8 wide");
  expect(withoutPrices("boots, EU 43 - $50 max")).toContain("EU 43");
});

// The store deliberately ignores every filter. Check both what was sent and what a shopper sees.
async function offers(message: string, previous = "", withPhoto = false) {
  const products = [2999, 4500, 4999, 8500, 18500].map(amount => ({
    id: String(amount), title: "Black boots " + amount,
    variants: [{ price: { amount, currency: "USD" }, url: "https://store.example/" + amount }],
    media: [{ url: "https://cdn.shopify.com/boots.jpg" }],
  }));
  const calls: { query?: string; like?: unknown[]; filters: { price?: { min?: number; max?: number } } }[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)).params.arguments.catalog);
    return Response.json({ result: { structuredContent: { products } } });
  });
  const result = await answerByRules({
    message, closet: [], used: new Set(),
    past: previous ? [{ ask: previous, reply: "", shown: [] }] : [],
    photo: withPhoto ? { contentType: "image/jpeg", base64: "AA==" } : undefined,
  });
  expect(calls).toHaveLength(1);
  return { request: calls[0], prices: result.rails.flatMap(r => r.items.map(i => i.priceCents)), reply: result.reply };
}

test.each([
  ["under $49.99", { max: 4999 }, [2999, 4500, 4999]],
  ["50 or less", { max: 5000 }, [2999, 4500, 4999]],
  ["$40 to 50", { min: 4000, max: 5000 }, [4500, 4999]],
  ["between 40 and 50 dollars", { min: 4000, max: 5000 }, [4500, 4999]],
  ["at least $40 and at most $50", { min: 4000, max: 5000 }, [4500, 4999]],
  ["up to USD 50", { max: 5000 }, [2999, 4500, 4999]],
  ["at least $50", { min: 5000 }, [8500, 18500]],
  ["$50 or more", { min: 5000 }, [8500, 18500]],
  ["between $40 and $50", { min: 4000, max: 5000 }, [4500, 4999]],
  ["$30-$49.99", { min: 3000, max: 4999 }, [4500, 4999]],
] as const)("without AI, black boots %s must fit the requested prices", async (words, bounds, prices) => {
  const { request, prices: shown } = await offers("black boots " + words);
  expect(request.filters.price).toEqual(bounds);
  expect(shown).toEqual(prices);
  expect(request.query).toBe("black boots");
});

test("the price range survives a color follow-up", async () => {
  const { request, prices } = await offers("in black", "boots between $40 and $50");
  expect(request.filters.price).toEqual({ min: 4000, max: 5000 });
  expect(prices).toEqual([4500, 4999]);
});

test("a photo fallback uses only garment words and respects the price cap without AI", async () => {
  const { request, prices } = await offers("boots like this under $50", "", true);
  expect(request.like).toBeUndefined();
  expect(request.query).toMatch(/boots/i);
  expect(request.filters.price).toEqual({ max: 5000 });
  expect(prices).toEqual([2999, 4500, 4999]);
});

test.each([{}, { priceCents: 700, currency: "EUR" }])("an incomplete or mixed look cannot advertise a USD total for %j", async other => {
  const { lookTotal } = await import("../shared/offerKey");
  expect(lookTotal([{ priceCents: 3000 }, other])).toBeUndefined();
  expect(lookTotal([{ priceCents: 3000 }, { priceCents: 1399, currency: "USD" }])).toBe(4399);
});
