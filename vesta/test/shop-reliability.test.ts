import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clearShopCache, searchShops, ShopError, toItem } from "../worker/shop";

const variant = { url: "https://store.example/coat", price: { amount: 4800, currency: "USD" }, seller: { name: "Store" } };
const product = { id: "gid://shopify/p/12", title: "Wool coat", media: [{ url: "https://cdn.shopify.com/coat.jpg" }], variants: [variant] };
const found = (more = false) => Response.json({ result: { structuredContent: {
  products: [product], pagination: more ? { has_next_page: true, cursor: "two" } : {},
} } });
const refused = (code: string, retry_after?: number) => Response.json({ result: {
  isError: true, _meta: { "com.shopify/error": { code, retry_after } },
} });
const send = vi.fn<typeof fetch>();
const search = (query = "coat", limit = 10) => searchShops({ query, limit });
// Collect a rejected read immediately so an unexpected timer-based retry fails cleanly.
async function read(query = "coat") {
  const value = search(query).catch((e: unknown) => e);
  await vi.advanceTimersByTimeAsync(1000);
  return value;
}

beforeEach(() => {
  clearShopCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-26T00:00:00Z"));
  vi.stubGlobal("fetch", send.mockReset().mockImplementation(async () => found()));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  clearShopCache();
});

test("only an explicit stock refusal removes a variant and a later offer retains its own price and URL", () => {
  const gone = { ...variant, availability: { available: false } };
  const next = { ...variant, availability: { available: true }, url: "https://store.example/green", price: { amount: 5100, currency: "USD" } };
  expect(toItem(product)?.priceCents).toBe(4800);
  expect(toItem({ ...product, variants: [gone, next] })).toMatchObject({ url: next.url, priceCents: 5100 });
  expect(toItem({ ...product, variants: [gone] })).toBeNull();
  expect(toItem({ ...product, variants: [gone, variant] })?.url).toBe(variant.url);
});

const sized = (label: string, amount = 6900) => ({
  ...variant, url: variant.url + "?variant=" + label, price: { amount, currency: "USD" },
  options: [{ name: "Size", label }], media: [{ url: "https://cdn.shopify.com/" + label + ".jpg" }],
});
const coat = { ...product, options: [{ name: "Size", values: [{ label: "S" }, { label: "L" }] }] };

test.each([
  { first: 14000, minPriceCents: 3000, maxPriceCents: 6900 },
  { first: 4800, minPriceCents: 6900, maxPriceCents: 10000 },
  { first: 4800, minPriceCents: 6900, maxPriceCents: 6900 },
])("choose the eligible variant inside $minPriceCents to $maxPriceCents cents", async ({ first, ...bounds }) => {
  const large = sized("L");
  send.mockResolvedValueOnce(Response.json({ result: { structuredContent: {
    products: [{ ...coat, variants: [sized("S", first), large] }],
  } } }));
  const items = await searchShops({ query: "coat", ...bounds });
  expect(items).toMatchObject([{ url: large.url, priceCents: 6900, image: large.media[0].url, sizes: ["L"] }]);
  expect(send).toHaveBeenCalledTimes(1);
});

test("a sold-out size cannot point to a different offer, and a second offer can restore it", () => {
  const gone = { ...sized("S"), availability: { available: false } };
  const large = sized("L");
  const item = toItem({ ...coat, variants: [gone, large] });
  expect(item).toMatchObject({ sizes: ["L"], image: large.media[0].url, url: large.url });
  expect(item?.images).toEqual([large.media[0].url, product.media[0].url]);
  expect(toItem({ ...coat, variants: [gone, large, sized("S")] })?.sizes).toEqual(["S", "L"]);
});

test("a featured variant leaves other listed sizes unknown unless Shop rules them out", () => {
  const options = [{ name: "Size", values: [
    { label: "XS", exists: false }, { label: "S", available: false }, { label: "M" }, { label: "L", available: true },
  ] }];
  expect(toItem({ ...product, options, variants: [sized("L")] })?.sizes).toEqual(["M", "L"]);
});

test("an option without a size label cannot disqualify a variant of unknown size", () => {
  const options = [{ name: "Size", values: [{ available: false }, { label: "XL" }] }];
  expect(toItem({ ...product, options })?.sizes).toEqual(["XL"]);
});

test.each([
  ["Shop MCP", () => refused("rate_limited", 30)],
  ["legacy Shop text", () => Response.json({ result: { isError: true, content: [{ text: "Shopify Catalog rate-limited search_catalog (HTTP 429). Retry after 30 s." }] } })],
  ["upstream unavailable", () => refused("upstream_unavailable", 30)],
  ["HTTP seconds", () => new Response(null, { status: 429, headers: { "Retry-After": "30" } })],
  ["HTTP date", () => new Response(null, { status: 503, headers: { "Retry-After": new Date(Date.now() + 30000).toUTCString() } })],
] as const)("%s holds uncached catalog requests until the requested time but keeps warm items", async (_, error) => {
  await search("warm");
  send.mockResolvedValueOnce(error());
  expect(await read()).toBeInstanceOf(ShopError);
  expect(send).toHaveBeenCalledTimes(2);
  expect(await search("warm")).toHaveLength(1);
  vi.advanceTimersByTime(28_999);
  await expect(search("new")).rejects.toBeInstanceOf(ShopError);
  expect(send).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  expect(await search("new")).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(3);
});

test("a 429 without timing prevents an immediate burst and eventually permits a new request", async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 429 }));
  expect(await read()).toBeInstanceOf(ShopError);
  await expect(search("new")).rejects.toBeInstanceOf(ShopError);
  expect(send).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60_000);
  expect(await search("new")).toHaveLength(1);
});

test("a refused request is not retried or cached, and does not block unrelated lookups", async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 400 }));
  expect(await read()).toBeInstanceOf(ShopError);
  expect(send).toHaveBeenCalledTimes(1);
  send.mockResolvedValueOnce(refused("upstream_rejected"));
  expect(await read()).toBeInstanceOf(ShopError);
  expect(await search("other")).toHaveLength(1);
  expect(await search()).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(4);
});

test("a brief network failure still gets one retry", async () => {
  send.mockRejectedValueOnce(new TypeError("lost connection"));
  expect(await read()).toHaveLength(1);
  expect(send).toHaveBeenCalledTimes(2);
});

test("a delayed 408 is not retried before its Retry-After", async () => {
  send.mockResolvedValueOnce(new Response(null, { status: 408, headers: { "Retry-After": "60" } }));
  expect(await read()).toBeInstanceOf(ShopError);
  expect(send).toHaveBeenCalledTimes(1);
});

test("a canceled originating request cannot leave a second shopper waiting forever", async () => {
  let finish!: (v: Response) => void;
  send.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  const original = search();
  const joined = search().catch((error: unknown) => error);
  const result = Promise.race([joined, new Promise(resolve => setTimeout(() => resolve("still waiting"), 9000))]);
  await vi.advanceTimersByTimeAsync(9000);
  expect(await result).toBeInstanceOf(ShopError);
  expect(await search()).toHaveLength(1);
  finish(found());
  await original;
});

test("a second page throttle keeps the first page and blocks follow-up calls", async () => {
  send.mockResolvedValueOnce(found(true)).mockResolvedValueOnce(refused("rate_limited", 45));
  expect(await search("coat", 20)).toHaveLength(1);
  await expect(search("boots")).rejects.toBeInstanceOf(ShopError);
  expect(send).toHaveBeenCalledTimes(2);
});

test("matching text reads share a request while product ID searches use their own key", async () => {
  const values = await Promise.all(Array.from({ length: 10 }, () => search()));
  expect(send).toHaveBeenCalledTimes(1);
  expect(values.every(items => items.length === 1)).toBe(true);
  const likeId = "gid://shopify/Product/456";
  await Promise.all([searchShops({ likeId }), searchShops({ likeId })]);
  expect(send).toHaveBeenCalledTimes(2);
  expect(JSON.parse(String(send.mock.calls[1][1]?.body)).params.arguments.catalog.like).toEqual([{ id: likeId }]);
});
