/**
 * The no-key stylist and the live store search behind it.
 * The network is the only thing replaced: fetch answers with a complete reply
 * recorded from the real store search (server/fixtures/shop-search-reply.json).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import sharp from "sharp";
import { clearShopSearchCache, searchShops, ShopSearchError } from "../services/shopSearch";
import { stylistReply } from "../services/stylist";

const RECORDED = readFileSync(path.join(__dirname, "..", "fixtures", "shop-search-reply.json"), "utf8");
const at = "2026-12-23T00:00:00.000Z";

let fetchMock: ReturnType<typeof vi.fn>;
/** What each call asked the store search for. */
const asked = () => fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).params.arguments.catalog);

beforeEach(() => {
  clearShopSearchCache();
  fetchMock = vi.fn(async () => new Response(RECORDED, { status: 200, headers: { "Content-Type": "application/json" } }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("searchShops", () => {
  it("turns a real store reply into cards with an https photo, an https buy link, a price and the seller", async () => {
    const cards = await searchShops({ query: "heavy metal jacket" });
    expect(cards.length).toBeGreaterThanOrEqual(5);
    for (const card of cards) {
      expect(card.imageUrl).toMatch(/^https:\/\//);
      expect(card.affiliateUrl).toMatch(/^https:\/\//);
      expect(card.priceCents).toBeGreaterThan(0);
      expect(card.merchant).toBeTruthy();
      expect(card.source).toBe("shop");
      expect(card.name).not.toMatch(/<[a-z]/i);
    }
  });
  it("leaves out items priced in another currency, so prices on the page compare", async () => {
    const all = JSON.parse(RECORDED).result.structuredContent.products;
    expect(all.some((p: any) => p.variants[0].price.currency !== "USD")).toBe(true); // the recording has one
    const cards = await searchShops({ query: "heavy metal jacket" });
    expect(cards.every((c) => c.currency === "USD")).toBe(true);
    expect(cards.length).toBeLessThan(all.length);
  });
  it("asks for men's and unisex when shopping for men, with the price cap", async () => {
    await searchShops({ query: "boots", audience: "masculine", maxPriceCents: 15000 });
    expect(asked()[0].filters).toEqual({
      attributes: [{ name: "Target gender", values: ["Male", "Unisex"] }],
      price: { max: 15000 },
    });
  });
  it("does not ask the store twice for the same question within five minutes", async () => {
    await searchShops({ query: "boots" });
    await searchShops({ query: "boots" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("fails loudly when the store search is down or answers with something else", async () => {
    fetchMock.mockResolvedValueOnce(new Response("busy", { status: 429 }));
    await expect(searchShops({ query: "a" })).rejects.toBeInstanceOf(ShopSearchError);
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: {} }), { status: 200 }));
    await expect(searchShops({ query: "b" })).rejects.toBeInstanceOf(ShopSearchError);
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    await expect(searchShops({ query: "c" })).rejects.toBeInstanceOf(ShopSearchError);
  });
});

describe("stylistReply", () => {
  const HEAVY = "Great. I want to get back to my roots. Heavy metal vibes. What kind of clothes you got?";
  const ids = (r: any) => r.outfits.map((o: any) => o.id);
  const turn = (user: string, reply: any) => [
    { id: "u", role: "user" as const, content: user, timestamp: at },
    { id: "a", role: "assistant" as const, content: reply.message + JSON.stringify(reply.outfits), timestamp: at },
  ];

  it("searches the shopper's own words: heavy metal, one search per garment, no filler words", async () => {
    const reply = await stylistReply({ message: HEAVY });
    const queries = asked().map((c) => c.query);
    expect(queries).toEqual(["heavy metal shirt", "heavy metal jacket", "heavy metal pants", "heavy metal shoes"]);
    expect(reply!.outfits.length).toBeGreaterThan(0);
    expect(reply!.message).toContain('"heavy metal"');
  });

  it("never shows the same item twice in one chat, and a complaint keeps the topic", async () => {
    const first = (await stylistReply({ message: HEAVY }))!;
    const history = turn(HEAVY, first);
    clearShopSearchCache();
    fetchMock.mockClear();
    const second = (await stylistReply({ message: "I asked you for heavy metal pieces and you gave me garbage.", history }))!;
    expect(asked().every((c) => c.query.startsWith("heavy metal"))).toBe(true);
    expect(ids(second).filter((id: string) => ids(first).includes(id))).toEqual([]);
    expect(new Set(ids(first)).size).toBe(ids(first).length);
  });

  it("says so when there is nothing new left, instead of repeating itself", async () => {
    let history: any[] = [];
    let last: any;
    for (let i = 0; i < 4; i++) {
      last = await stylistReply({ message: "heavy metal jacket", history });
      history = [...history, ...turn("heavy metal jacket", last)];
    }
    expect(last.outfits).toEqual([]);
    expect(last.message).toMatch(/found nothing new/);
  });

  it("a bare \"men's\" narrows the last request instead of starting over", async () => {
    const first = (await stylistReply({ message: HEAVY }))!;
    clearShopSearchCache();
    fetchMock.mockClear();
    await stylistReply({ message: "men's", history: turn(HEAVY, first) });
    expect(asked()[0].query).toMatch(/^heavy metal/);
    expect(asked()[0].filters.attributes[0].values).toContain("Male");
  });

  it("reads a price cap and searches one garment when one is named", async () => {
    await stylistReply({ message: "leather boots under $150" });
    expect(new Set(asked().map((c) => c.query)).size).toBe(1);
    expect(asked()[0]).toMatchObject({ query: "leather boots", filters: { price: { max: 15000 } } });
  });

  it("\"what goes with a black leather jacket\" searches other garments in colors that go with black", async () => {
    const reply = await stylistReply({ message: "what goes with a black leather jacket" });
    expect(asked().map((c) => c.query)).toEqual(["grey shirt", "black pants", "white shoes"]);
    expect(reply!.message).toMatch(/^Black goes with grey, white, burgundy/);
  });

  it("an occasion gets advice and a look built for it", async () => {
    const reply = await stylistReply({ message: "I need an outfit for a dinner Saturday" });
    expect(reply!.message).toMatch(/^For dinner: Smart casual/);
    expect(asked().map((c) => c.query)).toContain("smart casual jacket");
  });

  it("a photo is sent to the store search as a small JPEG, not the phone original", async () => {
    const big = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: "#222" } }).png().toBuffer();
    const reply = await stylistReply({ message: "Please analyze this image", imageData: `data:image/png;base64,${big.toString("base64")}` });
    const sent = asked()[0].like[0].image;
    const meta = await sharp(Buffer.from(sent.data, "base64")).metadata();
    expect(sent.content_type).toBe("image/jpeg");
    expect(Math.max(meta.width!, meta.height!)).toBe(768);
    expect(reply!.outfits.length).toBeGreaterThan(0);
  });

  it("a file that is not an image gets a plain answer and no search", async () => {
    const reply = await stylistReply({ message: "what is this", imageData: "data:image/png;base64,bm90IGFuIGltYWdl" });
    expect(reply!.message).toMatch(/could not open that image/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers closet questions from the shopper's own clothes, without searching stores", async () => {
    const item = (id: number, title: string, category: string) => ({
      id, title, category, tag: "other", colors: [], imageUrl: `/uploads/${id}.jpg`, imageKey: `${id}.jpg`, sessionId: "s", userId: null, createdAt: new Date(), updatedAt: new Date(),
    });
    const reply = await stylistReply({
      message: "what do I own that is black?",
      wardrobe: [item(1, "Black leather jacket", "outerwear"), item(2, "White linen shirt", "top")] as any,
    });
    expect(reply!.outfits.map((o) => o.name)).toEqual(["Black leather jacket"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stays out of general questions and size questions it cannot answer honestly", async () => {
    expect(await stylistReply({ message: "why is the sky blue" })).toBeNull();
    expect((await stylistReply({ message: "what size should I get" }))!.message).toMatch(/size chart/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("tells the shopper when the store search is down; it shows no filler", async () => {
    fetchMock.mockRejectedValue(new Error("network down"));
    const reply = await stylistReply({ message: HEAVY });
    expect(reply).toEqual({ message: expect.stringMatching(/store search is not answering/), outfits: [] });
  });
});
