import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { clearShopCache } from "../worker/shop";
import listings from "./fixtures/origin-listings.json";
import { server, stopServer } from "./helpers";

beforeEach(() => clearShopCache());
afterEach(() => vi.unstubAllGlobals());
afterAll(stopServer);

type Listing = (typeof listings.queries)[number]["products"][number];
let next = 1000;
/** A store product built from a real recorded listing: the title, seller and listing text are the seller's own. */
function product(l: Listing, sizes = ["S", "M", "L"], featured = sizes[0], amount = 4500) {
  const id = ++next;
  return {
    id: "gid://shopify/p/" + id, title: l.title, description: { plain: l.description },
    metadata: { unique_selling_points: l.usp, top_features: l.features },
    options: [{ name: "Size", values: sizes.map(label => ({ label, available: true, exists: true })) }],
    variants: [variant(id, l.seller, featured, amount)],
  };
}
function variant(id: number, seller: string, size: string, amount: number) {
  return { id: "gid://shopify/ProductVariant/" + id + size, url: "https://shop.example/p" + id + "?size=" + size,
    options: [{ name: "Size", label: size }], price: { currency: "USD", amount }, availability: { available: true },
    seller: { name: seller, id: "gid://shopify/Shop/" + id }, media: [{ type: "image", url: "https://cdn.shopify.com/p" + id + ".jpg" }] };
}
const page = (products: unknown[]) => ({ result: { structuredContent: { products, pagination: { has_next_page: false } } } });
const recorded = (query: string) => listings.queries.find(q => q.query === query)!.products;

async function shop(store: (catalog: any) => unknown) {
  const { browser, storeCalls, aiCalls } = await server({
    env: { LIMITER: { limit: async () => ({ success: true }) } as RateLimit },
    ai: () => { throw new Error("Direct store search must never invoke a model"); },
    store,
  });
  const guest = await browser(false);
  const search = async (message: string) => {
    const reply = await guest.send("POST", "/api/store-search", { message });
    expect(reply.status).toBe(200);
    expect(aiCalls).toHaveLength(0);
    return reply.data as { items: any[]; requestedSize?: string; note?: string; broader?: string };
  };
  return { search, storeCalls };
}

describe("a named tradition", () => {
  test("traditional Russian clothes: only what sellers describe as Russian, and the rest is named, not shown", async () => {
    const base = recorded("traditional Russian clothes").map(l => product(l));
    const extra: Record<string, unknown[]> = {
      kosovorotka: recorded("kosovorotka").map(l => product(l)),
      telnyashka: recorded("telnyashka").slice(0, 3).map(l => product(l)),
      "pavlovo posad shawl": recorded("pavlovo posad shawl").slice(0, 2).map(l => product(l)),
    };
    const { search, storeCalls } = await shop(c => page(c.query === "traditional Russian clothes" ? base : extra[c.query] ?? []));
    const found = await search("traditional Russian clothes");
    const names = found.items.map(i => i.name);
    expect(names).toContain("Kosovorotka shirt");
    expect(names.some(n => /telnyashka/i.test(n))).toBe(true);
    expect(names.filter(n => /vyshyvanka|ukrain|kurta|\bkosovo\b|candy|shirts of russia/i.test(n))).toEqual([]);
    expect(found.items.some(i => /Vyshyvanka|UaThreads|PinkPhulkari/.test(i.store))).toBe(false);
    expect(found.note).toMatch(/Russian/);
    expect(found.note).toMatch(/left out .*Ukrainian/i);
    expect(storeCalls.map(c => c.query)).toEqual(expect.arrayContaining(["traditional Russian clothes", "kosovorotka", "telnyashka"]));
  });

  test("traditional Russian shirt for a man: says plainly when only another tradition turned up", async () => {
    const ukrainian = recorded("traditional Ukrainian shirt").map(l => product(l));
    const { search } = await shop(c => page(/russian/i.test(c.query) ? ukrainian : []));
    const found = await search("traditional Russian shirt for a man");
    expect(found.items).toEqual([]);
    expect(found.note).toMatch(/couldn.t verify|no seller/i);
    expect(found.note).toMatch(/Ukrainian/);
    expect(found.note).not.toMatch(/brighter|broader search/i);
  });

  test("a women's piece is not offered to a man", async () => {
    const tel = recorded("telnyashka").map(l => product(l));
    const { search } = await shop(() => page(tel));
    const found = await search("telnyashka for a man");
    expect(found.items.length).toBeGreaterThan(3);
    expect(found.items.filter(i => /women/i.test(i.name))).toEqual([]);
  });

  test("an ordinary search is untouched: no note and no extra store calls", async () => {
    const jackets = recorded("telnyashka").slice(0, 2).map(l => ({ ...product(l), title: "Black leather jacket " + next }));
    const { search, storeCalls } = await shop(() => page(jackets));
    const found = await search("black leather jacket");
    expect(found.items).toHaveLength(2);
    expect(found.note).toBeUndefined();
    expect(storeCalls).toHaveLength(1);
  });
});

describe("a requested size", () => {
  const jacket = { title: "Black leather jacket", seller: "Moto Store", description: "", usp: [], features: [] } as unknown as Listing;

  test("the seller lists the size but the search showed another one: ask the store for that exact offer", async () => {
    const p = product(jacket, ["S", "M", "L"], "S", 19900);
    const { search, storeCalls } = await shop(c => c.id
      ? { result: { structuredContent: { product: { ...p, selected: c.selected, variants: [variant(7, "Moto Store", "M", 20900)] } } } }
      : page([p]));
    const found = await search("black leather jacket size M");
    expect(found.items).toHaveLength(1);
    expect(found.items[0]).toMatchObject({ featuredSize: "M", priceCents: 20900, url: "https://shop.example/p7?size=M" });
    expect(storeCalls.filter(c => c.id)).toEqual([expect.objectContaining({ id: p.id, selected: [{ name: "Size", label: "M" }] })]);
  });

  test("the store answers with a different size than asked: never show it as the requested size", async () => {
    const p = product(jacket, ["S", "M", "L"], "S");
    const { search } = await shop(c => c.id
      ? { result: { structuredContent: { product: { ...p, selected: [{ name: "Size", label: "L" }], variants: [variant(8, "Moto Store", "L", 100)] } } } }
      : page([p]));
    const found = await search("black leather jacket size M");
    expect(found.items).toEqual([]);
  });

  test("the exact-offer lookup fails: the search still answers", async () => {
    const p = product(jacket, ["S", "M", "L"], "S");
    const { search } = await shop(c => c.id ? { error: { message: "busy" } } : page([p]));
    const found = await search("black leather jacket size M");
    expect(found.items).toEqual([]);
    expect(found.note).toBeTruthy();
  });

  test("no seller lists that label: say so and offer the same search without the size", async () => {
    const p = product(jacket, ["XS", "S", "M", "L", "XL"], "XS");
    const { search, storeCalls } = await shop(() => page([p]));
    const found = await search("black leather biker jacket under $250 for a man size 34");
    expect(found.items).toEqual([]);
    expect(found.note).toMatch(/size 34/);
    expect(found.broader).toBe("black leather biker jacket under $250 for a man");
    expect(storeCalls.filter(c => c.id)).toEqual([]);
  });
});

describe("review findings, 2027-01-02", () => {
  const jacket = { title: "Black leather jacket", seller: "Moto Store", description: "", usp: [], features: [] } as unknown as Listing;
  const limited = { result: { isError: true, content: [{ text: "rate limited" }], _meta: { "com.shopify/error": { code: "rate_limited", retry_after: 60 } } } };

  test("a throttled exact-size lookup never pauses the store search itself", async () => {
    const sized = product(jacket, ["S", "M", "L"], "S");
    const { search, storeCalls } = await shop(c => c.id ? limited : page(c.query.includes("boots") ? [{ ...product(jacket, ["M"], "M"), title: "Black boots" }] : [sized]));
    const first = await search("black leather jacket size M");
    expect(first.items).toEqual([]);
    const next = await search("black boots");
    expect(next.items).toHaveLength(1);
    expect(storeCalls.filter(c => c.id).length).toBeLessThanOrEqual(8);
  });

  test("failed size lookups are not remembered as a real empty result", async () => {
    const sized = product(jacket, ["S", "M", "L"], "S");
    let fail = true;
    const { search } = await shop(c => c.id
      ? (fail ? { error: { message: "busy" } } : { result: { structuredContent: { product: { ...sized, selected: c.selected, variants: [variant(7, "Moto Store", "M", 20900)] } } } })
      : page([sized]));
    expect((await search("black leather jacket size M")).items).toEqual([]);
    fail = false;
    expect((await search("black leather jacket size M")).items).toHaveLength(1);
  });

  test("at most eight exact-size lookups for one search, both pages together", async () => {
    const many = Array.from({ length: 10 }, () => product(jacket, ["S", "M"], "S")).map((p, i) => ({ ...p, title: "Black leather jacket " + i }));
    const more = Array.from({ length: 10 }, () => product(jacket, ["S", "M"], "S")).map((p, i) => ({ ...p, title: "Black leather jacket b" + i }));
    const { search, storeCalls } = await shop(c => c.id ? { error: { message: "busy" } }
      : { result: { structuredContent: { products: c.pagination.cursor ? more : many, pagination: { has_next_page: !c.pagination.cursor, cursor: "next" } } } });
    await search("black leather jacket size M");
    expect(storeCalls.filter(c => c.id).length).toBeLessThanOrEqual(8);
  });

  test("the offer to search without the size keeps the product's own words", async () => {
    const { search } = await shop(() => page([]));
    expect((await search("plus size dress size 14")).broader).toBe("plus size dress");
    expect((await search("king size robe size L")).broader).toBe("king size robe");
  });

  test("a named tradition with a size nobody lists gives the size reason, not a tradition one", async () => {
    const tel = recorded("telnyashka").map(l => product(l, ["S", "L"], "S"));
    const { search } = await shop(() => page(tel));
    const found = await search("telnyashka size 6XL");
    expect(found.items).toEqual([]);
    expect(found.note).toMatch(/size 6XL/i);
    expect(found.broader).toBe("telnyashka");
  });

  test("a color asked with a tradition is respected", async () => {
    const kos = recorded("kosovorotka")[0];
    const red = { ...product(kos), options: [{ name: "Color", values: [{ label: "Red" }] }] };
    (red.variants[0].options as any[]).push({ name: "Color", label: "Red" });
    const { search } = await shop(() => page([red]));
    expect((await search("black kosovorotka")).items).toEqual([]);
  });
});

