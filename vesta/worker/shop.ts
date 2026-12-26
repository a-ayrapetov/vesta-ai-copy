/**
 * Live product search across Shopify stores: photos, prices, sizes, buy links.
 * Uses Shop MCP (https://shopify.dev/docs/agents/shop-mcp). No account and no key.
 * Without a login it returns ten items a page and two pages at most, and it is rate
 * limited; before a big launch, get a Catalog API key in Shopify's Dev Dashboard.
 */
import { isFake, isHate } from "./words";
import type { Item } from "../shared/types";
import type { Audience } from "./words";

const ENDPOINT = "https://mcp.shop.com/";
const PROTOCOL = "2026-07-28";
const TIMEOUT_MS = 8_000;
const PAGE = 10;
const CACHE_MS = 10 * 60_000;

export interface ShopQuery {
  query?: string;
  image?: { contentType: string; base64: string };
  /** A store item's gid: finds things that look like it. */
  likeId?: string;
  audience?: Audience;
  minPriceCents?: number;
  maxPriceCents?: number;
  /** More than ten reads a second page. */
  limit?: number;
}

/** The store search did not answer; the shopper is told instead of being shown filler. */
export class ShopError extends Error {}

const plain = (html: unknown) =>
  String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

function httpsUrl(value: unknown): string | null {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

export function toItem(product: any, currency = "USD"): Item | null {
  const variant = product?.variants?.[0];
  const url = httpsUrl(variant?.url);
  const images = [...(product?.media ?? []), ...(variant?.media ?? [])]
    .filter((m: any) => (m?.type ?? "image") === "image")
    .map((m: any) => httpsUrl(m?.url))
    .filter((u): u is string => Boolean(u));
  const price = variant?.price;
  // Listings in another currency are dropped, so every price on the page compares
  if (!url || !images[0] || !Number.isInteger(price?.amount) || price.amount <= 0 || price.currency !== currency) return null;
  const name = plain(product.title);
  if (!name || isHate(String(product.title)) || isFake(String(product.title), price.amount)) return null;
  const rating = product.rating ?? variant.rating;
  const sizes = (product.options ?? []).find((o: any) => /size/i.test(o?.name ?? ""))?.values ?? [];
  return {
    id: `shop-${String(product.id).split("/").pop()}`,
    gid: String(product.id),
    name: name.length > 110 ? `${name.slice(0, 107)}...` : name,
    image: images[0],
    images: Array.from(new Set(images)).slice(0, 5),
    url,
    store: plain(variant.seller?.name),
    priceCents: price.amount,
    currency: price.currency,
    sizes: sizes.map((v: any) => plain(v?.label)).filter(Boolean).slice(0, 20),
    ...(rating?.count > 0 ? { rating: { value: Math.round(rating.value * 10) / 10, count: rating.count } } : {}),
    about: plain(product.description?.plain).slice(0, 400),
  };
}

const cache = new Map<string, { at: number; items: Item[] }>();
export const clearShopCache = () => cache.clear();

export async function searchShops(asked: ShopQuery): Promise<Item[]> {
  // The store refuses a range that ends below its start; the highest price is the one that matters
  const q = asked.minPriceCents && asked.maxPriceCents && asked.minPriceCents >= asked.maxPriceCents ? { ...asked, minPriceCents: undefined } : asked;
  const key = q.image ? "" : JSON.stringify(q);
  const hit = key ? cache.get(key) : undefined;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.items;

  // One hiccup would cost an outfit a whole garment, so ask once more
  const first = await fetchPage(q).catch(async () => {
    await new Promise((done) => setTimeout(done, 300));
    return fetchPage(q);
  });
  let products = first.products;
  if ((q.limit ?? 0) > PAGE && first.cursor) {
    // A failed second page is not worth losing the first one
    const second = await fetchPage(q, first.cursor).catch(() => null);
    if (second) products = [...products, ...second.products];
  }
  const seen = new Set<string>();
  const items = products.map((p) => toItem(p)).filter((item): item is Item => {
    if (!item || seen.has(item.name.toLowerCase())) return false;
    // The store search checks a budget against any variant; the one shown can cost more
    if (q.maxPriceCents && item.priceCents! > q.maxPriceCents) return false;
    if (q.minPriceCents && item.priceCents! < q.minPriceCents) return false;
    seen.add(item.name.toLowerCase());
    return true;
  });
  if (key) {
    if (cache.size >= 300) cache.clear();
    cache.set(key, { at: Date.now(), items });
  }
  return items;
}

async function fetchPage(q: ShopQuery, cursor?: string): Promise<{ products: any[]; cursor?: string }> {
  const filters: Record<string, unknown> = {};
  if (q.audience === "masculine") filters.attributes = [{ name: "Target gender", values: ["Male", "Unisex"] }];
  if (q.audience === "feminine") filters.attributes = [{ name: "Target gender", values: ["Female", "Unisex"] }];
  if (q.maxPriceCents || q.minPriceCents) {
    filters.price = { ...(q.minPriceCents ? { min: q.minPriceCents } : {}), ...(q.maxPriceCents ? { max: q.maxPriceCents } : {}) };
  }
  const like = q.likeId ? [{ id: q.likeId }] : q.image ? [{ image: { content_type: q.image.contentType, data: q.image.base64 } }] : undefined;
  const catalog = {
    ...(q.query ? { query: q.query } : {}),
    ...(like ? { like } : {}),
    context: { address_country: "US", currency: "USD", language: "en" },
    filters,
    pagination: { limit: PAGE, ...(cursor ? { cursor } : {}) },
  };
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": PROTOCOL,
        "Mcp-Method": "tools/call",
        "Mcp-Name": "search_catalog",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "search_catalog",
          arguments: { catalog },
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL,
            "io.modelcontextprotocol/clientInfo": { name: "vesta-ai", version: "2.0.0" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body: any = await res.json();
    if (body.error) throw new Error(body.error.message);
    const { products, pagination } = body.result?.structuredContent ?? {};
    if (!Array.isArray(products)) throw new Error(String(body.result?.content?.[0]?.text ?? "unexpected reply").slice(0, 300));
    return { products, cursor: pagination?.has_next_page ? pagination.cursor : undefined };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Store search failed: ${reason}`);
    throw new ShopError(reason);
  }
}
