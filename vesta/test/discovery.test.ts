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
    options: { title?: string; plan?: object; prior?: string[]; added?: number; perQuery?: Record<string, number>; stock?: string[]; offers?: ReturnType<typeof variant>[] } = {}) {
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
    const available = options.stock ? options.stock.includes(query)
      : /dress|bikini|swimsuit|shirt|tights|stockings|jeans|boots|clothing|jacket|coat/.test(query);
    const amount = options.perQuery?.[query] ?? options.added;
    const products = !available ? [] : [{
      id: query.replace(/\W/g, ""), title: options.title ?? query,
      variants: options.offers ?? (amount ? [variant(8, "M", amount)] : [variant(1, "L", 2100), variant(2, "M", 10500), variant(3, "M", 4500), variant(4, "M", 1400, false),
        variant(5, "XL", 5900)]),
    }];
    return Response.json({ result: { structuredContent: { products } } });
  });
  const result = await answer({} as Env, { message, audience, closet: [], used: new Set(),
    past: [{ ask: "men’s shirts", reply: "", shown: options.prior ?? [] }],
    ...(photo ? { photo: { contentType: "image/jpeg", base64: "" }, photoIntent: "me" as const } : {}) });
  expect(result.by).toBe(planned ? "ai" : "rules");
  return { calls, items: result.rails.flatMap(rail => rail.items), labels: result.rails.map(rail => rail.label), reply: result.reply };
}

for (const reverse of [false, true]) {
  for (const missing of [true, false]) {
    test.each([
      ["Black jacket size XL under $70", "Jackets", "black jacket", "yellow jacket"],
      ["A navy dress", "Navy dress", "navy dress", "burgundy dress"],
      ["a party dress", "Party dress", "navy dress", "burgundy dress"],
    ])("one rail for %s, reversed " + reverse + ", first choice missing " + missing, async (message, label, query, alternate) => {
      const searches = [query, alternate].map(query => ({ label, query }));
      if (reverse) searches.reverse();
      const result = await discover(message, "masculine", true, false, {
        plan: { asks_for: "one garment", searches }, stock: missing ? [alternate] : [query, alternate],
      });
      const occasion = label === "Party dress";
      const expected = [...(missing ? [] : [query]), ...(occasion ? [alternate] : [])];
      expect(result.items.map(item => item.name).sort()).toEqual(expected.sort());
      expect(result.labels).toHaveLength(expected.length ? 1 : 0);
      if (occasion) expect(result.labels).toEqual([label]);
    });
  }
}

for (const planned of [false, true]) {
  test.each([
    ["$100 total", 5800, 5800, true],
    ["$100 total", 5801, 5800, false],
    ["$100 total", 7000, 5800, false],
    ["$100 each", 7000, 10000, true],
    ["$100 total, $50 each", 5100, 5000, false],
  ] as const)("kept shirt counts once: %s and new piece %d, planner " + planned, async (limit, added, ceiling, found) => {
    const result = await discover("Keep the shirt and add stockings, " + limit, "masculine", planned, false, {
      prior: ["Band T-shirt $42", "Blue dress $88"], added, title: "Black stockings",
      plan: { total_usd: 100, show_again: 1, searches: [{ label: "Shirt", query: "shirt" }, { label: "Jacket", query: "jacket" }] },
    });
    expect(result.calls).toEqual([{ query: "stockings", audience: "any", ceiling }]);
    expect(result.items.map(item => item.priceCents)).toEqual(found ? [added] : []);
    if (limit === "$100 total") expect(result.reply).toContain("$58");
  });
  test.each([[], ["Band shirt"], ["Band shirt $42", "Other shirt $35"], ["Band shirt $42.001"],
    ["Band shirt $100"], ["Band shirt $120"], ["Band shirt $42 [sizes S, L]", "Gold shirt"]].map(prior => ({ prior })))(
    "unknown, ambiguous or exhausted shared budget issues no search, planner " + planned + " ($prior)",
    async ({ prior }) => {
      const result = await discover("Keep the shirt and add stockings, $100 total", "feminine", planned, false, { prior });
      expect(result.items).toEqual([]);
      expect(result.calls).toEqual([]);
      expect(result.reply).toMatch(/price|budget|left/i);
    });
  test("retained price preserves cents and listed sizes, planner " + planned, async () => {
    const result = await discover("Keep the shirt and add stockings, $100 total", "masculine", planned, false, {
      prior: ["Band T-shirt $42.01 [sizes S, M]"], added: 5799, title: "Black stockings",
    });
    expect(result.calls).toEqual([{ query: "stockings", audience: "any", ceiling: 5799 }]);
    expect(result.items).toHaveLength(1);
    expect(result.reply).toContain("$57.99");
  });
  test.each([
    ["I am a man looking for a women’s red dress shirt", "red dress shirt", "Female"],
    ["I am a man and want a women’s black coat", "black coat", "Female"],
    ["I am a woman and want a men’s navy coat", "navy coat", "Male"],
    ["Unisex black jacket", "unisex black jacket", "any"],
  ])("department and compound: %s, planner " + planned, async (message, query, audience) => {
    const result = await discover(message, "masculine", planned);
    expect(result.calls).toEqual([{ query, audience }]);
    expect(result.items.map(item => item.name)).toEqual([query]);
  });
  test.each([
    ["Black jacket size XL under $70", "Yellow jacket"],
    ["Women’s red dress", "Blue dress"],
    ["Men’s black jacket", "Black jeans"],
    ["Black jacket", "Jacket"],
    ["Black jacket", "Blackberry yellow jacket"],
    ["Black jacket, no yellow", "Black and yellow jacket"],
    ["Women's red dress shirt", "Red dress"],
    ["Women's red dress shirt", "Red T-shirt"],
    ["Black jacket, not yellow", "Black yellow jacket"],
    ["Black jacket, not blue", "Blue jacket"],
  ])("strict request %s excludes %s, planner " + planned, async (message, title) => {
    const result = await discover(message, "masculine", planned, false, { title });
    expect(result.items).toHaveLength(0);
  });
  test.each([
    ["Black jacket size XL under $70", "Black jacket", 5900],
    ["Prefer black jacket", "Yellow jacket", 2100],
    ["Black jacket, no yellow", "Black jacket", 2100],
    ["Grey jacket", "Gray jacket", 2100],
  ] as const)("keep valid choice %s (%s), planner " + planned, async (message, title, priceCents) => {
    const result = await discover(message, "masculine", planned, false, { title });
    expect(result.items).toMatchObject([{ name: title, priceCents }]);
  });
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
    const title = /bikini$/.test(query) ? query + " set" : query;
    const result = await discover(words, profile, planned, true, { title });
    expect(result.calls).toEqual([{ query, audience }]);
    expect(result.items.map(i => i.name)).toEqual([title]);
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
    ["opaque bikini", "Opaque bikini"], ["bikini", "Bikini set (bottom not included)"],
    ["bikini", "Bikini top and bottoms"], ["bikini", "Bikini top and bottoms sold individually"],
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

  test("multiple search phrases preserve the required color, planner " + planned, async () => {
    const result = await discover("black jacket size XL under $70", "masculine", planned, false, {
      title: "Yellow jacket", plan: { searches: [{ label: "Jackets", query: "black jacket" }, { label: "Jackets", query: "black leather jacket" }] },
    });
    expect(result.items).toEqual([]);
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


test.each(["Bikini top, matching bottoms sold separately", "Bikini set top only"])(
  "a single purchased upper remains searchable by its own title %s", async title => {
    const result = await discover("bikini top", "feminine", false, false, { title });
    expect(result.items.map(item => item.name)).toEqual([title]);
  });

for (const planned of [false, true]) {
  test.each(["Please keep the shirt and add stockings, $100 total",
    "Keep the shirt and add stockings, $40 each, $100 total",
    "Keep the shirt and add stockings under $40, $100 total"])(
    "preserve the retained total for case %#, planner " + planned,
    async message => {
      const result = await discover(message, "feminine", planned, false, {
        prior: ["Band T-shirt $42"], added: 7000, title: "Black stockings",
      });
      expect(result.calls).toHaveLength(1);
      expect(result.calls[0].ceiling).toBe(message.includes("$40") ? 4000 : 5800);
      expect(result.items).toEqual([]);
    });
}
test("a mistaken second label cannot turn a required color into a preference", async () => {
  const result = await discover("black jacket", "masculine", true, false, {
    plan: { searches: [{ label: "Black jacket", query: "black jacket" }, { label: "Jeans", query: "jeans" }] },
    title: "Yellow jacket",
  });
  expect(result.items).toEqual([]);
});


for (const request of ["outfit", "one garment", undefined]) {
  const plan = { asks_for: request, searches: [
    { label: "Dress", query: "red dress" }, { label: "Shoes", query: "white shoes" }, { label: "Bag", query: "black bag" },
  ] };
  test.each(["only a red dress, no shoes or bag", "just a red dress", "I only want a red dress",
    "A red dress only", "I want a red dress and nothing else", "Just a red dress, no heels or bag",
    "Only a red dress, no shoes or bag please", "Please show me only a red dress, no shoes or bag",
    "Red dress by itself", "Show me just a red dress", "A red dress without shoes or a bag",
    "A red dress, nothing else", "Please show me only a red dress", "I want just a red dress"])(
    "a single request excludes extra rails: %s, planner " + request, async message => {
    const result = await discover(message, "masculine", true, false, {
      plan, stock: ["red dress", "white shoes", "black bag"],
    });
    expect(result.calls.map(c => c.query)).toEqual(["red dress"]);
    expect(result.items.map(i => i.name)).toEqual(["red dress"]);
  });
  test.each(["Only a black jacket size XL under $70", "Only a black jacket size XL under $70, no jeans",
    "Please show me just a black jacket size XL under $70"])("reject yellow for controlled price case %#, plan " + request, async message => {
    const result = await discover(message, "feminine", true, false, { title: "Yellow jacket", plan: {
      asks_for: request, searches: [{label: "Jacket", query: "black jacket"}, {label: "Pants", query: "jeans"}],
    } });
    expect(result.items).toEqual([]);
    expect(result.calls.map(c => c.query)).toEqual(["black jacket"]);
    expect(result.calls[0].ceiling).toBe(7000);
  });
  test("a matching query returning jackets cannot fill a red dress row, planner " + request, async () => {
    const result = await discover("red dress", "masculine", true, false, { plan, title: "Black jacket" });
    expect(result.items).toEqual([]);
  });
  test("a complete look around the dress can include accessories, planner " + request, async () => {
    const result = await discover("build an outfit around a red dress", "masculine", true, false, {
      plan, stock: ["red dress", "white shoes", "black bag"],
    });
    expect(result.items.map(i => i.name).sort()).toEqual(["black bag", "red dress", "white shoes"]);
  });
}


test("a yellow bomber cannot fill a black jacket row beside jeans", async () => {
  const result = await discover("black jacket and jeans", "masculine", true, false, { title: "Yellow bomber" });
  expect(result.items).toEqual([]);
});


for (const [planned, scope] of [[true, "one garment"], [true, "outfit"], [true, undefined], [false, undefined]] as const) {
  const rows = ["red dress", "black heels", "black bag"];
  const runner = { plan: { asks_for: scope, searches: rows.map(query => ({ label: query, query })) } };
  test.each([
    ["A red dress and a black bag, no heels", "black bag", "heels"],
    ["A red dress and black heels, no bag", "black heels", "bag"],
    ["Just a red dress and black heels", "black heels", "bag"],
    ["A red dress and a black bag only", "black bag", "heels"],
    ["A red dress and a bag, but skip the heels", "bag", "heels"],
    ["Build an outfit around a red dress, no heels", "bag", "heels"],
    ["Build an outfit around a red dress without a bag", "heels", "bag"],
  ])("explicit set %s and partner %s, plan " + planned + " " + scope, async (message, other, banned) => {
    const result = await discover(message, "feminine", planned, false, { ...runner, stock: [...rows, "heels", "bag"] });
    expect(result.calls.map(row => row.query).join(" ")).not.toContain(banned);
    expect(result.items).toHaveLength(2);
    expect(result.items.some(i => i.name === "red dress")).toBe(true);
    expect(result.items.some(i => i.name.endsWith(other))).toBe(true);
  });
}

for (const prefix of ["", "I need "]) for (const asks_for of ["outfit", undefined]) {
  test.each(["first M", "first XL", "M only", "over", "sold out"])(
    "use only the requested XL offer: %s, " + prefix + " planner " + asks_for, async placement => {
      const medium = { ...variant(111, "M", 4900), seller: { name: "A" } };
      const xl = { ...variant(222, "XL", placement === "over" ? 7001 : 6500, placement !== "sold out"), seller: { name: "B" } };
      const offers = placement === "first XL" ? [xl, medium] : placement === "M only" ? [medium] : [medium, xl];
      const result = await discover(prefix + "Black jacket size XL under $70", "masculine", true, false, {
        offers, plan: { asks_for, searches: [{ label: "Jacket", query: "black jacket" }, { label: "Pants", query: "jeans" }] },
      });
      expect(result.calls.map(c => c.query)).toEqual(["black jacket"]);
      expect(result.calls[0].ceiling).toBe(7000);
      if (placement.startsWith("first")) {
        expect(result.items).toHaveLength(1);
        expect(result.items[0]).toMatchObject({ priceCents: 6500, store: "B", url: xl.url, image: xl.media[0].url });
      } else expect(result.items).toEqual([]);
    });
}

test("an excluded garment must survive neither fallback wording nor a mixed product listing", async () => {
  const result = await discover("A red dress and a black bag, no heels", "feminine", true, false, {
    title: "Red dress with heels", stock: ["red dress", "black bag"], plan: {
      searches: [{ label: "Dress", query: "red dress", also: "red dress with heels" },
        { label: "Bag", query: "black bag", also: "bag with heels" }],
    },
  });
  expect(result.calls.map(c => c.query)).toEqual(["red dress", "black bag"]);
  expect(result.items).toEqual([]);
});


for (const intent of [true, false]) for (const available of [true, false]) {
  const shoes = "leather boots";
  test.each(["Find a shirt for her and boots", "Stockings under $20 and boots"])(
    "direct list case %# keeps both item searches with photo " + intent + " and inventory " + available, async message => {
      const first = message.startsWith("Find") ? "shirt" : "stockings";
      const result = await discover(message, "masculine", true, intent, {
        plan: { asks_for: "one garment", searches: [{label: "Boots", query: "leather boots", looks: "boots"}] },
        stock: available ? [first, shoes] : [shoes], added: 1500,
      });
      expect(result.calls.map(row => row.query)).toEqual([first, shoes]);
      expect(result.calls.map(row => row.ceiling)).toEqual([first === "shirt" ? undefined : 2000, undefined]);
      expect(result.items.map(item => item.name)).toEqual(available ? [first, shoes] : [shoes]);
      if (!available) expect(result.reply.toLowerCase()).toContain(first);
    });
}

for (const mode of ["boots", "both", "fallback"]) test.each(["Stockings under $20 and boots", "Boots and stockings under $20"])(
  "per-piece bound limits just the named stockings: case %#, mode " + mode, async message => {
    const boots = mode === "fallback" ? "boots" : "leather boots";
    const searches = [{label: "Boots", query: "leather boots"}];
    if (mode === "both") searches.push({label: "Stockings", query: "stockings"});
    const result = await discover(message, "masculine", mode !== "fallback", false, {
      plan: { asks_for: "one garment", searches },
      stock: ["stockings", boots], perQuery: { stockings: 1500, [boots]: 5900 },
    });
    expect(result.calls.find(row => row.query === "stockings")?.ceiling).toBe(2000);
    expect(result.calls.find(row => row.query === boots)?.ceiling).toBeUndefined();
    expect(result.items.map(i => i.name).sort()).toEqual([boots, "stockings"]);
    expect(result.items.map(i => i.priceCents).sort()).toEqual([1500, 5900]);
  });


for (const mode of ["boots", "both", "fallback"]) test.each([74, 73])(
  "combined cap after both items: %i " + mode, async total => {
    const boots = mode === "fallback" ? "boots" : "leather boots";
    const searches = [{label: "Boots", query: "leather boots"}];
    if (mode === "both") searches.push({label: "Stockings", query: "stockings"});
    const result = await discover("Stockings and boots, $" + total + " total", "feminine", mode !== "fallback", false, {
      plan: { asks_for: "one garment", searches },
      stock: ["stockings", boots], perQuery: { stockings: 1500, [boots]: 5900 },
    });
    expect(result.calls.map(row => row.query)).toEqual(["stockings", boots]);
    if (total === 74) expect(result.items.map(i => i.priceCents).sort()).toEqual([1500, 5900]);
    else {
      expect(result.items).toEqual([]);
      expect(result.reply).toMatch(/budget|total|under|limit|within/i);
    }
  });


for (const planMode of ["absent", "aligned", "boots"]) {
  const boots = planMode === "absent" ? "boots" : "leather boots";
  const searches = [{ label: "Boots", query: "leather boots" }];
  if (planMode === "aligned") searches.push({ label: "Stockings", query: "stockings" });
  const plan = { asks_for: "one garment", searches };
  for (const term of ["in total", "total"]) {
    test.each([5400, 5401, 5900])("retained price and mixed cap %i " + term + " " + planMode, async amount => {
      const result = await discover("Keep the shirt and add boots up to $59, $74 " + term, "masculine", planMode !== "absent", false, {
        plan, prior: ["Band shirt $20"], stock: [boots], perQuery: { [boots]: amount },
      });
      expect(result.calls).toHaveLength(1);
      expect(result.calls[0].ceiling).toBe(5400);
      expect(result.items.map(i => i.priceCents)).toEqual(amount === 5400 ? [5400] : []);
    });
  }
  for (const order of ["stockings under $20 and boots", "boots and stockings under $20"]) {
    for (const connector of [" ", ", "]) {
      test.each([70, 74, 80])("combine scope for " + order.replace("$", "USD ") + " cap %i " + planMode + connector, async total => {
        const result = await discover(order + connector + "$" + total + " total", "feminine", planMode !== "absent", false, {
          plan, stock: [boots, "stockings"], perQuery: { stockings: 1500, [boots]: 5900 },
        });
        expect(result.calls.map(c => c.query).sort()).toEqual([boots, "stockings"]);
        expect(result.calls.find(c => c.query === "stockings")?.ceiling).toBe(2000);
        if (total < 74) {
          expect(result.items).toEqual([]);
          expect(result.reply).toContain("$70");
        } else expect(result.items.map(i => i.priceCents).sort()).toEqual([1500, 5900]);
      });
    }
  }
}

for (const planned of [true, false]) {
  test.each([["$42", 5800], ["$42.00", 5800], ["$24", undefined]] as const)(
    "retained listing quote %s must agree with the saved price, planner " + planned, async (quote, cap) => {
      const result = await discover("Keep the " + quote + " band tee and add fishnet stockings. The whole look must stay under $100.",
        "feminine", planned, false, { prior: ["Band tee $42"], added: 1500, title: "Black fishnet stockings" });
      expect(result.calls.map(c => c.ceiling)).toEqual(cap ? [cap] : []);
      expect(result.items.map(i => i.name)).toEqual(cap ? ["Black fishnet stockings"] : []);
    });
  test.each([70, 74])("restated stockings cap and $%i together, planner " + planned, async total => {
    const result = await discover("Boots and black stockings, only the stockings have to be under $20. $" + total + " for both together.",
      "feminine", planned, false, { plan: { searches: [{ label: "Boots", query: "boots" }] },
        stock: ["black stockings", "boots"], perQuery: { "black stockings": 1500, boots: 5900 } });
    expect(result.calls.map(c => c.query).sort()).toEqual(["black stockings", "boots"]);
    expect(result.calls.find(c => c.query === "black stockings")?.ceiling).toBe(2000);
    expect(result.items.map(i => i.priceCents).sort()).toEqual(total === 74 ? [1500, 5900] : []);
  });
}

for (const planned of [false, true]) {
  test.each([
    { prior: ["Blue shirt $20", "Red shirt $59"], price: "20", cap: 5400 },
    { prior: ["Red shirt $59", "Blue shirt $20"], price: "59.00", cap: 1500 },
    { prior: ["Red shirt $59", "Blue shirt $20.01 [sizes M, L]"], price: "20.01", cap: 5399 },
    { prior: ["Blue shirt $20", "Red shirt $20"], price: "20" },
    { prior: ["Blue shirt $20", "Red shirt"], price: "20" },
    { prior: ["Blue shirt $20", "Red shirt $59"], price: "19" },
  ])("identify the retained shirt by its exact quoted price in history %# planner " + planned, async ({ prior, price, cap }) => {
    const result = await discover("Keep the $" + price + " shirt and add boots up to $59, $74 total.",
      "feminine", planned, false, { prior, added: 1500, title: "Black boots" });
    expect(result.calls.map(c => c.ceiling)).toEqual(cap ? [cap] : []);
    expect(result.items.map(i => i.name)).toEqual(cap ? ["Black boots"] : []);
    if (!cap) expect(result.reply).toMatch(/name|which|confirm/i);
  });
}

for (const planned of [false, true]) {
  const plan = { searches: [{ label: "Boots", query: "boots" }, { label: "Jeans", query: "blue jeans" }] };
  for (const message of [
    "Find blue jeans. Don't show me products over $50.",
    "Find blue jeans. Please do not show me any products above $50.",
    "Find blue jeans under $60. Don't show me products over $50.",
    "Find blue jeans under $50. Don't show me products over $60.",
    "Show blue jeans under $50. Don't suggest items that cost more.",
    "Find blue jeans under $50. Don't show me products in red.",
  ]) {
    test.each([5000, 5001])("qualified product exclusion at %i cents, " + message + " planner " + planned, async added => {
      const result = await discover(message, "feminine", planned, false, { added, plan });
      expect(result.calls.map(({ query, ceiling }) => [query, ceiling])).toEqual([["blue jeans", 5000]]);
      expect(result.items.map(item => item.priceCents)).toEqual(added === 5000 ? [5000] : []);
    });
  }
  test("excluded color cannot be returned as a blue variant, planner " + planned, async () => {
    const result = await discover("Find blue jeans under $50. Don't show me products in red.",
      "feminine", planned, false, { plan, title: "Red and blue jeans", added: 3500 });
    expect(result.calls.map(c => c.ceiling)).toEqual([5000]);
    expect(result.items).toHaveLength(0);
  });
}

const denimOffer = (id: number, color: string, amount: number, size = "M", available = true) => ({
  ...variant(id, size, amount, available),
  id: "gid://shopify/ProductVariant/" + id,
  seller: { id: "gid://shopify/Seller/" + id, name: "Seller " + id },
  options: [{ name: "Size", label: size }, { name: "Colour", label: color }],
});
const cheapRed = denimOffer(111, "Red", 1900);
const blue = denimOffer(222, "Blue", 5000);
for (const planned of [false, true]) {
  const plan = { searches: [{ label: "Jeans", query: "red jeans" }] };
  for (const reverse of [false, true]) {
    test.each([
      { label: "exact", other: blue, selected: true },
      { label: "sold out", other: denimOffer(222, "Blue", 4700, "M", false), selected: false },
      { label: "wrong size", other: denimOffer(222, "Blue", 4700, "L"), selected: false },
      { label: "over budget", other: denimOffer(222, "Blue", 5001), selected: false },
      { label: "mixed with excluded red", other: denimOffer(222, "Red / Blue", 4700), selected: false },
    ])("select the actual color before price: $label, planner " + planned + ", reversed " + reverse, async ({ other, selected }) => {
      const offers = reverse ? [other, cheapRed] : [cheapRed, other];
      const result = await discover("Find blue jeans size M up to $50. Don't show me products in red.",
        "feminine", planned, false, { plan, title: "Blue jeans", offers });
      if (selected) {
        expect(result.items).toMatchObject([{ priceCents: 5000, url: blue.url, store: blue.seller.name,
          image: blue.media[0].url, images: [blue.media[0].url], variantId: blue.id, sellerId: blue.seller.id }]);
      } else expect(result.items).toEqual([]);
    });
    test("a planner color cannot override a request without a color, planner " + planned + ", reversed " + reverse, async () => {
      const offers = reverse ? [blue, cheapRed] : [cheapRed, blue];
      const result = await discover("Find jeans size M up to $50.", "feminine", planned, false, { plan, title: "Jeans", offers });
      expect(result.items).toMatchObject([{ priceCents: 1900, url: cheapRed.url, store: cheapRed.seller.name, image: cheapRed.media[0].url }]);
    });
  }
}

test.each([true, false])("an exact option can supply color for a neutral listing title, planner %s", async planned => {
  const result = await discover("Find blue jeans size M up to $50.", "feminine", planned, false, {
    title: "Classic jeans", offers: [cheapRed, blue], plan: { searches: [{ label: "Jeans", query: "blue jeans" }] },
  });
  expect(result.items.map(item => item.url)).toEqual([blue.url]);
});

test.each([true, false])("use the chosen blue option even when the product title describes red, planner %s", async planned => {
  const result = await discover("Find blue jeans size M up to $50. Don't show me products in red.", "feminine", planned, false, {
    title: "Red jeans", offers: [cheapRed, blue], plan: { searches: [{ label: "Jeans", query: "blue jeans" }] },
  });
  expect(result.items).toMatchObject([{ name: "Red jeans", listedColor: "Blue", priceCents: 5000,
    variantId: blue.id, image: blue.media[0].url, url: blue.url }]);
});
