import { afterAll, afterEach, expect, test, vi } from "vitest";
import { searchShops } from "../worker/shop";
import { server, stopServer } from "./helpers";

afterEach(() => vi.unstubAllGlobals());
afterAll(stopServer);

function variant(id: number, size = "M", color?: string, amount = 2800) {
  return {
    id: "gid://shopify/ProductVariant/" + id,
    url: "https://shop.example/item?variant=" + id,
    options: [{ name: "Size", label: size }, ...(color ? [{ name: "Color", label: color }] : [])],
    price: { currency: "USD", amount },
    seller: { name: "Merchant " + id, id: "gid://shopify/Seller/" + id },
    media: [{ url: "https://cdn.shopify.com/offer" + id + ".jpg" }],
  };
}

function product(id: number, title: string, variants = [variant(id)]) {
  return { id: "gid://shopify/Product/" + id, title, variants };
}

function page(products: ReturnType<typeof product>[], cursor?: string) {
  return { result: { structuredContent: { products, pagination: { has_next_page: !!cursor, cursor } } } };
}

for (const path of ["/api/store-search", "/api/search"]) {
  const member = path === "/api/search";
  async function fixture(store: (cursor?: string) => unknown) {
    const { browser, storeCalls, aiCalls } = await server({
      env: { LIMITER: { limit: async () => ({ success: true }) } as RateLimit },
      ai: () => { throw new Error("Direct store search must never invoke a model"); },
      store: catalog => store(catalog.pagination.cursor),
    });
    const shopper = await browser(member);
    const send = (message: string) => shopper.send("POST", path, { message }, member ? { accept: "application/x-ndjson" } : {});
    const search = async (message: string) => {
      const reply = await send(message);
      expect(aiCalls).toHaveLength(0);
      expect(reply.status).toBe(200);
      return member ? reply.data.rails.flatMap((rail: { items: unknown[] }) => rail.items) : reply.data.items;
    };
    return { search, send, storeCalls, aiCalls };
  }

  test.each([
    ["Motorhead shirts", ["Metallica shirt", "Motörhead shirt poster"], "Motörhead Tee"],
    ["Stockings", ["Cotton socks", "Stockings sewing pattern"], "Black fishnet stockings"],
    ["Black shirt", ["Red shirt"], "Black cotton shirt"],
    ["Blue jeans", ["Kids blue jeans"], "Blue jeans"],
  ] as const)("%s keeps only the requested product on " + path, async (message, distractors, match) => {
    const { search, storeCalls } = await fixture(() => page([...distractors, match].map((title, i) => product(i + 1, title)), "next"));
    expect(await search(message)).toMatchObject([{ name: match }]);
    expect(storeCalls).toHaveLength(1);
  });

  test("recover one exact size, color and merchant offer on " + path, async () => {
    const blue = variant(4, "M", "Blue", 5000);
    const { search, storeCalls } = await fixture(cursor => cursor
      ? page([product(2, "Blue jeans", [variant(3, "M", "Red", 1900), blue])], "third")
      : page([product(1, "Blue jeans", [variant(1, "L", "Blue"), variant(2, "M", "Red")])], "next"));
    const found = await search("Blue jeans size M up to $50");
    expect(storeCalls.map(c => c.pagination.cursor)).toEqual([undefined, "next"]);
    const offer = { priceCents: 5000, url: blue.url, store: blue.seller.name, image: blue.media[0].url,
      variantId: blue.id, sellerId: blue.seller.id, listedColor: "Blue" };
    expect(found).toMatchObject([{ ...offer, sizes: ["M"] }]);
    if (member) expect(found[0].listedSize).toBe("M");
    else expect(found[0].sizeOffers).toEqual([{ ...offer, size: "M" }]);
    expect(storeCalls.every(c => c.filters.price.max === 5000)).toBe(true);
  });

  test("a wrong first page yields to the requested band on " + path, async () => {
    const { search, storeCalls } = await fixture(cursor => cursor
      ? page([product(3, "Motörhead Tee")], "third")
      : page([product(1, "Metallica shirt"), product(2, "Motörhead shirt poster")], "next"));
    expect(await search("Motorhead shirts")).toMatchObject([{ name: "Motörhead Tee" }]);
    expect(storeCalls.map(c => c.pagination.cursor)).toEqual([undefined, "next"]);
  });

  test("two irrelevant pages stop before the third on " + path, async () => {
    const { search, storeCalls } = await fixture(cursor => page([product(1, "Red shirt")], cursor ? "third" : "next"));
    expect(await search("Black shirt")).toEqual([]);
    expect(storeCalls.map(c => c.pagination.cursor)).toEqual([undefined, "next"]);
  });

  test.each(["I want motorhead shirts and stockings.", "Stockings and Mot\u00f6rhead shirts"])(
    "direct pair %s retains both sold garments on " + path, async message => {
      const { search, storeCalls } = await fixture(() => page([
        product(1, "Mot\u00f6rhead T-shirt phone case"), product(2, "Stockings for dolls"),
        product(3, "Metallica tee"), product(4, "Mot\u00f6rhead England T-shirt"),
        product(5, "Ankle socks"), product(6, "Black tights"),
      ], "next"));
      const items = await search(message);
      expect(items.map((item: { id: string }) => item.id).sort()).toEqual(["shop-4", "shop-6"]);
      expect(storeCalls).toHaveLength(1);
    });

  test("one full page of shirts cannot crowd out the requested stockings on " + path, async () => {
    const shirts = Array.from({ length: 10 }, (_, i) => product(i, "Mot\u00f6rhead Tour Tee " + i));
    const { search, storeCalls } = await fixture(cursor => cursor
      ? page([product(30, "Black stockings")], "third") : page(shirts, "next"));
    const items = await search("I want motorhead shirts and stockings.");
    expect(items).toHaveLength(10);
    expect(items).toContainEqual(expect.objectContaining({ id: "shop-30" }));
    expect(items).toContainEqual(expect.objectContaining({ id: "shop-0" }));
    expect(storeCalls.map(c => c.pagination.cursor)).toEqual([undefined, "next"]);
  });

  test("a long title cannot hide the sold product beyond the display cut on " + path, async () => {
    const prefix = "Motorhead tee " + "classic ".repeat(16);
    const { search } = await fixture(() => page([product(1, prefix + "phone case"), product(2, prefix + "cotton")]));
    expect(await search("Motorhead shirts")).toMatchObject([{ id: "shop-2" }]);
  });

  test("the unfiltered catalog cache cannot supply direct merchandise on " + path, async () => {
    const { search, storeCalls } = await fixture(() => page([product(1, "Socks"), product(2, "Black stockings")]));
    const query = "Stockings";
    const unfiltered = { query, limit: 10, ...(!member ? { sizeOffers: true } : {}) };
    expect(await searchShops(unfiltered)).toHaveLength(2);
    expect(await search(query)).toMatchObject([{ id: "shop-2" }]);
    expect(await searchShops(unfiltered)).toHaveLength(2);
    expect(storeCalls).toHaveLength(2);
  });

  test("one color per piece stays with its own seller on " + path, async () => {
    const { search, storeCalls } = await fixture(() => page([
      product(1, "Mot\u00f6rhead Tour Tee", [variant(11, "M", "Red"), variant(12, "M", "Black")]),
      product(2, "Sheer stockings", [variant(21, "M", "Black"), variant(22, "M", "Red")]),
    ], "next"));
    const items = await search("I want black motorhead shirts and red stockings.");
    expect(items).toMatchObject([{ listedColor: "Black", store: "Merchant 12" }, { listedColor: "Red", store: "Merchant 22" }]);
    expect(storeCalls).toHaveLength(1);
  });

  test("a partial result survives a failed next page without caching the outage on " + path, async () => {
    const query = "I want motorhead shirts and stockings.";
    let attempt = 0;
    const { search, storeCalls } = await fixture(cursor => {
      if (!cursor) return page([product(1, "Mot\u00f6rhead tee")], "next");
      return attempt++ ? page([product(2, "Black stockings")]) : { error: { message: "catalog unavailable" } };
    });
    expect(await search(query)).toMatchObject([{ id: "shop-1" }]);
    expect(await search(query)).toMatchObject([{ id: "shop-1" }, { id: "shop-2" }]);
    expect(storeCalls.map(c => c.pagination.cursor)).toEqual([undefined, "next", undefined, "next"]);
  });

  test("a recovery error allows a deliberate retry on " + path, async () => {
    let failed = false;
    const { send, search, storeCalls, aiCalls } = await fixture(cursor => {
      if (!cursor) return page([product(1, "Red shirt")], "next");
      if (!failed) {
        failed = true;
        return { error: { message: "catalog unavailable" } };
      }
      return page([product(2, "Black shirt")]);
    });
    expect((await send("Black shirt")).status).toBe(503);
    expect(aiCalls).toHaveLength(0);
    expect(await search("Black shirt")).toMatchObject([{ name: "Black shirt" }]);
    const count = storeCalls.length;
    expect(await search("Black shirt")).toMatchObject([{ name: "Black shirt" }]);
    expect(storeCalls).toHaveLength(count);
  });

  test("child listings stay scoped across cached searches on " + path, async () => {
    const { search } = await fixture(() => page([product(1, "Kids blue jeans")]));
    expect(await search("Blue jeans")).toEqual([]);
    expect(await search("Blue jeans for kids")).toMatchObject([{ name: "Kids blue jeans" }]);
    expect(await search("Blue jeans")).toEqual([]);
  });
}
