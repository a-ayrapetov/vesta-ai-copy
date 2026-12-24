/**
 * Live product search across Shopify stores, with photos, prices and buy links.
 *
 * Uses Shop MCP (https://mcp.shop.com), Shopify's hosted server for apps like
 * this one. Search needs no account, no API key and no AI model:
 * https://shopify.dev/docs/agents/shop-mcp
 * Keyless calls are rate limited. Before a public launch, create a Catalog API
 * key in Shopify's Dev Dashboard for production limits.
 *
 * SHOP_SEARCH=off switches it off (the tests do); the demo catalog is used then.
 */
import type { FashionOutfit } from "../../client/src/lib/types";
import type { FashionAudience } from "./fashionIntent";

const ENDPOINT = "https://mcp.shop.com/";
const PROTOCOL = "2026-07-28";
const TIMEOUT_MS = 12_000;
const COUNTRY = process.env.SHOP_COUNTRY || "US"; // EDIT: where shoppers are
const CURRENCY = process.env.SHOP_CURRENCY || "USD"; // EDIT: price currency

export const shopSearchEnabled = () => process.env.SHOP_SEARCH !== "off";

export interface ShopQuery {
  query?: string;
  /** Raw image bytes; finds products that look like the picture. */
  image?: { contentType: string; base64: string };
  audience?: FashionAudience;
  maxPriceCents?: number;
  limit?: number;
}

/** The store search did not answer; callers tell the shopper instead of showing filler. */
export class ShopSearchError extends Error {}

const plain = (html: unknown) =>
  String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const httpsUrl = (value: unknown): string | null => {
  try {
    const url = new URL(String(value));
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

function toOutfit(product: any): FashionOutfit | null {
  const variant = product?.variants?.[0];
  const link = httpsUrl(variant?.url);
  const image = httpsUrl(product?.media?.[0]?.url ?? variant?.media?.[0]?.url);
  const amount = variant?.price?.amount;
  // Foreign-currency listings are dropped so every price on the page compares
  if (!link || !image || !Number.isInteger(amount) || variant.price.currency !== CURRENCY) return null;
  const title = plain(product.title);
  if (!title) return null;
  return {
    id: `shop-${String(product.id).split("/").pop()}`,
    name: title.length > 90 ? `${title.slice(0, 87)}...` : title,
    description: plain(product.description?.plain).slice(0, 200),
    imageUrl: image,
    affiliateUrl: link,
    priceCents: amount,
    currency: variant.price.currency,
    merchant: plain(variant.seller?.name),
    source: "shop",
  };
}

/** Answers kept for five minutes, so the same question does not spend the keyless rate limit twice. */
const cache = new Map<string, { at: number; outfits: FashionOutfit[] }>();
const CACHE_MS = 5 * 60_000;

export async function searchShops(q: ShopQuery): Promise<FashionOutfit[]> {
  const key = q.image ? "" : JSON.stringify([q.query, q.audience, q.maxPriceCents, q.limit]);
  const hit = key ? cache.get(key) : undefined;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.outfits;
  const outfits = await searchShopsNow(q);
  if (key) {
    if (cache.size >= 300) cache.clear();
    cache.set(key, { at: Date.now(), outfits });
  }
  return outfits;
}

export function clearShopSearchCache(): void {
  cache.clear();
}

/** Without a login the server returns ten items a page and two pages at most. */
const PAGE = 10;

async function searchShopsNow(q: ShopQuery): Promise<FashionOutfit[]> {
  const first = await fetchPage(q);
  let products = first.products;
  if ((q.limit ?? 0) > PAGE && products.length <= PAGE && first.cursor) {
    // A failed second page is not worth losing the first one
    const second = await fetchPage(q, first.cursor).catch(() => null);
    if (second) products = [...products, ...second.products];
  }
  const seen = new Set<string>();
  return products.map(toOutfit).filter((o): o is FashionOutfit => {
    if (!o || seen.has(o.name.toLowerCase())) return false;
    seen.add(o.name.toLowerCase());
    return true;
  });
}

async function fetchPage(q: ShopQuery, cursor?: string): Promise<{ products: any[]; cursor?: string }> {
  const filters: Record<string, unknown> = {};
  if (q.audience === "masculine") filters.attributes = [{ name: "Target gender", values: ["Male", "Unisex"] }];
  if (q.audience === "feminine") filters.attributes = [{ name: "Target gender", values: ["Female", "Unisex"] }];
  if (q.maxPriceCents) filters.price = { max: q.maxPriceCents };
  const catalog = {
    ...(q.query ? { query: q.query } : {}),
    ...(q.image ? { like: [{ image: { content_type: q.image.contentType, data: q.image.base64 } }] } : {}),
    context: { address_country: COUNTRY, currency: CURRENCY, language: "en" },
    filters,
    pagination: { limit: Math.min(q.limit ?? 20, 50), ...(cursor ? { cursor } : {}) },
  };

  let body: any;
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
            "io.modelcontextprotocol/clientInfo": { name: "vesta-ai", version: "1.0.0" },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    body = await res.json();
    if (body.error) throw new Error(body.error.message);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`Shop search failed: ${reason}`);
    throw new ShopSearchError(reason);
  }

  const { products, pagination } = body.result?.structuredContent ?? {};
  if (!Array.isArray(products)) {
    console.error("Shop search returned no product list");
    throw new ShopSearchError("unexpected reply");
  }
  return { products, cursor: pagination?.has_next_page ? pagination.cursor : undefined };
}
