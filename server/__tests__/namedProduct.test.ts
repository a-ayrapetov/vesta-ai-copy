/**
 * A shopper who names one product gets that product, not an outfit built around the words.
 * From a real complaint (2026-12-23): "i want doc's 1910's" and "i wnt brown doc martins 1920a"
 * returned shirts, jackets and pink knit pants. Fetch answers with a recorded real reply.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { clearShopSearchCache, searchShops } from "../services/shopSearch";
import { rankByColor, stylistReply } from "../services/stylist";

const MARTENS = readFileSync(path.join(__dirname, "..", "fixtures", "shop-search-martens.json"), "utf8");
let fetchMock: ReturnType<typeof vi.fn>;
const asked = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).params.arguments.catalog);
const queries = () => Array.from(new Set(asked().map((c) => c.query)));

beforeEach(() => {
  clearShopSearchCache();
  fetchMock = vi.fn(async () => new Response(MARTENS, { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("a named product", () => {
  it.each([
    ["i want doc's 1910's", "dr martens 1910"],
    ["i wnt brown doc martins 1920a", "brown dr martens 1920a"],
    ["show me Dr. Martens", "dr martens"],
    ["black chucks", "black converse chuck taylor"],
    ["looking for jordans", "air jordan sneakers"],
    ["levis 501", "levi's jeans 501"],
  ])("%s is one search for that product", async (message, query) => {
    await stylistReply({ message });
    expect(queries()).toEqual([query]);
  });

  it("shows only that kind of product", async () => {
    const reply = (await stylistReply({ message: "i wnt brown doc martins 1920a" }))!;
    expect(reply.outfits.length).toBeGreaterThan(3);
    for (const o of reply.outfits) expect(o.name).not.toMatch(/\b(shirt|jacket|pants|tee|hoodie)\b/i);
  });

  it("says when the model number asked for is not among the results", async () => {
    const reply = (await stylistReply({ message: "i want doc's 1910's" }))!;
    expect(reply.message).toMatch(/"1910"/);
    expect(reply.message).toMatch(/1460/);
  });

  it("keeps the product when the shopper then only adds a color", async () => {
    const history = [{ id: "u", role: "user" as const, content: "i want doc's", timestamp: "2026-12-23T00:00:00.000Z" }];
    await stylistReply({ message: "in brown", history });
    expect(queries()).toEqual(["brown dr martens"]);
  });

  it("still builds a whole look for a style, and for a brand's other garments searches the garment", async () => {
    await stylistReply({ message: "heavy metal vibes" });
    expect(queries()).toHaveLength(4);
    fetchMock.mockClear();
    await stylistReply({ message: "dr martens jacket" });
    expect(queries()).toEqual(["dr martens jacket"]);
  });
});

describe("follow-ups", () => {
  const said = (content: string) => [{ id: "u", role: "user" as const, content, timestamp: "2026-12-23T00:00:00.000Z" }];
  it("a bare garment after a style keeps the style, but not after another garment", async () => {
    await stylistReply({ message: "boots", history: said("heavy metal vibes") });
    expect(queries()).toEqual(["heavy metal boots"]);
    fetchMock.mockClear();
    clearShopSearchCache();
    await stylistReply({ message: "boots", history: said("denim jacket") });
    expect(queries()).toEqual(["boots"]);
  });
  it("mentions a missing model number once and then searches without it", async () => {
    const reply = (await stylistReply({ message: "these are garbage", history: said("i want doc's 1910's") }))!;
    expect(queries()).toEqual(["dr martens"]);
    expect(reply.message).not.toMatch(/1910/);
  });
});

describe("color", () => {
  const item = (name: string) => ({ id: name, name, description: "" }) as any;
  it("puts the asked color first, unnamed colors next, other colors last", () => {
    const names = rankByColor([item("Boot Black"), item("Boot"), item("Boot Dark Brown")], ["brown"]).map((o) => o.name);
    expect(names).toEqual(["Boot Dark Brown", "Boot", "Boot Black"]);
  });
});

describe("second page", () => {
  it("reads one more page when more than ten items are wanted, since keyless pages stop at ten", async () => {
    await searchShops({ query: "dr martens", limit: 20 });
    expect(asked()).toHaveLength(2);
    expect(asked()[1].pagination.cursor).toBeTruthy();
  });
  it("keeps the first page when the second fails", async () => {
    fetchMock.mockResolvedValueOnce(new Response(MARTENS, { status: 200 })).mockResolvedValueOnce(new Response("busy", { status: 429 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await searchShops({ query: "dr martens", limit: 20 })).length).toBeGreaterThan(3);
  });
});

describe("a search plan from Claude", () => {
  it("runs Claude's searches instead of the word rules, with its audience and price cap", async () => {
    const plan = { searches: ["levi's 501 jeans"], audience: "masculine" as const, maxPriceUsd: 90, colors: ["black"] };
    const reply = (await stylistReply({ message: "something like what the ramones wore on their legs", plan }))!;
    expect(queries()).toEqual(["levi's 501 jeans"]);
    expect(asked()[0].filters.price).toEqual({ max: 9000 });
    expect(asked()[0].filters.attributes[0].values).toContain("Male");
    expect(reply.outfits.length).toBeGreaterThan(0);
  });
});
