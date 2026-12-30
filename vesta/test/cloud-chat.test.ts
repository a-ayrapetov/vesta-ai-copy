import { afterEach, expect, test, vi } from "vitest";
import { requestedSeparates } from "../worker/rules";
import { revisedPiece } from "../worker/chatFollowup";
import { answer, type Past } from "../worker/stylist";
import type { Env } from "../worker/env";
import { clearShopCache } from "../worker/shop";

const ask = vi.hoisted(() => vi.fn());
const readPhoto = vi.hoisted(() => vi.fn(async () => ({ allowed: false })));
vi.mock("../worker/ai", () => ({ ask }));
vi.mock("../worker/eyes", () => ({
  MAX_PHOTOS: 8,
  mayRead: readPhoto,
  look: async (_: unknown, images: unknown[]) => ({ products: images.map(() => ({ match: 0.97 })) }),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  ask.mockReset();
  readPhoto.mockClear();
  clearShopCache();
});

const last = (ask: string, shown = ["Red dress $45 [sizes M, XL]", "Red wrap dress $29.50 [sizes S, L]"]): Past =>
  ({ ask, shown, reply: "Everything costs $1 and comes in all sizes." });
const dresses = last("Show me a red dress size M under $55");
const jackets = last("Show two jackets", ["Bay rain jacket $64", "Elm jacket $83"]);
const question = (message: string, past: Past[], photo = false, used: string[] = []) => answer({} as Env, {
  message, past, used: new Set(used), closet: [],
  ...(photo ? { photo: { contentType: "image/jpeg", base64: "" } } : {}),
});

test.each([
  ["Which is the cheapest?", "Red wrap dress", "$29.50"],
  ["Which one costs the least?", "Red wrap dress", "$29.50"],
  ["Which of these come in size XL?", "Red dress", "XL"],
  ["Do any of those come in size L?", "Red wrap dress", "L"],
  ["Which ones are available in XL?", "Red dress", "XL"],
  ["Do these come in XL?", "Red dress", "XL"],
])("answers %s using only the actual last listings", async (message, name, detail) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const result = await question(message, [last("Something else", ["Other $10 [sizes L, XL]"]), dresses]);
  expect(ask).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(result.rails).toEqual([]);
  expect(result.reply).toContain(name);
  expect(result.reply).toContain(detail);
  expect(result.reply).not.toMatch(/Other|\$1|will fit|in stock/i);
  if (name === "Red dress") expect(result.reply).not.toContain("Red wrap dress");
  else expect(result.reply).not.toContain("Red dress");
});

test.each([
  ["Which jacket is cheaper and by how much?", jackets, /Bay rain jacket.*\$19.*less.*Elm jacket/i],
  ["Is the second one more expensive than the first? By how much?", jackets, /^Yes.*Elm jacket.*\$19.*more.*Bay rain jacket/i],
  ["Is the first one more expensive than the second?", jackets, /^No.*Bay rain jacket.*\$19.*less.*Elm jacket/i],
  ["Which dress is cheaper?", dresses, /Red wrap dress.*\$15\.50.*less.*Red dress/i],
  ["Which boots are cheaper?", last("Boots", ["Oak boots $70", "Pine boots $69.99"]), /Pine boots.*\$0\.01.*less.*Oak boots/i],
  ["Is the second one cheaper than the first?", last("Tops", ["Ruby top $42.5", "Ash top $42.50"]), /same.*\$42\.50/i],
] as const)("compares only the listed pair, %s", async (message, turn, expected) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const result = await question(message, [turn]);
  expect(result.reply).toMatch(expected);
  expect(result.rails).toEqual([]);
  expect(ask).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test.each([
  ["Bay rain jacket $64", "Elm jacket"],
  ["Bay rain jacket $64", "Elm shirt $83"],
  ["Bay rain jacket $64", "Elm jacket $83", "Third jacket $45"],
  ["Bay rain jacket $64", "Elm jacket €83", "Third jacket $45"],
])("never infers a pair from missing or mixed evidence, %s", async (...shown) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const result = await question("Which jacket is cheaper and by how much?", [last("Show jackets", shown)]);
  expect(result.reply).toMatch(/can’t compare/i);
  expect(result.reply).not.toContain("$");
  expect(ask).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("a rain jacket title and prior assistant claims never establish waterproofing", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const message = "Which jacket is waterproof?";
  const result = await question(message, [{ ...jackets, reply: "Bay is waterproof nylon." }]);
  expect(result.reply).toMatch(/can’t confirm.*waterproof/i);
  expect(result.reply).not.toMatch(/Bay|Elm|nylon/i);
  expect(result.rails).toEqual([]);
  const next = await question("Which jacket is cheaper and by how much?", [jackets, last(message, [])]);
  expect(next.reply).toContain("$19");
  expect(ask).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("reports waterproof only as title wording and does not confuse a different product", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const prior = last("Coats", ["Waterproof boots $70", "Bay waterproof coat $44", "Elm rain coat $35"]);
  const result = await question("Which coat is waterproof?", [prior]);
  expect(result.reply).toMatch(/title.*Bay waterproof coat/i);
  expect(result.reply).not.toMatch(/boots|Elm|is waterproof/i);
  expect(result.reply).toMatch(/check|confirm/i);
  expect(ask).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("a second question stays with the last picks, never a preceding unrelated search", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const history = [dresses, last("Which is the cheapest?", [])];
  const result = await question("Which of those come in size XL?", history);
  expect(result.reply).toContain("Red dress");
  expect(ask).not.toHaveBeenCalled();
  ask.mockResolvedValue({ searches: [], closet: [], reply: "Start again?" });
  expect((await question("Which is the cheapest?", [...history, last("Actually a jacket", [])])).reply).toBe("Start again?");
});

test("real phone history keeps the same search through two listing questions and a correction", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("navigator", { userAgent: "Test" });
  const { luggage } = await import("../client/Mine");
  const turns: import("../shared/types").Turn[] = [{
    ask: "Red dress size M under $55", reply: "Maybe $9.", rails: [{ label: "Dresses", items: [{
      name: "Ruby wrap dress", id: "shop-1", priceCents: 4250, image: "", images: [], sizes: ["M", "XL"], about: "",
    }] }],
  }];
  const calls = store(true);
  const next = async (message: string) => {
    const history = luggage(turns, { fit: null, closet: [] }, message);
    const result = await question(message, history.past, false, history.used);
    turns.push({ ask: message, reply: result.reply, rails: result.rails });
    return result;
  };
  expect((await next("Which one is cheapest?")).reply).toContain("$42.50");
  expect((await next("Do these come in size XL?")).reply).toContain("Ruby wrap dress");
  expect(ask).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
  const changed = await next("Actually, navy in XL");
  expect(calls).toEqual([{ query: "navy dress", max: 5500 }]);
  expect(changed.rails[0].items[0].url).toBe("https://fixture.invalid/0XL");
});

test.each([
  ["Do these come in M?", "M"],
  ["Which ones come in 8?", "8"],
  ["Which of these come in 8.5?", "8.5"],
])("phone sends the size list for a short question, %s", async (message, size) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("navigator", { userAgent: "Test" });
  vi.stubGlobal("fetch", vi.fn());
  const { luggage } = await import("../client/Mine");
  const turns = [{
    ask: "Shoes", reply: "", rails: [{ label: "Shoes", items: [{
      name: "Black loafers", id: "shop-1", priceCents: 4500, image: "", images: [], sizes: [size], about: "",
    }] }],
  }];
  const history = (ask: string) => luggage(turns, { fit: null, closet: [] }, ask).past;
  expect(history("Which one is cheapest?")[0].shown).toEqual(["Black loafers $45"]);
  expect(history("I have 8 minutes")[0].shown).toEqual(["Black loafers $45"]);
  expect(history(message)[0].shown).toEqual(["Black loafers $45 [sizes " + size + "]"]);
  const prior = luggage(turns, { fit: null, closet: [] }, message);
  expect((await question(message, prior.past, false, prior.used)).reply).toContain("Black loafers");
  expect(ask).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

test("unpriced choices and ties are not silently decided", async () => {
  vi.stubGlobal("fetch", vi.fn());
  expect((await question("Which is cheapest?", [last("Tops", ["Green tee $10", "Plum tee"])])).reply).toMatch(/can’t compare/);
  expect((await question("Which is cheapest?", [last("Tops", ["Green tee $10", "Plum tee $10.00"])])).reply).toMatch(/2 items.*\$10/);
  expect(ask).not.toHaveBeenCalled();
});

test("unseen sizes and regional labels never become a claim of availability", async () => {
  vi.stubGlobal("fetch", vi.fn());
  const result = await question("Which ones come in size 8?", [last("Shoes", ["Loafer $90 [sizes US 8, 8.5]", "Boot $100"])]);
  expect(result.reply).toMatch(/check.*store/i);
  expect(result.reply).not.toMatch(/loafer|boot|in stock|sold out/i);
  expect(ask).not.toHaveBeenCalled();
});

test.each(["Which dress should I wear?", "Which comes in EU size 42?", "Which of these come in size M or L?", "Which is cheapest in navy?"])(
  "%s still gets the stylist", async message => {
    vi.stubGlobal("fetch", vi.fn());
    ask.mockResolvedValue({ searches: [], closet: [], reply: "I need to check." });
    expect((await question(message, [dresses])).reply).toBe("I need to check.");
    expect(ask).toHaveBeenCalledOnce();
  });

test("an attached photo always goes through its own checks", async () => {
  vi.stubGlobal("fetch", vi.fn());
  ask.mockResolvedValue({ searches: [], reply: "Unsafe" });
  const { reply } = await question("Which is the cheapest?", [dresses], true);
  expect(reply).toMatch(/photo like this/);
});

test.each(["Stop.", "Cancel.", "STOP", "Please cancel!", "Stop, thanks.", "Cancel, please.", "Please stop…"])(
  "standalone %s ends this turn before any dispatch", async message => {
    const calls = store(true);
    for (const attached of [false, true]) {
      const result = await question(message, [dresses, last("Blue instead", ["Blue dress $48 [sizes M]"])], attached);
      expect(ask).not.toHaveBeenCalled();
      expect(readPhoto).not.toHaveBeenCalled();
      expect(calls).toEqual([]);
      expect(result.rails).toEqual([]);
      expect(result.again).toBeUndefined();
      expect(result.reply).toMatch(/won.t search|stop/i);
    }
  });

test.each(["Stop sign print shirt", "Find a stop sign T-shirt", "Cancel culture graphic tee"])(
  "a product phrase still searches for %s", async message => {
    const calls = store(false);
    await question(message, [dresses]);
    expect(calls.length).toBeGreaterThan(0);
  });

test.each([
  ["Stop searching. Do not show me any more products.", /won.t search|stop/i],
  ["Cancel the search.", /won.t search|stop/i],
  ["Stop showing me products.", /won.t search|stop/i],
  ["No more shopping, thanks.", /won.t search|stop/i],
  ["Please cancel my search, thank you!", /won.t search|stop/i],
  ["Stop suggesting more items.", /won.t search|stop/i],
  ["Please stop searching!", /won.t search|stop/i],
  ["Don't show me any more products.", /won.t search|stop/i],
  ["No more shopping please.", /won.t search|stop/i],
  ["Actually, change the size to", /which size|what size/i],
  ["Actually, change the color to", /which color|what color/i],
  ["Could you change the colour to?", /which color|what color/i],
  ["Different color, please.", /which color|what color/i],
  ["Actually, switch the color to", /which color|what color/i],
  ["Could you switch the size to...", /which size|what size/i],
  ["Can you change the size to...", /which size|what size/i],
  ["Make it a size", /which size|what size/i],
] as const)("no dispatch on %s", async (message, expected) => {
  const calls = store(true);
  const result = await question(message, [dresses]);
  expect(ask).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
  expect(result.rails).toEqual([]);
  expect(result.again).toBeUndefined();
  expect(result.reply).toMatch(expected);
  expect(result.reply.match(/\?/g)?.length ?? 0).toBe(/size|colou?r/i.test(message) ? 1 : 0);
});

test.each([
  ["What is the price difference?", "Bay jacket", "$18.75 less than Elm jacket"],
  ["How much cheaper is the first one?", "Bay jacket", "$18.75 less than Elm jacket"],
  ["How much cheaper is the second?", "Elm jacket", "$18.75 more than Bay jacket"],
  ["How much less is the first?", "Bay jacket", "$18.75 less than Elm jacket"],
  ["How much more is the second one?", "Elm jacket", "$18.75 more than Bay jacket"],
  ["How much less is the first one?", "Bay jacket", "$18.75 less than Elm jacket"],
  ["How much more is the first?", "Bay jacket", "$18.75 less than Elm jacket"],
  ["No shopping, just compare those two jackets by price.", "Bay jacket", "$18.75 less than Elm jacket"],
])("answer from exactly two listed prices without new products or inference: %s", async (message, subject, difference) => {
  const calls = store(true);
  const result = await question(message, [last("Two jackets", ["Bay jacket $64.50", "Elm jacket $83.25"])]);
  expect(ask).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
  expect(result.rails).toEqual([]);
  expect(result.reply).toContain(subject);
  expect(result.reply).toContain(difference);
  expect(result.reply).not.toMatch(/^(Yes|No)\./);
});

test.each([
  ["Bay jacket $64.50", "Elm jacket"],
  ["Bay jacket $64.50", "Elm jacket $83.25", "Oak jacket $45"],
  [],
])("incomplete directional comparison never recovers old prices, %s", async (...shown) => {
  const calls = store(true);
  const result = await question("How much more is the second one?", [jackets, last("New picks", shown)]);
  expect(result.reply).toMatch(/can.t compare/i);
  expect(result.reply).not.toContain("$");
  expect(ask).not.toHaveBeenCalled();
  expect(calls).toEqual([]);
});

test("dress up is a styling request unless up to introduces a price", () => {
  expect(requestedSeparates("Dress up for dinner")).toEqual([]);
  expect(requestedSeparates("Dress up to impress")).toEqual([]);
  expect(requestedSeparates("Blue dress up to $49.99")[0]?.prices.maxPriceCents).toBe(4999);
});

test.each([true, false])("a qualified restriction allows matching products, plan %s", async planned => {
  const calls = store(planned);
  const result = await question("Find a blue dress. Don't show me products over $50.", []);
  expect(calls).toEqual([{ query: "blue dress", max: 5000 }]);
  expect(result.rails.flatMap(r => r.items.map(i => i.name))).toEqual(["Blue dress"]);
});

test("a clarification cannot revive a photo, refusal or unrelated search", () => {
  const ask = last("Actually, change the color to", []);
  for (const boundary of [
    { ...last("Red dress", []), seen: "private photo marker" },
    last("Cancel the search.", []), last("Stop searching", []), last("New shoes", []), last("No shopping", []),
  ]) expect(revisedPiece("Blue", [dresses, boundary, ask])).toBeUndefined();
  expect(revisedPiece("No blue", [dresses])).toBeUndefined();
  expect(revisedPiece("More", [dresses, ask])).toBeUndefined();
});

const variant = (id: string, label: string, amount: number) => ({
  url: "https://fixture.invalid/" + id, options: [{ name: "Size", label }],
  price: { amount, currency: "USD" }, media: [{ url: "https://fixture.invalid/image/" + id }],
});

test.each([true, false])("jacket correction: real catalog labels, stale plan %s", async planned => {
  store(planned);
  const requests: string[] = [];
  const products = [
    ["Women's Leather Jacket", "34"], ["Men's Leather Jacket", "34R"], ["Leather jacket repair kit", "34"],
    ["Men’s Vegan Leather Jacket", "34"], ["Leather jacket for kids", "34"], ["Men's Leather Jacket", "34 in"],
    ["Men's leather bomber jacket", "UK XS | EU 44 | US 34"], ["Leather jacket", "S/34"],
    ["Black leather jacket", "36"], ["Men's Leather Moto Jacket", "34"], ["Men's Leather Racing Jacket", "34"],
    ["Men's Leather Field Jacket", "34"], ["Men's Leather Flight Jacket", "34"],
  ].map(([title, label], i) => ({
    id: "j" + i, title, variants: [variant("wrong", "40", 10000), {
      ...variant("v" + i, label, i === 9 ? 30100 : 17500), availability: { available: i !== 10 },
    }], options: [{ name: "Size", values: [{ label: "34", available: i !== 11 }] }],
  }));
  products[12].variants = [variant("not34", "40", 9000)];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const { query, filters } = JSON.parse(String(init.body)).params.arguments.catalog;
    requests.push(query);
    expect(filters.price.max).toBe(30000);
    return Response.json({ result: { structuredContent: { products } } });
  });
  const original = last("I want a sick leather jacket under $300", ["Nadia Biker Jacket $199", "Women's Leather Jacket $250"]);
  const change = last("for a man, size 34", []);
  const next = await question(change.ask, [original], false, ["shop-j5"]);
  expect(requests[0]).toMatch(/leather jacket.*34/i);
  expect(requests.join(" ")).not.toMatch(/sick|dress|boots|women/i);
  expect(next.rails.flatMap(r => r.items)).toMatchObject([
    { name: "Men's Leather Jacket", listedSize: "34 in", url: "https://fixture.invalid/v5" },
    { name: "Men's leather bomber jacket", listedSize: "UK XS | EU 44 | US 34", url: "https://fixture.invalid/v6" },
  ]);
  const blue = revisedPiece("blue instead", [original, change]);
  expect(blue).toMatchObject({ requestedSize: "34", audience: "masculine", prices: { maxPriceCents: 30000 } });
  expect(blue?.query).toMatch(/blue leather jacket/);
});

test.each([true, false])("leather request: opening search and a one-message request, plan %s", async planned => {
  store(planned);
  const log: string[] = [];
  const products = [
    "Women's Leather Moto Jacket", "Men's Leather Biker Jacket", "Leather Jacket Repair Kit",
    "Men's Leather Jacket Cover", "Mens Denim Jacket", "Dog Leather Jacket",
    "Mens Leather Jacket with embroidered patches",
  ].map((title, i) => ({ id: "outer" + i, title, variants: [variant("outer" + i, "34 in", 19000)] }));
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const { query } = JSON.parse(String(init.body)).params.arguments.catalog;
    log.push(query);
    return Response.json({ result: { structuredContent: { products } } });
  });
  const opener = await question("sick leather jacket", []);
  expect(log[0]).toBe("leather jacket");
  expect(opener.rails.flatMap(r => r.items.map(i => i.id))).toEqual(["shop-outer0", "shop-outer1", "shop-outer6"]);
  expect(opener.reply).toMatch(/who.*size/i);
  const one = await question("men's leather jacket size 34", []);
  expect(log.at(-1)).toMatch(/leather jacket.*34/);
  expect(one.rails.flatMap(r => r.items.map(i => i.id))).toEqual(["shop-outer1", "shop-outer6"]);
  expect(one.reply).toMatch(/men’s leather jackets in size 34/i);
  const history = [last("sick leather jacket", opener.rails.flatMap(r => r.items.map(i => i.name + " $190")))];
  const again = await question("for a man, size 34", history, false, ["shop-outer1", "shop-outer6"]);
  expect(again.rails.flatMap(r => r.items.map(i => i.id))).toEqual(["shop-outer1", "shop-outer6"]);
  expect(again.reply).toMatch(/men’s leather jackets in size 34/i);
  const allAtOnce = await question("I want a sick leather jacket for a man, size 34", []);
  expect(allAtOnce.rails.flatMap(r => r.items.map(i => i.id))).toEqual(["shop-outer1", "shop-outer6"]);
});

test("jacket correction: do not swap a measurement, a cover or another garment for a 34", async () => {
  store(false);
  const entries = [["Men's Leather Jacket Cover", "Size"], ["Dog Leather Jacket", "Size"],
    ["Men's Leather Jacket","Waist Size"], ["Leather Jacket","Sleeve Size"], ["Men's Leather Jacket Replacement Zipper","Size"]];
  const products = entries.map(([title, field],i) => ({
    id:"wrong"+i, title, variants:[{...variant("wrong"+i,"34 in",10000),options:[{name:field,label:"34 in"},{name:"Chest Size",label:"40"}]}],
  }));
  vi.stubGlobal("fetch", async () => Response.json({ result: { structuredContent: { products } } }));
  const original = last("sick leather jacket", ["Women's Leather Moto Jacket $199"]);
  const result = await question("for a man, size 34", [original]);
  expect(result.rails).toHaveLength(0);
  expect(result.reply).toMatch(/34.*chest/i);
  expect(result.reply).not.toMatch(/color or price/i);
  expect(revisedPiece("for a man, size 34",[last("a leather jacket and boots",["Leather Jacket $99","Boots $79"])])).toBeUndefined();
});

test("jacket size: sold-out options, waist numbers, regional lookalikes and generic letters stay separate", async () => {
  const { toItem } = await import("../worker/shop");
  const product = (label: string, name = "Size", hidden = false) => ({
    title: "Men's Leather Jacket", id: "biker",
    options: [{ name: "Size", values: [{ label: "34", available: !hidden }] }],
    variants: [{ ...variant("selection", label, 19000), options: [{ name, label }] }],
  });
  const bounds = { requestedSize: "34", requirePricedSize: true, jacketSize: true };
  for (const label of ["34R", "34L", "XS", "34 waist", "34-36", "EU 34", "UK 34 | US 32", "UK 34 | US 34 | US 36"]) {
    expect(toItem(product(label), "USD", bounds)).toBeNull();
  }
  expect(toItem(product("34 in", "Size", true), "USD", bounds)).toBeNull();
  expect(toItem(product("34", "Waist Size"), "USD", bounds)).toBeNull();
  expect(toItem(product("34 in", "Chest Size"), "USD", bounds)?.listedSize).toBe("34 in");
  expect(toItem(product("34 in"), "USD", { requestedSize: "34", requirePricedSize: true })).toBeNull();
});

test("jacket correction: an empty response still allows a precise follow-up and keeps its budget", async () => {
  const original = last("Show me a cool black leather biker jacket under $250", []);
  const correction = last("for a man, size 34", []);
  const piece = revisedPiece(correction.ask, [original]);
  expect(piece).toMatchObject({ requestedSize: "34", audience: "masculine", prices: { maxPriceCents: 25000 } });
  expect(piece?.query).toMatch(/black leather biker jacket size 34/);
  expect(piece?.accepts("Men's Black Leather Biker Jacket")).toBe(true);
  expect(piece?.accepts("Men's Black Leather Bomber Jacket")).toBe(false);
  expect(piece?.accepts("Women's Black Leather Biker Jacket")).toBe(false);
  expect(piece?.accepts("Men's Red Leather Biker Jacket")).toBe(false);
  expect(revisedPiece("for a man, size 34", [original, last("boots", ["Ankle Boots"])])?.query).toMatch(/boots/);
  expect(revisedPiece("for a man, size 34", [original, last("stop", [])])).toBeUndefined();
  expect(revisedPiece("for a man, size 34", [{ ...original, seen: "photo" }])).toBeUndefined();
  expect(revisedPiece("for a man, size 34 or 36", [original])).toBeUndefined();
  expect(revisedPiece("size 36", [original, correction])?.query).toBe("men's black leather biker jacket size 36");
});

test.each([
  "mens 34", "I'm a guy, size 34", "size 34, for a man", "for a guy in 34",
  "no dude im a guy size 34", "for a man, size 34", "I'm a man and I wear a size 34",
])("recipient corrections in conversational language: %s", message => {
  const piece = revisedPiece(message, [last("Find me a cool black leather biker jacket under $250", ["Black Biker Jacket $169"])]);
  expect(piece).toMatchObject({ requestedSize: "34", audience: "masculine", prices: { maxPriceCents: 25000 } });
  expect(piece?.query).toEqual("men's black leather biker jacket size 34");
});

test.each([
  ["a black hoodie", "Hooded Jacket", "Black Hoodie", "black hoodie"],
  ["a slim fit shirt", "Slim fit shirt", "Black Shirt", "slim fit shirt"],
  ["a black hoodie", "Black Hoodie", "Black trousers", "black hoodie"],
])("shopper corrections on a different product: %s", (ask, shown, other, query) => {
  const change = revisedPiece("for a man, size M", [last(ask, [shown])]);
  if (shown === "Hooded Jacket") return expect(change).toBeUndefined();
  expect(change?.query).toContain(query);
  expect(change?.audience).toBe("masculine");
  expect(change?.requestedSize).toBe("m");
  expect(change?.accepts(other)).toBe(false);
});

test("a conflicting or ambiguous size never silently picks a jacket", async () => {
  const record = last("sick leather jacket", ["Leather Jacket $100"]);
  store(false);
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  for (const text of ["I’m a guy, 34", "no dude im a guy 34", "for a man, 34 or 36", "size 34 or 36", "for a man size 34R", "for a man EU 44"]) {
    expect(revisedPiece(text, [record])).toBeUndefined();
    const answer = await question(text, [record]);
    expect(answer.rails).toHaveLength(0);
    expect(answer.reply).toMatch(/\?/);
  }
  const outfit = last("a leather jacket and boots", ["Leather jacket $105", "Boots $79"]);
  const next = await question("for a man, size 34", [outfit]);
  expect(next.rails).toHaveLength(0);
  expect(next.reply).toMatch(/which item.*34/i);
  expect(fetch).not.toHaveBeenCalled();
});

function store(planned: boolean) {
  // A stale plan tries to bring back the old color, the wrong garment and a higher limit.
  ask.mockImplementation(async (_: unknown, call: { maxTokens: number; parse: (p: object) => unknown }) =>
    planned && call.maxTokens === 1200 ? call.parse({
      searches: [{ query: "red dress", label: "Red dresses" }, { query: "black boots", label: "Boots" }],
      asks_for: "outfit", max_price_usd: 100, total_usd: 200, show_again: 1,
    }) : null);
  const calls: { query: string; max: number }[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const { query, filters } = JSON.parse(String(init.body)).params.arguments.catalog;
    calls.push({ query, max: filters.price?.max });
    const products = ["Navy dress", "Navy boots", "Red dress", "Blue dress", "Navy shirt", "Navy sneakers", "Black jacket"].map((title, i) => ({
      id: "item" + i, title, variants: [variant(i + "S", "S", 1500), variant(i + "M", "M", 3300), variant(i + "XL", "XL", 4900), ...(i === 3 ? [variant("3L", "L", 4600)] : [])],
    }));
    return Response.json({ result: { structuredContent: { products } } });
  });
  return calls;
}

for (const planned of [true, false]) {
  test.each([
    ["No, blue please", [], "blue dress", 5000, "3M"],
    ["In a size L, please", ["Blue instead"], "blue dress", 5000, "3L"],
    ["Could you do size L?", ["Blue instead"], "blue dress", 5000, "3L"],
    ["L instead", ["Blue instead"], "blue dress", 5000, "3L"],
    ["Switch the size to L", ["Blue instead"], "blue dress", 5000, "3L"],
    ["Blue", ["Different color, please."], "blue dress", 5000, "3M"],
    ["Switch the colour to blue", [], "blue dress", 5000, "3M"],
    ["Make it a size L", ["Blue instead"], "blue dress", 5000, "3L"],
    ["Change the size to L", ["Blue instead"], "blue dress", 5000, "3L"],
    ["Size L", ["Blue instead", "Actually, change the size to"], "blue dress", 5000, "3L"],
    ["Blue", ["Actually, change the color to"], "blue dress", 5000, "3M"],
    ["Blue instead", ["Just under $40 please"], "blue dress", 4000, "3M"],
  ] as const)("carry one garment through %s after %j, plan " + planned, async (message, intervening, query, cap, expected) => {
    const calls = store(planned);
    const past = [last("Only a red dress, size M under $50", ["Red dress $42 [sizes M]"]),
      ...intervening.map(text => last(text, text === "Blue instead" ? ["Blue dress $45 [sizes M]"] : []))];
    const result = await question(message, past);
    expect(calls).toEqual([{ query, max: cap }]);
    expect(result.rails.flatMap(r => r.items.map(i => i.url))).toEqual(["https://fixture.invalid/" + expected]);
  });

  test("a short correction applies to the latest garment, plan " + planned, async () => {
    const calls = store(planned);
    const result = await question("No, size M", [dresses, last("Find a black jacket, size XL under $70", ["Black jacket $59 [sizes XL]"])]);
    expect(calls).toEqual([{ query: "black jacket", max: 7000 }]);
    expect(result.rails.flatMap(r => r.items.map(i => i.url))).toEqual(["https://fixture.invalid/6M"]);
  });

  test("only changing color keeps the prior size and ceiling after a comma, plan " + planned, async () => {
    const calls = store(planned);
    const prior = last("Red dress, size M under $50", ["Red dress $42 [sizes M]"]);
    const result = await question("Only change the color to blue", [prior]);
    expect(calls).toEqual([{ query: "blue dress", max: 5000 }]);
    expect(result.rails.flatMap(r => r.items)).toMatchObject([{ listedSize: "M", url: "https://fixture.invalid/3M" }]);
  });

  test.each(["priced", "unpriced", "sold out", "too expensive"])("same garment after a size correction, %s XL, plan " + planned, async status => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.stubGlobal("navigator", { userAgent: "Test" });
    const { luggage } = await import("../client/Mine");
    store(planned);
    const variants = [variant("red-M", "M", 3500), ...(status === "unpriced" ? [] : [{
      ...variant("red-XL", "XL", status === "too expensive" ? 5501 : 4900), availability: { available: status !== "sold out" },
    }])];
    const products = [{ id: "red", title: "Red dress", options: [{ name: "Size", values: [{ label: "M" }, { label: "XL" }] }], variants }];
    vi.stubGlobal("fetch", async () => Response.json({ result: { structuredContent: { products } } }));
    const turns: import("../shared/types").Turn[] = [];
    const next = async (message: string) => {
      const history = luggage(turns, { fit: null, closet: [] }, message);
      if (turns.length) expect(history.used).toEqual(["shop-red"]);
      const result = await question(message, history.past, false, history.used);
      turns.push({ ask: message, reply: result.reply, rails: result.rails });
      return result.rails.flatMap(rail => rail.items);
    };
    expect(await next("Red dress size M under $55")).toMatchObject([{ id: "shop-red", priceCents: 3500, url: "https://fixture.invalid/red-M" }]);
    const changed = await next("Actually, size XL");
    if (status !== "priced") {
      expect(changed).toEqual([]);
      return;
    }
    expect(changed).toMatchObject([{ id: "shop-red", priceCents: 4900, url: "https://fixture.invalid/red-XL" }]);
    expect(await next("more")).toEqual([]);
  });

  test.each(["more", "same in navy", "size XL"])("%s after correcting to XL needs a new priced XL offer, plan " + planned, async message => {
    store(planned);
    const color = message.includes("navy") ? "Navy" : "Red";
    const products = ["shown", "unpriced", "new"].map(id => ({
      id, title: color + " " + id + " dress",
      options: [{ name: "Size", values: [{ label: "M" }, { label: "XL" }] }],
      variants: [variant(id + "-M", "M", 3500), ...(id === "unpriced" ? [] : [variant(id + "-XL", "XL", 4900)])],
    }));
    vi.stubGlobal("fetch", async () => Response.json({ result: { structuredContent: { products } } }));
    const past = [last("Red dress size M under $55", ["Red shown dress $35"]), last("Actually, size XL", ["Red shown dress $49"])];
    const result = await question(message, past, false, ["shop-shown"]);
    expect(result.rails.flatMap(r => r.items.map(i => i.url))).toEqual(["https://fixture.invalid/new-XL"]);
  });

  test("a color correction uses the seller's navy M offer despite a red title, plan " + planned, async () => {
    store(planned);
    const offer = (id: number, color: string, size: string, amount: number) => ({
      ...variant(String(id), size, amount),
      id: "gid://shopify/ProductVariant/" + id,
      seller: { id: "gid://shopify/Seller/" + id, name: "Seller " + id },
      options: [{ name: "Size", label: size }, { name: "Colour", label: color }],
    });
    const navy = offer(3, "Navy", "M", 5000);
    const products = [{ id: "new", title: "Red jeans", variants: [
      offer(1, "Red", "M", 1900), offer(2, "Navy", "L", 2400), navy,
    ] }];
    vi.stubGlobal("fetch", async () => Response.json({ result: { structuredContent: { products } } }));
    const past = [last("Red jeans size M under $50", ["Red jeans $35"])];
    const result = await question("Same in navy", past, false, ["shop-previous"]);
    expect(result.rails.flatMap(r => r.items)).toMatchObject([{
      id: "shop-new", name: "Red jeans", listedColor: "Navy", listedSize: "M", sizes: ["M"],
      priceCents: 5000, sellerId: navy.seller.id, variantId: navy.id, store: navy.seller.name,
      image: navy.media[0].url, images: [navy.media[0].url], url: navy.url,
    }]);
  });

  test.each(["navy first", "red first", "sold out", "over by a cent", "wrong size", "no variant ID", "same multicolor offer"])(
    "same product color correction from phone history, %s, plan " + planned, async status => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      vi.stubGlobal("navigator", { userAgent: "Test" });
      const { luggage } = await import("../client/Mine");
      store(planned);
      const offer = (id: number, color: string, size: string, amount: number) => ({
        ...variant(String(id), size, amount),
        id: "gid://shopify/ProductVariant/" + id,
        seller: { id: "gid://shopify/Seller/" + id, name: "Seller " + id },
        options: [{ name: "Size", label: size }, { name: "Colour", label: color }],
      });
      const red = offer(101, status === "same multicolor offer" ? "Red / Navy" : "Red", "M", 3500);
      const navy = { ...offer(202, "Navy", status === "wrong size" ? "XL" : "M", status === "over by a cent" ? 5001 : 5000),
        availability: { available: status !== "sold out" } };
      const target = status === "no variant ID" ? { ...navy, id: undefined } : navy;
      const variants = status === "same multicolor offer" ? [red] :
        status === "navy first" ? [target, red] : [red, target];
      const products = [{ id: "gid://shopify/Product/72", title: "Red jeans", variants: [
        ...variants, offer(300, "Navy", "L", 1900), offer(301, "Navy", "M", 5500),
      ] }];
      const calls: { query: string; max: number }[] = [];
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        expect(new URL(url).hostname).toBe("mcp.shop.com");
        const { catalog } = JSON.parse(String(init.body)).params.arguments;
        calls.push({ query: catalog.query, max: catalog.filters.price?.max });
        return Response.json({ result: { structuredContent: { products } } });
      });
      const turns: import("../shared/types").Turn[] = [];
      const next = async (message: string) => {
        const history = luggage(turns, { fit: null, closet: [] }, message);
        if (turns.length) expect(history.used).toEqual(["shop-72"]);
        const result = await question(message, history.past, false, history.used);
        turns.push({ ask: message, reply: result.reply, rails: result.rails });
        return { items: result.rails.flatMap(r => r.items), reply: result.reply };
      };
      expect((await next("Red jeans size M under $50")).items).toMatchObject([
        { id: "shop-72", variantId: red.id, url: red.url, priceCents: 3500, listedSize: "M" },
      ]);
      expect((await next("Which is the cheapest?")).reply).toContain("$35");
      const changed = await next("Same in navy");
      expect(calls).toEqual([{ query: "red jeans", max: 5000 }, { query: "navy jeans", max: 5000 }]);
      if (!status.endsWith("first")) {
        expect(changed.items).toEqual([]);
        return;
      }
      expect(changed.items).toMatchObject([{
        id: "shop-72", name: "Red jeans", listedColor: "Navy", listedSize: "M", sizes: ["M"],
        variantId: navy.id, sellerId: navy.seller.id, store: navy.seller.name, url: navy.url,
        priceCents: 5000, image: navy.media[0].url, images: [navy.media[0].url],
      }]);
      expect((await next("Which is the cheapest?")).reply).toContain("$50");
      expect((await next("More please")).items).toEqual([]);
    });

  test("correcting color and one price together, plan " + planned, async () => {
    const calls = store(planned);
    const result = await question("Same in navy under $40", [dresses]);
    expect(calls).toEqual([{ query: "navy dress", max: 4000 }]);
    expect(result.rails.flatMap(r => r.items.map(i => i.url))).toEqual(["https://fixture.invalid/0M"]);
  });

  test("a requested shirt stays a shirt, plan " + planned, async () => {
    const calls = store(planned);
    const result = await question("Actually, navy", [last("Red shirt size M", ["Red shirt $45"])]);
    expect(calls[0].query).toBe("navy shirt");
    expect(result.rails.flatMap(r => r.items.map(i => i.url))).toEqual(["https://fixture.invalid/4M"]);
  });

  test("keep the exact shoe type, plan " + planned, async () => {
    const calls = store(planned);
    const result = await question("in navy", [last("Black boots size M", ["Black leather boots $99"])]);
    expect(calls[0].query).toBe("navy boots");
    expect(result.rails.flatMap(r => r.items.map(i => i.url))).toEqual(["https://fixture.invalid/1M"]);
  });

  test.each([
    ["Actually, make it navy", [], "navy dress", "0M"],
    ["In navy instead, please", [], "navy dress", "0M"],
    ["What about blue in size XL?", [], "blue dress", "3XL"],
    ["In XL", ["actually make it navy"], "navy dress", "0XL"],
    ["More please", ["in navy", "size XL instead"], "navy dress", "0XL"],
    ["Actually, size XL", [], "red dress", "2XL"],
    ["No, I meant blue", [], "blue dress", "3M"],
    ["Could you show me those in navy?", [], "navy dress", "0M"],
    ["Change it to navy, please", [], "navy dress", "0M"],
  ] as const)("follow-up %s, plan " + planned, async (message, history, expected, id) => {
    const calls = store(planned);
    const result = await question(message, [dresses, ...history.map(q => last(q))]);
    expect(calls).toEqual([{ query: expected, max: 5500 }]);
    expect(result.rails.flatMap(r => r.items.map(i => i.url))).toEqual(["https://fixture.invalid/" + id]);
    expect(result.again).toBeUndefined();
  });
}

test("stale low planner amounts cannot overrule the stated limit or size", async () => {
  const calls = store(true);
  ask.mockImplementationOnce((_, call) => call.parse({
    searches: [{ query: "red dress", label: "Red dresses" }], max_price_usd: 10, total_usd: 20,
  }));
  const result = await question("in navy", [dresses]);
  expect(calls).toEqual([{ query: "navy dress", max: 5500 }]);
  expect(result.rails[0].items[0].url).toBe("https://fixture.invalid/0M");
});

test.each(["a coat instead", "new outfit", "any size", "size 8 or 9", "forget it", "no price limit", "not navy"])(
  "%s is not a simple color or size correction", async message => {
    const calls = store(true);
    ask.mockResolvedValue({ searches: [], closet: [], reply: "Let’s start fresh." });
    expect((await question(message, [dresses])).reply).toBe("Let’s start fresh.");
    expect(calls).toEqual([]);
  });
