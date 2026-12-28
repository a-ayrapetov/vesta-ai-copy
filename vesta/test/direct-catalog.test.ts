import { afterAll, afterEach, expect, test, vi } from "vitest";
import { clearShopCache, searchShops } from "../worker/shop";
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

// The same inventory should work regardless of whether the shopper uses
// "and" or "with". Expected IDs refer to the products actually for sale.
const band = product(10, "Mot\u00f6rhead England T-shirt");
const pair = "I want motorhead shirts and stockings.";
const hosiery = product(11, "Black lace-top stockings");
const wrong = [product(3, "Metallica shirt"), product(4, "Red ankle socks"), product(5, "Mot\u00f6rhead shirt poster")];
type Case = [string, ReturnType<typeof product>[], ReturnType<typeof product>[], number[]];
const mixed: Case[] = [
  ...["motorhead shirts and stockings", "motorhead shirt and stockings", "motorhead tee and stockings",
    "motorhead tee with stockings", "motorhead shirt with stockings", "motorhead t-shirt and stockings",
    "motorhead tee and black stockings", "Mot\u00f6rhead tee and black stockings",
    "I want a Mot\u00f6rhead tee and black stockings", "I want a Mot\u00f6rhead tee with black stockings",
    "I want a Mot\u00f6rhead shirt with black stockings", "I want a Mot\u00f6rhead shirt and black stockings"]
    .map((query): Case => [query, wrong, [band, hosiery], [10, 11]]),
  ...["Black stockings", "Black tights", "Black pantyhose", "Black thigh highs", "Black thigh-highs",
    "Black stay-ups", "Black hold ups", "Black lace top stockings", "Black fishnet stockings", "Black thigh\u2011highs"]
    .map((name): Case => [pair, wrong, [band, product(11, name)], [10, 11]]),
  [pair, wrong, [band, hosiery], [10, 11]],
  [pair, [band, ...wrong], wrong, [10]],
  [pair, [hosiery, ...wrong], [band], [10, 11]],
  ["I want motorhead shirts and thigh highs.", wrong, [band, product(11, "Black thigh highs")], [10, 11]],
  ["stockings", wrong, [product(11, "Lace stay-ups")], [11]],
  ["stockings", [product(1, "Sheer thigh-high boots"), product(2, "Black fishnet shirt")], [hosiery], [11]],
  ["motorhead shirts", wrong, [], []],
  ["motorhead shirt and black stockings", wrong, [band, hosiery], [10, 11]],
  ["motorhead shirt and black stockings", [product(2, "Red stockings"), ...wrong], [band, hosiery], [10, 11]],
  ["I want a Mot\u00f6rhead tee with black stockings", wrong, [band, hosiery], [10, 11]],
  ["I want motorhead shirts and stockings and boots.", wrong, [band, hosiery, product(12, "Black leather boots")], [10, 11, 12]],
  ["motorhead shirts and jeans", wrong, [band, product(14, "Straight blue jeans")], [10, 14]],
];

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
    return { search, send, storeCalls, aiCalls, browser };
  }

  const sizeWordings = ["Black jacket size XL under $70", "Black jacket in XL under $70",
    "Black jacket XL under $70", "XL black jacket under $70", "Black jacket , XL under $70",
    "Black jacket in XL only under $70"];
  for (const order of ["M first", "XL first", "M only"]) {
    test.each(sizeWordings)("letter size " + order + ": %s on " + path, async message => {
      const m = variant(110, "M", "Black", 3900);
      const xl = variant(211, "XL", "Black", 5900);
      const variants = order === "M only" ? [m] : order === "M first" ? [m, xl] : [xl, m];
      const { search, storeCalls } = await fixture(() => page([product(90, "Black jacket", variants)]));
      const found = await search(message);
      expect(storeCalls.map(c => [c.query, c.filters.price?.max])).toEqual([[message, 7000]]);
      if (order === "M only") return expect(found).toEqual([]);
      const exact = { id: "shop-90", priceCents: 5900, listedColor: "Black", url: xl.url, image: xl.media[0].url,
        images: [xl.media[0].url], store: xl.seller.name, sellerId: xl.seller.id, variantId: xl.id };
      expect(found).toMatchObject([{ ...exact, featuredSize: "XL" }]);
      if (member) expect(found[0]).toMatchObject({ listedSize: "XL", sizes: ["XL"] });
      else expect(found[0].sizeOffers.find((offer: { size: string }) => offer.size === "XL")).toMatchObject({
        url: xl.url, variantId: xl.id, priceCents: 5900, image: xl.media[0].url,
      });
    });
  }

  // Size, price and color alone cannot fill a slot with another product.
  for (const wording of ["size XL", "in XL"]) {
    test.each([
      ["jacket", "jacket repair patch", "patch pocket jacket"],
      ["jeans", "belt for jeans", "jeans with a belt"],
      ["dress", "dress shirt", "cap sleeve dress"],
      ["coat", "coat hanger", "belted coat"],
      ["jacket", "replacement zipper for black jacket", "jacket with patch pockets"],
      ["dress", "dress sewing pattern", "cap-sleeve dress"],
      ["jeans", "belt designed for jeans", "jeans with included belt"],
      ["coat", "buttons for coat", "wool coat with belt"],
      ["jacket", "replacement jacket zipper", "denim jacket with embroidered patches"],
      ["jeans", "jeans replacement button set", "straight jeans with back patch pockets"],
      ["coat", "coat replacement buttons", "belted coat with button cuffs"],
      ["dress", "dress zipper replacement", "dress with cap sleeves and side pockets"],
      ["jacket", "jacket with embroidered patches repair kit", "zip-front jacket with embroidered patches"],
      ["coat", "replacement coat buttons", "wool coat with spare buttons"],
    ])("sized category %s rejects a %s and keeps a %s, " + wording + " on " + path, async (kind, wrong, right) => {
      const request = "Black " + kind + " " + wording + " under $70";
      const decoy = product(89, "Black " + wrong, [variant(310, "XL", "Black", 2600)]);
      const wanted = variant(211, "XL", "Black", 5900);
      const good = product(90, "Black " + right, [wanted]);
      for (const location of ["absent", "later", "first"]) {
        clearShopCache();
        const { search, storeCalls } = await fixture(cursor => cursor
          ? page(location === "later" ? [good] : [])
          : page(location === "first" ? [good, decoy] : [decoy], "next"));
        const results = await search(request);
        if (location === "absent") expect(results).toEqual([]);
        else expect(results).toMatchObject([{ url: wanted.url, priceCents: 5900, image: wanted.media[0].url,
          store: wanted.seller.name, variantId: wanted.id }]);
        expect(storeCalls).toHaveLength(location === "first" ? 1 : 2);
      }
    });

    test.each(["jacket", "jeans", "dress", "shirt", "coat"])(
      "sized category %s " + wording + " on " + path, async garment => {
        const request = "Black " + garment + " " + wording + " under $70";
        const other = product(1, "Black scarf", [variant(310, "XL", "Black", 2600)]);
        const poster = product(2, "Black " + garment + " poster", [variant(311, "XL", "Black", 1800)]);
        const wanted = variant(211, "XL", "Black", 5900);
        const good = product(90, "Black " + garment, [variant(210, "M", "Black"), wanted]);
        for (const location of ["later", "absent", "first"]) {
          clearShopCache();
          const { search, storeCalls } = await fixture(cursor => cursor
            ? page(location === "later" ? [good] : [other])
            : page([other, poster, ...(location === "first" ? [good] : [])], "next"));
          const items = await search(request);
          expect(items.map((item: { url: string }) => item.url), location)
            .toEqual(location === "absent" ? [] : [wanted.url]);
          expect(storeCalls).toHaveLength(location === "first" ? 1 : 2);
          expect(storeCalls.every(call => call.query === request && call.filters.price?.max === 7000)).toBe(true);
        }
      });
  }

  test.each(["Jacket size XL", "Coat in XL", "Leather jacket size XL", "Dress size XL"])(
    "sized category without a color %s on " + path, async request => {
      const { search } = await fixture(() => page([product(1, "Scarf", [variant(1, "XL")])]));
      expect(await search(request)).toEqual([]);
    });

  test("letter size retains the requested garment, price, stock and seller color on " + path, async () => {
    const xl = variant(130, "XL", "Black", 7000);
    const soldOut = { ...variant(113, "XL", "Black", 5900), availability: { available: false } };
    const { search, storeCalls } = await fixture(cursor => cursor ? page([product(2, "Black jacket", [xl])]) : page([
      product(1, "Black jacket", [variant(110, "M", "Black", 3900), variant(111, "XL", "Red", 1900),
        variant(112, "XL", "Black", 7001), soldOut]),
      product(3, "Black scarf", [variant(114, "XL", "Black")]),
    ], "next"));
    expect(await search("black jacket, xl under $70")).toMatchObject([{ url: xl.url, priceCents: 7000 }]);
    expect(storeCalls.map(c => c.pagination.cursor)).toEqual([undefined, "next"]);
  });

  test("letter size rejects ambiguous and regional hints on " + path, async () => {
    const { send } = await fixture(() => page([product(1, "Black jacket", [variant(1, "M"), variant(2, "XL")])]));
    for (const text of ["UK XL", "EUR XL", "XL UK", "XL Plus", "M & S", "S/M", "XL and L", "L or XL", "XL tall", "XL petite", "XL or M", "XL-XXL", "XL / XXL",
      "not XL", "except XL", "in l", "XL for men", "size XL/M", "XL with shoes", "XL to XXL", "size XL or M", "US size XL", "with XL logo", "in XL and jeans"]) {
      const reply = await send("Black jacket " + text);
      expect(reply.status).toBe(200);
      if (member) expect(reply.data.rails.flatMap((rail: any) => rail.items).some((i: any) => i.listedSize), text).toBe(false);
      else expect(reply.data.requestedSize, text).toBeUndefined();
    }
  });

  if (!member) test.each([
    ["Black jacket, XL", "xl"], ["Black jacket in XL only", "xl"],
    ["Black shirt in M", "m"], ["L black coat", "l"], ["Black sweatshirt S", "s"],
    ["black jeans in xxl", "xxl"], ["Mot\u00f6rhead tee, 3XL", "3xl"], ["Black leggings in XS", "xs"],
  ])("letter size sets the storefront filter for %s", async (message, expected) => {
    const { send } = await fixture(() => page([]));
    expect((await send(message)).data.requestedSize).toBe(expected);
  });

  test.each(mixed)("mixed direct %s on " + path + " (%#)", async (message, first, second, expected) => {
    const { search, storeCalls } = await fixture(cursor => cursor ? page(second) : page(first, "next"));
    const items = await search(message);
    expect(items.map((item: { id: string }) => item.id).sort()).toEqual(expected.map(id => "shop-" + id).sort());
    expect(storeCalls.map(call => call.pagination.cursor)).toEqual([undefined, "next"]);
    expect(storeCalls.every(call => call.query === message)).toBe(true);
  });

  test.each([
    ["Show me black boots for a night out under $120", "Black knee high boots", 12000],
    ["Find a relaxed leather jacket under $150", "Relaxed leather jacket", 15000],
    ["Find black jeans for a concert under $80", "Black straight jeans", 8000],
  ] as const)("editable first question %s on " + path, async (message, title, cap) => {
    const unrelated = product(71, "Coral knit scarf");
    const above = product(72, title + " Limited", [variant(72, "M", undefined, cap + 1)]);
    const correct = product(73, title, [variant(73, "M", undefined, cap - 1)]);
    for (const samePage of [true, false]) {
      clearShopCache();
      const { search, storeCalls } = await fixture(cursor => cursor ? page([correct]) :
        page(samePage ? [unrelated, above, correct] : [unrelated, above], "next"));
      const items = await search(message);
      expect(items.map((item: { id: string }) => item.id)).toEqual(["shop-73"]);
      expect(storeCalls).toHaveLength(samePage ? 1 : 2);
    }
  });

  test("mixed direct opt-out and access checks precede any store request on " + path, async () => {
    const { search, send, storeCalls, browser } = await fixture(() => page([band, hosiery]));
    const blocked = await browser(member);
    expect((await blocked.send("POST", path, { message: pair }, { origin: "https://elsewhere.invalid" })).status).toBe(403);
    if (member) expect((await (await browser(false)).send("POST", path, { message: pair })).status).toBe(401);
    expect(await search(pair + " Please don't search stores.")).toEqual([]);
    expect((await send("nazi shirts with black stockings")).status).toBe(400);
    expect(storeCalls).toHaveLength(0);
  });

  test("mixed direct limits survive both pages on " + path, async () => {
    const { search, storeCalls } = await fixture(cursor => cursor ? page([band, hosiery]) : page([
      product(1, band.title, [variant(1, "XL", "Black")]),
      product(2, "Black tights", [variant(2, "M", "Black", 3001)]),
      product(3, "Kids black stockings"),
    ], "next"));
    const items = await search("motorhead shirts with black stockings size M up to $30");
    expect(items).toMatchObject([{ id: "shop-10", sizes: ["M"] },
      { id: "shop-11", sizes: ["M"] }]);
    expect(storeCalls.map(call => call.filters.price.max)).toEqual([3000, 3000]);
  });

  test("mixed direct matching references stay out of the shopping list on " + path, async () => {
    const { search } = await fixture(() => page([...wrong, band, hosiery]));
    expect(await search("Find a motorhead tee to go with my black stockings")).toMatchObject([{ id: "shop-10" }]);
  });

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
